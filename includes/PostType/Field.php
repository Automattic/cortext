<?php
/**
 * Registers the `crtxt_field` custom post type.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Fields\FieldDefaults;
use Cortext\Fields\FieldOptions;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\UrlTitle;
use Cortext\MetaJson;
use Cortext\Relations;
use Cortext\Rest\FieldsPostsController;
use WP_Error;
use WP_Post;

final class Field {

	public const POST_TYPE = 'crtxt_field';

	/**
	 * Person field meta that limits the field to one person.
	 */
	public const PERSON_SINGLE_META = 'person_single';

	/**
	 * URL field meta that shows the full address instead of the page's title.
	 */
	public const URL_FULL_ADDRESS_META = 'url_full_address';

	/**
	 * Field meta of a property that views and documents don't show until
	 * somebody ticks it there.
	 */
	public const STARTS_HIDDEN_META = 'starts_hidden';

	/**
	 * What a rollup that reads the related documents' titles has instead of
	 * a target field id: its target type, and its target in requests.
	 */
	public const ROLLUP_TITLE_TARGET = 'title';

	/**
	 * Field IDs whose paired reverse deletion is already in progress, so the
	 * cascade does not bounce back when `wp_delete_post` fires on the reverse.
	 *
	 * @var array<int,true>
	 */
	private static array $deleting_relation_fields = array();

	/**
	 * Cortext-specific meta keys exposed directly on the save payload so
	 * callers do not need to know the internal storage names. Anything
	 * outside this list goes through the `meta` escape hatch.
	 *
	 * @var string[]
	 */
	private const DIRECT_META_KEYS = array(
		'type',
		'description',
		'number_format',
		'date_format',
		'expression',
		'related_collection_id',
		'relation_multiple',
		self::PERSON_SINGLE_META,
		self::URL_FULL_ADDRESS_META,
		OptionGroups::META_KEY,
		'relation_reverse_field_id',
		'rollup_aggregator',
		'rollup_target_type',
		'rollup_target_options',
		'rollup_target_number_format',
		'rollup_target_date_format',
		'rollup_relation_field_id',
		'rollup_target_field_id',
		'rollup_target_related_collection_id',
		'rollup_target_relation_multiple',
	);

	/**
	 * The string-typed meta a Cortext field route has to own, because writing
	 * it means doing something else at the same time: migrating row values,
	 * keeping a relation pair in step, reconciling a default, or rebuilding a
	 * rollup's copy of its target. The generic post route does none of that,
	 * so every key here and every integer and boolean key registered below
	 * stay readable there and stop being writable.
	 *
	 * `type` and `options` are the sharp ones. Writing `type` straight to meta
	 * turns a relation into a text field while its reverse still points back at
	 * it, and writing `options` swaps a select's vocabulary out from under the
	 * rows already using it.
	 *
	 * @var string[]
	 */
	private const STRUCTURAL_STRING_META = array(
		'type',
		'options',
		'rollup_aggregator',
		'rollup_target_type',
		'rollup_target_options',
		'rollup_target_number_format',
		'rollup_target_date_format',
	);

	/**
	 * Whether a person field is limited to one person. Fields take several
	 * people unless limited.
	 *
	 * @param int $field_id Person field post ID.
	 */
	public static function person_is_single( int $field_id ): bool {
		return (bool) get_post_meta( $field_id, self::PERSON_SINGLE_META, true );
	}

	/**
	 * Whether a property stays out of views and documents until somebody
	 * ticks it there.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function starts_hidden( int $field_id ): bool {
		return (bool) get_post_meta( $field_id, self::STARTS_HIDDEN_META, true );
	}

	/**
	 * Creates or updates a `crtxt_field` post. Same shape covers create
	 * (no `id`) and update (with `id`).
	 *
	 * Payload keys:
	 *   - id          (int)             Update when present; create otherwise.
	 *   - title       (string)          post_title.
	 *   - status      (string)          post_status. Default 'private' on create.
	 *   - collection_id (int)           Owning collection, stored as post_parent on create.
	 *   - type        (string)          Cortext field type.
	 *   - options     (array|string)    Option list. Arrays are JSON-encoded.
	 *   - default     (string)          Default value (stored as `default_value`).
	 *   - description (string)          Field description.
	 *   - meta        (array)           Extra meta_input merged last
	 *                                   (escape hatch for breadcrumbs,
	 *                                   e.g. `cortext_notion_property_id`).
	 *   - Plus any of the direct meta keys above.
	 *
	 * @param array<string,mixed> $payload Save payload.
	 *
	 * @return int|WP_Error Field id, or WP_Error.
	 */
	public static function save( array $payload ): int|WP_Error {
		$is_update = isset( $payload['id'] ) && (int) $payload['id'] > 0;

		$postarr = array( 'post_type' => self::POST_TYPE );

		if ( $is_update ) {
			$field_id = (int) $payload['id'];
			$existing = get_post( $field_id );
			if ( ! $existing instanceof WP_Post || self::POST_TYPE !== $existing->post_type ) {
				return new WP_Error(
					'cortext_field_not_found',
					__( 'Field not found.', 'cortext' ),
					array( 'status' => 404 )
				);
			}
			$postarr['ID'] = $field_id;
		} else {
			$postarr['post_status'] = isset( $payload['status'] )
				? (string) $payload['status']
				: 'private';
			$postarr['post_parent'] = (int) ( $payload['collection_id'] ?? 0 );
		}

		if ( array_key_exists( 'title', $payload ) ) {
			$postarr['post_title'] = (string) $payload['title'];
		}
		if ( $is_update && array_key_exists( 'status', $payload ) ) {
			$postarr['post_status'] = (string) $payload['status'];
		}

		$meta = array();
		foreach ( self::DIRECT_META_KEYS as $key ) {
			if ( array_key_exists( $key, $payload ) ) {
				$meta[ $key ] = $payload[ $key ];
			}
		}

		if ( array_key_exists( 'options', $payload ) ) {
			$opts            = $payload['options'];
			$meta['options'] = is_array( $opts ) ? MetaJson::encode( $opts ) : (string) $opts;
		}

		if ( array_key_exists( 'default', $payload ) ) {
			$meta[ FieldDefaults::META_KEY ] = (string) $payload['default'];
		}

		if ( isset( $payload['meta'] ) && is_array( $payload['meta'] ) ) {
			$meta = array_merge( $meta, $payload['meta'] );
		}

		if ( count( $meta ) > 0 ) {
			// `meta_input` unslashes every value, JSON escapes included.
			$postarr['meta_input'] = wp_slash( $meta );
		}

		$result = $is_update
			? wp_update_post( $postarr, true )
			: wp_insert_post( $postarr, true );

		if ( $result instanceof WP_Error ) {
			return $result;
		}

		return (int) $result;
	}

	public function register(): void {
		add_action( 'init', array( $this, 'register_post_type' ) );
		add_action( 'before_delete_post', array( $this, 'cleanup_after_delete' ), 10, 2 );
		add_filter( 'map_meta_cap', array( $this, 'map_field_caps_to_collection' ), 10, 4 );
		add_filter( 'add_post_metadata', array( $this, 'guard_collection_field_list' ), 5, 4 );
		add_filter( 'update_post_metadata', array( $this, 'guard_collection_field_list' ), 5, 4 );
		add_filter( 'update_post_metadata_by_mid', array( $this, 'guard_collection_field_list_by_mid' ), 5, 4 );
	}

	/**
	 * A property belongs to its collection, whoever added it. Reading it
	 * follows reading the collection in Cortext; editing or deleting it
	 * follows editing the collection. The collection comes from the field's `post_parent`,
	 * set when the field is created; fields without one, or whose collection
	 * no longer exists, keep core's rules.
	 *
	 * @param string[] $caps    Primitive caps core mapped so far.
	 * @param string   $cap     Meta capability being checked.
	 * @param int      $user_id User being checked.
	 * @param mixed[]  $args    Extra arguments; the first is the post ID.
	 * @return string[]
	 */
	public function map_field_caps_to_collection( array $caps, string $cap, int $user_id, array $args ): array {
		$collection_cap = match ( $cap ) {
			'read_post' => 'read_post',
			'edit_post', 'delete_post' => 'edit_post',
			default => null,
		};
		if ( null === $collection_cap || ! isset( $args[0] ) ) {
			return $caps;
		}

		$field = get_post( (int) $args[0] );
		if ( ! $field instanceof WP_Post || self::POST_TYPE !== $field->post_type ) {
			return $caps;
		}

		$collection_id = self::existing_collection_id( $field );
		// A field whose collection was deleted keeps core's rules, so someone
		// can still clean it up.
		if ( $collection_id < 1 ) {
			return $caps;
		}

		$caps = map_meta_cap( $collection_cap, $user_id, $collection_id );

		// Published pages bring the properties they show with them, so only
		// people who use Cortext read a property itself.
		if ( 'read_post' === $cap ) {
			$caps[] = Document::CAPABILITY;
		}

		// Deleting one side of a relation deletes its pair too, so it needs
		// edit access to the collection on the other side as well.
		if ( 'delete_post' === $cap ) {
			$reverse_id    = (int) get_post_meta( $field->ID, 'relation_reverse_field_id', true );
			$reverse       = $reverse_id > 0 ? get_post( $reverse_id ) : null;
			$reverse_owner = $reverse instanceof WP_Post && self::POST_TYPE === $reverse->post_type
				? self::existing_collection_id( $reverse )
				: 0;
			if ( $reverse_owner > 0 && $reverse_owner !== $collection_id ) {
				$caps = array_merge( $caps, map_meta_cap( 'edit_post', $user_id, $reverse_owner ) );
			}
		}

		return array_values( array_unique( $caps ) );
	}

	/**
	 * Returns the field's collection when it still exists, or 0.
	 *
	 * @param WP_Post $field Field post.
	 */
	private static function existing_collection_id( WP_Post $field ): int {
		$collection_id = (int) $field->post_parent;
		return $collection_id > 0 && get_post( $collection_id ) instanceof WP_Post ? $collection_id : 0;
	}

	/**
	 * Keeps a collection's `cortext_fields` list to its own fields. A field
	 * records its collection in `post_parent` when it's created; any meta
	 * write (wp-admin custom fields, PHP) that lists a missing field, or one
	 * that belongs to another collection, is refused. REST writes never get
	 * here: `Document::prepare_meta_updates` drops the list from them.
	 *
	 * @param null|bool $check     Short-circuit value from earlier filters.
	 * @param int       $object_id Document the meta is written to.
	 * @param string    $meta_key  Meta key.
	 * @param mixed     $meta_value Meta value.
	 * @return null|bool
	 */
	public function guard_collection_field_list( $check, int $object_id, string $meta_key, $meta_value ) {
		if ( 'cortext_fields' !== $meta_key || null !== $check ) {
			return $check;
		}

		$field = get_post( (int) $meta_value );
		if ( ! $field instanceof WP_Post || self::POST_TYPE !== $field->post_type ) {
			return false;
		}

		// A version or autosave of the collection carries its list too.
		$revision_of   = wp_is_post_revision( $object_id );
		$object_id     = false !== $revision_of ? (int) $revision_of : $object_id;
		$collection_id = (int) $field->post_parent;
		return ( 0 === $collection_id || $object_id === $collection_id ) ? $check : false;
	}

	/**
	 * Same guard for writes that address a meta row by its ID, such as
	 * wp-admin custom fields.
	 *
	 * @param null|bool $check      Short-circuit value from earlier filters.
	 * @param int       $meta_id    Meta row ID.
	 * @param mixed     $meta_value New meta value.
	 * @param string    $meta_key   New meta key, or empty to keep the current one.
	 * @return null|bool
	 */
	public function guard_collection_field_list_by_mid( $check, int $meta_id, $meta_value, $meta_key ) {
		$meta = get_metadata_by_mid( 'post', $meta_id );
		if ( ! $meta ) {
			return $check;
		}
		$key = is_string( $meta_key ) && '' !== $meta_key ? $meta_key : (string) $meta->meta_key;
		return $this->guard_collection_field_list( $check, (int) $meta->post_id, $key, $meta_value );
	}

	/**
	 * Detaches a deleted field from the data model.
	 *
	 * Runs on every deletion path (REST, wp-admin, WP-CLI) and, in order:
	 *
	 * 1. Drops rollup fields that depend on the field, detaching them from
	 *    their owner collections.
	 * 2. Drops formula fields that depend on the field, detaching them from
	 *    their owner collections.
	 * 3. For a relation field, detaches both sides of the pair from their
	 *    owner collections, drops their dependent rollups, and deletes the
	 *    reverse field (guarded against the reverse delete bouncing back).
	 * 4. Removes the `field-<id>` values from every document.
	 * 5. Removes the field's string ID from every collection's
	 *    `cortext_fields` schema list.
	 *
	 * @param int          $post_id Post being deleted.
	 * @param WP_Post|null $post    Post object, or null in pathological calls.
	 */
	public function cleanup_after_delete( int $post_id, ?WP_Post $post = null ): void {
		$post_type = $post instanceof WP_Post ? $post->post_type : get_post_type( $post_id );
		if ( self::POST_TYPE !== $post_type ) {
			return;
		}

		$this->delete_dependent_rollups( $post_id );
		$this->delete_dependent_formulas( $post_id );

		$reverse_id = (int) get_post_meta( $post_id, 'relation_reverse_field_id', true );
		if ( $reverse_id > 0 && empty( self::$deleting_relation_fields[ $reverse_id ] ) ) {
			$reverse = get_post( $reverse_id );
			if ( $reverse instanceof WP_Post && self::POST_TYPE === $reverse->post_type ) {
				$this->detach_from_collections( $post_id );
				$this->detach_from_collections( $reverse_id );
				$this->delete_dependent_rollups( $reverse_id );
				$this->delete_dependent_formulas( $reverse_id );

				self::$deleting_relation_fields[ $post_id ] = true;
				wp_delete_post( $reverse_id, true );
				unset( self::$deleting_relation_fields[ $post_id ] );
			}
		}

		self::delete_values( $post_id );
		array_map( 'delete_post_meta_by_key', PlaceValue::detail_keys( (int) $post_id ) );
		delete_post_meta_by_key( PersonGuests::key( (int) $post_id ) );
		delete_post_meta_by_key( UrlTitle::key( (int) $post_id ) );

		// Detach the field's string ID from any collection's `cortext_fields`
		// schema list, preserving the order of the remaining IDs.
		$this->detach_from_collections( $post_id );
	}

	/**
	 * Deletes a field's values from documents and their revisions. Other
	 * plugins can use a key like `field-12` on their own posts, so unlike
	 * `delete_post_meta_by_key()` this leaves other post types alone.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function delete_values( int $field_id ): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- The affected posts' meta cache is cleared below.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT meta.meta_id, meta.post_id FROM {$wpdb->postmeta} AS meta
				INNER JOIN {$wpdb->posts} AS posts ON posts.ID = meta.post_id
				LEFT JOIN {$wpdb->posts} AS parents ON parents.ID = posts.post_parent
				WHERE meta.meta_key = %s
					AND ( posts.post_type = %s OR ( posts.post_type = 'revision' AND parents.post_type = %s ) )",
				Relations::meta_key( $field_id ),
				Document::POST_TYPE,
				Document::POST_TYPE
			)
		);
		foreach ( array_chunk( $rows, 1000 ) as $chunk ) {
			$meta_ids = implode( ',', array_map( 'intval', wp_list_pluck( $chunk, 'meta_id' ) ) );
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Integer IDs only.
			$wpdb->query( "DELETE FROM {$wpdb->postmeta} WHERE meta_id IN ({$meta_ids})" );
			wp_cache_delete_multiple( array_map( 'intval', wp_list_pluck( $chunk, 'post_id' ) ), 'post_meta' );
		}
		wp_cache_set_posts_last_changed();
	}

	/**
	 * Removes a field's string ID from every collection that lists it in
	 * `cortext_fields`. Owners are resolved through a `meta_query` and filtered
	 * to documents that define a trait, so a stray `field-<id>` value on a
	 * page or row is left untouched.
	 *
	 * @param int $field_id Field post ID to detach.
	 */
	private function detach_from_collections( int $field_id ): void {
		$field_id_str = (string) $field_id;
		$owner_ids    = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'draft', 'private', 'publish', 'trash', Documents::STATUS_ARCHIVED ),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => 'cortext_fields',
						'value'   => $field_id_str,
						'compare' => '=',
					),
				),
			)
		);
		foreach ( array_map( 'intval', $owner_ids ) as $owner_id ) {
			if ( ! Document::is_collection( $owner_id ) ) {
				continue;
			}
			delete_post_meta( $owner_id, 'cortext_fields', $field_id_str );
		}
	}

	/**
	 * Deletes rollup fields that depend on a deleted relation or target field,
	 * detaching each from its owner collections before removing the post. A
	 * dangling rollup would otherwise leave a column whose source is gone.
	 *
	 * @param int $field_id Field post ID being deleted.
	 */
	private function delete_dependent_rollups( int $field_id ): void {
		foreach ( $this->dependent_rollup_ids( $field_id ) as $rollup_id ) {
			$this->detach_from_collections( $rollup_id );
			wp_delete_post( $rollup_id, true );
		}
	}

	/**
	 * What a saved rollup reads: a field id, the titles, or 0 for nothing.
	 *
	 * @param int $rollup_id Rollup field post ID.
	 */
	public static function rollup_target( int $rollup_id ): int|string {
		$target_id = (int) get_post_meta( $rollup_id, 'rollup_target_field_id', true );
		if ( $target_id < 1 && self::ROLLUP_TITLE_TARGET === (string) get_post_meta( $rollup_id, 'rollup_target_type', true ) ) {
			return self::ROLLUP_TITLE_TARGET;
		}
		return $target_id;
	}

	/**
	 * Finds rollup fields that read a field as their target property.
	 *
	 * A rollup copies its target's type, options, and formats at configuration
	 * time, so whoever changes the target has to find these and refresh them.
	 *
	 * @param int $target_field_id Target field post ID.
	 * @return int[]
	 */
	public function rollup_ids_targeting( int $target_field_id ): array {
		return $this->dependent_rollup_ids( $target_field_id, array( 'rollup_target_field_id' ) );
	}

	/**
	 * Finds rollup fields that use a field as their relation or target.
	 *
	 * @param int      $field_id  Dependency field post ID.
	 * @param string[] $meta_keys Rollup meta keys to match the field against.
	 * @return int[]
	 */
	private function dependent_rollup_ids(
		int $field_id,
		array $meta_keys = array( 'rollup_relation_field_id', 'rollup_target_field_id' )
	): array {
		$field_id_str = (string) $field_id;
		$rollup_ids   = array();
		foreach ( $meta_keys as $meta_key ) {
			$dependents = get_posts(
				array(
					'post_type'      => self::POST_TYPE,
					'post_status'    => array( 'draft', 'private', 'publish' ),
					'fields'         => 'ids',
					'posts_per_page' => -1,
					'no_found_rows'  => true,
					'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
						array(
							'key'     => $meta_key,
							'value'   => $field_id_str,
							'compare' => '=',
						),
					),
				)
			);
			$rollup_ids = array_merge( $rollup_ids, array_map( 'intval', $dependents ) );
		}

		return array_values(
			array_filter(
				array_unique( $rollup_ids ),
				static fn ( int $rollup_id ): bool => $rollup_id !== $field_id
					&& self::POST_TYPE === get_post_type( $rollup_id )
					&& 'rollup' === (string) get_post_meta( $rollup_id, 'type', true )
			)
		);
	}

	/**
	 * Deletes formula fields that depend on a deleted field. A missing
	 * dependency leaves the compiled AST orphaned, so the dependent formula
	 * column goes away with the source field.
	 *
	 * @param int $field_id Field post ID being deleted.
	 */
	private function delete_dependent_formulas( int $field_id ): void {
		foreach ( $this->dependent_formula_ids( $field_id ) as $formula_id ) {
			$this->detach_from_collections( $formula_id );
			wp_delete_post( $formula_id, true );
		}
	}

	/**
	 * Finds formula fields whose stored dependencies include a field.
	 *
	 * @param int $field_id Dependency field post ID.
	 * @return int[]
	 */
	private function dependent_formula_ids( int $field_id ): array {
		$formula_ids = get_posts(
			array(
				'post_type'      => self::POST_TYPE,
				'post_status'    => array( 'draft', 'private', 'publish' ),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => 'type',
						'value'   => 'formula',
						'compare' => '=',
					),
				),
			)
		);

		return array_values(
			array_filter(
				array_map( 'intval', $formula_ids ),
				fn ( int $formula_id ): bool => $formula_id !== $field_id
					&& self::POST_TYPE === get_post_type( $formula_id )
					&& 'formula' === (string) get_post_meta( $formula_id, 'type', true )
					&& in_array( $field_id, $this->formula_dependency_ids( $formula_id ), true )
			)
		);
	}

	/**
	 * Returns every field deleted along with the requested field.
	 *
	 * Deleting a relation also deletes its reverse field. Deleting any field also
	 * removes the rollups and formulas that depend on it. The REST guard needs
	 * this list before deletion starts. `cleanup_after_delete()` follows those
	 * links one field at a time.
	 *
	 * @param int $field_id Field post ID.
	 * @return int[] Field IDs, including the requested one.
	 */
	public function deletion_cascade_ids( int $field_id ): array {
		$queue = array( $field_id );
		$seen  = array();

		while ( ! empty( $queue ) ) {
			$current_id = (int) array_pop( $queue );
			if ( $current_id < 1 || isset( $seen[ $current_id ] ) ) {
				continue;
			}
			$field = get_post( $current_id );
			if ( ! $field instanceof WP_Post || self::POST_TYPE !== $field->post_type ) {
				continue;
			}

			$seen[ $current_id ] = true;
			$reverse_id          = (int) get_post_meta( $current_id, 'relation_reverse_field_id', true );
			if ( $reverse_id > 0 ) {
				$queue[] = $reverse_id;
			}
			$queue = array_merge(
				$queue,
				$this->dependent_rollup_ids( $current_id ),
				$this->dependent_formula_ids( $current_id )
			);
		}

		return array_map( 'intval', array_keys( $seen ) );
	}

	/**
	 * Reads the stored dependency IDs for a formula field.
	 *
	 * @param int $formula_id Formula field post ID.
	 * @return int[]
	 */
	private function formula_dependency_ids( int $formula_id ): array {
		$raw = (string) get_post_meta( $formula_id, 'formula_dep_field_ids', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) ) {
			return array();
		}
		return array_values( array_filter( array_map( 'intval', $decoded ) ) );
	}

	public function register_post_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'labels'                => array(
					'name'          => __( 'Fields', 'cortext' ),
					'singular_name' => __( 'Field', 'cortext' ),
					'menu_name'     => __( 'Fields', 'cortext' ),
					'add_new_item'  => __( 'Add New Field', 'cortext' ),
					'edit_item'     => __( 'Edit Field', 'cortext' ),
					'new_item'      => __( 'New Field', 'cortext' ),
					'view_item'     => __( 'View Field', 'cortext' ),
					'search_items'  => __( 'Search Fields', 'cortext' ),
					'all_items'     => __( 'All Fields', 'cortext' ),
				),
				'public'                => false,
				'publicly_queryable'    => false,
				// Properties are edited in their collection, like documents.
				'show_ui'               => false,
				'show_in_menu'          => false,
				'show_in_rest'          => true,
				'rest_base'             => 'crtxt_fields',
				'rest_controller_class' => FieldsPostsController::class,
				'has_archive'           => false,
				'hierarchical'          => false,
				'supports'              => array( 'title', 'custom-fields' ),
				'capability_type'       => 'post',
				'capabilities'          => Document::CAPABILITIES,
				'map_meta_cap'          => true,
				'can_export'            => true,
				'delete_with_user'      => false,
			)
		);

		$this->register_meta();
		$this->register_rest_fields();
	}

	public function register_rest_fields(): void {
		register_rest_field(
			self::POST_TYPE,
			'cortext_capabilities',
			array(
				'get_callback' => array( $this, 'get_rest_capabilities' ),
				'schema'       => array(
					'type'       => 'object',
					'context'    => array( 'view', 'edit' ),
					'readonly'   => true,
					'properties' => array(
						'sortable'   => array(
							'type'     => 'boolean',
							'readonly' => true,
						),
						'filterable' => array(
							'type'     => 'boolean',
							'readonly' => true,
						),
						'operators'  => array(
							'type'     => 'array',
							'readonly' => true,
							'items'    => array(
								'type' => 'string',
							),
						),
					),
				),
			)
		);

		register_rest_field(
			self::POST_TYPE,
			'cortext_formula',
			array(
				'get_callback' => array( $this, 'get_rest_formula' ),
				'schema'       => array(
					'type'       => array( 'object', 'null' ),
					'context'    => array( 'view', 'edit' ),
					'readonly'   => true,
					'properties' => array(
						'expression'    => array(
							'type'     => 'string',
							'readonly' => true,
						),
						'result_type'   => array(
							'type'     => 'string',
							'readonly' => true,
						),
						'is_volatile'   => array(
							'type'     => 'boolean',
							'readonly' => true,
						),
						'dep_field_ids' => array(
							'type'     => 'array',
							'readonly' => true,
							'items'    => array(
								'type' => 'integer',
							),
						),
					),
				),
			)
		);
	}

	/**
	 * Returns query capabilities for one field REST record.
	 *
	 * @param array<string,mixed> $field_record REST post response data.
	 * @return array{sortable:bool,filterable:bool,operators:string[]}
	 */
	public function get_rest_capabilities( array $field_record ): array {
		$field_id = isset( $field_record['id'] ) ? (int) $field_record['id'] : 0;
		$type     = $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';

		return FieldTypeRegistry::capabilities_for_field( $field_id, $type );
	}

	/**
	 * Returns formula metadata for one field REST record.
	 *
	 * Formula edits go through the dedicated formula endpoint so the
	 * compiled AST, dependencies, result type, and volatility stay in sync.
	 *
	 * @param array<string,mixed> $field_record REST post response data.
	 * @return array{expression:string,result_type:string,is_volatile:bool}|null
	 */
	public function get_rest_formula( array $field_record ): ?array {
		$field_id = isset( $field_record['id'] ) ? (int) $field_record['id'] : 0;
		if ( $field_id < 1 || 'formula' !== (string) get_post_meta( $field_id, 'type', true ) ) {
			return null;
		}

		return array(
			'expression'    => (string) get_post_meta( $field_id, 'expression', true ),
			'result_type'   => (string) get_post_meta( $field_id, 'formula_result_type', true ),
			'is_volatile'   => '1' === (string) get_post_meta( $field_id, 'formula_is_volatile', true ),
			'dep_field_ids' => $this->formula_dependency_ids( $field_id ),
		);
	}

	/**
	 * Normalizes formula text without treating operators like HTML.
	 *
	 * `sanitize_textarea_field()` corrupts `<`, `<=`, `>`, and quoted strings
	 * before the compiler sees them. The lexer and compiler handle formula
	 * safety; this callback only removes invalid UTF-8, null bytes, and
	 * platform-specific line endings.
	 *
	 * @param mixed $expression Raw formula text.
	 */
	public static function sanitize_formula_expression( mixed $expression ): string {
		$value = wp_check_invalid_utf8( (string) $expression );
		$value = str_replace( array( "\r\n", "\r" ), "\n", $value );
		$value = str_replace( "\0", '', $value );
		return trim( $value );
	}

	private function register_meta(): void {
		// Formats stay writable here: the format popover saves them straight to
		// meta.
		$string_meta = array(
			'number_format',
			'date_format',
		);

		foreach ( $string_meta as $key ) {
			register_post_meta(
				self::POST_TYPE,
				$key,
				array(
					'type'              => 'string',
					'single'            => true,
					'show_in_rest'      => true,
					'sanitize_callback' => 'sanitize_text_field',
				)
			);
		}

		register_post_meta(
			self::POST_TYPE,
			UniqueIdField::PREFIX_META,
			array(
				'type'              => 'string',
				'single'            => true,
				'show_in_rest'      => true,
				'sanitize_callback' => array( UniqueIdField::class, 'sanitize_prefix' ),
			)
		);

		foreach ( self::STRUCTURAL_STRING_META as $key ) {
			$is_option_list = in_array( $key, array( 'options', 'rollup_target_options' ), true );
			register_post_meta(
				self::POST_TYPE,
				$key,
				array(
					'type'              => 'string',
					'single'            => true,
					'show_in_rest'      => true,
					'sanitize_callback' => $is_option_list
						? array( FieldOptions::class, 'sanitize_meta' )
						: 'sanitize_text_field',
					'auth_callback'     => '__return_false',
				)
			);
		}

		register_post_meta(
			self::POST_TYPE,
			'description',
			array(
				'type'              => 'string',
				'single'            => true,
				'show_in_rest'      => true,
				'sanitize_callback' => 'sanitize_textarea_field',
			)
		);

		// The formula routes compile the text and store all of this together.
		register_post_meta(
			self::POST_TYPE,
			'expression',
			array(
				'type'              => 'string',
				'single'            => true,
				'show_in_rest'      => false,
				'sanitize_callback' => array( self::class, 'sanitize_formula_expression' ),
				'auth_callback'     => '__return_false',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			FieldDefaults::META_KEY,
			array(
				'type'              => 'string',
				'single'            => true,
				'show_in_rest'      => true,
				'sanitize_callback' => array( FieldDefaults::class, 'sanitize_meta_value' ),
			)
		);

		register_post_meta(
			self::POST_TYPE,
			'formula_result_type',
			array(
				'type'              => 'string',
				'single'            => true,
				'show_in_rest'      => false,
				'sanitize_callback' => 'sanitize_text_field',
				'auth_callback'     => '__return_false',
			)
		);

		foreach ( array( 'formula_ast', 'formula_dep_field_ids', 'formula_resolved_refs' ) as $key ) {
			register_post_meta(
				self::POST_TYPE,
				$key,
				array(
					'type'              => 'string',
					'single'            => true,
					'show_in_rest'      => false,
					'sanitize_callback' => static fn( mixed $value ): string => is_string( $value ) ? $value : '',
					'auth_callback'     => '__return_false',
				)
			);
		}

		register_post_meta(
			self::POST_TYPE,
			'related_collection_id',
			array(
				'type'          => 'integer',
				'single'        => true,
				'show_in_rest'  => true,
				'auth_callback' => '__return_false',
			)
		);

		$integer_meta = array(
			'relation_reverse_field_id',
			'rollup_relation_field_id',
			'rollup_target_field_id',
			'rollup_target_related_collection_id',
		);

		foreach ( $integer_meta as $key ) {
			register_post_meta(
				self::POST_TYPE,
				$key,
				array(
					'type'          => 'integer',
					'single'        => true,
					'show_in_rest'  => true,
					'auth_callback' => '__return_false',
				)
			);
		}

		// The field settings save this straight to meta. Rows that already
		// have several people keep them; only new edits are limited.
		register_post_meta(
			self::POST_TYPE,
			self::PERSON_SINGLE_META,
			array(
				'type'         => 'boolean',
				'single'       => true,
				'show_in_rest' => true,
			)
		);

		// Unset means titles, so properties made before the setting get them.
		register_post_meta(
			self::POST_TYPE,
			self::URL_FULL_ADDRESS_META,
			array(
				'type'         => 'boolean',
				'single'       => true,
				'show_in_rest' => true,
			)
		);

		register_post_meta(
			self::POST_TYPE,
			'relation_multiple',
			array(
				'type'          => 'boolean',
				'single'        => true,
				'show_in_rest'  => true,
				'auth_callback' => '__return_false',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			OptionGroups::META_KEY,
			array(
				'type'          => 'boolean',
				'single'        => true,
				'show_in_rest'  => true,
				'auth_callback' => '__return_false',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			self::STARTS_HIDDEN_META,
			array(
				'type'          => 'boolean',
				'single'        => true,
				'show_in_rest'  => true,
				'auth_callback' => '__return_false',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			'rollup_target_relation_multiple',
			array(
				'type'          => 'boolean',
				'single'        => true,
				'show_in_rest'  => true,
				'auth_callback' => '__return_false',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			'rollup_invalid',
			array(
				'type'          => 'string',
				'single'        => true,
				'show_in_rest'  => true,
				'auth_callback' => '__return_false',
			)
		);

		register_post_meta(
			self::POST_TYPE,
			'formula_is_volatile',
			array(
				'type'          => 'boolean',
				'single'        => true,
				'show_in_rest'  => false,
				'auth_callback' => '__return_false',
			)
		);
	}
}
