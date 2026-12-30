<?php
/**
 * REST endpoint for restoring Cortext document revisions.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Editor\RevisionMetaFormat;
use Cortext\Editor\RevisionThrottle;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\TextValue;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\Relations;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class RestoreRevisionController {

	private const NAMESPACE = 'cortext/v1';

	/**
	 * On the revision a restore saves: the revision it restored.
	 */
	public const RESTORED_FROM_META = '_cortext_restored_from';

	/**
	 * On the revision holding the state a restore replaced, where Undo goes.
	 */
	public const BEFORE_RESTORE_META = '_cortext_before_restore';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_action( 'rest_api_init', array( $this, 'register_rest_fields' ) );
	}

	/**
	 * Tells History which revisions a restore made, so it can say so. The
	 * meta keys are protected, so they reach clients only through these.
	 */
	public function register_rest_fields(): void {
		foreach ( get_post_types( array( 'show_in_rest' => true ) ) as $post_type ) {
			if ( ! post_type_supports( $post_type, 'cortext-document' ) ) {
				continue;
			}

			register_rest_field(
				$post_type . '-revision',
				'cortext_restored_from',
				array(
					'get_callback' => static function ( array $revision ): ?int {
						$from = (int) get_post_meta( (int) ( $revision['id'] ?? 0 ), self::RESTORED_FROM_META, true );
						return $from > 0 ? $from : null;
					},
					'schema'       => array(
						'description' => __( 'The revision this one restored, when a restore saved it.', 'cortext' ),
						'type'        => array( 'integer', 'null' ),
						'context'     => array( 'view', 'edit' ),
						'readonly'    => true,
					),
				)
			);
			register_rest_field(
				$post_type . '-revision',
				'cortext_before_restore',
				array(
					'get_callback' => static function ( array $revision ): bool {
						return (bool) get_post_meta( (int) ( $revision['id'] ?? 0 ), self::BEFORE_RESTORE_META, true );
					},
					'schema'       => array(
						'description' => __( 'Whether this revision holds the state a restore replaced.', 'cortext' ),
						'type'        => 'boolean',
						'context'     => array( 'view', 'edit' ),
						'readonly'    => true,
					),
				)
			);
		}
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/restore-revision',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'restore' ),
					'permission_callback' => array( $this, 'can_restore' ),
					'args'                => array(
						'id'          => array(
							'type'     => 'integer',
							'required' => true,
						),
						'revision_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
			)
		);
		// History asks for this as it opens and after each save while open,
		// so the version it marks Current matches the document.
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/settle-revisions',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'settle' ),
					'permission_callback' => array( $this, 'can_settle' ),
					'args'                => array(
						'id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
			)
		);
	}

	public function can_settle( WP_REST_Request $request ): bool|WP_Error {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( 'edit_post', $id );
	}

	public function settle( WP_REST_Request $request ): WP_REST_Response {
		return new WP_REST_Response(
			array( 'saved' => RevisionThrottle::settle( (int) $request->get_param( 'id' ) ) )
		);
	}

	public function can_restore( WP_REST_Request $request ): bool|WP_Error {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! current_user_can( 'edit_post', $id ) ) {
			return false;
		}

		$lock_error = $this->post_lock_error( $id );
		return $lock_error ?? true;
	}

	public function restore( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$post_id     = (int) $request->get_param( 'id' );
		$revision_id = (int) $request->get_param( 'revision_id' );
		$post        = get_post( $post_id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		// Restore writes through wp_update_post and meta calls, which skip the
		// core REST guard, so trashed, archived and locked documents are
		// rejected here.
		$read_only_error = DocumentWriteGuard::read_only_error( $post );
		if ( $read_only_error instanceof WP_Error ) {
			return $read_only_error;
		}

		$lock_error = $this->post_lock_error( $post_id );
		if ( $lock_error instanceof WP_Error ) {
			return $lock_error;
		}

		$revision = $this->get_revision_for_post( $post_id, $revision_id );
		if ( $revision instanceof WP_Error ) {
			return $revision;
		}

		// Load and validate every revision value before the safety snapshot. At
		// the revision cap, that snapshot can prune the selected revision; relation
		// validation must also finish before any part of the document is mutated.
		$restore_plan = $this->prepare_restore_plan( $post_id, $revision );
		if ( $restore_plan instanceof WP_Error ) {
			return $restore_plan;
		}

		$snapshot_id = $this->snapshot_current_state( $post_id );
		if ( $snapshot_id instanceof WP_Error ) {
			return $snapshot_id;
		}
		// WordPress saves no revision when nothing changed since the latest
		// one, as right after a save. That one then holds the state this
		// restore replaces, and is where Undo goes back to.
		if ( 0 === $snapshot_id ) {
			$snapshot_id = $this->latest_revision_id( $post_id );
		}

		// Revision fields come unslashed from get_post(), and wp_update_post()
		// unslashes its input, so re-slash to keep backslashes intact. Mirrors
		// core's wp_restore_post_revision() ("Since data is from DB.").
		//
		// Suppress WordPress's own post_updated revision: it would land between
		// the content write and the meta write, recording restored content
		// against pre-restore metadata. The explicit snapshots on either side of
		// this call already cover the before and after states.
		$updated = RevisionThrottle::with_suppression(
			static fn() => wp_update_post(
				wp_slash(
					array(
						'ID'           => $post_id,
						'post_title'   => $restore_plan['post']['post_title'],
						'post_content' => $restore_plan['post']['post_content'],
						'post_excerpt' => $restore_plan['post']['post_excerpt'],
					)
				),
				true
			)
		);
		if ( $updated instanceof WP_Error ) {
			return $updated;
		}

		$meta_result = $this->apply_restore_plan( $post_id, $restore_plan );

		$restored_snapshot_id = $this->snapshot_current_state( $post_id );
		if ( $restored_snapshot_id instanceof WP_Error ) {
			return $restored_snapshot_id;
		}

		// History says which versions a restore made, and where it came from.
		// A restore that changed nothing saves no version, and marks none.
		if ( $restored_snapshot_id > 0 ) {
			update_metadata( 'post', $restored_snapshot_id, self::RESTORED_FROM_META, $revision_id );
			if ( $snapshot_id > 0 ) {
				update_metadata( 'post', $snapshot_id, self::BEFORE_RESTORE_META, 1 );
			}
		}

		return new WP_REST_Response(
			array(
				'restored'         => $post_id,
				'revision'         => $revision_id,
				'snapshot'         => $snapshot_id,
				'restoredSnapshot' => $restored_snapshot_id,
				'post'             => $this->prepared_post( $post_id ),
				'metaRestored'     => $meta_result,
				'contentOnly'      => $restore_plan['content_only'],
			),
			200
		);
	}

	/**
	 * Returns an error when another user owns the document's active post lock.
	 *
	 * @param int $post_id Document ID.
	 */
	private function post_lock_error( int $post_id ): ?WP_Error {
		$this->ensure_post_lock_functions();
		$locked_user_id = wp_check_post_lock( $post_id );
		if ( ! $locked_user_id ) {
			return null;
		}

		return new WP_Error(
			'cortext_revision_restore_locked_document',
			__( 'Another user is editing this document.', 'cortext' ),
			array(
				'status' => 409,
				'user'   => (int) $locked_user_id,
			)
		);
	}

	private function ensure_post_lock_functions(): void {
		if ( function_exists( 'wp_check_post_lock' ) ) {
			return;
		}

		require_once ABSPATH . 'wp-admin/includes/post.php';
	}

	private function get_revision_for_post( int $post_id, int $revision_id ): WP_Post|WP_Error {
		$revision = get_post( $revision_id );
		if ( ! $revision instanceof WP_Post || 'revision' !== $revision->post_type ) {
			return new WP_Error(
				'cortext_revision_not_found',
				__( 'Version not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$parent_id = (int) wp_is_post_revision( $revision_id );
		if ( $parent_id !== $post_id ) {
			return new WP_Error(
				'cortext_revision_not_for_document',
				__( 'That version belongs to another document.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return $revision;
	}

	/**
	 * The revision WordPress compares the document with before saving a new
	 * one: the newest that isn't an autosave, picked the way
	 * wp_save_post_revision() picks it.
	 *
	 * @param int $post_id Document ID.
	 */
	private function latest_revision_id( int $post_id ): int {
		foreach ( wp_get_post_revisions( $post_id ) as $revision ) {
			if ( str_contains( $revision->post_name, "{$revision->post_parent}-revision" ) ) {
				return (int) $revision->ID;
			}
		}

		return 0;
	}

	private function snapshot_current_state( int $post_id ): int|WP_Error {
		$snapshot_id = RevisionThrottle::with_bypass(
			static fn() => wp_save_post_revision( $post_id )
		);

		if ( $snapshot_id instanceof WP_Error ) {
			return $snapshot_id;
		}

		return (int) $snapshot_id;
	}

	/**
	 * Reads and validates a revision without mutating the live document.
	 *
	 * @param int     $post_id  Document being restored.
	 * @param WP_Post $revision Revision post.
	 * @return array{
	 *     post:array{post_title:string,post_content:string,post_excerpt:string},
	 *     schema:array<string,mixed[]>,
	 *     identity:array<string,mixed[]>,
	 *     fields:array<int,array{type:string,values:mixed[],collection_id:int,relation?:array,coords?:mixed[]|null,guests?:mixed[]}>,
	 *     collections:int[]
	 * }|WP_Error
	 */
	private function prepare_restore_plan( int $post_id, WP_Post $revision ): array|WP_Error {
		$schema_keys   = array( 'cortext_fields', 'cortext_detail_layout' );
		$identity_keys = array( DocumentIdentity::META_KEY, '_thumbnail_id' );
		$revision_id   = (int) $revision->ID;
		$plan          = array(
			'post'         => array(
				'post_title'   => (string) $revision->post_title,
				'post_content' => (string) $revision->post_content,
				'post_excerpt' => (string) $revision->post_excerpt,
			),
			'schema'       => array(),
			'identity'     => array(),
			'fields'       => array(),
			'collections'  => array(),
			'content_only' => false,
		);

		// A revision stored before Cortext revisioned metadata knows nothing
		// about the icon, cover, schema or field values. Treating that silence
		// as "empty" would clear all of them on the live document, so restore
		// the content it does know and leave everything else alone.
		if ( ! RevisionMetaFormat::carries_meta( $revision_id ) ) {
			$plan['content_only'] = true;
			return $plan;
		}

		foreach ( $schema_keys as $key ) {
			// Revisions taken before these keys became revisioned carry no copy
			// at all, and restoring from an absent value would delete a
			// collection's live field schema. An empty list is how an absent key
			// reads, so only replace what the revision actually holds.
			$values = get_post_meta( $revision_id, $key, false );
			if ( array() !== $values ) {
				$plan['schema'][ $key ] = $values;
			}
		}
		$plan['schema'] = $this->filter_revision_schema( $post_id, $plan['schema'] );

		foreach ( $identity_keys as $key ) {
			$plan['identity'][ $key ] = get_post_meta( $revision_id, $key, false );
		}

		// Like a row save, a restore only sets properties of a collection the
		// user can edit. The rest stay as they are, so the restore still
		// applies to everything else and Undo has nothing to bring back.
		$editable = Document::editable_field_ids( ( new Documents() )->find_visible_traits_for_document( get_post( $post_id ) ) );
		foreach ( Document::trait_field_contexts( $post_id ) as $field_id => $collection_id ) {
			$plan['collections'][ $collection_id ] = $collection_id;
			if ( ! isset( $editable[ (int) $field_id ] ) ) {
				continue;
			}

			$field_type = (string) get_post_meta( $field_id, 'type', true );
			// Computed values (rollups, formulas, IDs) are not authored. Writing a
			// revision's copy back would resurrect a stale result or drop an ID
			// the revision predates, so rollups and formulas get recomputed
			// after the fields they depend on land and IDs keep their number.
			if ( '' === $field_type || FieldTypeRegistry::is_computed( $field_type ) ) {
				continue;
			}
			// Links into a collection the user can't read stay as they are,
			// so a restore neither adds nor removes them, and Undo has nothing
			// to bring back.
			if ( 'relation' === $field_type && Relations::targets_hidden_collection( $field_id ) ) {
				continue;
			}

			$key    = Relations::meta_key( $field_id );
			$values = get_post_meta( $revision_id, $key, false );
			$field  = array(
				'type'          => $field_type,
				'values'        => $values,
				'collection_id' => $collection_id,
			);
			if ( 'relation' === $field_type ) {
				$prepared = $this->prepare_relation_restore(
					$post_id,
					$field_id,
					$values,
					array_map( static fn( array $planned ): ?array => $planned['relation'] ?? null, $plan['fields'] )
				);
				if ( $prepared instanceof WP_Error ) {
					return $prepared;
				}
				$field['relation'] = $prepared;
			}
			if ( PlaceValue::TYPE === $field_type ) {
				$field['details'] = $this->place_details_restore( $post_id, $revision_id, $field_id, $values );
			}
			if ( 'person' === $field_type ) {
				// Guests live beside the people the field stores, and come back
				// with them.
				$field['guests'] = get_post_meta( $revision_id, PersonGuests::key( $field_id ), false );
			}
			$plan['fields'][ $field_id ] = $field;
		}

		return $plan;
	}

	/**
	 * Returns the coordinates and address to restore with a place, by meta
	 * key, leaving out the ones to keep as they are.
	 *
	 * They belong to the place text they came with, as in Document's REST
	 * write path. Revisions stored before they were revisioned carry none:
	 * those keep the live ones when the text stays the same and clear them
	 * when it changes.
	 *
	 * @param int     $post_id     Document being restored.
	 * @param int     $revision_id Revision being restored.
	 * @param int     $field_id    Place field ID.
	 * @param mixed[] $values      Place text stored on the revision.
	 * @return array<string,mixed[]>
	 */
	private function place_details_restore( int $post_id, int $revision_id, int $field_id, array $values ): array {
		$live_text = (string) get_post_meta( $post_id, Relations::meta_key( $field_id ), true );
		$same_text = TextValue::normalize( $values[0] ?? '' ) === $live_text;
		$details   = array();
		foreach ( PlaceValue::detail_keys( $field_id ) as $key ) {
			$stored = get_post_meta( $revision_id, $key, false );
			if ( array() !== $stored || ! $same_text ) {
				$details[ $key ] = $stored;
			}
		}
		return $details;
	}

	/**
	 * Prepares a relation field for restore without letting stale targets block it.
	 *
	 * A revision can point at rows that have since been trashed or deleted, and
	 * those fail relation validation. Only the targets that still validate are
	 * linked. A target the live row already links to stays linked, so a restore
	 * never drops a link just because its row sits in Trash.
	 *
	 * @param int     $post_id  Document being restored.
	 * @param int     $field_id Relation field ID.
	 * @param mixed[] $values   Row IDs stored on the revision.
	 * @param array   $planned  Relations the same restore will write, by field ID.
	 * @return array|WP_Error Output of Relations::prepare_relation_update().
	 */
	private function prepare_relation_restore( int $post_id, int $field_id, array $values, array $planned ): array|WP_Error {
		$historical = Relations::normalize_row_ids( $values );
		$linkable   = Relations::rows_in_target_collection(
			Relations::trait_term_id_for_collection( (int) get_post_meta( $field_id, 'related_collection_id', true ) ),
			$historical
		);

		$prepared = Relations::prepare_relation_update( $post_id, $field_id, $linkable, $planned );
		if ( $prepared instanceof WP_Error ) {
			return $prepared;
		}

		$restorable          = array_filter(
			$historical,
			static fn( int $row_id ): bool => in_array( $row_id, $linkable, true )
				|| in_array( $row_id, $prepared['current'], true )
		);
		$prepared['desired'] = Relations::normalize_row_ids( $restorable, $prepared['multiple'] );

		return $prepared;
	}

	/**
	 * Applies a prevalidated restore plan and keeps relation/index side effects in sync.
	 *
	 * @param int   $post_id Document being restored.
	 * @param array $plan    Output from prepare_restore_plan().
	 * @return array{fields:int,relations:int,schema:int,identity:int,formulas:int}
	 */
	private function apply_restore_plan( int $post_id, array $plan ): array {
		$restored = array(
			'fields'    => 0,
			'relations' => 0,
			'schema'    => 0,
			'identity'  => 0,
			'formulas'  => 0,
		);

		foreach ( $plan['schema'] as $key => $values ) {
			$this->replace_meta_values( $post_id, $key, $values );
			++$restored['schema'];
		}

		foreach ( $plan['identity'] as $key => $values ) {
			$this->replace_meta_values( $post_id, $key, $values );
			++$restored['identity'];
		}

		$index = new FieldValueIndex();
		foreach ( $plan['fields'] as $field_id => $field ) {
			if ( 'relation' === $field['type'] ) {
				$prepared = $field['relation'];
				Relations::set_relation_values(
					$post_id,
					$field_id,
					$prepared['desired'],
					$prepared['multiple']
				);
				Relations::apply_relation_pointers( $post_id, $field_id, $prepared );
				++$restored['relations'];
			} else {
				$this->replace_meta_values(
					$post_id,
					Relations::meta_key( $field_id ),
					$field['values']
				);
				foreach ( $field['details'] ?? array() as $detail_key => $stored ) {
					$this->replace_meta_values( $post_id, $detail_key, $stored );
				}
				if ( isset( $field['guests'] ) ) {
					$this->replace_meta_values(
						$post_id,
						PersonGuests::key( $field_id ),
						$field['guests']
					);
				}
				++$restored['fields'];
			}

			$index->index_row_field( $post_id, $field_id, $field['collection_id'] );
		}

		// Mirrors Document::apply_meta_updates(): formulas are materialised from
		// the values that just landed, then indexed from the fresh result.
		foreach ( $plan['collections'] as $collection_id ) {
			FormulaMaterializer::recompute_row( $collection_id, $post_id );
			foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
				if ( 'formula' === (string) get_post_meta( $field_id, 'type', true ) ) {
					$index->index_row_field( $post_id, $field_id, $collection_id );
					++$restored['formulas'];
				}
			}
		}

		return $restored;
	}

	/**
	 * Drops field IDs whose field posts no longer exist from historical schema.
	 *
	 * Keys the revision does not carry are absent here; a layout restored on its
	 * own is validated against the document's live field list instead.
	 *
	 * @param int                   $post_id Document being restored.
	 * @param array<string,mixed[]> $schema  Historical schema metadata.
	 * @return array<string,mixed[]>
	 */
	private function filter_revision_schema( int $post_id, array $schema ): array {
		$field_ids = $schema['cortext_fields'] ?? Document::collection_field_ids( $post_id );
		$valid_ids = array();
		foreach ( $field_ids as $value ) {
			$field_id = (int) $value;
			$field    = get_post( $field_id );
			if ( $field_id > 0 && $field instanceof WP_Post && Field::POST_TYPE === $field->post_type ) {
				$valid_ids[] = $field_id;
			}
		}
		$valid_ids = array_values( array_unique( $valid_ids ) );
		if ( isset( $schema['cortext_fields'] ) ) {
			$schema['cortext_fields'] = array_map( 'strval', $valid_ids );
		}

		if ( ! isset( $schema['cortext_detail_layout'] ) ) {
			return $schema;
		}

		$layouts = array();
		foreach ( $schema['cortext_detail_layout'] as $value ) {
			$layout           = Document::sanitize_detail_layout( $value );
			$layout['fields'] = array_values(
				array_filter(
					$layout['fields'],
					static function ( array $entry ) use ( $valid_ids ): bool {
						if ( ! str_starts_with( $entry['field'], 'field-' ) ) {
							return true;
						}
						return in_array( (int) substr( $entry['field'], 6 ), $valid_ids, true );
					}
				)
			);
			$layouts[]        = $layout;
		}
		$schema['cortext_detail_layout'] = $layouts;

		return $schema;
	}

	/**
	 * Replaces all values for one meta key. The same values are left alone, so
	 * nothing that belongs to them takes this for an edit.
	 *
	 * @param int     $post_id Document ID.
	 * @param string  $key     Meta key.
	 * @param mixed[] $values Revision meta values.
	 */
	private function replace_meta_values( int $post_id, string $key, array $values ): void {
		if ( get_post_meta( $post_id, $key, false ) === $values ) {
			return;
		}
		delete_post_meta( $post_id, $key );
		foreach ( $values as $value ) {
			// $values are already unserialized by get_post_meta(); re-slash so
			// add_post_meta()'s internal unslashing preserves backslashes. No
			// second maybe_unserialize(): that would double-decode a value whose
			// string form looks serialized.
			add_post_meta( $post_id, $key, wp_slash( $value ) );
		}
	}

	/**
	 * Runs the core posts controller so the response can hydrate core-data.
	 *
	 * @param int $post_id Document ID.
	 * @return mixed
	 */
	private function prepared_post( int $post_id ) {
		$post = get_post( $post_id );
		if ( ! $post instanceof WP_Post ) {
			return null;
		}

		$post_type_object = get_post_type_object( $post->post_type );
		$rest_base        = $post_type_object && ! empty( $post_type_object->rest_base )
			? $post_type_object->rest_base
			: $post->post_type;

		$rest_request = new WP_REST_Request( 'GET', '/wp/v2/' . $rest_base . '/' . $post->ID );
		$rest_request->set_param( 'context', 'edit' );
		$response = rest_do_request( $rest_request );
		return $response->is_error() ? null : $response->get_data();
	}
}
