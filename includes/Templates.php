<?php
/**
 * Shared service for Cortext page and row templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldDefaults;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\TextValue;
use Cortext\Frontend\PropertyRenderer;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Template as TemplatePostType;
use Cortext\Rest\RowsController;
use Cortext\Taxonomy\TraitHierarchy;
use WP_Error;
use WP_Post;

final class Templates {

	public const KIND_PAGE = 'page';
	public const KIND_ROW  = 'row';

	public const HEADER_BLOCKS = array(
		'core/post-title',
		'cortext/document-cover',
		'cortext/document-icon',
		'cortext/document-properties',
	);

	public static function sanitize_kind( $value ): string {
		$kind = is_string( $value ) ? sanitize_key( $value ) : '';
		return self::KIND_ROW === $kind ? self::KIND_ROW : self::KIND_PAGE;
	}

	public static function sanitize_field_values( $value ): array {
		if ( is_object( $value ) ) {
			$value = (array) $value;
		}
		if ( ! is_array( $value ) ) {
			return array();
		}

		$sanitized = array();
		foreach ( $value as $key => $raw ) {
			if ( is_string( $key ) && PersonGuests::field_id_for_key( $key ) > 0 ) {
				$sanitized[ $key ] = PersonGuests::normalize( $raw );
				continue;
			}
			if ( is_string( $key ) && PlaceValue::field_id_for_key( $key ) > 0 ) {
				$sanitized[ $key ] = PlaceValue::normalize( $raw, $key );
				continue;
			}
			if ( ! is_string( $key ) || 1 !== preg_match( '/^field-[1-9][0-9]*$/', $key ) ) {
				continue;
			}
			$sanitized[ $key ] = self::sanitize_field_value( $raw );
		}
		return $sanitized;
	}

	private static function sanitize_field_value( $value ) {
		if ( is_array( $value ) ) {
			return array_values(
				array_map(
					static fn( $entry ) => self::sanitize_scalar_field_value( $entry ),
					$value
				)
			);
		}
		return self::sanitize_scalar_field_value( $value );
	}

	private static function sanitize_scalar_field_value( $value ) {
		if ( is_bool( $value ) || is_int( $value ) || is_float( $value ) || null === $value ) {
			return $value;
		}
		return TextValue::normalize( $value );
	}

	/**
	 * Creates a template.
	 *
	 * @param array               $payload Template data from the request.
	 * @param array<string,mixed> $copied  Field values of the template it copies, which it can keep.
	 * @return array|WP_Error The new template.
	 */
	public function create( array $payload, array $copied = array() ) {
		$error = self::new_values_error( self::sanitize_field_values( $payload['field_values'] ?? array() ), $copied );
		if ( $error instanceof WP_Error ) {
			return $error;
		}
		$normalized = $this->normalize_template_payload( $payload, true );
		if ( $normalized instanceof WP_Error ) {
			return $normalized;
		}

		$post_id = wp_insert_post(
			wp_slash(
				array(
					'post_type'    => TemplatePostType::POST_TYPE,
					'post_status'  => 'private',
					'post_title'   => $normalized['title'],
					'post_content' => $normalized['content'],
					'meta_input'   => array(
						TemplatePostType::META_KIND => $normalized['kind'],
						TemplatePostType::META_COLLECTION_ID => $normalized['collection_id'],
						TemplatePostType::META_FIELD_VALUES => $normalized['field_values'],
					),
				)
			),
			true
		);
		if ( $post_id instanceof WP_Error ) {
			return $post_id;
		}

		$post = get_post( (int) $post_id );
		return $post instanceof WP_Post ? $this->format_template( $post ) : $this->insert_failed_error();
	}

	public function update( int $id, array $payload ) {
		$template = $this->get_template_post( $id );
		if ( $template instanceof WP_Error ) {
			return $template;
		}
		// The default decides what New creates for everyone, so changing it
		// takes more than access to the template itself.
		if ( array_key_exists( 'is_default', $payload ) && ! current_user_can( 'edit_others_posts' ) ) {
			return new WP_Error(
				'cortext_template_default_forbidden',
				__( "You can't change the default template.", 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		$current = $this->template_meta( $template );
		$error   = self::new_values_error( self::sanitize_field_values( $payload['field_values'] ?? array() ), $current['field_values'] );
		if ( $error instanceof WP_Error ) {
			return $error;
		}

		$merged = array_merge(
			array(
				'kind'          => $current['kind'],
				'collection_id' => $current['collection_id'],
				'field_values'  => $current['field_values'],
				'title'         => $template->post_title,
				'content'       => $template->post_content,
			),
			$payload
		);

		$normalized = $this->normalize_template_payload( $merged, false );
		if ( $normalized instanceof WP_Error ) {
			return $normalized;
		}

		// The editor saves the title and content on its own. Writing back the
		// values read above would undo a save that lands during this request.
		$post_fields = array();
		if ( array_key_exists( 'title', $payload ) ) {
			$post_fields['post_title'] = $normalized['title'];
		}
		if ( array_key_exists( 'content', $payload ) ) {
			$post_fields['post_content'] = $normalized['content'];
		}
		if ( count( $post_fields ) > 0 ) {
			$result = wp_update_post( wp_slash( array( 'ID' => $id ) + $post_fields ), true );
			if ( $result instanceof WP_Error ) {
				return $result;
			}
		}

		if ( array_key_exists( 'is_default', $payload ) ) {
			$this->set_default( $id, $normalized['kind'], $normalized['collection_id'], rest_sanitize_boolean( $payload['is_default'] ) );
		}

		update_post_meta( $id, TemplatePostType::META_KIND, $normalized['kind'] );
		update_post_meta( $id, TemplatePostType::META_COLLECTION_ID, $normalized['collection_id'] );
		update_post_meta( $id, TemplatePostType::META_FIELD_VALUES, wp_slash( $normalized['field_values'] ) );
		if ( count( $post_fields ) === 0 && array_key_exists( 'field_values', $payload ) ) {
			$this->touch_modified( $id );
		}

		$post = get_post( $id );
		return $post instanceof WP_Post ? $this->format_template( $post ) : $this->template_not_found_error();
	}

	/**
	 * Moves a template's modified date to now when only its defaults change.
	 * Writes the two date columns alone, since saving the post would write
	 * back a title or content the editor may be saving at the same time.
	 *
	 * @param int $id Template id.
	 */
	private function touch_modified( int $id ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->update(
			$wpdb->posts,
			array(
				'post_modified'     => current_time( 'mysql' ),
				'post_modified_gmt' => current_time( 'mysql', true ),
			),
			array( 'ID' => $id )
		);
		clean_post_cache( $id );
	}

	/**
	 * Saves the order of the New menus: each template's `menu_order` becomes
	 * its place in `$ids`. Moving a template isn't editing it, so its edit
	 * date stays.
	 *
	 * @param int[] $ids Template ids in their new order.
	 * @return array<int, int>|WP_Error Each template's place, by id.
	 */
	public function reorder( array $ids ) {
		$ids   = array_values( array_unique( array_map( 'intval', $ids ) ) );
		$posts = array();
		foreach ( $ids as $id ) {
			$post = $this->get_template_post( $id );
			if ( $post instanceof WP_Error ) {
				return $post;
			}
			if ( ! current_user_can( 'edit_post', $id ) ) {
				return new WP_Error(
					'cortext_template_forbidden',
					__( "You can't change the order of these templates.", 'cortext' ),
					array( 'status' => 403 )
				);
			}
			$posts[] = $post;
		}

		// Only the column changes: saving the whole post would move its edit
		// date and could write back a title or content being saved meanwhile.
		global $wpdb;
		$order = array();
		foreach ( $posts as $index => $post ) {
			$order[ (int) $post->ID ] = $index;
			if ( (int) $post->menu_order === $index ) {
				continue;
			}
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$saved = $wpdb->update( $wpdb->posts, array( 'menu_order' => $index ), array( 'ID' => (int) $post->ID ) );
			clean_post_cache( (int) $post->ID );
			if ( false === $saved ) {
				return new WP_Error(
					'cortext_template_order_failed',
					__( "Couldn't save the templates' order.", 'cortext' ),
					array( 'status' => 500 )
				);
			}
		}

		return $order;
	}

	/**
	 * Copies a template's title, content and defaults into a new template.
	 * Defaults for properties the collection no longer has are left out.
	 *
	 * @param int $id Template id.
	 * @return array|WP_Error The new template.
	 */
	public function duplicate( int $id ) {
		$template = $this->get_template_post( $id );
		if ( $template instanceof WP_Error ) {
			return $template;
		}
		$meta = $this->template_meta( $template );
		// The copy is a new template, so it leaves out links the user can't make.
		$field_values = self::KIND_ROW === $meta['kind']
			? self::without_hidden_links( $this->normalize_field_values_for_collection( $meta['collection_id'], $meta['field_values'], false ) )
			: array();
		$title        = trim( (string) $template->post_title );

		return $this->create(
			array(
				'kind'          => $meta['kind'],
				'collection_id' => $meta['collection_id'],
				'field_values'  => $field_values,
				'content'       => $template->post_content,
				'title'         => sprintf(
					/* translators: %s: template title */
					__( 'Copy of %s', 'cortext' ),
					'' === $title ? __( 'Untitled template', 'cortext' ) : $title
				),
			),
			$field_values
		);
	}

	public function instantiate( int $id, array $args = array() ) {
		$template = $this->get_template_post( $id );
		if ( $template instanceof WP_Error ) {
			return $template;
		}
		$meta = $this->template_meta( $template );

		if ( self::KIND_ROW === $meta['kind'] ) {
			return $this->instantiate_row( $template, $meta, $args );
		}

		return $this->instantiate_page( $template, $args );
	}

	public function format_template( WP_Post $template ): array {
		$meta = $this->template_meta( $template );
		return array(
			'id'            => (int) $template->ID,
			'title'         => $template->post_title,
			'content'       => $template->post_content,
			'kind'          => $meta['kind'],
			'collection_id' => $meta['collection_id'] > 0 ? $meta['collection_id'] : null,
			'field_values'  => $meta['field_values'],
			'is_default'    => '1' === (string) get_post_meta( (int) $template->ID, TemplatePostType::META_IS_DEFAULT, true ),
			'modified'      => $template->post_modified_gmt,
		);
	}

	/**
	 * The files and people in a template's defaults the way a document's
	 * `cortext_hydrated_meta` has them; the defaults only keep their IDs.
	 *
	 * @param WP_Post $template Template.
	 * @return array<string,array> By `field-<id>`.
	 */
	public function hydrated_values( WP_Post $template ): array {
		$values = $this->template_meta( $template )['field_values'];
		$out    = array();
		foreach ( $values as $key => $value ) {
			$field_id = str_starts_with( $key, 'field-' ) ? (int) substr( $key, 6 ) : 0;
			$type     = $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';
			$ids      = array_filter( array_map( 'intval', (array) $value ) );
			if ( 'files' === $type ) {
				$out[ $key ] = RowsController::format_files( $ids );
			} elseif ( 'person' === $type ) {
				$out[ $key ] = RowsController::format_people( $ids, PersonGuests::parse( $values[ PersonGuests::key( $field_id ) ] ?? '' ), true, true );
			}
		}
		return $out;
	}

	/**
	 * Checks a template's meta written outside the templates endpoint, merged
	 * over what the template already has, and returns the meta to save.
	 *
	 * @param array        $meta     Meta from the request, by meta key.
	 * @param WP_Post|null $existing The template being updated, or null.
	 * @return array|WP_Error Meta to save, by meta key.
	 */
	public function normalize_meta( array $meta, ?WP_Post $existing ) {
		$current = $existing instanceof WP_Post
			? $this->template_meta( $existing )
			: array(
				'kind'          => self::KIND_PAGE,
				'collection_id' => 0,
				'field_values'  => array(),
			);
		$error   = self::new_values_error( self::sanitize_field_values( $meta[ TemplatePostType::META_FIELD_VALUES ] ?? array() ), $current['field_values'] );
		if ( $error instanceof WP_Error ) {
			return $error;
		}

		$normalized = $this->normalize_template_payload(
			array(
				'kind'          => $meta[ TemplatePostType::META_KIND ] ?? $current['kind'],
				'collection_id' => $meta[ TemplatePostType::META_COLLECTION_ID ] ?? $current['collection_id'],
				'field_values'  => $meta[ TemplatePostType::META_FIELD_VALUES ] ?? $current['field_values'],
			),
			! $existing instanceof WP_Post
		);
		if ( $normalized instanceof WP_Error ) {
			return $normalized;
		}

		// Only what the request sent or what the checks changed, so unchanged
		// meta isn't written again.
		$keys = array(
			'kind'          => TemplatePostType::META_KIND,
			'collection_id' => TemplatePostType::META_COLLECTION_ID,
			'field_values'  => TemplatePostType::META_FIELD_VALUES,
		);
		$out  = array();
		foreach ( $keys as $name => $key ) {
			if ( array_key_exists( $key, $meta ) || $normalized[ $name ] !== $current[ $name ] ) {
				$out[ $key ] = $normalized[ $name ];
			}
		}
		return $out;
	}

	/**
	 * Makes a template the one the New action uses, or stops using it. There
	 * is one default per kind, and for rows one per collection, so setting a
	 * template clears the flag on the others.
	 *
	 * @param int    $id            Template id.
	 * @param string $kind        Template kind.
	 * @param int    $collection_id Collection, for row templates.
	 * @param bool   $is_default    Whether it becomes the default.
	 */
	private function set_default( int $id, string $kind, int $collection_id, bool $is_default ): void {
		if ( ! $is_default ) {
			delete_post_meta( $id, TemplatePostType::META_IS_DEFAULT );
			return;
		}

		$meta_query = array(
			array(
				'key'   => TemplatePostType::META_KIND,
				'value' => $kind,
			),
			array(
				'key'     => TemplatePostType::META_IS_DEFAULT,
				'compare' => 'EXISTS',
			),
		);
		if ( self::KIND_ROW === $kind ) {
			$meta_query[] = array(
				'key'   => TemplatePostType::META_COLLECTION_ID,
				'value' => (string) $collection_id,
			);
		}
		$others = get_posts(
			array(
				'post_type'      => TemplatePostType::POST_TYPE,
				'post_status'    => array( 'private', 'draft', 'publish' ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				'meta_query'     => $meta_query, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
			)
		);
		foreach ( $others as $other_id ) {
			delete_post_meta( (int) $other_id, TemplatePostType::META_IS_DEFAULT );
		}
		update_post_meta( $id, TemplatePostType::META_IS_DEFAULT, '1' );
	}

	private function normalize_template_payload( array $payload, bool $creating ) {
		$kind = self::sanitize_kind( $payload['kind'] ?? self::KIND_PAGE );

		$title = isset( $payload['title'] ) ? trim( (string) $payload['title'] ) : '';
		if ( '' === $title ) {
			$title = $creating ? __( 'Untitled template', 'cortext' ) : '';
		}

		$content       = isset( $payload['content'] ) ? (string) $payload['content'] : '';
		$collection_id = self::KIND_ROW === $kind ? max( 0, (int) ( $payload['collection_id'] ?? 0 ) ) : 0;
		$field_values  = self::KIND_ROW === $kind
			? self::sanitize_field_values( $payload['field_values'] ?? array() )
			: array();

		if ( self::KIND_ROW === $kind ) {
			$collection = $this->validate_collection( $collection_id );
			if ( $collection instanceof WP_Error ) {
				return $collection;
			}
			$normalized_values = $this->normalize_field_values_for_collection( $collection_id, $field_values, $creating );
			if ( $normalized_values instanceof WP_Error ) {
				return $normalized_values;
			}
			$field_values = $normalized_values;
		}

		return array(
			'title'         => $title,
			'content'       => $content,
			'kind'          => $kind,
			'collection_id' => $collection_id,
			'field_values'  => $field_values,
		);
	}

	private function get_template_post( int $id ) {
		$post = get_post( $id );
		if ( ! $post instanceof WP_Post || TemplatePostType::POST_TYPE !== $post->post_type ) {
			return $this->template_not_found_error();
		}
		return $post;
	}

	private function template_meta( WP_Post $template ): array {
		return array(
			'kind'          => self::sanitize_kind( get_post_meta( (int) $template->ID, TemplatePostType::META_KIND, true ) ),
			'collection_id' => max( 0, (int) get_post_meta( (int) $template->ID, TemplatePostType::META_COLLECTION_ID, true ) ),
			'field_values'  => self::sanitize_field_values( get_post_meta( (int) $template->ID, TemplatePostType::META_FIELD_VALUES, true ) ),
		);
	}

	private function instantiate_page( WP_Post $template, array $args ) {
		$parent_id = max( 0, (int) ( $args['parent'] ?? 0 ) );
		if ( $parent_id > 0 ) {
			$parent = get_post( $parent_id );
			if ( ! $parent instanceof WP_Post || Document::POST_TYPE !== $parent->post_type ) {
				return new WP_Error(
					'cortext_template_parent_invalid',
					__( "Couldn't find the parent document.", 'cortext' ),
					array( 'status' => 400 )
				);
			}
			if ( ! current_user_can( 'edit_post', $parent_id ) ) {
				return new WP_Error(
					'cortext_template_parent_forbidden',
					__( "You can't add documents inside this document.", 'cortext' ),
					array( 'status' => 403 )
				);
			}
			$archived = ( new ArchiveCascade() )->archived_container_error( array( $parent_id ) );
			if ( $archived instanceof WP_Error ) {
				return $archived;
			}
		}

		$post_id = wp_insert_post(
			wp_slash(
				array(
					'post_type'    => Document::POST_TYPE,
					// As when creating a document: only one without a title waits
					// as a draft, so its address follows the title it gets.
					'post_status'  => '' === trim( $template->post_title ) ? 'draft' : 'private',
					'post_title'   => $template->post_title,
					'post_content' => $this->starter_content( $template->post_content ),
					'post_parent'  => $parent_id,
				)
			),
			true
		);
		if ( $post_id instanceof WP_Error ) {
			return $post_id;
		}

		return $this->format_document_post( (int) $post_id );
	}

	private function instantiate_row( WP_Post $template, array $meta, array $args ) {
		$collection_id = (int) $meta['collection_id'];
		$collection    = $this->validate_collection( $collection_id );
		if ( $collection instanceof WP_Error ) {
			return $collection;
		}
		// The row also joins every collection this one is a kind of, so the
		// user needs edit access to each, as when creating a row through REST.
		foreach ( TraitHierarchy::closure( array( $collection_id ) ) as $joined_id ) {
			if ( ! current_user_can( 'edit_post', $joined_id ) ) {
				return new WP_Error(
					'cortext_membership_collection_forbidden',
					__( 'You are not allowed to create a row in this collection.', 'cortext' ),
					array( 'status' => rest_authorization_required_code() )
				);
			}
		}
		$archived = ( new ArchiveCascade() )->archived_container_error( array( $collection_id ) );
		if ( $archived instanceof WP_Error ) {
			return $archived;
		}

		$override_values = self::sanitize_field_values( $args['field_values'] ?? array() );
		$template_values = $this->normalize_field_values_for_collection( $collection_id, $meta['field_values'], false );
		$override_values = $this->normalize_field_values_for_collection( $collection_id, $override_values, false );
		$error           = self::files_and_people_error( $override_values, $template_values );
		if ( $error instanceof WP_Error ) {
			return $error;
		}
		// Guests, coordinates and addresses belong to the value they came with.
		foreach ( array_keys( $override_values ) as $key ) {
			$field_id = (int) substr( $key, 6 );
			unset( $template_values[ PersonGuests::key( $field_id ) ] );
			$template_values = array_diff_key( $template_values, array_flip( PlaceValue::detail_keys( $field_id ) ) );
		}
		$field_values = self::without_hidden_links( array_merge( $template_values, $override_values ) );

		$post_id = wp_insert_post(
			wp_slash(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => 'private',
					'post_title'   => $template->post_title,
					'post_content' => $this->starter_content( $template->post_content ),
				)
			),
			true
		);
		if ( $post_id instanceof WP_Error ) {
			return $post_id;
		}
		$post_id = (int) $post_id;

		// Same steps as creating a row through REST: join the collection and
		// the ones it is a kind of, then keep the row out of the page tree.
		$collection_ids = ( new Documents() )->set_memberships( $post_id, array( $collection_id ) );
		if ( $collection_ids instanceof WP_Error ) {
			wp_delete_post( $post_id, true );
			return $collection_ids;
		}
		DocumentPlacement::place_outside_tree( $post_id );

		$this->write_row_field_values( $post_id, $collection_id, $field_values );
		FieldDefaults::apply_to_document( $post_id, $collection_ids, array_keys( $field_values ) );
		foreach ( $collection_ids as $member_collection_id ) {
			Document::materialize_row_formulas( (int) $member_collection_id, $post_id );
		}

		// The template's property references hold placeholders; give them
		// this row's values now that it has them.
		$content = (string) get_post_field( 'post_content', $post_id );
		$filled  = ( new PropertyRenderer() )->with_row_snapshots( $content, $post_id );
		if ( $filled !== $content ) {
			wp_update_post(
				wp_slash(
					array(
						'ID'           => $post_id,
						'post_content' => $filled,
					)
				)
			);
		}

		return $this->format_document_post( $post_id );
	}

	private function validate_collection( int $collection_id ): bool|WP_Error {
		$post = get_post( $collection_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type || ! Document::is_collection( $collection_id ) ) {
			return $this->collection_not_found_error();
		}
		if ( ! current_user_can( 'edit_post', $collection_id ) ) {
			return new WP_Error(
				'cortext_template_collection_forbidden',
				__( "You can't edit this collection.", 'cortext' ),
				array( 'status' => 403 )
			);
		}
		return true;
	}

	private function normalize_field_values_for_collection( int $collection_id, array $values, bool $reject_invalid ) {
		$field_ids = array_flip( Document::collection_field_ids( $collection_id ) );
		$next      = array();

		foreach ( $values as $key => $value ) {
			$guests_of = PersonGuests::field_id_for_key( $key );
			$place_of  = PlaceValue::field_id_for_key( $key );
			if ( $guests_of > 0 || $place_of > 0 ) {
				// Coordinates or an address without their place say nothing.
				$has_owner = $guests_of > 0
					? 'person' === (string) get_post_meta( $guests_of, 'type', true )
					: PlaceValue::TYPE === (string) get_post_meta( $place_of, 'type', true ) && '' !== (string) ( $values[ 'field-' . $place_of ] ?? '' );
				if ( '' !== $value && $has_owner && isset( $field_ids[ $guests_of + $place_of ] ) ) {
					$next[ $key ] = $value;
				}
				continue;
			}

			$field_id = (int) substr( $key, 6 );
			if ( $field_id < 1 || ! isset( $field_ids[ $field_id ] ) ) {
				if ( $reject_invalid ) {
					return $this->invalid_field_error( $key );
				}
				continue;
			}

			$type = (string) get_post_meta( $field_id, 'type', true );
			if ( '' === $type || in_array( $type, array( 'rollup', 'formula' ), true ) ) {
				if ( $reject_invalid ) {
					return $this->invalid_field_error( $key );
				}
				continue;
			}

			$next[ $key ] = $this->normalize_value_for_type( $value, $type );
		}

		return $next;
	}

	/**
	 * Field values without links into collections the user can't read, for
	 * what a template makes: a copy of it, or a row.
	 *
	 * @param array<string,mixed> $values Field values keyed `field-<id>`.
	 * @return array<string,mixed>
	 */
	private static function without_hidden_links( array $values ): array {
		return array_filter(
			$values,
			static fn( $value, $key ): bool => ! self::is_hidden_link_field( (string) $key ),
			ARRAY_FILTER_USE_BOTH
		);
	}

	/**
	 * Whether `$sent` adds a link into a collection the user can't read that
	 * `$stored` doesn't have. Links already stored stay, so saving something
	 * else, or sending them back, is fine.
	 *
	 * @param array<string,mixed> $sent   Field values sent, keyed `field-<id>`.
	 * @param array<string,mixed> $stored Field values the template has.
	 */
	private static function adds_hidden_links( array $sent, array $stored ): bool {
		foreach ( $sent as $key => $value ) {
			if ( self::is_hidden_link_field( (string) $key ) && Relations::adds_links( $value, $stored[ $key ] ?? array() ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Says why the values sent for a template can't be saved, or null when
	 * they can. What the template already has stays.
	 *
	 * @param array<string,mixed> $sent   Field values sent, keyed `field-<id>`.
	 * @param array<string,mixed> $stored Field values the template has.
	 */
	private static function new_values_error( array $sent, array $stored ): ?WP_Error {
		return self::adds_hidden_links( $sent, $stored )
			? Relations::hidden_collection_error()
			: self::files_and_people_error( $sent, $stored );
	}

	/**
	 * Checks the files and people in `$sent` that `$stored` doesn't have, as
	 * when saving them on a document.
	 *
	 * @param array<string,mixed> $sent   Field values sent, keyed `field-<id>`.
	 * @param array<string,mixed> $stored Field values the template has.
	 */
	private static function files_and_people_error( array $sent, array $stored ): ?WP_Error {
		foreach ( $sent as $key => $value ) {
			$field_id = str_starts_with( (string) $key, 'field-' ) ? (int) substr( (string) $key, 6 ) : 0;
			$type     = $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';
			if ( 'files' !== $type && 'person' !== $type ) {
				continue;
			}
			$ids = array_filter( array_map( 'intval', (array) $value ) );
			foreach ( array_diff( $ids, array_map( 'intval', (array) ( $stored[ $key ] ?? array() ) ) ) as $id ) {
				$error = Document::file_or_person_error( (string) $key, $type, $id );
				if ( $error instanceof WP_Error ) {
					return $error;
				}
			}
		}
		return null;
	}

	private static function is_hidden_link_field( string $key ): bool {
		$field_id = str_starts_with( $key, 'field-' ) ? (int) substr( $key, 6 ) : 0;
		return $field_id > 0
			&& 'relation' === (string) get_post_meta( $field_id, 'type', true )
			&& Relations::targets_hidden_collection( $field_id );
	}

	private function normalize_value_for_type( $value, string $type ) {
		$is_list = in_array( $type, array( 'multiselect', 'relation', 'files', 'person' ), true );
		if ( is_array( $value ) && ! $is_list ) {
			// A list saved before the property changed type. Rows converted
			// the same way keep only the first entry, so this does too.
			$value = array_values( $value )[0] ?? null;
		}
		if ( 'checkbox' === $type ) {
			// Numbers, because the editor reads the string '0' as checked.
			return rest_sanitize_boolean( $value ) ? 1 : 0;
		}
		if ( $is_list ) {
			return is_array( $value ) ? array_values( $value ) : array( $value );
		}
		return $value;
	}

	private function write_row_field_values( int $row_id, int $collection_id, array $field_values ): void {
		$index = new FieldValueIndex();
		$store = new FieldValueStore( $index );

		foreach ( $field_values as $key => $value ) {
			if ( ! str_starts_with( $key, 'field-' ) ) {
				update_post_meta( $row_id, $key, wp_slash( $value ) );
				continue;
			}
			$field_id = (int) substr( $key, 6 );
			$type     = (string) get_post_meta( $field_id, 'type', true );
			if ( 'relation' !== $type ) {
				$store->write_value( $row_id, $field_id, $type, $value, $collection_id, 'private' );
				continue;
			}
			// Skip a default the target can't take twice, and one that points
			// at a row deleted after the template was saved.
			if ( ! Relations::reverse_accepts_many( $field_id ) ) {
				continue;
			}
			if ( Relations::sync_relation_value( $row_id, $field_id, $value ) instanceof WP_Error ) {
				continue;
			}
			$index->index_row_field( $row_id, $field_id, $collection_id );
		}
	}

	private function starter_content( string $content ): string {
		if ( '' === trim( $content ) || ! str_contains( $content, '<!-- wp:' ) ) {
			return $content;
		}

		$blocks   = parse_blocks( $content );
		$filtered = array_values(
			array_filter(
				$blocks,
				static fn( array $block ): bool => ! in_array( $block['blockName'] ?? null, self::HEADER_BLOCKS, true )
			)
		);

		return serialize_blocks( $filtered );
	}

	private function format_document_post( int $post_id ) {
		$post = get_post( $post_id );
		if ( ! $post instanceof WP_Post ) {
			return $this->insert_failed_error();
		}

		return array(
			'id'       => (int) $post->ID,
			'title'    => array(
				'raw'      => $post->post_title,
				'rendered' => get_the_title( $post ),
			),
			'slug'     => (string) $post->post_name,
			'restBase' => 'crtxt_documents',
			'type'     => Document::POST_TYPE,
			'parent'   => (int) $post->post_parent,
		);
	}

	private function template_not_found_error(): WP_Error {
		return new WP_Error(
			'cortext_template_not_found',
			__( "Couldn't find that template.", 'cortext' ),
			array( 'status' => 404 )
		);
	}

	private function collection_not_found_error(): WP_Error {
		return new WP_Error(
			'cortext_template_collection_not_found',
			__( "Couldn't find that collection.", 'cortext' ),
			array( 'status' => 404 )
		);
	}

	private function invalid_field_error( string $key ): WP_Error {
		return new WP_Error(
			'cortext_template_field_invalid',
			sprintf(
				/* translators: %s: field key. */
				__( 'Field "%s" is not part of this collection.', 'cortext' ),
				$key
			),
			array(
				'status' => 400,
				'key'    => $key,
			)
		);
	}

	private function insert_failed_error(): WP_Error {
		return new WP_Error(
			'cortext_template_insert_failed',
			__( "Couldn't create the template.", 'cortext' ),
			array( 'status' => 500 )
		);
	}
}
