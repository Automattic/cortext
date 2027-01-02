<?php
/**
 * Registers the `crtxt_document` custom post type, the single CPT that holds
 * all editable Cortext content. "Page", "row", and "collection" are not
 * separate data types; they emerge from the document's state:
 *   - mirror term          -> the document defines a schema (collection).
 *   - `crtxt_trait` terms  -> the collections the document belongs to.
 *   - `DocumentPlacement`  -> whether it lives in the page tree. One that
 *                             doesn't shows only as a row in its collections.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Documents\PublicPlaces;
use Cortext\Fields\DateValue;
use Cortext\Fields\FieldDefaults;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\TextValue;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\Mention\People;
use Cortext\Relations;
use Cortext\Rest\DocumentsPostsController;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_REST_Request;

final class Document {

	public const POST_TYPE = 'crtxt_document';

	/**
	 * Meta key for what one document of a collection is called ("Author" for
	 * a collection titled "Authors"). Empty means the collection's title is
	 * used.
	 */
	public const SINGULAR_NAME_META = 'cortext_singular_name';

	/**
	 * Meta key for a collection's color: which of the palette's six hues it
	 * takes, 0 to 5. Unset means the collection predates colors, and its id
	 * picks one (collection_color()).
	 */
	public const COLLECTION_COLOR_META = 'cortext_collection_color';

	/**
	 * Option holding the hue the next new collection gets, so new
	 * collections go through the hues in order.
	 */
	public const NEXT_COLLECTION_COLOR_OPTION = 'cortext_next_collection_color';

	/**
	 * How many hues a palette has for collections.
	 */
	public const COLLECTION_COLORS = 6;

	/**
	 * Capability needed to use Cortext at all. Documents are private by
	 * default and creating private posts needs `publish_posts`, so roles
	 * without it (Contributor) can't work in Cortext.
	 */
	public const CAPABILITY = 'publish_posts';

	/**
	 * Primitive caps that differ from core `post` caps. Shared with fields so
	 * both post types gate the same way.
	 *
	 * @var array<string,string>
	 */
	public const CAPABILITIES = array(
		'edit_posts' => self::CAPABILITY,
	);

	/**
	 * Relation updates prepared in `rest_pre_insert_crtxt_document` and
	 * consumed in `rest_after_insert_crtxt_document`. Keyed by [row_id][field_id].
	 *
	 * @var array<int, array<int, array<string, mixed>>>
	 */
	private static array $relation_prepared = array();

	/**
	 * Files and person values validated in `rest_pre_insert_crtxt_document`
	 * and written in `rest_after_insert_crtxt_document`. Keyed by request,
	 * then meta key.
	 *
	 * @var \WeakMap<WP_REST_Request, array<string, array{type:string,ids:int[]}>>|null
	 */
	private static ?\WeakMap $ids_prepared = null;

	public function register(): void {
		add_action( 'init', array( $this, 'register_post_type' ) );
		// Schema meta (`cortext_fields`, `cortext_detail_layout`) is what
		// promotes a document to a collection. Registered at priority 10 so
		// it lands before `register_field_meta` (which depends on
		// `crtxt_field` existing).
		add_action( 'init', array( $this, 'register_collection_meta' ), 10 );
		// Row field meta lives on `crtxt_document`. Register at priority 11
		// so the post type and `crtxt_field` are already in place.
		add_action( 'init', array( $this, 'register_field_meta' ), 11 );
		add_filter( 'is_protected_meta', array( $this, 'protect_property_values' ), 10, 3 );
		add_filter( 'rest_' . self::POST_TYPE . '_query', array( $this, 'apply_trait_filters' ), 10, 2 );
		add_filter( 'rest_' . self::POST_TYPE . '_query', array( $this, 'list_only_editable_documents' ), 10, 2 );
		add_filter( 'rest_' . self::POST_TYPE . '_query', array( $this, 'order_ties_by_id' ) );
		add_filter( 'rest_' . self::POST_TYPE . '_collection_params', array( $this, 'expose_trait_filter_params' ) );
		// `cortext_trait` in a POST body creates the document as a row of the
		// given trait, outside the page tree. Core REST has no native way to
		// express "create a document attached to this taxonomy term by post id
		// of the trait", so this filter bridges it.
		add_action( 'rest_after_insert_' . self::POST_TYPE, array( $this, 'assign_trait_from_request' ), 10, 3 );
		add_filter( 'rest_pre_insert_' . self::POST_TYPE, array( $this, 'guard_placement' ), 5 );
		add_filter( 'wp_insert_post_parent', array( $this, 'guard_admin_placement' ), 10, 3 );
		// Relation meta writes need pre-validation (the desired targets must be
		// valid rows of the related collection) and post-write reverse-pointer
		// sync. WP REST writes the forward meta itself between these two hooks.
		add_filter( 'rest_pre_insert_' . self::POST_TYPE, array( $this, 'validate_membership_update' ), 9, 2 );
		add_filter( 'rest_pre_insert_' . self::POST_TYPE, array( $this, 'prepare_meta_updates' ), 10, 2 );
		add_action( 'rest_after_insert_' . self::POST_TYPE, array( $this, 'apply_meta_updates' ), 20, 3 );
		// Defense in depth for a collection's body invariant. The block editor
		// cleans foreign data-view blocks on render; this catch ensures a
		// transient autosave that fires before the cleanup never persists.
		add_filter( 'wp_insert_post_data', array( $this, 'strip_foreign_root_data_views' ), 10, 2 );
		add_filter( 'wp_insert_post_data', array( $this, 'pin_draft_date' ), 9 );
		add_action( 'rest_api_init', array( $this, 'register_rest_fields' ) );
	}

	/**
	 * Keeps a draft's date as the day it was made. WordPress leaves a
	 * draft's date unset until it's published and moves it to "now" on
	 * every save, so a new document's "Created" and its dateline would read
	 * as its last edit until its first rename made it private. Setting it
	 * once stops that, as if the author had picked the date.
	 *
	 * @param array<string,mixed> $data Slashed post data about to be inserted.
	 * @return array<string,mixed>
	 */
	public function pin_draft_date( array $data ): array {
		if ( self::POST_TYPE === ( $data['post_type'] ?? '' ) && '0000-00-00 00:00:00' === ( $data['post_date_gmt'] ?? '' ) ) {
			$data['post_date_gmt'] = get_gmt_from_date( $data['post_date'] );
		}
		return $data;
	}

	/**
	 * Exposes whether a document defines a trait (is a collection) as a
	 * read-only REST field, so the client can tell a collection apart from a
	 * page without reading meta. Mirrors `is_collection`: a document defines a
	 * trait when its mirror term exists.
	 */
	public function register_rest_fields(): void {
		register_rest_field(
			self::POST_TYPE,
			'cortext_defines_trait',
			array(
				'get_callback' => static function ( array $record ): bool {
					return TraitTaxonomy::is_trait_id( (int) $record['id'] );
				},
				'schema'       => array(
					'type'     => 'boolean',
					'context'  => array( 'view', 'edit' ),
					'readonly' => true,
				),
			)
		);
		// The collection a row lives in, for showing where it is. A row also
		// carries every collection its own is a kind of, so its first
		// `crtxt_trait` term can be one of those; this is the most specific.
		// Not `cortext_collection`, which a write reads as "make this a
		// collection".
		register_rest_field(
			self::POST_TYPE,
			'cortext_row_collection',
			array(
				'get_callback' => static function ( array $record ): int {
					$post = get_post( (int) $record['id'] );
					return $post instanceof WP_Post
						? (int) ( ( new Documents() )->find_trait_for_document( $post )?->ID ?? 0 )
						: 0;
				},
				'schema'       => array(
					'description' => __( 'The most specific collection the row belongs to, or 0.', 'cortext' ),
					'type'        => 'integer',
					'context'     => array( 'view', 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			self::POST_TYPE,
			'cortext_linked_color',
			array(
				'get_callback' => static function ( array $record ): ?int {
					return self::linked_color( (int) $record['id'] );
				},
				'schema'       => array(
					'type'     => array( 'integer', 'null' ),
					'context'  => array( 'view', 'edit' ),
					'readonly' => true,
				),
			)
		);
		register_rest_field(
			self::POST_TYPE,
			'cortext_sub_items',
			array(
				'get_callback' => static function ( array $record ): ?array {
					return SubItems::settings( (int) $record['id'] );
				},
				'schema'       => array(
					'description' => __( 'Whether the collection\'s sub-items are on, and the keys of its Parent and Sub-items properties. Null when it has none.', 'cortext' ),
					'type'        => array( 'object', 'null' ),
					'properties'  => array(
						'enabled'        => array( 'type' => 'boolean' ),
						'parent_field'   => array( 'type' => 'string' ),
						'children_field' => array( 'type' => 'string' ),
					),
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			self::POST_TYPE,
			'cortext_public_places',
			array(
				'get_callback' => static function ( array $record ): ?array {
					$post = get_post( (int) $record['id'] );
					return $post instanceof WP_Post ? PublicPlaces::for_document( $post ) : null;
				},
				'schema'       => array(
					'description' => __( 'The collections the document is in and the ones its content shows, with whether each is public. A collection without a page of its own also lists the documents where visitors see it.', 'cortext' ),
					'type'        => array( 'object', 'null' ),
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			self::POST_TYPE,
			'cortext_has_tree_children',
			array(
				'get_callback' => array( $this, 'has_tree_children_rest_field' ),
				'schema'       => array(
					'type'     => 'boolean',
					'context'  => array( 'edit' ),
					'readonly' => true,
				),
			)
		);
	}

	/**
	 * Returns true when a document has at least one editable child in the sidebar tree.
	 *
	 * @param array<string,mixed> $record REST record data.
	 */
	public function has_tree_children_rest_field( array $record ): bool {
		$parent_id = isset( $record['id'] ) ? (int) $record['id'] : 0;
		if ( $parent_id < 1 ) {
			return false;
		}

		$per_page      = 20;
		$page          = 1;
		$matched_count = 0;
		do {
			$query         = new \WP_Query(
				array(
					'post_type'              => self::POST_TYPE,
					'post_status'            => array( 'draft', 'private', 'publish' ),
					'post_parent'            => $parent_id,
					'posts_per_page'         => $per_page,
					'paged'                  => $page,
					'fields'                 => 'ids',
					'no_found_rows'          => true,
					'perm'                   => 'editable',
					'update_post_meta_cache' => false,
					'update_post_term_cache' => false,
				)
			);
			$matched_count = count( $query->posts );

			foreach ( $query->posts as $child_id ) {
				if ( current_user_can( 'edit_post', (int) $child_id ) ) {
					return true;
				}
			}
			++$page;
		} while ( $matched_count === $per_page );

		return false;
	}

	/**
	 * Returns the `field-<id>` meta keys a document carries in REST `meta`,
	 * plus `place-coords-<id>` and `place-address-<id>` for its places and, for editors,
	 * `person-guests-<id>` for its person properties.
	 * `field-<id>` is registered on every `crtxt_document`, so without this the
	 * response would carry every collection's fields on every document. A row
	 * keeps the writable fields of every collection it shows that
	 * the request may see. Rollups and formulas stay out of `meta` because they
	 * are computed and read-only, exposed in `cortext_hydrated_meta`, which is
	 * also where people who can't edit the row read its relations. Pages and
	 * collections carry no field values.
	 *
	 * @param WP_Post $post    Document.
	 * @param string  $context REST context (`edit` or `view`).
	 * @return string[]
	 */
	public static function rest_field_meta_keys( WP_Post $post, string $context = 'edit' ): array {
		$shown_only = self::sends_only_shown_properties( $post, $context );
		// The public page keeps these behind the password too.
		if ( $shown_only && '' !== $post->post_password ) {
			return array();
		}
		return self::field_meta_keys_for_collections(
			( new Documents() )->find_visible_traits_for_document( $post ),
			$context,
			self::shows_own_values( $post, $context ),
			$shown_only
		);
	}

	/**
	 * Whether a REST read of a document carries only the properties its public
	 * page shows, those its collections don't hide in the row detail. Whoever
	 * can edit the document gets them all.
	 *
	 * @param WP_Post $document Document.
	 * @param string  $context  REST context (`edit` or `view`).
	 */
	public static function sends_only_shown_properties( WP_Post $document, string $context ): bool {
		return 'view' === $context && ! current_user_can( 'edit_post', (int) $document->ID );
	}

	/**
	 * Whether a public view of a document shows its own property values
	 * whatever its collections' status: the document is published, or the
	 * user may read it. Publishing a row publishes its values, even when its
	 * collection stays private.
	 *
	 * @param WP_Post $document Document.
	 * @param string  $context  REST context (`edit` or `view`).
	 */
	public static function shows_own_values( WP_Post $document, string $context ): bool {
		return 'view' === $context
			&& ( PublishedOnPages::has_address( $document ) || current_user_can( 'read_post', (int) $document->ID ) );
	}

	/**
	 * Returns the `field-<id>`, `place-coords-<id>` and `place-address-<id>` meta keys a document
	 * showing the given collections carries in REST `meta`: the settable fields
	 * of each collection the request may access.
	 *
	 * @param WP_Post[] $collections      Collections the document shows.
	 * @param string    $context          REST context (`edit` or `view`).
	 * @param bool      $shows_own_values Whether the document's own values are
	 *                                    readable whatever its collections'
	 *                                    status (see `shows_own_values()`).
	 * @param bool      $shown_only       Whether to leave out relations and the
	 *                                    properties each collection hides in the
	 *                                    row detail.
	 * @return string[]
	 */
	public static function field_meta_keys_for_collections( array $collections, string $context = 'edit', bool $shows_own_values = false, bool $shown_only = false ): array {
		$keys = array();
		foreach ( $collections as $trait_post ) {
			if ( ! $shows_own_values && ! self::can_access_collection_fields( $trait_post, $context ) ) {
				continue;
			}
			$field_ids = $shown_only
				? self::detail_layout_visible_field_ids( (int) $trait_post->ID )
				: self::collection_field_ids( (int) $trait_post->ID );
			foreach ( $field_ids as $field_id ) {
				$field_type = (string) get_post_meta( $field_id, 'type', true );
				// Stored relations include rows visitors can't see.
				if ( FieldTypeRegistry::is_computed( $field_type ) || ( $shown_only && 'relation' === $field_type ) ) {
					continue;
				}
				$keys[ 'field-' . $field_id ] = true;
				if ( PlaceValue::TYPE === $field_type ) {
					$keys += array_fill_keys( PlaceValue::detail_keys( (int) $field_id ), true );
				}
				// Guests can carry emails, so only editors get them raw. Everyone
				// else reads guests by name from the person value.
				if ( 'person' === $field_type && 'edit' === $context ) {
					$keys[ PersonGuests::key( (int) $field_id ) ] = true;
				}
			}
		}
		return array_keys( $keys );
	}

	/**
	 * Whether the current request may expose a collection's row-property values.
	 * Editor responses only expose fields the user can also write; public view
	 * responses may expose fields of a published collection, and a readable
	 * document's own values (`shows_own_values()`). Which collections
	 * a row shows at all comes from `Documents::find_visible_traits_for_document`.
	 *
	 * @param WP_Post $collection Collection document.
	 * @param string  $context    REST context (`edit` or `view`).
	 */
	public static function can_access_collection_fields( WP_Post $collection, string $context = 'edit' ): bool {
		if ( 'view' === $context ) {
			return 'publish' === $collection->post_status
				|| current_user_can( 'read_post', (int) $collection->ID );
		}

		return current_user_can( 'edit_post', (int) $collection->ID );
	}

	/**
	 * Registers the meta keys a `crtxt_document` collection can carry:
	 * `cortext_fields` (schema definition), `cortext_detail_layout`
	 * (row-detail layout settings), `cortext_kind_of` (the collections it is
	 * a kind of, kept out of REST so the link only changes where it is
	 * validated) and `cortext_singular_name` (what one of its documents is
	 * called).
	 */
	public function register_collection_meta(): void {
		register_post_meta(
			self::POST_TYPE,
			'cortext_fields',
			array(
				'type'              => 'string',
				'single'            => false,
				'show_in_rest'      => true,
				'revisions_enabled' => true,
				'sanitize_callback' => 'sanitize_text_field',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			'cortext_detail_layout',
			array(
				'type'              => 'object',
				'single'            => true,
				'show_in_rest'      => array(
					'schema' => array(
						'type'                 => 'object',
						'properties'           => array(
							'fields' => array(
								'type'    => 'array',
								'items'   => array(
									'type'                 => 'object',
									'properties'           => array(
										'field'   => array(
											'type' => 'string',
										),
										'visible' => array(
											'type' => 'boolean',
										),
									),
									'required'             => array( 'field', 'visible' ),
									'additionalProperties' => false,
								),
								'default' => array(),
							),
						),
						'additionalProperties' => false,
					),
				),
				'revisions_enabled' => true,
				'sanitize_callback' => array( self::class, 'sanitize_detail_layout' ),
				'auth_callback'     => static function ( $allowed, $meta_key, $post_id ): bool {
					return current_user_can( 'edit_post', (int) $post_id );
				},
			)
		);

		register_post_meta(
			self::POST_TYPE,
			TraitHierarchy::META_KEY,
			array(
				'type'          => 'integer',
				'single'        => false,
				'show_in_rest'  => false,
				'auth_callback' => static function () {
					return false;
				},
			)
		);

		register_post_meta(
			self::POST_TYPE,
			self::SINGULAR_NAME_META,
			array(
				'type'              => 'string',
				'single'            => true,
				'show_in_rest'      => true,
				'sanitize_callback' => 'sanitize_text_field',
			)
		);

		// Named collection views go through Cortext's collection-views
		// endpoint, not the generic post meta REST path. Keep the stored value
		// private so there is only one write API for this config.
		register_post_meta(
			self::POST_TYPE,
			ViewConfig::META_KEY,
			array(
				'type'          => 'string',
				'single'        => true,
				'show_in_rest'  => false,
				'auth_callback' => static function () {
					return false;
				},
			)
		);
		// -1 until a hue is stored; collection_color() picks one then.
		register_post_meta(
			self::POST_TYPE,
			self::COLLECTION_COLOR_META,
			array(
				'type'         => 'integer',
				'single'       => true,
				'default'      => -1,
				'show_in_rest' => array(
					'schema' => array(
						'type'    => 'integer',
						'minimum' => -1,
						'maximum' => self::COLLECTION_COLORS - 1,
					),
				),
			)
		);
	}

	/**
	 * A collection's color, 0 to 5: the one stored, or, for a collection
	 * from before colors, one its id picks.
	 *
	 * @param int $collection_id Collection document id.
	 */
	public static function collection_color( int $collection_id ): int {
		$stored = get_post_meta( $collection_id, self::COLLECTION_COLOR_META, true );
		return is_numeric( $stored ) && (int) $stored >= 0 && (int) $stored < self::COLLECTION_COLORS
			? (int) $stored
			: $collection_id % self::COLLECTION_COLORS;
	}

	/**
	 * The color a document shows where it's linked from elsewhere, as in a
	 * mention: a collection's own, or a row's collection's, the oldest one's
	 * for a row in several. Collections the viewer can't read don't count, and
	 * a document in no other has none.
	 *
	 * @param int $document_id Document id.
	 */
	public static function linked_color( int $document_id ): ?int {
		if ( TraitTaxonomy::is_trait_id( $document_id ) ) {
			return self::collection_color( $document_id );
		}
		$terms = get_the_terms( $document_id, TraitTaxonomy::TAXONOMY );
		if ( ! is_array( $terms ) ) {
			return null;
		}
		$collections = array_filter(
			array_map( static fn( \WP_Term $term ): int => TraitTaxonomy::trait_id_from_slug( $term->slug ), $terms )
		);
		sort( $collections );
		foreach ( $collections as $collection_id ) {
			if ( 'publish' === get_post_status( $collection_id ) || current_user_can( 'read_post', $collection_id ) ) {
				return self::collection_color( $collection_id );
			}
		}
		return null;
	}

	/**
	 * Gives a new collection the next color in order, unless it has one.
	 *
	 * @param int $collection_id Collection document id.
	 */
	public static function assign_collection_color( int $collection_id ): void {
		$stored = get_post_meta( $collection_id, self::COLLECTION_COLOR_META, true );
		if ( '' !== $stored && (int) $stored >= 0 ) {
			return;
		}
		$next = (int) get_option( self::NEXT_COLLECTION_COLOR_OPTION, 0 );
		update_post_meta( $collection_id, self::COLLECTION_COLOR_META, $next % self::COLLECTION_COLORS );
		update_option( self::NEXT_COLLECTION_COLOR_OPTION, ( $next + 1 ) % self::COLLECTION_COLORS, false );
	}

	/**
	 * Cleans up the saved row-detail layout for a collection document.
	 *
	 * @param mixed $value Incoming REST/meta value.
	 * @return array{fields: array<int, array{field: string, visible: bool}>}
	 */
	public static function sanitize_detail_layout( $value ): array {
		if ( is_object( $value ) ) {
			$value = (array) $value;
		}
		if ( ! is_array( $value ) ) {
			return array( 'fields' => array() );
		}
		$raw_fields = isset( $value['fields'] ) && is_array( $value['fields'] )
			? $value['fields']
			: array();
		$seen       = array();
		$fields     = array();
		foreach ( $raw_fields as $entry ) {
			if ( is_object( $entry ) ) {
				$entry = (array) $entry;
			}
			if ( ! is_array( $entry ) || ! isset( $entry['field'] ) ) {
				continue;
			}
			$field = sanitize_text_field( (string) $entry['field'] );
			if ( '' === $field || isset( $seen[ $field ] ) || ! self::is_detail_layout_field_id( $field ) ) {
				continue;
			}
			$fields[]       = array(
				'field'   => $field,
				'visible' => isset( $entry['visible'] ) ? rest_sanitize_boolean( $entry['visible'] ) : true,
			);
			$seen[ $field ] = true;
		}
		return array( 'fields' => $fields );
	}

	private static function is_detail_layout_field_id( string $field ): bool {
		return 1 === preg_match( '/^field-[1-9][0-9]*$/', $field );
	}

	/**
	 * Seeds a collection document's canvas with the locked `cortext/data-view`
	 * block when it does not yet carry its owner block. Idempotent: a document
	 * that already holds the block, or that is not a `crtxt_document`, is left
	 * untouched. An empty collection (no custom fields) still gets its block.
	 *
	 * @param int $document_id Collection document id.
	 */
	public static function seed_data_view_block( int $document_id ): void {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || self::POST_TYPE !== $post->post_type ) {
			return;
		}
		if ( self::has_owner_data_view_block( (string) $post->post_content, $document_id ) ) {
			return;
		}
		wp_update_post(
			array(
				'ID'           => $document_id,
				'post_content' => wp_slash( $post->post_content . self::build_data_view_block_markup( $document_id ) ),
			)
		);
	}

	/**
	 * Whether `$post_content` already carries a `cortext/data-view` block
	 * pointing at `$document_id`. A foreign data-view does not count, so the
	 * self-referencing owner block gets seeded as expected.
	 *
	 * @param string $post_content Stored post content.
	 * @param int    $document_id  Collection document id to match against.
	 */
	public static function has_owner_data_view_block( string $post_content, int $document_id ): bool {
		if ( '' === $post_content || ! str_contains( $post_content, '<!-- wp:cortext/data-view' ) ) {
			return false;
		}
		foreach ( parse_blocks( $post_content ) as $block ) {
			if ( 'cortext/data-view' !== ( $block['blockName'] ?? '' ) ) {
				continue;
			}
			$attr_id = isset( $block['attrs']['collectionId'] )
				? (int) $block['attrs']['collectionId']
				: 0;
			if ( $attr_id === $document_id ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Serialized markup for the locked data-view block used as a collection
	 * document's body.
	 *
	 * @param int $document_id Collection document id the block points at.
	 */
	public static function build_data_view_block_markup( int $document_id ): string {
		return serialize_blocks(
			array(
				array(
					'blockName'    => 'cortext/data-view',
					'attrs'        => array(
						'collectionId' => $document_id,
						'align'        => 'full',
						'lock'         => array(
							'move'   => true,
							'remove' => true,
						),
					),
					'innerBlocks'  => array(),
					'innerHTML'    => '',
					'innerContent' => array(),
				),
			)
		);
	}

	/**
	 * Strips root-level `cortext/data-view` blocks whose `collectionId` does
	 * not match the document being saved. A collection's body is owned by its
	 * self-referencing data-view; a foreign one at the root can only arrive
	 * via stale block-editor state during a document switch.
	 *
	 * Skips pages and rows (no schema): those legitimately embed data-views
	 * pointing at any collection. Skips creates (no `ID` yet) because the
	 * self-reference cannot be evaluated until the post id exists.
	 *
	 * @param array<string,mixed> $data    Slashed post data about to be inserted.
	 * @param array<string,mixed> $postarr Original input passed to wp_insert_post.
	 * @return array<string,mixed>
	 */
	public function strip_foreign_root_data_views( array $data, array $postarr ): array {
		if ( self::POST_TYPE !== (string) ( $data['post_type'] ?? '' ) ) {
			return $data;
		}
		$post_id = (int) ( $postarr['ID'] ?? 0 );
		if ( $post_id < 1 || ! self::is_collection( $post_id ) ) {
			return $data;
		}

		$content = (string) ( $data['post_content'] ?? '' );
		if ( '' === $content || ! str_contains( $content, '<!-- wp:cortext/data-view' ) ) {
			return $data;
		}

		$blocks   = parse_blocks( wp_unslash( $content ) );
		$filtered = self::drop_foreign_root_data_views( $blocks, $post_id );
		if ( count( $filtered ) === count( $blocks ) ) {
			return $data;
		}

		$data['post_content'] = wp_slash( serialize_blocks( $filtered ) );
		return $data;
	}

	/**
	 * Drops root-level `cortext/data-view` blocks whose `collectionId` differs
	 * from `$post_id`. Public so tests can exercise the rule directly.
	 *
	 * @param array<int,array<string,mixed>> $blocks  Parsed root-level blocks.
	 * @param int                            $post_id Collection document id.
	 * @return array<int,array<string,mixed>>
	 */
	public static function drop_foreign_root_data_views( array $blocks, int $post_id ): array {
		$filtered = array();
		foreach ( $blocks as $block ) {
			if ( 'cortext/data-view' === ( $block['blockName'] ?? null ) ) {
				$collection_id = (int) ( $block['attrs']['collectionId'] ?? 0 );
				if ( $collection_id !== $post_id ) {
					continue;
				}
			}
			$filtered[] = $block;
		}
		return $filtered;
	}

	/**
	 * Returns true when the document is a collection.
	 *
	 * A document is a collection when it defines a trait, that is when its
	 * mirror term (slug = document id) exists. Identity lives in the term, not
	 * in a meta marker, so a collection with no custom fields still reads as a
	 * collection. The lookup reads the memoized set of collection ids, so a
	 * loop over many documents costs one term query.
	 *
	 * @param int $document_id Document post id.
	 */
	public static function is_collection( int $document_id ): bool {
		return TraitTaxonomy::is_trait_id( $document_id );
	}

	/**
	 * Convenience: post is a collection document. Combines the post type
	 * and meta check.
	 *
	 * @param \WP_Post $post Post to check.
	 */
	public static function is_collection_post( \WP_Post $post ): bool {
		return self::POST_TYPE === $post->post_type
			&& self::is_collection( (int) $post->ID );
	}

	/**
	 * Returns why a document can't become a collection, or null when it can.
	 * Only a page in the tree with no traits can: a collection has no traits
	 * of its own, and a document outside the tree would have no place in the
	 * sidebar.
	 *
	 * @param int $document_id Document post id.
	 */
	public static function collection_conversion_error( int $document_id ): ?WP_Error {
		if (
			self::is_collection( $document_id )
			|| (
				DocumentPlacement::is_in_tree( $document_id )
				&& array() === ( new Documents() )->membership_ids( $document_id )
			)
		) {
			return null;
		}

		return new WP_Error(
			'cortext_collection_unsupported',
			__( 'Couldn\'t make this a collection: only a page in the sidebar with no traits can become one.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Returns the collection's fields in row-detail order, without the hidden
	 * ones. Matches `normalizeDetailLayout()` in the editor: layout entries for
	 * fields the collection no longer has are dropped, and fields the layout
	 * doesn't list yet are appended as visible.
	 *
	 * @param int $collection_id Collection document id.
	 * @return int[]
	 */
	public static function detail_layout_visible_field_ids( int $collection_id ): array {
		$field_ids = self::collection_field_ids( $collection_id );
		$known     = array_flip( $field_ids );
		$layout    = self::sanitize_detail_layout( get_post_meta( $collection_id, 'cortext_detail_layout', true ) );
		$seen      = array();
		$visible   = array();
		foreach ( $layout['fields'] as $entry ) {
			$field_id = (int) substr( $entry['field'], strlen( 'field-' ) );
			if ( ! isset( $known[ $field_id ] ) ) {
				continue;
			}
			$seen[ $field_id ] = true;
			if ( $entry['visible'] ) {
				$visible[] = $field_id;
			}
		}
		foreach ( $field_ids as $field_id ) {
			if ( ! isset( $seen[ $field_id ] ) ) {
				$visible[] = $field_id;
			}
		}
		return $visible;
	}

	/**
	 * Returns the field ids (`crtxt_field` post ids) that make up a
	 * collection's schema. Empty array for non-collection documents.
	 *
	 * @param int $document_id Document post id.
	 * @return int[]
	 */
	public static function collection_field_ids( int $document_id ): array {
		$values = get_post_meta( $document_id, 'cortext_fields', false );
		if ( ! is_array( $values ) ) {
			return array();
		}
		return array_values(
			array_filter(
				array_map( 'intval', $values ),
				static fn( int $id ): bool => $id > 0
			)
		);
	}

	/**
	 * Returns every non-deleted field from every trait applied to a row.
	 *
	 * @param int $post_id Document ID.
	 * @return array<int,int> Map of field ID to collection ID.
	 */
	public static function trait_field_contexts( int $post_id ): array {
		$terms = wp_get_object_terms(
			$post_id,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'all' )
		);
		if ( ! is_array( $terms ) ) {
			return array();
		}

		$contexts = array();
		foreach ( $terms as $term ) {
			$collection_id = TraitTaxonomy::trait_id_from_slug( (string) $term->slug );
			$collection    = get_post( $collection_id );
			if (
				$collection_id < 1
				|| ! $collection instanceof WP_Post
				|| self::POST_TYPE !== $collection->post_type
				|| ! self::is_collection( $collection_id )
			) {
				continue;
			}

			foreach ( self::collection_field_ids( $collection_id ) as $field_id ) {
				$field = get_post( $field_id );
				if ( $field instanceof WP_Post && Field::POST_TYPE === $field->post_type ) {
					$contexts[ $field_id ] ??= $collection_id;
				}
			}
		}

		return $contexts;
	}

	/**
	 * Returns the collections a row created in the given one shows: that
	 * collection, unless it is in the trash, and the live ones it is a kind
	 * of, which the row joins too.
	 *
	 * @param int $collection_id Collection the row is created in.
	 * @return WP_Post[]
	 */
	public static function collections_for_new_row( int $collection_id ): array {
		$collection = get_post( $collection_id );
		if (
			! $collection instanceof WP_Post
			|| Documents::STATUS_TRASH === $collection->post_status
			|| ! self::is_collection_post( $collection )
		) {
			return array();
		}

		$collections = array( $collection );
		foreach ( TraitHierarchy::ancestors( $collection_id ) as $ancestor_id ) {
			$ancestor = get_post( $ancestor_id );
			if ( $ancestor instanceof WP_Post && Documents::is_live_status( $ancestor->post_status ) ) {
				$collections[] = $ancestor;
			}
		}
		return $collections;
	}

	/**
	 * Rejects REST writes that put a document under a page the user can't
	 * edit. Core doesn't check the parent; collection membership is checked
	 * by `validate_membership_update()`.
	 *
	 * @param \stdClass|WP_Error $prepared_post Post prepared for insert.
	 * @return \stdClass|WP_Error
	 */
	public function guard_placement( $prepared_post ) {
		if ( $prepared_post instanceof WP_Error ) {
			return $prepared_post;
		}

		$parent_id = (int) ( $prepared_post->post_parent ?? 0 );
		$current   = isset( $prepared_post->ID ) ? get_post( (int) $prepared_post->ID ) : null;
		if ( ! self::can_place_under( $parent_id, $current ) ) {
			return new WP_Error(
				'cortext_parent_forbidden',
				__( 'Sorry, you are not allowed to add documents inside this one.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		return $prepared_post;
	}

	/**
	 * The same rule for wp-admin's own screens, such as Quick Edit, which can't
	 * show the error: the document stays where it was.
	 *
	 * @param int   $parent_id Requested parent.
	 * @param int   $post_id   Document being saved, or 0 when creating.
	 * @param array $postarr   Post data about to be saved.
	 */
	public function guard_admin_placement( $parent_id, $post_id, $postarr ): int {
		$parent_id = (int) $parent_id;
		if ( ! is_admin() || self::POST_TYPE !== ( $postarr['post_type'] ?? '' ) ) {
			return $parent_id;
		}
		$current = $post_id > 0 ? get_post( (int) $post_id ) : null;
		return self::can_place_under( $parent_id, $current ) ? $parent_id : (int) $current?->post_parent;
	}

	/**
	 * Whether the current user can save a document under a parent: they can
	 * edit the parent, or the document is already there.
	 *
	 * @param int          $parent_id Requested parent, or 0 for none.
	 * @param WP_Post|null $current   Document as stored, or null when creating.
	 */
	private static function can_place_under( int $parent_id, ?WP_Post $current ): bool {
		return $parent_id < 1
			|| ( null !== $current && (int) $current->post_parent === $parent_id )
			|| current_user_can( 'edit_post', $parent_id );
	}

	/**
	 * Reads `cortext_trait` from the REST request body. Used by both the
	 * REST insert hook (to assign the term after a create) and the schema
	 * description so the param is discoverable.
	 *
	 * @param \WP_Post         $post     Inserted document.
	 * @param \WP_REST_Request $request  REST request.
	 * @param bool             $creating Whether this is a create or update.
	 */
	public function assign_trait_from_request( \WP_Post $post, \WP_REST_Request $request, bool $creating ): void {
		// `cortext_collection` designates this document a collection: create its
		// mirror term even with zero custom fields (a brand-new collection only
		// has the implicit title). The term is the collection's identity.
		if ( $request->get_param( 'cortext_collection' ) ) {
			( new TraitTaxonomy() )->ensure_mirror_term( (int) $post->ID );
		}

		// `cortext_trait` is the legacy create-only shortcut. Membership changes
		// on existing documents must go through `/documents/<id>/traits`, which
		// validates every collection and reconciles relations and the value index.
		if ( ! $creating ) {
			return;
		}

		$trait_id = (int) $request->get_param( 'cortext_trait' );
		if ( $trait_id < 1 ) {
			return;
		}
		$set = ( new Documents() )->set_memberships( (int) $post->ID, array( $trait_id ) );
		if ( ! $set instanceof WP_Error ) {
			DocumentPlacement::place_outside_tree( (int) $post->ID );
			FieldDefaults::apply_to_document( (int) $post->ID, $set, array_keys( (array) $request->get_param( 'meta' ) ) );
		}
	}

	/**
	 * Prevents core document REST writes from bypassing the membership endpoint.
	 *
	 * `cortext_trait` remains available while creating a row for backwards
	 * compatibility. On updates, and for direct writes to core's `crtxt_trait`
	 * taxonomy field on either create or update, callers must use the traits
	 * endpoint so capability checks and derived-state reconciliation run.
	 *
	 * @param \stdClass|WP_Error $prepared_post Prepared post (or earlier error).
	 * @param WP_REST_Request    $request       REST request.
	 * @return \stdClass|WP_Error
	 */
	public function validate_membership_update( $prepared_post, WP_REST_Request $request ) {
		if ( $prepared_post instanceof WP_Error ) {
			return $prepared_post;
		}

		$post_id = (int) ( $prepared_post->ID ?? $request->get_param( 'id' ) );
		if ( $request->has_param( TraitTaxonomy::TAXONOMY ) ) {
			return new WP_Error(
				'cortext_membership_endpoint_required',
				__( 'Update collection memberships through the document traits endpoint.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		// `cortext_collection` and a non-empty `cortext_fields` both make the
		// document a collection.
		$meta = $request->get_param( 'meta' );
		if (
			$post_id > 0
			&& (
				$request->get_param( 'cortext_collection' )
				|| ( is_array( $meta ) && ! empty( $meta['cortext_fields'] ) )
			)
		) {
			$conversion_error = self::collection_conversion_error( $post_id );
			if ( $conversion_error instanceof WP_Error ) {
				return $conversion_error;
			}
		}

		if ( ! $request->has_param( 'cortext_trait' ) ) {
			return $prepared_post;
		}

		if ( $post_id > 0 ) {
			return new WP_Error(
				'cortext_membership_endpoint_required',
				__( 'Update collection memberships through the document traits endpoint.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		if ( $request->get_param( 'cortext_collection' ) ) {
			return new WP_Error(
				'cortext_membership_unsupported',
				__( 'A collection cannot also be created as a row.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$collection_id = (int) $request->get_param( 'cortext_trait' );
		$collection    = get_post( $collection_id );
		if (
			$collection_id < 1
			|| ! $collection instanceof WP_Post
			|| ! Documents::is_live_status( $collection->post_status )
			|| ! self::is_collection_post( $collection )
			|| TraitTaxonomy::term_id_for_trait( $collection_id ) < 1
		) {
			return new WP_Error(
				'cortext_trait_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! self::can_add_rows( $collection_id ) ) {
			return new WP_Error(
				'cortext_membership_collection_forbidden',
				__( 'You are not allowed to add documents to this collection.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		return $prepared_post;
	}

	/**
	 * Whether the current user can add documents to a collection. A row also
	 * joins every collection this one is a kind of, so all of them count.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function can_add_rows( int $collection_id ): bool {
		foreach ( TraitHierarchy::closure( array( $collection_id ) ) as $joined_id ) {
			if ( ! current_user_can( 'edit_post', $joined_id ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Registers `field-<id>` post meta on `crtxt_document` for every defined
	 * field so REST writes through `/wp/v2/crtxt_documents/{id}` accept it.
	 * One pass against the single document type, regardless of which
	 * collections own which fields.
	 */
	public function register_field_meta(): void {
		$field_ids = get_posts(
			array(
				'post_type'      => Field::POST_TYPE,
				'post_status'    => array( 'draft', 'private', 'publish' ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				'orderby'        => 'ID',
				'order'          => 'ASC',
			)
		);
		// Prime every field's meta in one query so the per-field reads below are
		// cache hits. This runs on `init` for every request, so without priming
		// it costs one query per field and the per-request cost grows with the
		// workspace.
		update_meta_cache( 'post', $field_ids );
		foreach ( $field_ids as $field_id ) {
			self::register_meta_of_field( (int) $field_id );
		}
	}

	/**
	 * Registers a field's `field-<id>` post meta, and what else its type
	 * keeps with each value.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function register_meta_of_field( int $field_id ): void {
		$type     = (string) get_post_meta( $field_id, 'type', true );
		$wp_meta  = FieldTypeRegistry::exists( $type )
			? FieldTypeRegistry::wp_meta_type_for_field( $field_id, $type )
			: 'string';
		$is_multi = in_array( $type, array( 'multiselect', 'relation', 'files', 'person' ), true );
		// Relation values are row IDs. Storing them as numeric strings in
		// postmeta is fine (WP normalises scalars to strings on write),
		// but the REST schema should declare integer so the API accepts
		// numeric arrays directly without coercion gymnastics in the
		// client.
		if ( 'relation' === $type ) {
			$wp_meta = 'integer';
		}
		$config = array(
			'type'              => $wp_meta,
			'single'            => ! $is_multi,
			'show_in_rest'      => 'formula' !== $type,
			'revisions_enabled' => true,
			'auth_callback'     => '__return_true',
		);
		if ( 'date' === $type || 'datetime' === $type ) {
			$config['sanitize_callback'] = static fn( $value ) => DateValue::normalize( $value, $type );
		} elseif ( 'string' === $wp_meta ) {
			$config['sanitize_callback'] = array( TextValue::class, 'normalize' );
		}
		if ( 'number' === $type ) {
			$config['show_in_rest'] = array( 'prepare_callback' => array( self::class, 'prepare_number_for_rest' ) );
		}
		register_post_meta( self::POST_TYPE, 'field-' . $field_id, $config );
		if ( 'person' === $type ) {
			register_post_meta(
				self::POST_TYPE,
				PersonGuests::key( $field_id ),
				array(
					'type'              => 'string',
					'single'            => true,
					'show_in_rest'      => true,
					'revisions_enabled' => true,
					'auth_callback'     => '__return_true',
					'sanitize_callback' => array( PersonGuests::class, 'normalize' ),
				)
			);
		}
		foreach ( PlaceValue::TYPE === $type ? PlaceValue::detail_keys( $field_id ) : array() as $key ) {
			register_post_meta(
				self::POST_TYPE,
				$key,
				array(
					'type'              => 'string',
					'single'            => true,
					'show_in_rest'      => true,
					'revisions_enabled' => true,
					'auth_callback'     => '__return_true',
					'sanitize_callback' => array( PlaceValue::class, 'normalize' ),
				)
			);
		}
	}

	/**
	 * A number as REST gives it: null when the document has none. WordPress
	 * would give 0, which looks like a real value, and saving the document's
	 * icon or cover sends it back and stores it.
	 *
	 * @param mixed           $value   Stored value, always a string, or WordPress's
	 *                                 own 0 when nothing is stored.
	 * @param WP_REST_Request $request REST request.
	 * @param array           $args    REST options of the meta key.
	 * @return mixed
	 */
	public static function prepare_number_for_rest( $value, $request, $args ) {
		return is_string( $value ) && '' !== $value
			? \WP_REST_Meta_Fields::prepare_value( $value, $request, $args )
			: null;
	}

	/**
	 * Property values are saved through Cortext, which checks each one, so
	 * WordPress's custom fields leave them alone. REST writes still work: each
	 * key is registered with its own `auth_callback`.
	 *
	 * @param bool   $is_protected Whether the key is protected.
	 * @param string $meta_key     Meta key.
	 * @param string $meta_type    Type of object the meta belongs to.
	 */
	public function protect_property_values( $is_protected, $meta_key, $meta_type ): bool {
		if ( $is_protected || 'post' !== $meta_type ) {
			return (bool) $is_protected;
		}
		$field_id = self::field_id_for_meta_key( (string) $meta_key );
		return $field_id > 0 && Field::POST_TYPE === get_post_type( $field_id );
	}

	/**
	 * Field ID a property's meta key belongs to, or 0 for any other key.
	 *
	 * @param string $key Meta key.
	 */
	private static function field_id_for_meta_key( string $key ): int {
		if ( str_starts_with( $key, 'field-' ) ) {
			return (int) substr( $key, 6 );
		}
		$field_id = PlaceValue::field_id_for_key( $key );
		return $field_id > 0 ? $field_id : PersonGuests::field_id_for_key( $key );
	}

	/**
	 * Field ID => meta key for every property key in a `meta` payload: each
	 * `field-<id>` value, each place's `place-coords-<id>` and `place-address-<id>` and each person
	 * property's `person-guests-<id>`.
	 *
	 * @param array<string,mixed> $meta Meta payload from the REST request.
	 * @return array<int,string>
	 */
	private static function field_keys_in_meta( array $meta ): array {
		$field_keys = array();
		foreach ( $meta as $key => $_ ) {
			$field_id = is_string( $key ) ? self::field_id_for_meta_key( $key ) : 0;
			if ( $field_id > 0 ) {
				$field_keys[ $field_id ] = $key;
			}
		}
		return $field_keys;
	}

	/**
	 * Returns a `WP_Error` when `$meta` carries property keys (`field-<id>`,
	 * `place-coords-<id>`, `place-address-<id>`, `person-guests-<id>`) for fields that do not
	 * belong to a collection the document shows, otherwise null. Documents
	 * without traits reject any field meta; the others only accept meta for
	 * fields attached to one of the collections they show.
	 *
	 * @param int                 $post_id Document id being updated.
	 * @param array<string,mixed> $meta    Meta payload from the REST request.
	 */
	private function reject_foreign_field_meta( int $post_id, array $meta ): ?WP_Error {
		$field_keys = self::field_keys_in_meta( $meta );
		if ( count( $field_keys ) === 0 ) {
			return null;
		}

		$post = get_post( $post_id );
		if ( ! $post instanceof WP_Post || self::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_field_not_in_collection',
				__( 'Field meta is only accepted on document rows.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$trait_posts = ( new Documents() )->find_visible_traits_for_document( $post );

		return $this->reject_field_meta_for_collections( $trait_posts, $meta );
	}

	/**
	 * Properties the current user can set on a row that shows these
	 * collections: those of at least one collection they can edit.
	 *
	 * @param WP_Post[] $collections Collections the row shows.
	 * @return array<int,true> Property IDs.
	 */
	public static function editable_field_ids( array $collections ): array {
		$editable = array();
		foreach ( $collections as $collection ) {
			if ( ! current_user_can( 'edit_post', (int) $collection->ID ) ) {
				continue;
			}
			foreach ( self::collection_field_ids( (int) $collection->ID ) as $field_id ) {
				$editable[ (int) $field_id ] = true;
			}
		}
		return $editable;
	}

	/**
	 * Rejects field writes outside the supplied schemas or inside a collection
	 * the current user cannot edit. Shared field definitions remain writable
	 * when at least one collection the row shows that carries them is editable.
	 *
	 * @param WP_Post[]           $collections Collections the row shows.
	 * @param array<string,mixed> $meta        Meta payload from the REST request.
	 */
	private function reject_field_meta_for_collections( array $collections, array $meta ): ?WP_Error {
		$field_keys = self::field_keys_in_meta( $meta );
		if ( count( $field_keys ) === 0 ) {
			return null;
		}

		$owned = array();
		foreach ( $collections as $collection ) {
			foreach ( self::collection_field_ids( (int) $collection->ID ) as $field_id ) {
				$owned[ (int) $field_id ] = true;
			}
		}
		$editable = self::editable_field_ids( $collections );

		foreach ( $field_keys as $field_id => $key ) {
			if ( isset( $editable[ $field_id ] ) ) {
				continue;
			}

			if ( isset( $owned[ $field_id ] ) ) {
				return new WP_Error(
					'cortext_field_collection_forbidden',
					__( 'You are not allowed to edit properties from this collection.', 'cortext' ),
					array(
						'status' => rest_authorization_required_code(),
						'key'    => $key,
					)
				);
			}

			if ( ! isset( $owned[ $field_id ] ) ) {
				return new WP_Error(
					'cortext_field_not_in_collection',
					/* translators: %s: meta key being rejected. */
					sprintf( __( 'Field meta "%s" does not belong to any of this row\'s collections.', 'cortext' ), $key ),
					array(
						'status' => 400,
						'key'    => $key,
					)
				);
			}
		}

		return null;
	}

	/**
	 * Normalizes every files and person value in a `meta` payload to an
	 * ordered list of unique IDs. Files must be attachments the current user
	 * can read. People must be workspace members who can read the row; people
	 * already on the row stay even if they no longer qualify.
	 *
	 * @param array<string,mixed> $meta   Meta payload from the REST request.
	 * @param int                 $row_id Row being saved, or 0 when creating.
	 * @return array<string,array{type:string,ids:int[]}>|WP_Error Meta key => type and IDs.
	 */
	private function prepare_id_values( array $meta, int $row_id ) {
		$prepared = array();
		foreach ( $meta as $key => $value ) {
			if ( ! is_string( $key ) || ! str_starts_with( $key, 'field-' ) ) {
				continue;
			}
			$field_id = (int) substr( $key, 6 );
			$type     = $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';
			if ( 'files' !== $type && 'person' !== $type ) {
				continue;
			}

			$current = $row_id > 0 ? array_map( 'intval', get_post_meta( $row_id, $key, false ) ) : array();
			$ids     = array();
			foreach ( is_array( $value ) ? $value : array( $value ) as $entry ) {
				if ( null === $entry || '' === $entry ) {
					continue;
				}
				$id    = is_numeric( $entry ) ? (int) $entry : 0;
				$error = self::file_or_person_error( $key, $type, $id, $row_id, $current );
				if ( $error instanceof WP_Error ) {
					return $error;
				}
				$ids[ $id ] = $id;
			}

			$prepared[ $key ] = array(
				'type' => $type,
				'ids'  => array_values( $ids ),
			);
		}
		return $prepared;
	}

	/**
	 * Says why a file or person can't be added to a property, or null when it
	 * can.
	 *
	 * @param string $key     Meta key of the property.
	 * @param string $type    Property type, `files` or `person`.
	 * @param int    $id      Attachment or user being added.
	 * @param int    $row_id  Row being saved, or 0 for a new one or a template.
	 * @param int[]  $current People already there.
	 */
	public static function file_or_person_error( string $key, string $type, int $id, int $row_id = 0, array $current = array() ): ?WP_Error {
		if ( 'files' === $type ? self::is_readable_attachment( $id ) : self::can_add_person( $id, $row_id, $current ) ) {
			return null;
		}
		return new WP_Error(
			'files' === $type ? 'cortext_invalid_attachment' : 'cortext_invalid_person',
			'files' === $type
				/* translators: %s: meta key being rejected. */
				? sprintf( __( 'Field meta "%s" only accepts media library attachments.', 'cortext' ), $key )
				/* translators: %s: meta key being rejected. */
				: sprintf( __( 'Field meta "%s" only accepts people who can open this document.', 'cortext' ), $key ),
			array(
				'status' => 400,
				'key'    => $key,
			)
		);
	}

	/**
	 * Rejects a save that puts more than one person, counting guests, on a
	 * field limited to one. People the row had before the limit stay:
	 * removing some of them is fine, adding someone isn't.
	 *
	 * @param array<string,mixed>                        $meta      Meta payload from the REST request.
	 * @param int                                        $row_id    Row being saved, or 0 when creating.
	 * @param array<string,array{type:string,ids:int[]}> $id_values Validated `field-<id>` values.
	 */
	private static function reject_too_many_people( array $meta, int $row_id, array $id_values ): ?WP_Error {
		$field_ids = array();
		foreach ( $id_values as $key => $prepared ) {
			if ( 'person' === $prepared['type'] ) {
				$field_ids[] = (int) substr( $key, 6 );
			}
		}
		foreach ( array_keys( $meta ) as $key ) {
			$field_id = is_string( $key ) ? PersonGuests::field_id_for_key( $key ) : 0;
			if ( $field_id > 0 ) {
				$field_ids[] = $field_id;
			}
		}

		foreach ( array_unique( $field_ids ) as $field_id ) {
			if ( ! Field::person_is_single( $field_id ) ) {
				continue;
			}
			$ids_key        = 'field-' . $field_id;
			$guests_key     = PersonGuests::key( $field_id );
			$current_ids    = $row_id > 0 ? array_map( 'intval', get_post_meta( $row_id, $ids_key, false ) ) : array();
			$current_guests = $row_id > 0 ? PersonGuests::read( $row_id, $field_id ) : array();
			$ids            = $id_values[ $ids_key ]['ids'] ?? $current_ids;
			$guests         = array_key_exists( $guests_key, $meta ) ? PersonGuests::parse( $meta[ $guests_key ] ) : $current_guests;
			if ( count( $ids ) + count( $guests ) < 2 ) {
				continue;
			}
			$added_guests = array_diff(
				array_map( 'wp_json_encode', $guests ),
				array_map( 'wp_json_encode', $current_guests )
			);
			if ( array() !== array_diff( $ids, $current_ids ) || array() !== $added_guests ) {
				return new WP_Error(
					'cortext_too_many_people',
					/* translators: %s: meta key being rejected. */
					sprintf( __( 'Field meta "%s" takes one person.', 'cortext' ), $ids_key ),
					array(
						'status' => 400,
						'key'    => $ids_key,
					)
				);
			}
		}
		return null;
	}

	public static function is_readable_attachment( int $id ): bool {
		return $id > 0
			&& 'attachment' === get_post_type( $id )
			&& current_user_can( 'read_post', $id );
	}

	/**
	 * Whether a person can be put on a row: a workspace member who can read
	 * it, or someone already there.
	 *
	 * @param int   $user_id User being added.
	 * @param int   $row_id  Row being saved, or 0 when creating.
	 * @param int[] $current People already on the row.
	 */
	private static function can_add_person( int $user_id, int $row_id, array $current ): bool {
		if ( in_array( $user_id, $current, true ) ) {
			return true;
		}
		$user = $user_id > 0 ? get_userdata( $user_id ) : false;
		return $user instanceof \WP_User && People::can_open( $user, $row_id );
	}

	/**
	 * Turns the guests of a person field whose email belongs to a member who
	 * can open the row into that member, after the users already there.
	 *
	 * @param int             $row_id      Row post ID.
	 * @param int             $field_id    Person field post ID.
	 * @param string          $post_status Row status, for the value index.
	 * @param FieldValueIndex $index       Value index to keep in step.
	 */
	private static function promote_guests( int $row_id, int $field_id, string $post_status, FieldValueIndex $index ): void {
		$guests = PersonGuests::read( $row_id, $field_id );
		if ( array() === $guests ) {
			return;
		}
		$matched = PersonGuests::match_users( $guests, $row_id );
		if ( array() === $matched['users'] ) {
			return;
		}

		$key = 'field-' . $field_id;
		$ids = array_map( 'intval', get_post_meta( $row_id, $key, false ) );
		( new FieldValueStore( $index ) )->write_value( $row_id, $field_id, 'person', array_merge( $ids, $matched['users'] ), null, $post_status );
		if ( array() === $matched['guests'] ) {
			delete_post_meta( $row_id, PersonGuests::key( $field_id ) );
		} else {
			update_post_meta( $row_id, PersonGuests::key( $field_id ), wp_slash( PersonGuests::normalize( $matched['guests'] ) ) );
		}
	}

	/**
	 * Validates a `meta` payload arriving via core REST before WP writes any
	 * of it. For each `field-<id>` that is a relation field, this stashes the
	 * prepared update (validation result + current values) so the after-insert
	 * hook can sync reverse pointers without re-doing the work.
	 *
	 * Returns the original `$prepared_post` on success, or a `WP_Error` to
	 * abort the request when a relation value is invalid.
	 *
	 * @param \stdClass|WP_Error $prepared_post Prepared post (or earlier error).
	 * @param WP_REST_Request    $request       REST request.
	 * @return \stdClass|WP_Error
	 */
	public function prepare_meta_updates( $prepared_post, WP_REST_Request $request ) {
		if ( $prepared_post instanceof WP_Error ) {
			return $prepared_post;
		}
		$meta = $request->get_param( 'meta' );
		if ( ! is_array( $meta ) || count( $meta ) === 0 ) {
			return $prepared_post;
		}
		// The server keeps a collection's property list and the Trash and
		// Archive cascade markers. Core-data sends the whole `meta` object
		// whenever it saves a meta edit, so the request's copies are dropped.
		unset(
			$meta['cortext_fields'],
			$meta[ TrashCascade::PARENT_MARKER_META ],
			$meta[ ArchiveCascade::PARENT_MARKER_META ]
		);
		// Rollups and formulas are computed and read-only, exposed in
		// `cortext_hydrated_meta`. Drop any computed `field-<id>` from the
		// write, so a stray one (stale client, hand-built request) is ignored
		// instead of failing the whole save.
		foreach ( $meta as $key => $_value ) {
			if ( ! is_string( $key ) || ! str_starts_with( $key, 'field-' ) ) {
				continue;
			}
			$field_id   = (int) substr( $key, 6 );
			$field_type = $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';
			if ( FieldTypeRegistry::is_computed( $field_type ) ) {
				unset( $meta[ $key ] );
			}
		}
		$request->set_param( 'meta', $meta );
		if ( count( $meta ) === 0 ) {
			return $prepared_post;
		}

		$post_id = (int) ( $prepared_post->ID ?? 0 );
		if ( $post_id < 1 ) {
			$post_id = (int) $request->get_param( 'id' );
		}

		// The editor sends empty numbers back as null on any save, and
		// WordPress fails to clear a number that has no value.
		if ( $post_id > 0 ) {
			foreach ( $meta as $key => $value ) {
				if ( null === $value
					&& is_string( $key )
					&& str_starts_with( $key, 'field-' )
					&& 'number' === (string) get_post_meta( (int) substr( $key, 6 ), 'type', true )
					&& '' === get_post_meta( $post_id, $key, true ) ) {
					unset( $meta[ $key ] );
				}
			}
			$request->set_param( 'meta', $meta );
		}

		// Core REST diffs multi-value meta, so a reorder would be a no-op.
		// Files and person values are validated here and written in order by
		// `apply_meta_updates`; the foreign-field check below still sees them.
		$id_values = $this->prepare_id_values( $meta, max( 0, $post_id ) );
		if ( $id_values instanceof WP_Error ) {
			return $id_values;
		}
		$too_many = self::reject_too_many_people( $meta, max( 0, $post_id ), $id_values );
		if ( $too_many instanceof WP_Error ) {
			return $too_many;
		}
		if ( count( $id_values ) > 0 ) {
			self::$ids_prepared           ??= new \WeakMap();
			self::$ids_prepared[ $request ] = $id_values;
			$request->set_param( 'meta', array_diff_key( $meta, $id_values ) );
		}
		if ( $post_id < 1 ) {
			// Validate create-time field ownership against the requested
			// collection and the ones it is a kind of before core inserts the
			// post. Relation targets and reverse pointers still wait for
			// `apply_meta_updates`, once the row has an id.
			$collections = self::collections_for_new_row( (int) $request->get_param( 'cortext_trait' ) );
			$reject      = $this->reject_field_meta_for_collections( $collections, $meta );
			if ( $reject instanceof WP_Error ) {
				return $reject;
			}
			// A new row can't link into a collection the user can't read.
			foreach ( $meta as $key => $value ) {
				$field_id = is_string( $key ) && str_starts_with( $key, 'field-' ) ? (int) substr( $key, 6 ) : 0;
				if ( $field_id > 0
					&& 'relation' === (string) get_post_meta( $field_id, 'type', true )
					&& Relations::targets_hidden_collection( $field_id )
					&& Relations::adds_links( $value, array() ) ) {
					return Relations::hidden_collection_error();
				}
			}

			// A new document can name a parent that is already at the deepest
			// level. Fail before the insert; the relation write that follows
			// it can't report an error.
			return SubItems::creation_error( $meta ) ?? $prepared_post;
		}

		// `field-<id>` post meta is registered globally on `crtxt_document`,
		// so without an extra check WP REST will accept writes for any field
		// id on any row. Reject keys whose field does not belong to this
		// row's collection before the meta touches the wire.
		$reject = $this->reject_foreign_field_meta( $post_id, $meta );
		if ( $reject instanceof WP_Error ) {
			return $reject;
		}
		$meta = array_diff_key( $meta, $id_values );

		// Coordinates and the address belong to the place text they came with.
		// A new text without new ones clears them.
		$cleared_details = false;
		foreach ( $meta as $key => $value ) {
			if ( ! is_string( $key ) || ! str_starts_with( $key, 'field-' ) ) {
				continue;
			}
			$field_id = (int) substr( $key, 6 );
			$missing  = array_filter(
				array_diff( PlaceValue::detail_keys( $field_id ), array_keys( $meta ) ),
				static fn( string $detail_key ): bool => metadata_exists( 'post', $post_id, $detail_key )
			);
			if ( $field_id < 1
				|| array() === $missing
				|| PlaceValue::TYPE !== (string) get_post_meta( $field_id, 'type', true )
				|| TextValue::normalize( $value ) === (string) get_post_meta( $post_id, $key, true ) ) {
				continue;
			}
			$meta           += array_fill_keys( $missing, null );
			$cleared_details = true;
		}
		if ( $cleared_details ) {
			$request->set_param( 'meta', $meta );
		}

		// Every relation is checked before any is written, so a refused one
		// leaves the others as they were.
		$relation_keys_consumed = array();
		$relations_prepared     = array();
		foreach ( $meta as $key => $value ) {
			if ( ! is_string( $key ) || ! str_starts_with( $key, 'field-' ) ) {
				continue;
			}
			$field_id = (int) substr( $key, 6 );
			if ( $field_id < 1 ) {
				continue;
			}
			$field_type = (string) get_post_meta( $field_id, 'type', true );
			if ( 'relation' !== $field_type ) {
				continue;
			}
			// Links into a collection the user can't read stay as they are.
			// The editor sends every property back on any save, so the same
			// links pass untouched; any change to them is refused.
			if ( Relations::targets_hidden_collection( $field_id ) ) {
				// The editor leaves targets in Trash out, and those links
				// stay too.
				$stored = Relations::relation_values( $post_id, $field_id );
				$shown  = array_values( array_diff( $stored, Relations::trashed_row_ids( $stored ) ) );
				if ( ! Relations::same_links( $value, $stored ) && ! Relations::same_links( $value, $shown ) ) {
					return Relations::hidden_collection_error();
				}
				$relation_keys_consumed[] = $key;
				continue;
			}
			$prep = Relations::prepare_relation_update( $post_id, $field_id, $value, $relations_prepared );
			if ( $prep instanceof WP_Error ) {
				return $prep;
			}
			// Trash takes sub-items along with their parent, so putting a
			// document under this one needs the right to edit that document.
			foreach ( SubItems::sub_items_added_by( $field_id, $prep['desired'], $prep['current'] ) as $sub_item_id ) {
				if ( ! current_user_can( 'edit_post', $sub_item_id ) ) {
					return new WP_Error(
						'cortext_sub_item_forbidden',
						__( 'Sorry, you are not allowed to move that document.', 'cortext' ),
						array( 'status' => rest_authorization_required_code() )
					);
				}
			}
			$relations_prepared[ $field_id ] = $prep;
			$relation_keys_consumed[]        = $key;
		}
		foreach ( $relations_prepared as $field_id => $prep ) {
			self::$relation_prepared[ $post_id ][ $field_id ] = $prep;
			// Write the forward meta ourselves. WP REST's
			// `update_multi_meta_value` would otherwise run an O(N*M) diff
			// (each pair through `sanitize_meta`), which dominates the
			// request (~18s for a 250-target update). The values were
			// already validated in `prepare_relation_update`.
			Relations::fast_write_forward_meta( $post_id, $field_id, $prep['current'], $prep['desired'] );
		}
		if ( count( $relation_keys_consumed ) > 0 ) {
			foreach ( $relation_keys_consumed as $key ) {
				unset( $meta[ $key ] );
			}
			$request->set_param( 'meta', $meta );
		}
		return $prepared_post;
	}

	/**
	 * After WP REST has written the meta, applies relation reverse pointers
	 * and re-indexes the sidecar so the field-value cache stays in sync.
	 *
	 * @param WP_Post         $post     Inserted document.
	 * @param WP_REST_Request $request  REST request.
	 * @param bool            $creating Whether this is a create or update.
	 */
	public function apply_meta_updates( WP_Post $post, WP_REST_Request $request, bool $creating ): void {
		$row_id = (int) $post->ID;

		$relation_field_ids = array();
		if ( isset( self::$relation_prepared[ $row_id ] ) ) {
			foreach ( self::$relation_prepared[ $row_id ] as $field_id => $prepared ) {
				Relations::apply_relation_pointers( $row_id, (int) $field_id, $prepared );
				$relation_field_ids[] = (int) $field_id;
			}
			unset( self::$relation_prepared[ $row_id ] );
		}

		$meta     = $request->get_param( 'meta' );
		$has_meta = is_array( $meta ) && count( $meta ) > 0;
		// Only rows carry indexable field meta. A row can belong to several
		// collections, so keep the complete membership set for formula
		// materialization while the index resolves ordinary fields by owner.
		$trait_posts = ( new Documents() )->find_visible_traits_for_document( $post );
		if ( count( $trait_posts ) === 0 ) {
			return;
		}
		$index = new FieldValueIndex();

		if ( null !== self::$ids_prepared && isset( self::$ids_prepared[ $request ] ) ) {
			$store = new FieldValueStore( $index );
			foreach ( self::$ids_prepared[ $request ] as $key => $prepared ) {
				$store->write_value( $row_id, (int) substr( $key, 6 ), $prepared['type'], $prepared['ids'], null, $post->post_status );
			}
			unset( self::$ids_prepared[ $request ] );
		}

		// A guest whose email now belongs to a member becomes that member.
		foreach ( $trait_posts as $trait_post ) {
			foreach ( self::collection_field_ids( (int) $trait_post->ID ) as $field_id ) {
				if ( 'person' === (string) get_post_meta( (int) $field_id, 'type', true ) ) {
					self::promote_guests( $row_id, (int) $field_id, $post->post_status, $index );
				}
			}
		}

		// On create, `prepare_meta_updates` ran before the row's id existed, so
		// relation fields were written by core REST without their reverse
		// pointers, and core's forward write leaves a later re-sync seeing no
		// diff. Clear each relation field and let `sync_relation_value` rebuild
		// the forward and reverse pointers from an empty set now that the row
		// and its trait exist.
		if ( $creating && $has_meta ) {
			foreach ( $meta as $key => $value ) {
				if ( ! is_string( $key ) || ! str_starts_with( $key, 'field-' ) ) {
					continue;
				}
				$relation_field_id = (int) substr( $key, 6 );
				if ( $relation_field_id < 1 || 'relation' !== (string) get_post_meta( $relation_field_id, 'type', true ) ) {
					continue;
				}
				delete_post_meta( $row_id, Relations::meta_key( $relation_field_id ) );
				Relations::sync_relation_value( $row_id, $relation_field_id, $value );
			}
		}

		// Forward index for non-relation meta written by WP REST.
		if ( $has_meta ) {
			foreach ( $meta as $key => $_ ) {
				if ( ! is_string( $key ) || ! str_starts_with( $key, 'field-' ) ) {
					continue;
				}
				$field_id = (int) substr( $key, 6 );
				if ( $field_id < 1 ) {
					continue;
				}
				$field_type = (string) get_post_meta( $field_id, 'type', true );
				if ( '' === $field_type || FieldTypeRegistry::is_computed( $field_type ) ) {
					continue;
				}
				$index->index_row_field( $row_id, $field_id );
			}
		}

		// `prepare_meta_updates` consumes relation keys from `$meta` before
		// the WP REST loop, so the iteration above never sees them. Re-index
		// the source row's forward field here so `query_relation_contains_ids`
		// doesn't return stale results after a relation update.
		foreach ( $relation_field_ids as $field_id ) {
			$index->index_row_field( $row_id, $field_id );
		}

		// Formula values are materialized per collection. Recompute and index the
		// formulas for every membership so edits to a secondary collection's
		// inputs cannot leave its display, filters, or sort index stale.
		foreach ( $trait_posts as $trait_post ) {
			self::materialize_row_formulas( (int) $trait_post->ID, $row_id );
		}
	}

	/**
	 * Computes a row's formula values for one collection and indexes them, so
	 * filters and sorts on formula fields see the row without waiting for a
	 * later read.
	 *
	 * @param int $collection_id Collection the row belongs to.
	 * @param int $row_id        Row document id.
	 */
	public static function materialize_row_formulas( int $collection_id, int $row_id ): void {
		FormulaMaterializer::recompute_row( $collection_id, $row_id );
		$index = new FieldValueIndex();
		foreach ( self::collection_field_ids( $collection_id ) as $field_id ) {
			if ( 'formula' === (string) get_post_meta( $field_id, 'type', true ) ) {
				$index->index_row_field( $row_id, $field_id, $collection_id );
			}
		}
	}

	/**
	 * Edit-context lists only return documents the user can open. Core lists
	 * everything the user can read, but opening a document in edit context
	 * needs `edit_post`, so without this an Author would see other people's
	 * published documents and get an error opening them.
	 *
	 * @param array            $args    WP_Query arguments.
	 * @param \WP_REST_Request $request Incoming REST request.
	 * @return array
	 */
	public function list_only_editable_documents( array $args, \WP_REST_Request $request ): array {
		$post_type = get_post_type_object( self::POST_TYPE );
		if ( 'edit' !== $request['context'] || current_user_can( $post_type->cap->edit_others_posts ) ) {
			return $args;
		}

		$args['author__in'] = array( get_current_user_id() );
		return $args;
	}

	/**
	 * Documents saved in the same second, or with the same title, have no order
	 * of their own, so one could show up on two pages of a list and another on
	 * none. Their IDs settle it.
	 *
	 * @param array $args WP_Query arguments.
	 * @return array
	 */
	public function order_ties_by_id( array $args ): array {
		$orderby = $args['orderby'] ?? '';
		if ( in_array( $orderby, array( 'modified', 'title' ), true ) ) {
			$order           = $args['order'] ?? 'desc';
			$args['orderby'] = array(
				$orderby => $order,
				'ID'     => $order,
			);
			unset( $args['order'] );
		}
		return $args;
	}

	/**
	 * Adds support for filtering documents by place and trait membership via
	 * the standard WP REST endpoint. The React shell uses these to list the
	 * page tree (`cortext_in_tree`) and rows (documents with a specific trait)
	 * via `useEntityRecords( 'postType', 'crtxt_document', ... )`.
	 *
	 * @param array<string,mixed> $args    Query args being built for the REST request.
	 * @param \WP_REST_Request    $request REST request.
	 * @return array<string,mixed>
	 */
	public function apply_trait_filters( array $args, \WP_REST_Request $request ): array {
		$in_tree        = $request->get_param( 'cortext_in_tree' );
		$with_trait     = $request->get_param( 'cortext_trait' );
		$collections    = $request->get_param( 'cortext_collections' );
		$no_collections = $request->get_param( 'cortext_no_collections' );
		$tree_order     = $request->get_param( 'cortext_tree_order' );
		$ancestors_of   = $request->get_param( 'cortext_ancestors_of' );

		$tax_query = $args['tax_query'] ?? array();

		if ( null !== $in_tree && '' !== (string) $in_tree && '0' !== (string) $in_tree ) {
			$args['meta_query'] = array_merge( $args['meta_query'] ?? array(), array( DocumentPlacement::in_tree_meta_clause() ) ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query

			$args[ DocumentPlacement::TOP_LEVEL_QUERY_VAR ] = array( 0 ) === array_map( 'intval', $args['post_parent__in'] ?? array() );
		}
		if ( null !== $with_trait && '' !== (string) $with_trait ) {
			$term_id = TraitTaxonomy::term_id_for_trait( (int) $with_trait );
			if ( $term_id > 0 ) {
				$tax_query[] = array(
					'taxonomy' => TraitTaxonomy::TAXONOMY,
					'field'    => 'term_id',
					'terms'    => array( $term_id ),
				);
			}
		}
		if ( null !== $collections && '' !== (string) $collections && '0' !== (string) $collections ) {
			// A document is a collection when its mirror term exists, so the
			// set of collection ids is the trait term slugs. Restrict to them
			// by id. An empty `post__in` in WP_Query matches everything, so
			// stand in `array( 0 )` when there are no collections to force an
			// empty result.
			$ids = TraitTaxonomy::all_trait_ids();
			// A search over collections looks at the title and the singular
			// name. WP's search can't read meta, and by default it also reads
			// the content, where every collection keeps the same block markup.
			// So the match happens here, over the collection ids, and the
			// search leaves the query.
			$search = trim( (string) ( $args['s'] ?? '' ) );
			if ( '' !== $search ) {
				$ids = self::collections_matching_search( $ids, $search );
				unset( $args['s'], $args['search_columns'] );
			}
			$args['post__in'] = array() === $ids ? array( 0 ) : $ids;
		}
		// `cortext_in_tree` only excludes rows. Screens that list pages on
		// their own (the trash list and the published-documents screen) also
		// exclude collections, since a collection is not a page. The sidebar
		// document tree does not use this filter: it keeps collections and shows
		// them nested. A collection is identified by its mirror term, so an
		// empty collection (only the title, no custom fields) is still excluded
		// here.
		if ( null !== $no_collections && '' !== (string) $no_collections && '0' !== (string) $no_collections ) {
			$ids = TraitTaxonomy::all_trait_ids();
			if ( array() !== $ids ) {
				$args['post__not_in'] = array_merge( $args['post__not_in'] ?? array(), $ids ); // phpcs:ignore WordPressVIPMinimum.Performance.WPQueryParams.PostNotIn_post__not_in -- Trait ids are one per collection, so this stays bounded.
			}
		}

		if ( null !== $ancestors_of && '' !== (string) $ancestors_of ) {
			$ids              = ( new Documents() )->ancestor_ids( (int) $ancestors_of );
			$args['post__in'] = array() === $ids ? array( 0 ) : $ids;
		}

		if ( count( $tax_query ) > 0 ) {
			$args['tax_query'] = $tax_query; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
		}
		if ( null !== $tree_order && '' !== (string) $tree_order && '0' !== (string) $tree_order ) {
			$args['orderby'] = array(
				'menu_order' => 'ASC',
				'ID'         => 'ASC',
			);
			unset( $args['order'] );
		}
		return $args;
	}

	/**
	 * Keeps the collections whose title or singular name holds every word of
	 * the search. Case and accents are ignored, as the database collation does
	 * for a search on the title.
	 *
	 * @param int[]  $ids    Collection ids.
	 * @param string $search Search text.
	 * @return int[]
	 */
	private static function collections_matching_search( array $ids, string $search ): array {
		$words = preg_split( '/\s+/', self::fold_for_search( $search ), -1, PREG_SPLIT_NO_EMPTY );
		_prime_post_caches( $ids, false, true );

		return array_values(
			array_filter(
				$ids,
				static function ( int $id ) use ( $words ): bool {
					$collection = get_post( $id );
					if ( ! $collection instanceof WP_Post ) {
						return false;
					}
					$names = self::fold_for_search(
						$collection->post_title . ' ' . get_post_meta( $id, self::SINGULAR_NAME_META, true )
					);
					foreach ( $words as $word ) {
						if ( ! str_contains( $names, $word ) ) {
							return false;
						}
					}
					return true;
				}
			)
		);
	}

	/**
	 * Lowercases text and strips its accents so two spellings of a word compare
	 * equal. Without mbstring, which WordPress doesn't require, only ASCII
	 * letters are lowercased; `remove_accents()` has already turned most Latin
	 * letters into ASCII by then.
	 *
	 * @param string $text Text to fold.
	 */
	private static function fold_for_search( string $text ): string {
		$text = remove_accents( $text );
		return function_exists( 'mb_strtolower' ) ? mb_strtolower( $text ) : strtolower( $text );
	}

	/**
	 * Declares the trait filter params so REST schema introspection lists them.
	 *
	 * @param array<string,array<string,mixed>> $params Collection params.
	 * @return array<string,array<string,mixed>>
	 */
	public function expose_trait_filter_params( array $params ): array {
		$params['cortext_in_tree']        = array(
			'description' => __( 'Limit to documents in the page tree (excludes rows).', 'cortext' ),
			'type'        => 'boolean',
		);
		$params['cortext_no_collections'] = array(
			'description' => __( 'Limit to documents without a schema (excludes collections).', 'cortext' ),
			'type'        => 'boolean',
		);
		$params['cortext_trait']          = array(
			'description' => __( 'Limit to documents that are rows of the given trait post ID.', 'cortext' ),
			'type'        => 'integer',
		);
		$params['cortext_collections']    = array(
			'description' => __( 'Limit to documents that define a schema (collections).', 'cortext' ),
			'type'        => 'boolean',
		);
		$params['cortext_tree_order']     = array(
			'description' => __( 'Sort tree branches by menu order, then document ID.', 'cortext' ),
			'type'        => 'boolean',
		);
		$params['cortext_ancestors_of']   = array(
			'description' => __( 'Limit to the documents above the given one: its parent pages, the collections it is in, and what is above those.', 'cortext' ),
			'type'        => 'integer',
		);
		return $params;
	}

	public function register_post_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'labels'                => array(
					'name'          => __( 'Cortext Documents', 'cortext' ),
					'singular_name' => __( 'Cortext Document', 'cortext' ),
					'menu_name'     => __( 'Cortext Documents', 'cortext' ),
					'add_new_item'  => __( 'Add New Cortext Document', 'cortext' ),
					'edit_item'     => __( 'Edit Cortext Document', 'cortext' ),
					'new_item'      => __( 'New Cortext Document', 'cortext' ),
					'view_item'     => __( 'View Cortext Document', 'cortext' ),
					'search_items'  => __( 'Search Cortext Documents', 'cortext' ),
					'all_items'     => __( 'All Cortext Documents', 'cortext' ),
				),
				'public'                => false,
				'publicly_queryable'    => true,
				'exclude_from_search'   => true,
				'rewrite'               => array(
					'slug'       => 'cortext',
					'with_front' => false,
				),
				// Documents are edited in the React shell. REST stays on for the
				// shell, but the core list table and post.php editor stay hidden.
				'show_ui'               => false,
				'show_in_menu'          => false,
				'show_in_rest'          => true,
				'rest_base'             => 'crtxt_documents',
				'rest_controller_class' => DocumentsPostsController::class,
				'has_archive'           => false,
				// `post_parent` carries the workspace-tree hierarchy. Any
				// document can hang under any other; the tree is content,
				// not type.
				'hierarchical'          => true,
				'supports'              => array(
					'title',
					'editor',
					// Load-bearing: RevisionThrottle's filters only fire on post types that support revisions. Do not remove.
					'revisions',
					'page-attributes',
					// `meta` only appears in the REST schema when a CPT supports
					// custom-fields. The page hierarchy cascade's marker meta
					// (registered with `show_in_rest`) needs this so the
					// sidebar Trash filter can read it on the client.
					'custom-fields',
					// Document covers ride on the native featured image so REST
					// already exposes `featured_media`; the React shell reads
					// and writes it directly.
					'thumbnail',
				),
				'capability_type'       => 'post',
				'capabilities'          => self::CAPABILITIES,
				'map_meta_cap'          => true,
				'can_export'            => true,
				'delete_with_user'      => false,
			)
		);
		DocumentIdentity::register_for_post_type( self::POST_TYPE );
	}
}
