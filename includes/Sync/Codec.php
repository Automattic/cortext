<?php
/**
 * Snapshot export/import codec for Cortext sync.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\OptionGroups;
use Cortext\Fields\UniqueIdField;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\Formula\FormulaError;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;

final class Codec {

	public const SCHEMA_VERSION = 2;
	public const REV_META_KEY   = 'cortext_sync_rev';

	private const MERGE_APPLY     = 'apply';
	private const MERGE_KEEP      = 'keep';
	private const MERGE_CONFLICT  = 'conflict';
	private const MERGE_UNCHANGED = 'unchanged';

	/**
	 * Largest attachment, in bytes, whose file the desktop transfers. Larger
	 * files are described but never sent, so the reference resolves only if
	 * the media already exists on the destination.
	 */
	private const MEDIA_BYTES_LIMIT = 25 * 1024 * 1024;

	/**
	 * Local attachment IDs referenced by the documents built during an export.
	 *
	 * @var array<int,bool>
	 */
	private array $referenced_attachment_ids = array();

	private const FIELD_META_KEYS = array(
		'type',
		'description',
		'default_value',
		'options',
		OptionGroups::META_KEY,
		'number_format',
		'date_format',
		'expression',
		'related_collection_id',
		'relation_multiple',
		'relation_reverse_field_id',
		'rollup_relation_field_id',
		'rollup_target_field_id',
		'rollup_aggregator',
		'rollup_target_type',
		'rollup_target_options',
		'rollup_target_number_format',
		'rollup_target_date_format',
		'rollup_target_related_collection_id',
		'rollup_target_relation_multiple',
		'rollup_invalid',
		UniqueIdField::PREFIX_META,
	);

	/**
	 * Wire prefix for attachment references outside block attributes: inline
	 * media URLs and `files` property values.
	 */
	private const MEDIA_REF_PREFIX = 'cortext-media://';

	/**
	 * Wire references of a synced formula that could not compile yet, with
	 * the expression they belong to. It is retried on every import and
	 * exported as it arrived until it compiles or its expression changes here.
	 */
	private const PENDING_FORMULA_REFS_META = '_cortext_sync_formula_refs';

	/**
	 * Media blocks and the attribute holding their attachment ID. Gallery
	 * images are `core/image` inner blocks.
	 */
	private const MEDIA_BLOCK_ID_ATTRS = array(
		'core/image'      => 'id',
		'core/cover'      => 'id',
		'core/video'      => 'id',
		'core/audio'      => 'id',
		'core/file'       => 'id',
		'core/media-text' => 'mediaId',
	);

	private const COLLECTION_REFERENCE_META = array(
		'related_collection_id',
		'rollup_target_related_collection_id',
	);

	private const FIELD_REFERENCE_META = array(
		'relation_reverse_field_id',
		'rollup_relation_field_id',
		'rollup_target_field_id',
	);

	private Identity $identity;
	private Instance $instance;
	private Tombstones $tombstones;

	/**
	 * Lookup from sync UUID to local post ID.
	 *
	 * @var array<string,int>
	 */
	private array $uuid_to_post_id = array();

	/**
	 * Lookup from local post ID to sync UUID.
	 *
	 * @var array<int,string>
	 */
	private array $post_id_to_uuid = array();

	/**
	 * Post IDs created as empty shells during the current import.
	 *
	 * @var array<int,true>
	 */
	private array $created_post_ids = array();

	/**
	 * Documents whose content this site's save filters rewrote on import, such
	 * as kses for someone without `unfiltered_html`.
	 *
	 * @var array<int,true>
	 */
	private array $content_reshaped_on_save = array();

	/**
	 * Media UUIDs that could not be made available during the current import.
	 *
	 * Dependent documents stay untouched so a missing attachment cannot clear a
	 * cover, icon, or inline image before the media problem is fixed.
	 *
	 * @var array<string,true>
	 */
	private array $unavailable_media_uuids = array();

	/**
	 * Local entities and revisions captured before the current import writes.
	 *
	 * A row's revision covers its collection's fields, so merge decisions must
	 * not see a collection that this same import already changed.
	 *
	 * @var array<int,array{entity:array<string,mixed>,rev:string}>
	 */
	private array $pre_import_state = array();

	/**
	 * Formula fields applied in the current import, with their wire references.
	 * They compile once every field and collection has landed.
	 *
	 * @var array<int,array<string,array<string,mixed>>>
	 */
	private array $pending_formulas = array();

	/**
	 * Collection UUID that lists each field UUID in the current payload.
	 *
	 * @var array<string,string>
	 */
	private array $field_collections = array();

	/**
	 * File hashes already computed in this request, keyed by path, size and
	 * modification time.
	 *
	 * @var array<string,string>
	 */
	private array $file_hashes = array();

	public function __construct( ?Identity $identity = null, ?Instance $instance = null, ?Tombstones $tombstones = null ) {
		$this->identity   = $identity ?? new Identity();
		$this->instance   = $instance ?? new Instance();
		$this->tombstones = $tombstones ?? new Tombstones();
	}

	/**
	 * Exports the active Cortext graph into a sync snapshot payload.
	 *
	 * @return array<string,mixed>
	 */
	public function export(): array {
		$fields                          = array();
		$documents                       = array();
		$this->referenced_attachment_ids = array();

		foreach ( $this->post_ids( Field::POST_TYPE ) as $field_id ) {
			$entity   = $this->field_entity( $field_id );
			$fields[] = $this->with_revisions( $field_id, $entity );
		}

		foreach ( $this->post_ids( Document::POST_TYPE ) as $document_id ) {
			$entity      = $this->document_entity( $document_id );
			$documents[] = $this->with_revisions( $document_id, $entity );
		}

		$media = array();
		foreach ( array_keys( $this->referenced_attachment_ids ) as $attachment_id ) {
			$entity = $this->media_entity( (int) $attachment_id );
			if ( null !== $entity ) {
				$media[] = $this->with_revisions( (int) $attachment_id, $entity );
			}
		}

		return array(
			'schema_version' => self::SCHEMA_VERSION,
			'instance_uuid'  => $this->instance->uuid(),
			'exported_at'    => gmdate( 'Y-m-d\TH:i:s\Z' ),
			'entities'       => array(
				'fields'    => $fields,
				'documents' => $documents,
				'media'     => $media,
			),
			'tombstones'     => $this->tombstones->all(),
			'resurrections'  => $this->tombstones->resurrections(),
		);
	}

	/**
	 * Returns the current wire revision for a sync entity.
	 *
	 * @param string $uuid Sync entity UUID.
	 * @return string|WP_Error
	 */
	public function revision_for_uuid( string $uuid ): string|WP_Error {
		$post_id = $this->post_id_for_uuid( $uuid );
		if ( $post_id < 1 ) {
			return new WP_Error(
				'cortext_sync_entity_not_found',
				__( 'The sync entity could not be found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$post_type = get_post_type( $post_id );
		if ( Field::POST_TYPE === $post_type ) {
			$entity = $this->field_entity( $post_id );
		} elseif ( Document::POST_TYPE === $post_type ) {
			$entity = $this->document_entity( $post_id );
		} elseif ( 'attachment' === $post_type ) {
			$entity = $this->media_entity( $post_id ) ?? array();
		} else {
			$entity = array();
		}

		if ( empty( $entity ) ) {
			return new WP_Error(
				'cortext_sync_entity_not_supported',
				__( 'This entity cannot be synced.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return $this->entity_hash( $entity );
	}

	/**
	 * Imports a sync snapshot into the active Cortext graph.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 * @return array<string,mixed>|WP_Error
	 */
	public function import( array $payload ): array|WP_Error {
		if ( self::SCHEMA_VERSION !== (int) ( $payload['schema_version'] ?? 0 ) ) {
			return new WP_Error(
				'cortext_sync_unsupported_schema',
				__( 'Unsupported sync snapshot version.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$entities            = is_array( $payload['entities'] ?? null ) ? $payload['entities'] : array();
		$fields              = $this->entity_list( $entities['fields'] ?? array() );
		$documents           = $this->entity_list( $entities['documents'] ?? array() );
		$media               = $this->entity_list( $entities['media'] ?? array() );
		$incoming_tombstones = is_array( $payload['tombstones'] ?? null ) ? $payload['tombstones'] : array();
		$incoming_restores   = is_array( $payload['resurrections'] ?? null ) ? $payload['resurrections'] : array();

		$this->created_post_ids         = array();
		$this->content_reshaped_on_save = array();
		$this->unavailable_media_uuids  = array();
		$this->pending_formulas         = array();
		$this->field_collections        = array();
		foreach ( $documents as $document ) {
			foreach ( (array) ( $document['collection_field_uuids'] ?? array() ) as $field_uuid ) {
				$this->field_collections[ (string) $field_uuid ] = (string) ( $document['uuid'] ?? '' );
			}
		}
		$this->prime_uuid_map();

		$summary = array(
			'applied'   => 0,
			'skipped'   => 0,
			'deleted'   => 0,
			'kept'      => array(),
			'accepted'  => array(),
			'conflicts' => array(),
			'errors'    => array(),
		);

		// Media first so document icons, covers, and inline images can resolve
		// their UUID references to the local attachments below.
		$media_summary        = $this->import_media( $media );
		$summary['kept']      = array_merge( $summary['kept'], $media_summary['kept'] );
		$summary['accepted']  = array_merge( $summary['accepted'], $media_summary['accepted'] );
		$summary['conflicts'] = array_merge( $summary['conflicts'], $media_summary['conflicts'] );
		$summary['errors']    = array_merge( $summary['errors'], $media_summary['errors'] );

		// Deletions propagate as trash and are remembered locally, so a tombstoned
		// entity is neither recreated nor reapplied below.
		$this->tombstones->merge( $incoming_tombstones, $incoming_restores );
		$summary['deleted']  = $this->apply_tombstones( $incoming_tombstones );
		$summary['restored'] = $this->apply_resurrections( $incoming_restores );
		$tombstoned          = $this->tombstones->uuid_set();
		$ignored_deletions   = $this->ignored_stale_deletions( $incoming_tombstones, $incoming_restores );
		$this->capture_pre_import_state( array_merge( $fields, $documents ) );

		$failed_uuids = array();
		$new_entities = array();
		foreach ( $fields as $field ) {
			$uuid = Identity::sanitize_uuid( (string) ( $field['uuid'] ?? '' ) );
			if ( isset( $tombstoned[ $uuid ] ) || isset( $ignored_deletions[ $uuid ] ) ) {
				continue;
			}
			$result = $this->ensure_post_shell( $field, Field::POST_TYPE );
			if ( $result instanceof WP_Error ) {
				$summary['errors'][]   = $this->error_entry( $field, $result );
				$failed_uuids[ $uuid ] = true;
			} elseif ( isset( $this->created_post_ids[ $result ] ) ) {
				$new_entities[ $uuid ] = array(
					'entity'  => $field,
					'post_id' => $result,
					'type'    => 'field',
				);
			}
		}

		foreach ( $documents as $document ) {
			$uuid = Identity::sanitize_uuid( (string) ( $document['uuid'] ?? '' ) );
			if ( isset( $tombstoned[ $uuid ] ) || isset( $ignored_deletions[ $uuid ] ) ) {
				continue;
			}
			$media_uuid = $this->unavailable_document_media_uuid( $document );
			if ( '' !== $media_uuid && $this->post_id_for_entity( $document ) < 1 ) {
				$summary['errors'][]   = $this->media_dependency_error_entry( $document, $media_uuid );
				$failed_uuids[ $uuid ] = true;
				continue;
			}
			$result = $this->ensure_post_shell( $document, Document::POST_TYPE );
			if ( $result instanceof WP_Error ) {
				$summary['errors'][]   = $this->error_entry( $document, $result );
				$failed_uuids[ $uuid ] = true;
			} elseif ( isset( $this->created_post_ids[ $result ] ) ) {
				$new_entities[ $uuid ] = array(
					'entity'  => $document,
					'post_id' => $result,
					'type'    => 'document',
				);
			}
		}

		$this->prime_uuid_map();

		// New entities are applied before existing posts are touched. If one fails,
		// its shell and every new dependent can be discarded without leaving local
		// content pointing at a half-created item.
		foreach ( array( 'field', 'document' ) as $type ) {
			foreach ( $new_entities as $uuid => $pending ) {
				if ( $type !== $pending['type'] || isset( $failed_uuids[ $uuid ] ) ) {
					continue;
				}
				$related_uuid = $this->unavailable_entity_dependency_uuid( $pending['entity'], $failed_uuids );
				if ( '' !== $related_uuid ) {
					$summary['errors'][]   = $this->dependency_error_entry( $pending['entity'], $related_uuid );
					$failed_uuids[ $uuid ] = true;
					$this->discard_created_shell( $pending['post_id'] );
					continue;
				}
				$result = 'field' === $type
					? $this->apply_field_entity( $pending['post_id'], $pending['entity'] )
					: $this->apply_document_entity( $pending['post_id'], $pending['entity'] );
				if ( $result instanceof WP_Error ) {
					$summary['errors'][]   = $this->error_entry( $pending['entity'], $result );
					$failed_uuids[ $uuid ] = true;
					$this->discard_created_shell( $pending['post_id'] );
				}
			}
		}

		do {
			$changed = false;
			foreach ( $new_entities as $uuid => $pending ) {
				if ( isset( $failed_uuids[ $uuid ] ) ) {
					continue;
				}
				$related_uuid = $this->unavailable_entity_dependency_uuid( $pending['entity'], $failed_uuids );
				if ( '' !== $related_uuid ) {
					$summary['errors'][]   = $this->dependency_error_entry( $pending['entity'], $related_uuid );
					$failed_uuids[ $uuid ] = true;
					$this->discard_created_shell( $pending['post_id'] );
					$changed = true;
				}
			}
		} while ( $changed );

		// Revisions are checked once every write has landed. A row's revision
		// covers its collection's fields, and the collection may be applied
		// further down in this same import.
		$to_verify = array();
		foreach ( $new_entities as $uuid => $pending ) {
			if ( isset( $failed_uuids[ $uuid ] ) ) {
				continue;
			}
			$to_verify[] = $pending;
			++$summary['applied'];
		}

		foreach ( $fields as $field ) {
			$uuid = Identity::sanitize_uuid( (string) ( $field['uuid'] ?? '' ) );
			if ( isset( $tombstoned[ $uuid ] ) || isset( $ignored_deletions[ $uuid ] ) || isset( $failed_uuids[ $uuid ] ) || isset( $new_entities[ $uuid ] ) ) {
				continue;
			}
			$post_id = $this->post_id_for_entity( $field );
			if ( $post_id < 1 ) {
				continue;
			}

			$decision = $this->merge_decision( $post_id, $field );
			if ( self::MERGE_CONFLICT === $decision ) {
				// A field carries collection schema, so a divergent copy would
				// corrupt the column graph. Keep the local field and report the
				// conflict for the UI to surface.
				$summary['conflicts'][] = $this->conflict_entry( $field, 'field', 'skipped' );
				++$summary['skipped'];
				continue;
			}
			if ( self::MERGE_KEEP === $decision ) {
				$summary['kept'][] = $this->kept_entry( $field, 'field' );
				++$summary['skipped'];
				continue;
			}
			if ( self::MERGE_UNCHANGED === $decision ) {
				$this->sync_unchanged_entity( $post_id, $field );
				$to_verify[] = $this->pending_entity( $post_id, $field, 'field' );
				++$summary['skipped'];
				continue;
			}

			$related_uuid = $this->unavailable_entity_dependency_uuid( $field, $failed_uuids );
			if ( '' !== $related_uuid ) {
				$summary['errors'][] = $this->dependency_error_entry( $field, $related_uuid );
				continue;
			}
			$result = $this->apply_field_entity( $post_id, $field );
			if ( $result instanceof WP_Error ) {
				$summary['errors'][] = $this->error_entry( $field, $result );
				continue;
			}
			$to_verify[] = $this->pending_entity( $post_id, $field, 'field' );
			++$summary['applied'];
		}

		foreach ( $documents as $document ) {
			$uuid = Identity::sanitize_uuid( (string) ( $document['uuid'] ?? '' ) );
			if ( isset( $tombstoned[ $uuid ] ) || isset( $ignored_deletions[ $uuid ] ) || isset( $failed_uuids[ $uuid ] ) || isset( $new_entities[ $uuid ] ) ) {
				continue;
			}
			$post_id = $this->post_id_for_entity( $document );
			if ( $post_id < 1 ) {
				continue;
			}

			$decision   = $this->merge_decision( $post_id, $document );
			$stale_crdt = self::MERGE_APPLY === $decision && $this->has_local_crdt_content_change( $post_id, $document );
			// A marked document waits for the desktop to save merged CRDT state.
			if ( $stale_crdt && true === ( $document['crdt_merge_available'] ?? false ) ) {
				$decision = self::MERGE_CONFLICT;
			}
			$media_uuid = $this->unavailable_document_media_uuid( $document );
			if ( '' !== $media_uuid && in_array( $decision, array( self::MERGE_APPLY, self::MERGE_CONFLICT ), true ) ) {
				$summary['errors'][] = $this->media_dependency_error_entry( $document, $media_uuid );
				++$summary['skipped'];
				continue;
			}
			if ( self::MERGE_CONFLICT === $decision ) {
				// Collections define schema and a mirror trait term, so they are
				// kept and reported rather than copied.
				if ( ! empty( $document['defines_trait'] ) ) {
					$summary['conflicts'][] = $this->conflict_entry( $document, 'collection', 'skipped' );
					++$summary['skipped'];
					continue;
				}

				// The desktop marks documents only after confirming that their
				// blocks are safe to merge between sites. Keep the local copy
				// untouched while it merges the captured CRDT states out of band.
				if ( true === ( $document['crdt_merge_available'] ?? false ) && '' !== (string) get_post_meta( $post_id, '_crdt_document', true ) ) {
					$summary['conflicts'][] = $this->conflict_entry(
						$document,
						'document',
						'merge_pending',
						array( 'post_id' => $post_id )
					);
					++$summary['skipped'];
					continue;
				}

				$related_uuid = $this->unavailable_entity_dependency_uuid( $document, $failed_uuids );
				if ( '' !== $related_uuid ) {
					$summary['errors'][] = $this->dependency_error_entry( $document, $related_uuid );
					continue;
				}

				// Both sites pick the same winner, so the original converges and
				// the losing version lands in one copy that shares its UUID.
				$local_state   = $this->local_state( $post_id, $document );
				$incoming_rev  = (string) ( $document['rev'] ?? $this->entity_hash( $document ) );
				$incoming_wins = $this->incoming_wins_conflict( $local_state, $document, $incoming_rev );
				// Both sites made this same conflict copy, and its title is translated
				// on each. Settle on one version instead of copying the copy.
				if ( $this->is_same_conflict_copy( $local_state['entity'], $document ) ) {
					if ( $incoming_wins ) {
						$result = $this->apply_document_entity( $post_id, $document );
						if ( $result instanceof WP_Error ) {
							$summary['errors'][] = $this->error_entry( $document, $result );
							continue;
						}
						$to_verify[] = $this->pending_entity( $post_id, $document, 'document' );
						++$summary['applied'];
					} else {
						$summary['kept'][] = $this->kept_entry( $document, 'document' );
						++$summary['skipped'];
					}
					continue;
				}
				$copy = $this->ensure_conflict_copy(
					$incoming_wins ? $local_state['entity'] : $document,
					$uuid,
					$incoming_wins ? $local_state['rev'] : $incoming_rev
				);
				if ( $copy instanceof WP_Error ) {
					$summary['errors'][] = $this->error_entry( $document, $copy );
					continue;
				}
				if ( $incoming_wins ) {
					// The saved CRDT state still holds the losing content. Dropping it
					// lets the editor rebuild from the winning post content.
					delete_post_meta( $post_id, '_crdt_document' );
					$result = $this->apply_document_entity( $post_id, $document );
					if ( $result instanceof WP_Error ) {
						$summary['errors'][] = $this->error_entry( $document, $result );
						continue;
					}
					$to_verify[] = $this->pending_entity( $post_id, $document, 'document' );
				}
				$summary['conflicts'][] = $this->conflict_entry(
					$document,
					'document',
					'copied',
					array(
						'conflict_post_id' => $copy['post_id'],
						'reused'           => $copy['reused'],
						'winner'           => $incoming_wins ? 'incoming' : 'local',
					)
				);
				if ( $incoming_wins || ! $copy['reused'] ) {
					++$summary['applied'];
				} else {
					++$summary['skipped'];
				}
				continue;
			}
			if ( self::MERGE_KEEP === $decision ) {
				$summary['kept'][] = $this->kept_entry( $document, 'document' );
				++$summary['skipped'];
				continue;
			}
			if ( self::MERGE_UNCHANGED === $decision ) {
				$this->sync_unchanged_entity( $post_id, $document );
				$to_verify[] = $this->pending_entity( $post_id, $document, 'document' );
				++$summary['skipped'];
				continue;
			}

			$related_uuid = $this->unavailable_entity_dependency_uuid( $document, $failed_uuids );
			if ( '' !== $related_uuid ) {
				$summary['errors'][] = $this->dependency_error_entry( $document, $related_uuid );
				continue;
			}
			if ( $stale_crdt ) {
				// The saved CRDT state still holds the old content. Dropping it lets
				// the editor rebuild from the incoming post content.
				delete_post_meta( $post_id, '_crdt_document' );
			}
			$result = $this->apply_document_entity( $post_id, $document );
			if ( $result instanceof WP_Error ) {
				$summary['errors'][] = $this->error_entry( $document, $result );
				continue;
			}
			$to_verify[] = $this->pending_entity( $post_id, $document, 'document' );
			++$summary['applied'];
		}

		// Formulas that couldn't compile on an earlier sync try again now.
		$retried = array();
		foreach ( $fields as $field ) {
			$field_id = $this->post_id_for_entity( $field );
			if ( $field_id < 1 || isset( $this->pending_formulas[ $field_id ] ) ) {
				continue;
			}
			$pending_refs = $this->pending_formula_refs( $field_id );
			if ( null !== $pending_refs ) {
				$this->pending_formulas[ $field_id ] = $pending_refs;
				$retried[ $field_id ]                = true;
			}
		}

		$uncompiled = $this->compile_pending_formulas( $to_verify, $retried );
		foreach ( $to_verify as $pending ) {
			if ( isset( $uncompiled[ $pending['post_id'] ] ) ) {
				$summary['errors'][] = $this->error_entry(
					$pending['entity'],
					new WP_Error( 'cortext_sync_formula_not_compiled', __( "This formula couldn't be set up on this site yet. Run sync again.", 'cortext' ) )
				);
			}
			$this->record_accepted_entity( $summary, $pending['post_id'], $pending['entity'], $pending['type'] );
		}

		return $summary;
	}

	/**
	 * Builds a conflict report entry. Every conflict carries the entity title and
	 * a reason so the desktop UI can name what diverged instead of failing
	 * silently.
	 *
	 * @param array<string,mixed> $entity Incoming entity.
	 * @param string              $type   Entity kind: field, collection, document.
	 * @param string              $action What import did: skipped or copied.
	 * @param array<string,mixed> $extra  Extra fields to merge in.
	 * @return array<string,mixed>
	 */
	private function conflict_entry( array $entity, string $type, string $action, array $extra = array() ): array {
		return array_merge(
			array(
				'uuid'   => (string) ( $entity['uuid'] ?? '' ),
				'type'   => $type,
				'action' => $action,
				'title'  => (string) ( $entity['title'] ?? '' ),
				'reason' => 'changed_on_both_sides',
			),
			$extra
		);
	}

	/**
	 * Describes an incoming entity whose local version won the merge.
	 *
	 * @param array<string,mixed> $entity Incoming entity.
	 * @param string              $type   Entity kind.
	 * @return array{uuid:string,type:string}
	 */
	private function kept_entry( array $entity, string $type ): array {
		return array(
			'uuid' => (string) ( $entity['uuid'] ?? '' ),
			'type' => $type,
		);
	}

	/**
	 * Records an incoming revision only when the final wire state matches it.
	 *
	 * @param array<string,mixed> $summary Import summary.
	 * @param int                 $post_id Local post ID.
	 * @param array<string,mixed> $entity  Incoming entity.
	 * @param string              $type    Wire entity type.
	 */
	private function record_accepted_entity( array &$summary, int $post_id, array $entity, string $type ): void {
		$accepted = $this->accepted_entity_entry( $post_id, $entity, $type );
		if ( $accepted instanceof WP_Error ) {
			$summary['errors'][] = $this->error_entry( $entity, $accepted );
			return;
		}
		$summary['accepted'][] = $accepted;
	}

	/**
	 * Builds an acknowledgement only when the stored entity exactly matches it.
	 *
	 * @param int                 $post_id Local post ID.
	 * @param array<string,mixed> $entity  Incoming entity.
	 * @param string              $type    Wire entity type.
	 * @return array{uuid:string,type:string,rev:string}|WP_Error
	 */
	private function accepted_entity_entry( int $post_id, array $entity, string $type ): array|WP_Error {
		$uuid         = (string) ( $entity['uuid'] ?? '' );
		$incoming_rev = (string) ( $entity['rev'] ?? '' );
		$current_rev  = $this->revision_for_uuid( $uuid );
		$stored_revs  = array_values( array_map( 'strval', get_post_meta( $post_id, self::REV_META_KEY, false ) ) );
		if (
			$current_rev instanceof WP_Error ||
			'' === $incoming_rev ||
			! $this->stored_as_received( $post_id, $entity, $incoming_rev, $current_rev ) ||
			array( $incoming_rev ) !== $stored_revs
		) {
			return $current_rev instanceof WP_Error
				? $current_rev
				: new WP_Error(
					'cortext_sync_revision_not_recorded',
					__( 'Cortext could not record the synced revision.', 'cortext' )
				);
		}

		return array(
			'uuid' => $uuid,
			'type' => $type,
			'rev'  => $incoming_rev,
		);
	}

	/**
	 * Whether the stored entity is the incoming one. Saving may rewrite how a
	 * document's markup is written, as kses does for someone without
	 * `unfiltered_html`, as long as it says the same; everything else must
	 * match. The site keeps the incoming revision as its base, so the next
	 * sync sends the rewritten markup back and both sites settle on it.
	 *
	 * @param int                 $post_id      Local post ID.
	 * @param array<string,mixed> $entity       Incoming entity.
	 * @param string              $incoming_rev Incoming revision.
	 * @param string              $current_rev  Revision of the stored entity.
	 */
	private function stored_as_received( int $post_id, array $entity, string $incoming_rev, string $current_rev ): bool {
		if ( hash_equals( $incoming_rev, $current_rev ) ) {
			return true;
		}
		if ( ! isset( $this->content_reshaped_on_save[ $post_id ] ) ) {
			return false;
		}
		$content = (string) ( $this->document_entity( $post_id )['content'] ?? '' );
		if ( ! Markup::equivalent( (string) ( $entity['content'] ?? '' ), $content ) ) {
			return false;
		}
		return hash_equals( $this->entity_hash( array_merge( $entity, array( 'content' => $content ) ) ), $current_rev );
	}

	/**
	 * Returns local post IDs for one syncable post type.
	 *
	 * @param string $post_type Post type slug.
	 * @return int[]
	 */
	private function post_ids( string $post_type ): array {
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'        => $post_type,
					'post_status'      => $this->post_statuses(),
					'fields'           => 'ids',
					'posts_per_page'   => -1,
					'orderby'          => 'ID',
					'order'            => 'ASC',
					'no_found_rows'    => true,
					'suppress_filters' => false,
				)
			)
		);
	}

	/**
	 * Returns post statuses included in sync snapshots.
	 *
	 * @return string[]
	 */
	private function post_statuses(): array {
		return array_values(
			array_filter(
				get_post_stati(),
				static fn( $status ): bool => is_string( $status ) && '' !== $status && 'auto-draft' !== $status
			)
		);
	}

	/**
	 * Builds a field entity for the wire payload.
	 *
	 * @param int $field_id Field post ID.
	 * @return array<string,mixed>
	 */
	private function field_entity( int $field_id ): array {
		$post = get_post( $field_id );
		if ( ! $post instanceof WP_Post ) {
			return array();
		}

		$meta = array();
		foreach ( self::FIELD_META_KEYS as $key ) {
			$value = get_post_meta( $field_id, $key, true );
			if ( '' === $value || null === $value ) {
				continue;
			}

			if ( in_array( $key, self::COLLECTION_REFERENCE_META, true ) ) {
				$uuid = $this->uuid_for_post_id( (int) $value );
				if ( '' !== $uuid ) {
					$meta[ $key ] = $uuid;
				}
				continue;
			}

			if ( in_array( $key, self::FIELD_REFERENCE_META, true ) ) {
				$uuid = $this->uuid_for_post_id( (int) $value );
				if ( '' !== $uuid ) {
					$meta[ $key ] = $uuid;
				}
				continue;
			}

			$meta[ $key ] = $value;
		}

		// The compiled formula stores local field IDs. Its references travel
		// as UUIDs and the receiving site compiles the formula again.
		if ( 'formula' === ( $meta['type'] ?? '' ) ) {
			$pending_refs = $this->pending_formula_refs( $field_id );
			$refs         = $pending_refs ?? $this->formula_refs_to_wire( FormulaCompiler::stored_refs( $field_id ) );
			if ( ! empty( $refs ) ) {
				$meta['formula_refs'] = $refs;
			}
		}

		return array(
			'type'       => 'field',
			'uuid'       => $this->uuid_for_post_id( $field_id ),
			'title'      => (string) $post->post_title,
			'status'     => (string) $post->post_status,
			'menu_order' => (int) $post->menu_order,
			'meta'       => $meta,
		);
	}

	/**
	 * Builds a document entity for the wire payload.
	 *
	 * @param int $document_id Document post ID.
	 * @return array<string,mixed>
	 */
	private function document_entity( int $document_id ): array {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post ) {
			return array();
		}

		$collection_ids = $this->collection_ids_for_document( $document_id );
		usort(
			$collection_ids,
			fn( int $left, int $right ): int => strcmp( $this->uuid_for_post_id( $left ), $this->uuid_for_post_id( $right ) )
		);
		$field_values = array();
		$seen_fields  = array();
		foreach ( $collection_ids as $collection_id ) {
			foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
				if ( isset( $seen_fields[ $field_id ] ) ) {
					continue;
				}
				$seen_fields[ $field_id ] = true;
				$uuid                     = $this->uuid_for_post_id( $field_id );
				// Formula values are recomputed from the row on every read.
				if ( '' === $uuid || 'formula' === (string) get_post_meta( $field_id, 'type', true ) ) {
					continue;
				}
				$field_values[ $uuid ] = $this->field_value_wire_values(
					$field_id,
					get_post_meta( $document_id, 'field-' . $field_id, false )
				);
			}
		}

		$collection_field_uuids = array();
		foreach ( get_post_meta( $document_id, 'cortext_fields', false ) as $field_id ) {
			$uuid = $this->uuid_for_post_id( (int) $field_id );
			if ( '' !== $uuid ) {
				$collection_field_uuids[] = $uuid;
			}
		}
		ksort( $field_values, SORT_STRING );

		$collection_uuids  = array();
		$collection_orders = array();
		foreach ( $collection_ids as $collection_id ) {
			$collection_uuid = $this->uuid_for_post_id( $collection_id );
			if ( '' === $collection_uuid ) {
				continue;
			}
			$collection_uuids[] = $collection_uuid;
			$term_taxonomy_id   = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
			if ( $term_taxonomy_id > 0 ) {
				$collection_orders[ $collection_uuid ] = TraitTaxonomy::member_order( $document_id, $term_taxonomy_id );
			}
		}
		ksort( $collection_orders, SORT_STRING );
		$icon          = (string) get_post_meta( $document_id, 'cortext_document_icon', true );
		$detail_layout = get_post_meta( $document_id, 'cortext_detail_layout', true );

		$content = (string) $post->post_content;

		$entity = array(
			'type'                   => 'document',
			'uuid'                   => $this->uuid_for_post_id( $document_id ),
			'title'                  => (string) $post->post_title,
			'content'                => $this->translate_content_to_wire( $content ),
			'excerpt'                => (string) $post->post_excerpt,
			'status'                 => (string) $post->post_status,
			'parent_uuid'            => $this->uuid_for_post_id( (int) $post->post_parent ),
			'menu_order'             => (int) $post->menu_order,
			'modified_gmt'           => (string) $post->post_modified_gmt,
			'defines_trait'          => Document::is_collection( $document_id ),
			'collection_uuids'       => $collection_uuids,
			'collection_field_uuids' => $collection_field_uuids,
			'field_values'           => $field_values,
			'cover_uuid'             => $this->cover_uuid_for_document( $document_id ),
			'crdt'                   => (string) get_post_meta( $document_id, '_crdt_document', true ),
			'meta'                   => array(
				'cortext_document_icon'      => $this->icon_to_wire( $icon ),
				'cortext_detail_layout'      => $this->translate_detail_layout_to_wire( $detail_layout ),
				Document::SINGULAR_NAME_META => (string) get_post_meta( $document_id, Document::SINGULAR_NAME_META, true ),
				TraitHierarchy::META_KEY     => $this->sorted_uuids( TraitHierarchy::parents( $document_id ) ),
				'cortext_frozen'             => DocumentFreeze::is_frozen( $document_id ),
			),
		);
		if ( ! empty( $collection_orders ) ) {
			$entity['collection_orders'] = $collection_orders;
		}
		$conflict_for = Identity::sanitize_uuid( (string) get_post_meta( $document_id, 'cortext_sync_conflict_for', true ) );
		$conflict_rev = (string) get_post_meta( $document_id, 'cortext_sync_conflict_rev', true );
		if ( '' !== $conflict_for && '' !== $conflict_rev ) {
			$entity['conflict_for_uuid']   = $conflict_for;
			$entity['conflict_source_rev'] = $conflict_rev;
		}
		return $entity;
	}

	/**
	 * Adds base and current revision hashes to an entity.
	 *
	 * @param int                 $post_id Post ID.
	 * @param array<string,mixed> $entity Entity without rev fields.
	 * @return array<string,mixed>
	 */
	private function with_revisions( int $post_id, array $entity ): array {
		$entity['base_rev'] = (string) get_post_meta( $post_id, self::REV_META_KEY, true );
		$entity['rev']      = $this->entity_hash( $entity );
		return $entity;
	}

	/**
	 * Hashes an entity in wire form.
	 *
	 * @param array<string,mixed> $entity Entity payload.
	 */
	private function entity_hash( array $entity ): string {
		// The CRDT blob differs between instances even for identical content
		// (distinct client IDs and clocks), so it never participates in conflict
		// detection; content changes are already reflected by `content`.
		// The edit time only picks a conflict winner. Applying a version always
		// sets a new local edit time.
		unset( $entity['base_rev'], $entity['rev'], $entity['crdt'], $entity['crdt_merge_available'], $entity['modified_gmt'] );
		// An attachment's local upload path may be renamed to avoid a collision.
		// The filename is only a creation hint and is not updated on existing media.
		// Bytes travel only when the other site needs them; `sha256` stands for them.
		if ( 'media' === (string) ( $entity['type'] ?? '' ) ) {
			unset( $entity['filename'], $entity['data'] );
		}
		return hash( 'sha256', (string) wp_json_encode( $this->canonicalize_for_hash( $entity ) ) );
	}

	/**
	 * Sorts associative keys recursively while preserving list order.
	 *
	 * @param mixed $value Value to normalize.
	 * @return mixed
	 */
	private function canonicalize_for_hash( mixed $value ): mixed {
		if ( ! is_array( $value ) ) {
			return $value;
		}

		foreach ( $value as $key => $entry ) {
			$value[ $key ] = $this->canonicalize_for_hash( $entry );
		}
		if ( ! array_is_list( $value ) ) {
			ksort( $value, SORT_STRING );
		}
		return $value;
	}

	/**
	 * Filters raw payload entries to valid entity arrays.
	 *
	 * @param array<int,mixed> $raw Raw entity list.
	 * @return array<int,array<string,mixed>>
	 */
	private function entity_list( array $raw ): array {
		return array_values(
			array_filter(
				$raw,
				static fn( $entity ): bool => is_array( $entity ) && ! empty( $entity['uuid'] )
			)
		);
	}

	private function prime_uuid_map(): void {
		$this->uuid_to_post_id = array();
		$this->post_id_to_uuid = array();

		foreach ( array( Field::POST_TYPE, Document::POST_TYPE ) as $post_type ) {
			foreach ( $this->post_ids( $post_type ) as $post_id ) {
				$uuid = (string) get_post_meta( $post_id, Identity::META_KEY, true );
				if ( '' === Identity::sanitize_uuid( $uuid ) ) {
					$uuid = $this->identity->ensure_post_uuid( $post_id ) ?? '';
				}
				if ( '' !== $uuid ) {
					$this->uuid_to_post_id[ $uuid ]    = $post_id;
					$this->post_id_to_uuid[ $post_id ] = $uuid;
				}
			}
		}
	}

	private function uuid_for_post_id( int $post_id ): string {
		if ( $post_id < 1 ) {
			return '';
		}
		if ( isset( $this->post_id_to_uuid[ $post_id ] ) ) {
			return $this->post_id_to_uuid[ $post_id ];
		}
		$uuid = $this->identity->ensure_post_uuid( $post_id ) ?? '';
		if ( '' !== $uuid ) {
			$this->post_id_to_uuid[ $post_id ] = $uuid;
			$this->uuid_to_post_id[ $uuid ]    = $post_id;
		}
		return $uuid;
	}

	private function post_id_for_uuid( string $uuid ): int {
		$uuid = Identity::sanitize_uuid( $uuid );
		if ( '' === $uuid ) {
			return 0;
		}
		if ( isset( $this->uuid_to_post_id[ $uuid ] ) ) {
			return $this->uuid_to_post_id[ $uuid ];
		}

		$ids = get_posts(
			array(
				'post_type'        => array( Field::POST_TYPE, Document::POST_TYPE, 'attachment' ),
				'post_status'      => $this->post_statuses(),
				'fields'           => 'ids',
				'posts_per_page'   => 1,
				'no_found_rows'    => true,
				'meta_key'         => Identity::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'       => $uuid, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'suppress_filters' => false,
			)
		);

		$post_id = isset( $ids[0] ) ? (int) $ids[0] : 0;
		if ( $post_id > 0 ) {
			$this->uuid_to_post_id[ $uuid ]    = $post_id;
			$this->post_id_to_uuid[ $post_id ] = $uuid;
		}
		return $post_id;
	}

	/**
	 * Resolves a UUID only when it belongs to the expected post type.
	 *
	 * @param string $uuid      Sync UUID.
	 * @param string $post_type Expected post type.
	 */
	private function post_id_for_uuid_of_type( string $uuid, string $post_type ): int {
		$post_id = $this->post_id_for_uuid( $uuid );
		return 0 < $post_id && get_post_type( $post_id ) === $post_type ? $post_id : 0;
	}

	/**
	 * Resolves a payload entity to its local post ID.
	 *
	 * @param array<string,mixed> $entity Entity payload.
	 */
	private function post_id_for_entity( array $entity ): int {
		$post_type = match ( (string) ( $entity['type'] ?? '' ) ) {
			'field' => Field::POST_TYPE,
			'document' => Document::POST_TYPE,
			'media' => 'attachment',
			default => '',
		};
		return '' !== $post_type
			? $this->post_id_for_uuid_of_type( (string) ( $entity['uuid'] ?? '' ), $post_type )
			: 0;
	}

	/**
	 * Ensures a local post exists for an incoming entity.
	 *
	 * @param array<string,mixed> $entity Entity payload.
	 * @param string              $post_type Post type slug.
	 */
	private function ensure_post_shell( array $entity, string $post_type ): int|WP_Error {
		$uuid = Identity::sanitize_uuid( (string) ( $entity['uuid'] ?? '' ) );
		if ( '' === $uuid ) {
			return new WP_Error(
				'cortext_sync_missing_uuid',
				__( 'Sync entity is missing a UUID.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$existing_id = $this->post_id_for_uuid( $uuid );
		if ( $existing_id > 0 ) {
			if ( get_post_type( $existing_id ) !== $post_type ) {
				return new WP_Error(
					'cortext_sync_entity_type_mismatch',
					__( 'This ID already belongs to a different kind of item on this site.', 'cortext' ),
					array( 'status' => 400 )
				);
			}
			return $existing_id;
		}

		$post_id = wp_insert_post(
			array(
				'post_type'    => $post_type,
				'post_status'  => $this->valid_status( (string) ( $entity['status'] ?? 'private' ) ),
				'post_title'   => wp_slash( (string) ( $entity['title'] ?? '' ) ),
				'post_content' => '',
				'post_excerpt' => '',
			),
			true
		);
		if ( $post_id instanceof WP_Error ) {
			return $post_id;
		}

		$post_id = (int) $post_id;
		update_post_meta( $post_id, Identity::META_KEY, $uuid );
		if ( (string) get_post_meta( $post_id, Identity::META_KEY, true ) !== $uuid ) {
			delete_post_meta( $post_id, Identity::META_KEY );
			wp_delete_post( $post_id, true );
			return new WP_Error(
				'cortext_sync_identity_not_recorded',
				__( 'Cortext could not prepare this item for syncing.', 'cortext' )
			);
		}
		$this->created_post_ids[ $post_id ] = true;
		$this->uuid_to_post_id[ $uuid ]     = $post_id;
		$this->post_id_to_uuid[ $post_id ]  = $uuid;
		return $post_id;
	}

	/**
	 * Removes a shell created by this import without recording a local deletion.
	 *
	 * @param int $post_id Shell post ID.
	 */
	private function discard_created_shell( int $post_id ): void {
		if ( ! isset( $this->created_post_ids[ $post_id ] ) ) {
			return;
		}
		$uuid = $this->post_id_to_uuid[ $post_id ] ?? (string) get_post_meta( $post_id, Identity::META_KEY, true );
		delete_post_meta( $post_id, Identity::META_KEY );
		unset( $this->created_post_ids[ $post_id ], $this->post_id_to_uuid[ $post_id ] );
		if ( '' !== $uuid ) {
			unset( $this->uuid_to_post_id[ $uuid ] );
		}
		wp_delete_post( $post_id, true );
	}

	/**
	 * Applies a field entity to a local field post.
	 *
	 * @param int                 $post_id Field post ID.
	 * @param array<string,mixed> $entity Field entity.
	 * @return WP_Error|null
	 */
	private function apply_field_entity( int $post_id, array $entity ): ?WP_Error {
		$result = wp_update_post(
			array(
				'ID'          => $post_id,
				'post_title'  => wp_slash( (string) ( $entity['title'] ?? '' ) ),
				'post_status' => $this->valid_status( (string) ( $entity['status'] ?? 'private' ) ),
				'menu_order'  => (int) ( $entity['menu_order'] ?? 0 ),
			),
			true
		);
		if ( $result instanceof WP_Error ) {
			return $result;
		}

		foreach ( self::FIELD_META_KEYS as $key ) {
			delete_post_meta( $post_id, $key );
		}

		$meta = is_array( $entity['meta'] ?? null ) ? $entity['meta'] : array();
		foreach ( $meta as $key => $value ) {
			if ( in_array( $key, self::COLLECTION_REFERENCE_META, true ) || in_array( $key, self::FIELD_REFERENCE_META, true ) ) {
				$target_type = in_array( $key, self::COLLECTION_REFERENCE_META, true )
					? Document::POST_TYPE
					: Field::POST_TYPE;
				$target_id   = $this->post_id_for_uuid_of_type( (string) $value, $target_type );
				if ( $target_id > 0 ) {
					update_post_meta( $post_id, $key, (string) $target_id );
				}
				continue;
			}

			if ( in_array( $key, self::FIELD_META_KEYS, true ) ) {
				add_post_meta( $post_id, $key, wp_slash( $value ) );
			}
		}
		if ( 'formula' === ( $meta['type'] ?? '' ) ) {
			$this->pending_formulas[ $post_id ] = is_array( $meta['formula_refs'] ?? null ) ? $meta['formula_refs'] : array();
		}

		update_post_meta( $post_id, self::REV_META_KEY, (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) ) );
		return null;
	}

	/**
	 * Applies a document entity to a local document post.
	 *
	 * @param int                 $post_id Document post ID.
	 * @param array<string,mixed> $entity Document entity.
	 * @return WP_Error|null
	 */
	private function apply_document_entity( int $post_id, array $entity ): ?WP_Error {
		$parent_id = $this->post_id_for_uuid_of_type( (string) ( $entity['parent_uuid'] ?? '' ), Document::POST_TYPE );
		$content   = $this->translate_content_from_wire( (string) ( $entity['content'] ?? '' ) );
		// Saving runs the content through this site's filters, such as kses
		// for someone without `unfiltered_html`. Rewritten markup is fine;
		// losing part of the document is not, so nothing is written then.
		$filtered = wp_unslash( (string) sanitize_post_field( 'post_content', wp_slash( $content ), $post_id, 'db' ) );
		if ( ! Markup::equivalent( $content, $filtered ) ) {
			return new WP_Error(
				'cortext_sync_content_filtered',
				__( 'This site would remove part of this document when saving it, so it wasn’t synced. Sync as someone who can add any HTML, like an administrator.', 'cortext' )
			);
		}

		$result = wp_update_post(
			array(
				'ID'           => $post_id,
				'post_title'   => wp_slash( (string) ( $entity['title'] ?? '' ) ),
				'post_status'  => $this->valid_status( (string) ( $entity['status'] ?? 'private' ) ),
				'post_parent'  => $parent_id,
				'menu_order'   => (int) ( $entity['menu_order'] ?? 0 ),
				'post_content' => wp_slash( $content ),
				'post_excerpt' => wp_slash( (string) ( $entity['excerpt'] ?? '' ) ),
			),
			true
		);
		if ( $result instanceof WP_Error ) {
			return $result;
		}
		if ( (string) get_post_field( 'post_content', $post_id, 'raw' ) !== $content ) {
			$this->content_reshaped_on_save[ $post_id ] = true;
		}

		delete_post_meta( $post_id, 'cortext_fields' );
		foreach ( (array) ( $entity['collection_field_uuids'] ?? array() ) as $field_uuid ) {
			$field_id = $this->post_id_for_uuid_of_type( (string) $field_uuid, Field::POST_TYPE );
			if ( $field_id > 0 ) {
				add_post_meta( $post_id, 'cortext_fields', (string) $field_id );
			}
		}

		if ( ! empty( $entity['defines_trait'] ) ) {
			if ( TraitTaxonomy::term_id_for_trait( $post_id ) < 1 ) {
				( new TraitTaxonomy() )->ensure_mirror_term( $post_id );
			}
		}

		$this->apply_document_memberships(
			$post_id,
			$this->collection_uuids_from_entity( $entity ),
			is_array( $entity['collection_orders'] ?? null ) ? $entity['collection_orders'] : array()
		);
		$this->apply_document_cover( $post_id, (string) ( $entity['cover_uuid'] ?? '' ) );
		$this->apply_document_meta( $post_id, is_array( $entity['meta'] ?? null ) ? $entity['meta'] : array() );
		$this->apply_field_values( $post_id, is_array( $entity['field_values'] ?? null ) ? $entity['field_values'] : array() );

		$conflict_for = Identity::sanitize_uuid( (string) ( $entity['conflict_for_uuid'] ?? '' ) );
		$conflict_rev = (string) ( $entity['conflict_source_rev'] ?? '' );
		if ( '' !== $conflict_for && '' !== $conflict_rev ) {
			update_post_meta( $post_id, 'cortext_sync_conflict_for', $conflict_for );
			update_post_meta( $post_id, 'cortext_sync_conflict_rev', $conflict_rev );
		}

		update_post_meta( $post_id, self::REV_META_KEY, (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) ) );
		return null;
	}

	private function apply_document_memberships( int $post_id, array $collection_uuids, array $collection_orders = array() ): void {
		$term_ids                  = array();
		$order_by_term_taxonomy_id = array();
		foreach ( $collection_uuids as $collection_uuid ) {
			$collection_id = $this->post_id_for_uuid_of_type( $collection_uuid, Document::POST_TYPE );
			if ( $collection_id < 1 ) {
				continue;
			}

			$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
			if ( $term_id < 1 ) {
				( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
				$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
			}
			if ( $term_id > 0 ) {
				$term_ids[] = $term_id;
			}
			$term_taxonomy_id = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
			if ( $term_taxonomy_id > 0 && array_key_exists( $collection_uuid, $collection_orders ) ) {
				$order_by_term_taxonomy_id[ $term_taxonomy_id ] = (int) $collection_orders[ $collection_uuid ];
			}
		}
		wp_set_object_terms( $post_id, array_values( array_unique( $term_ids ) ), TraitTaxonomy::TAXONOMY );
		foreach ( $order_by_term_taxonomy_id as $term_taxonomy_id => $order ) {
			TraitTaxonomy::set_member_order( $post_id, (int) $term_taxonomy_id, $order );
		}
	}

	/**
	 * Reads the collections a document belongs to.
	 *
	 * @param array<string,mixed> $entity Document entity.
	 * @return string[]
	 */
	private function collection_uuids_from_entity( array $entity ): array {
		$uuids = is_array( $entity['collection_uuids'] ?? null ) ? $entity['collection_uuids'] : array();

		return array_values(
			array_unique(
				array_filter(
					array_map( static fn( $uuid ): string => Identity::sanitize_uuid( (string) $uuid ), $uuids )
				)
			)
		);
	}

	/**
	 * Points a document at its cover (featured image) by sync UUID, or clears
	 * it when the cover is absent or its media did not sync.
	 *
	 * @param int    $post_id    Document post ID.
	 * @param string $cover_uuid Cover media UUID.
	 */
	private function apply_document_cover( int $post_id, string $cover_uuid ): void {
		$cover_id = $this->post_id_for_uuid_of_type( $cover_uuid, 'attachment' );
		if ( $cover_id > 0 ) {
			set_post_thumbnail( $post_id, $cover_id );
		} else {
			delete_post_thumbnail( $post_id );
		}
	}

	/**
	 * Applies document meta from the wire payload.
	 *
	 * @param int                 $post_id Document post ID.
	 * @param array<string,mixed> $meta Document meta payload.
	 */
	private function apply_document_meta( int $post_id, array $meta ): void {
		$icon = $this->icon_from_wire( (string) ( $meta['cortext_document_icon'] ?? '' ) );
		delete_post_meta( $post_id, 'cortext_document_icon' );
		if ( '' !== $icon ) {
			add_post_meta( $post_id, 'cortext_document_icon', wp_slash( $icon ) );
		}

		$detail_layout = $this->translate_detail_layout_from_wire( $meta['cortext_detail_layout'] ?? array() );
		delete_post_meta( $post_id, 'cortext_detail_layout' );
		if ( ! empty( $detail_layout ) ) {
			add_post_meta( $post_id, 'cortext_detail_layout', wp_slash( $detail_layout ) );
		}

		$singular_name = (string) ( $meta[ Document::SINGULAR_NAME_META ] ?? '' );
		delete_post_meta( $post_id, Document::SINGULAR_NAME_META );
		if ( '' !== $singular_name ) {
			add_post_meta( $post_id, Document::SINGULAR_NAME_META, wp_slash( $singular_name ) );
		}

		$parent_ids = array();
		foreach ( (array) ( $meta[ TraitHierarchy::META_KEY ] ?? array() ) as $uuid ) {
			$parent_id = $this->post_id_for_uuid_of_type( (string) $uuid, Document::POST_TYPE );
			if ( $parent_id > 0 ) {
				$parent_ids[] = $parent_id;
			}
		}
		TraitHierarchy::set_parents( $post_id, $parent_ids );

		if ( true === ( $meta['cortext_frozen'] ?? false ) ) {
			DocumentFreeze::freeze( $post_id );
		} else {
			DocumentFreeze::unfreeze( $post_id );
		}
	}

	/**
	 * Maps local post IDs to UUIDs in a stable order.
	 *
	 * @param int[] $post_ids Local post IDs.
	 * @return string[]
	 */
	private function sorted_uuids( array $post_ids ): array {
		$uuids = array_values( array_filter( array_map( fn( int $id ): string => $this->uuid_for_post_id( $id ), $post_ids ) ) );
		sort( $uuids, SORT_STRING );
		return $uuids;
	}

	/**
	 * Applies row field values from the wire payload.
	 *
	 * @param int                 $post_id Document post ID.
	 * @param array<string,mixed> $field_values Field UUID keyed values.
	 */
	private function apply_field_values( int $post_id, array $field_values ): void {
		foreach ( get_post_meta( $post_id ) as $key => $values ) {
			unset( $values );
			if ( is_string( $key ) && str_starts_with( $key, 'field-' ) ) {
				delete_post_meta( $post_id, $key );
			}
		}

		foreach ( $field_values as $field_uuid => $values ) {
			$field_id = $this->post_id_for_uuid_of_type( (string) $field_uuid, Field::POST_TYPE );
			if ( $field_id < 1 ) {
				continue;
			}
			$key = 'field-' . $field_id;
			delete_post_meta( $post_id, $key );
			$is_files = 'files' === (string) get_post_meta( $field_id, 'type', true );
			foreach ( (array) $values as $value ) {
				$media_uuid = $is_files ? $this->media_ref_uuid( $value ) : '';
				if ( $is_files ) {
					$value = '' !== $media_uuid ? $this->post_id_for_uuid_of_type( $media_uuid, 'attachment' ) : 0;
					if ( $value < 1 ) {
						continue;
					}
					$value = (string) $value;
				} elseif ( $this->field_is_relation( $field_id ) ) {
					$value = $this->post_id_for_uuid_of_type( (string) $value, Document::POST_TYPE );
					if ( $value < 1 ) {
						continue;
					}
					$value = (string) $value;
				}
				add_post_meta( $post_id, $key, wp_slash( $value ) );
			}
			if ( UniqueIdField::TYPE === (string) get_post_meta( $field_id, 'type', true ) ) {
				$this->raise_unique_id_counter( $field_id, (array) $values );
			}
		}
	}

	/**
	 * Keeps an ID property's counter above every number synced in, so the next
	 * row made on this site doesn't reuse one.
	 *
	 * @param int          $field_id ID property.
	 * @param array<mixed> $values   Synced numbers.
	 */
	private function raise_unique_id_counter( int $field_id, array $values ): void {
		$highest = 0;
		foreach ( $values as $value ) {
			$highest = max( $highest, (int) $value );
		}
		if ( $highest > (int) get_post_meta( $field_id, UniqueIdField::LAST_META, true ) ) {
			update_post_meta( $field_id, UniqueIdField::LAST_META, (string) $highest );
		}
	}

	/**
	 * Returns the attachment UUID of a wire media reference, or ''.
	 *
	 * @param mixed $value Wire value.
	 */
	private function media_ref_uuid( mixed $value ): string {
		return is_string( $value ) && str_starts_with( $value, self::MEDIA_REF_PREFIX )
			? Identity::sanitize_uuid( substr( $value, strlen( self::MEDIA_REF_PREFIX ) ) )
			: '';
	}

	/**
	 * Translates a formula's resolved references from local field IDs to UUIDs.
	 *
	 * @param array<string,array<string,mixed>> $refs Stored references.
	 * @return array<string,array<string,mixed>>
	 */
	private function formula_refs_to_wire( array $refs ): array {
		foreach ( $refs as $name => $ref ) {
			if ( isset( $ref['id'] ) ) {
				$refs[ $name ]['id'] = $this->uuid_for_post_id( (int) $ref['id'] );
			}
		}
		ksort( $refs, SORT_STRING );
		return $refs;
	}

	/**
	 * Compiles the formulas of every collection that received a formula, in
	 * dependency order, then stores fresh formula values on the rows this
	 * import touched. Formula values never travel, and filters and sorts
	 * read the stored ones.
	 *
	 * @param array<int,array{entity:array<string,mixed>,post_id:int,type:string}> $applied Entities this import wrote.
	 * @param array<int,true>                                                      $retried Formulas retried from an earlier sync.
	 * @return array<int,true> Synced formula field IDs that could not compile.
	 */
	private function compile_pending_formulas( array $applied, array $retried ): array {
		$uncompiled  = array();
		$collections = array();
		foreach ( array_keys( $this->pending_formulas ) as $field_id ) {
			$collection_id = $this->post_id_for_uuid_of_type( $this->field_collections[ $this->uuid_for_post_id( $field_id ) ] ?? '', Document::POST_TYPE );
			if ( $collection_id < 1 ) {
				$uncompiled[ $field_id ] = true;
				continue;
			}
			$collections[ $collection_id ] = true;
		}

		foreach ( array_keys( $collections ) as $collection_id ) {
			// A formula still stuck from an earlier sync changes nothing, so its
			// collection's values are only recomputed once something lands.
			$changed = false;
			foreach ( $this->formulas_in_dependency_order( $collection_id ) as $field_id => $refs ) {
				$expression = (string) get_post_meta( $field_id, 'expression', true );
				try {
					$compiled = ( new FormulaCompiler() )->compile( $expression, $collection_id, $field_id, $refs );
				} catch ( FormulaError ) {
					if ( isset( $this->pending_formulas[ $field_id ] ) ) {
						$uncompiled[ $field_id ] = true;
						$changed                 = $changed || ! isset( $retried[ $field_id ] );
					}
					continue;
				}
				FormulaCompiler::persist( $field_id, $expression, $compiled );
				if ( isset( $this->pending_formulas[ $field_id ] ) ) {
					delete_post_meta( $field_id, self::PENDING_FORMULA_REFS_META );
					$changed = true;
				}
			}
			if ( $changed ) {
				FormulaMaterializer::recompute_collection( $collection_id );
			}
		}

		foreach ( $applied as $pending ) {
			if ( 'document' !== $pending['type'] ) {
				continue;
			}
			foreach ( $this->collection_ids_for_document( $pending['post_id'] ) as $collection_id ) {
				if ( ! isset( $collections[ $collection_id ] ) ) {
					FormulaMaterializer::recompute_row( $collection_id, $pending['post_id'] );
				}
			}
		}

		foreach ( array_keys( $uncompiled ) as $field_id ) {
			$pending = array(
				'expression' => (string) get_post_meta( $field_id, 'expression', true ),
				'refs'       => $this->pending_formulas[ $field_id ],
			);
			update_post_meta( $field_id, self::PENDING_FORMULA_REFS_META, wp_slash( $pending ) );
		}
		$this->pending_formulas = array();
		return $uncompiled;
	}

	/**
	 * Returns the wire references a formula is still waiting to compile with,
	 * or null. A formula edited here since then, or no longer a formula, drops
	 * them.
	 *
	 * @param int $field_id Field post ID.
	 * @return array<string,array<string,mixed>>|null
	 */
	private function pending_formula_refs( int $field_id ): ?array {
		$pending = get_post_meta( $field_id, self::PENDING_FORMULA_REFS_META, true );
		if ( '' === $pending ) {
			return null;
		}
		if (
			! is_array( $pending ) ||
			! is_array( $pending['refs'] ?? null ) ||
			'formula' !== (string) get_post_meta( $field_id, 'type', true ) ||
			(string) ( $pending['expression'] ?? '' ) !== (string) get_post_meta( $field_id, 'expression', true )
		) {
			delete_post_meta( $field_id, self::PENDING_FORMULA_REFS_META );
			return null;
		}
		return $pending['refs'];
	}

	/**
	 * Lists a collection's formulas with their references, each one after the
	 * formulas it reads, so every formula compiles against its dependencies'
	 * current result types. Synced formulas use the references that arrived.
	 *
	 * @param int $collection_id Collection post ID.
	 * @return array<int,array<string,array<string,mixed>>> Formula field ID => references with local field IDs.
	 */
	private function formulas_in_dependency_order( int $collection_id ): array {
		$refs_by_field = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			if ( 'formula' !== (string) get_post_meta( $field_id, 'type', true ) ) {
				continue;
			}
			if ( ! isset( $this->pending_formulas[ $field_id ] ) ) {
				$refs_by_field[ $field_id ] = FormulaCompiler::stored_refs( $field_id );
				continue;
			}
			$refs = array();
			foreach ( $this->pending_formulas[ $field_id ] as $name => $ref ) {
				if ( is_array( $ref ) && isset( $ref['id'] ) ) {
					$ref['id'] = $this->post_id_for_uuid_of_type( (string) $ref['id'], Field::POST_TYPE );
				}
				$refs[ $name ] = $ref;
			}
			$refs_by_field[ $field_id ] = $refs;
		}

		$ordered = array();
		$visited = array();
		$visit   = function ( int $field_id ) use ( &$visit, &$visited, &$ordered, $refs_by_field ): void {
			if ( isset( $visited[ $field_id ] ) ) {
				return;
			}
			$visited[ $field_id ] = true;
			foreach ( $refs_by_field[ $field_id ] as $ref ) {
				$dependency = (int) ( $ref['id'] ?? 0 );
				if ( isset( $refs_by_field[ $dependency ] ) ) {
					$visit( $dependency );
				}
			}
			$ordered[ $field_id ] = $refs_by_field[ $field_id ];
		};
		foreach ( array_keys( $refs_by_field ) as $field_id ) {
			$visit( $field_id );
		}
		return $ordered;
	}

	/**
	 * Makes sure the losing side of a document conflict has its copy.
	 *
	 * The copy UUID comes from the source UUID and the losing revision, so both
	 * sites create the same document and it syncs as one item. A copy that
	 * already exists, or that someone deleted, is not created again.
	 *
	 * @param array<string,mixed> $loser       Losing version in wire form.
	 * @param string              $source_uuid UUID of the conflicting document.
	 * @param string              $loser_rev   Revision of the losing version.
	 * @return array{post_id:int,reused:bool}|WP_Error
	 */
	private function ensure_conflict_copy( array $loser, string $source_uuid, string $loser_rev ): array|WP_Error {
		$copy_uuid = $this->conflict_copy_uuid( $source_uuid, $loser_rev );
		$existing  = $this->post_id_for_uuid_of_type( $copy_uuid, Document::POST_TYPE );
		if ( $existing > 0 || $this->tombstones->is_deleted( $copy_uuid ) ) {
			return array(
				'post_id' => $existing,
				'reused'  => true,
			);
		}

		$entity = $loser;
		unset( $entity['rev'], $entity['base_rev'], $entity['crdt'], $entity['crdt_merge_available'] );
		$entity['uuid']   = $copy_uuid;
		$entity['status'] = 'private';
		$entity['title']  = sprintf(
			/* translators: %s: conflicting document title */
			__( 'Conflict copy of %s', 'cortext' ),
			'' !== (string) ( $loser['title'] ?? '' ) ? (string) $loser['title'] : __( 'Untitled', 'cortext' )
		);
		$entity['conflict_for_uuid']   = $source_uuid;
		$entity['conflict_source_rev'] = $loser_rev;

		$post_id = $this->ensure_post_shell( $entity, Document::POST_TYPE );
		if ( $post_id instanceof WP_Error ) {
			return $post_id;
		}
		$result = $this->apply_document_entity( $post_id, $entity );
		if ( $result instanceof WP_Error ) {
			$this->discard_created_shell( $post_id );
			return $result;
		}

		return array(
			'post_id' => $post_id,
			'reused'  => false,
		);
	}

	/**
	 * Whether both versions are the same conflict copy, created on each site,
	 * differing only in their translated title.
	 *
	 * @param array<string,mixed> $local    Local document entity.
	 * @param array<string,mixed> $incoming Incoming document entity.
	 */
	private function is_same_conflict_copy( array $local, array $incoming ): bool {
		$source = (string) ( $incoming['conflict_for_uuid'] ?? '' );
		if (
			'' === $source
			|| (string) ( $local['conflict_for_uuid'] ?? '' ) !== $source
			|| (string) ( $local['conflict_source_rev'] ?? '' ) !== (string) ( $incoming['conflict_source_rev'] ?? '' )
		) {
			return false;
		}
		unset( $local['title'], $incoming['title'] );
		return $this->entity_hash( $local ) === $this->entity_hash( $incoming );
	}

	/**
	 * Derives the shared UUID of a conflict copy.
	 *
	 * @param string $source_uuid UUID of the conflicting document.
	 * @param string $loser_rev   Revision of the losing version.
	 */
	private function conflict_copy_uuid( string $source_uuid, string $loser_rev ): string {
		$hex = hash( 'sha256', 'cortext-conflict-copy|' . $source_uuid . '|' . $loser_rev );
		return sprintf(
			'%s-%s-4%s-%s%s-%s',
			substr( $hex, 0, 8 ),
			substr( $hex, 8, 4 ),
			substr( $hex, 13, 3 ),
			dechex( 8 | ( hexdec( $hex[16] ) & 3 ) ),
			substr( $hex, 17, 3 ),
			substr( $hex, 20, 12 )
		);
	}

	/**
	 * Picks the same conflict winner on both sites.
	 *
	 * The version edited last wins. Equal or missing edit times fall back to
	 * the higher revision hash.
	 *
	 * @param array{entity:array<string,mixed>,rev:string} $local_state  Pre-import local state.
	 * @param array<string,mixed>                          $incoming     Incoming document entity.
	 * @param string                                       $incoming_rev Incoming revision.
	 */
	private function incoming_wins_conflict( array $local_state, array $incoming, string $incoming_rev ): bool {
		$order = strcmp( (string) ( $incoming['modified_gmt'] ?? '' ), (string) ( $local_state['entity']['modified_gmt'] ?? '' ) );
		if ( 0 !== $order ) {
			return $order > 0;
		}
		return strcmp( $incoming_rev, $local_state['rev'] ) > 0;
	}

	/**
	 * Captures local entities before this import writes anything.
	 *
	 * @param array<int,array<string,mixed>> $entities Incoming fields and documents.
	 */
	private function capture_pre_import_state( array $entities ): void {
		$this->pre_import_state = array();
		foreach ( $entities as $entity ) {
			$post_id = $this->post_id_for_entity( $entity );
			if ( $post_id > 0 ) {
				$this->local_state( $post_id, $entity );
			}
		}
	}

	/**
	 * Returns the local entity and revision as they were before this import.
	 *
	 * @param int                 $post_id Local post ID.
	 * @param array<string,mixed> $entity  Incoming entity, for its type.
	 * @return array{entity:array<string,mixed>,rev:string}
	 */
	private function local_state( int $post_id, array $entity ): array {
		if ( ! isset( $this->pre_import_state[ $post_id ] ) ) {
			$local                              = 'field' === (string) ( $entity['type'] ?? '' )
				? $this->field_entity( $post_id )
				: $this->document_entity( $post_id );
			$this->pre_import_state[ $post_id ] = array(
				'entity' => $local,
				'rev'    => $this->entity_hash( $local ),
			);
		}
		return $this->pre_import_state[ $post_id ];
	}

	/**
	 * Describes an applied entity whose revision is checked after all writes.
	 *
	 * @param int                 $post_id Local post ID.
	 * @param array<string,mixed> $entity  Incoming entity.
	 * @param string              $type    Wire entity type.
	 * @return array{entity:array<string,mixed>,post_id:int,type:string}
	 */
	private function pending_entity( int $post_id, array $entity, string $type ): array {
		return array(
			'entity'  => $entity,
			'post_id' => $post_id,
			'type'    => $type,
		);
	}

	/**
	 * Decides how to merge one incoming entity with its local counterpart.
	 *
	 * @param int                 $post_id Local post ID.
	 * @param array<string,mixed> $entity Incoming entity.
	 */
	private function merge_decision( int $post_id, array $entity ): string {
		if ( isset( $this->created_post_ids[ $post_id ] ) ) {
			return self::MERGE_APPLY;
		}

		$base_rev       = (string) ( $entity['base_rev'] ?? '' );
		$local_base_rev = (string) get_post_meta( $post_id, self::REV_META_KEY, true );
		$incoming_rev   = (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) );
		$local_rev      = $this->local_state( $post_id, $entity )['rev'];
		// Both sides may independently arrive at the same result. Treat that as
		// convergence even if their recorded bases are missing or differ.
		if ( $incoming_rev === $local_rev ) {
			return self::MERGE_UNCHANGED;
		}

		// Without a shared base there is no safe way to choose a winner for two
		// existing entities that happen to carry the same UUID.
		if ( '' === $base_rev || '' === $local_base_rev || $base_rev !== $local_base_rev ) {
			return self::MERGE_CONFLICT;
		}

		$incoming_changed = $incoming_rev !== $base_rev;
		$local_changed    = $local_rev !== $local_base_rev;

		if ( $incoming_changed && $local_changed ) {
			return self::MERGE_CONFLICT;
		}
		if ( $local_changed ) {
			return self::MERGE_KEEP;
		}

		return self::MERGE_APPLY;
	}

	/**
	 * Decides how to merge an incoming attachment with its local copy.
	 *
	 * @param int                 $attachment_id Local attachment ID.
	 * @param array<string,mixed> $entity        Incoming media entity.
	 */
	private function media_merge_decision( int $attachment_id, array $entity ): string {
		$local_entity = $this->media_entity( $attachment_id );
		if ( null === $local_entity ) {
			return self::MERGE_CONFLICT;
		}

		$base_rev       = (string) ( $entity['base_rev'] ?? '' );
		$local_base_rev = (string) get_post_meta( $attachment_id, self::REV_META_KEY, true );
		$incoming_rev   = (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) );
		$local_rev      = $this->entity_hash( $local_entity );
		if ( $incoming_rev === $local_rev ) {
			return self::MERGE_UNCHANGED;
		}
		if ( '' === $base_rev || '' === $local_base_rev || $base_rev !== $local_base_rev ) {
			return self::MERGE_CONFLICT;
		}

		$incoming_changed = $incoming_rev !== $base_rev;
		$local_changed    = $local_rev !== $local_base_rev;
		if ( $incoming_changed && $local_changed ) {
			return self::MERGE_CONFLICT;
		}
		if ( $local_changed ) {
			return self::MERGE_KEEP;
		}

		return self::MERGE_APPLY;
	}

	/**
	 * Detects an incoming content change that the saved CRDT state does not hold.
	 *
	 * A marked change waits for the desktop runner and becomes merge_pending. An
	 * unmarked change applies and drops the stale CRDT state.
	 *
	 * @param int                 $post_id Local document post ID.
	 * @param array<string,mixed> $entity  Incoming document entity.
	 */
	private function has_local_crdt_content_change( int $post_id, array $entity ): bool {
		$local = $this->local_state( $post_id, $entity )['entity'];
		if ( '' === (string) ( $local['crdt'] ?? '' ) ) {
			return false;
		}

		// Both sides are in wire form. Local post content carries site-local
		// media IDs and URLs that never match the incoming markup.
		return (string) ( $entity['content'] ?? '' ) !== (string) ( $local['content'] ?? '' );
	}

	/**
	 * Advances sync bookkeeping for an otherwise unchanged entity without
	 * rewriting its post or application metadata.
	 *
	 * @param int                 $post_id Local post ID.
	 * @param array<string,mixed> $entity  Incoming entity.
	 */
	private function sync_unchanged_entity( int $post_id, array $entity ): void {
		$rev = (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) );
		if ( (string) get_post_meta( $post_id, self::REV_META_KEY, true ) !== $rev ) {
			update_post_meta( $post_id, self::REV_META_KEY, $rev );
		}
	}

	/**
	 * Builds one import error response entry.
	 *
	 * @param array<string,mixed> $entity Incoming entity.
	 * @param WP_Error            $error Import error.
	 * @return array<string,mixed>
	 */
	private function error_entry( array $entity, WP_Error $error ): array {
		return array(
			'uuid'    => (string) ( $entity['uuid'] ?? '' ),
			'code'    => $error->get_error_code(),
			'message' => $error->get_error_message(),
		);
	}

	/**
	 * Returns the first media UUID that cannot be resolved safely for a document.
	 *
	 * @param array<string,mixed> $entity Incoming document entity.
	 */
	private function unavailable_document_media_uuid( array $entity ): string {
		foreach ( $this->document_media_uuids( $entity ) as $uuid ) {
			if ( isset( $this->unavailable_media_uuids[ $uuid ] ) ) {
				return $uuid;
			}
			$post_id = $this->post_id_for_uuid( $uuid );
			if ( $post_id < 1 || 'attachment' !== get_post_type( $post_id ) ) {
				return $uuid;
			}
		}
		return '';
	}

	/**
	 * Collects cover, icon, and inline-image UUIDs from a wire document.
	 *
	 * @param array<string,mixed> $entity Incoming document entity.
	 * @return string[]
	 */
	private function document_media_uuids( array $entity ): array {
		$uuids = array();
		$cover = Identity::sanitize_uuid( (string) ( $entity['cover_uuid'] ?? '' ) );
		if ( '' !== $cover ) {
			$uuids[ $cover ] = true;
		}

		$meta = is_array( $entity['meta'] ?? null ) ? $entity['meta'] : array();
		$icon = json_decode( (string) ( $meta['cortext_document_icon'] ?? '' ), true );
		if ( is_array( $icon ) && 'image' === (string) ( $icon['type'] ?? '' ) ) {
			$uuid = Identity::sanitize_uuid( (string) ( $icon['uuid'] ?? '' ) );
			if ( '' !== $uuid ) {
				$uuids[ $uuid ] = true;
			}
		}

		foreach ( (array) ( $entity['field_values'] ?? array() ) as $values ) {
			foreach ( (array) $values as $value ) {
				$uuid = $this->media_ref_uuid( $value );
				if ( '' !== $uuid ) {
					$uuids[ $uuid ] = true;
				}
			}
		}

		$walk = static function ( array $blocks ) use ( &$walk, &$uuids ): void {
			foreach ( $blocks as $block ) {
				$id_attr = self::MEDIA_BLOCK_ID_ATTRS[ (string) ( $block['blockName'] ?? '' ) ] ?? '';
				if ( '' !== $id_attr ) {
					$uuid = Identity::sanitize_uuid( (string) ( $block['attrs'][ $id_attr ] ?? '' ) );
					if ( '' !== $uuid ) {
						$uuids[ $uuid ] = true;
					}
				}
				if ( is_array( $block['innerBlocks'] ?? null ) ) {
					$walk( $block['innerBlocks'] );
				}
			}
		};
		$walk( parse_blocks( (string) ( $entity['content'] ?? '' ) ) );

		return array_keys( $uuids );
	}

	/**
	 * Reports a document that was deliberately left untouched with its media UUID.
	 *
	 * @param array<string,mixed> $entity    Incoming document entity.
	 * @param string              $media_uuid Unavailable media UUID.
	 * @return array<string,mixed>
	 */
	private function media_dependency_error_entry( array $entity, string $media_uuid ): array {
		return array(
			'uuid'         => (string) ( $entity['uuid'] ?? '' ),
			'code'         => 'cortext_sync_media_dependency_unavailable',
			'message'      => __( 'This document was left unchanged because one of its media files could not be transferred.', 'cortext' ),
			'related_uuid' => $media_uuid,
		);
	}

	/**
	 * Returns the first related item that cannot be resolved to its expected type.
	 *
	 * @param array<string,mixed> $entity       Incoming entity.
	 * @param array<string,true>  $failed_uuids UUIDs that failed earlier in this import.
	 */
	private function unavailable_entity_dependency_uuid( array $entity, array $failed_uuids ): string {
		foreach ( $this->entity_dependency_refs( $entity ) as $reference ) {
			$uuid      = $reference['uuid'];
			$post_type = $reference['post_type'];
			if (
				isset( $failed_uuids[ $uuid ] ) ||
				( 'attachment' === $post_type && isset( $this->unavailable_media_uuids[ $uuid ] ) ) ||
				$this->post_id_for_uuid_of_type( $uuid, $post_type ) < 1
			) {
				return $uuid;
			}
		}
		return '';
	}

	/**
	 * Lists typed UUID references that must exist before an entity can be applied.
	 *
	 * @param array<string,mixed> $entity Incoming entity.
	 * @return array<int,array{uuid:string,post_type:string}>
	 */
	private function entity_dependency_refs( array $entity ): array {
		$references = array();
		$add        = static function ( mixed $value, string $post_type ) use ( &$references ): void {
			$uuid = Identity::sanitize_uuid( (string) $value );
			if ( '' !== $uuid ) {
				$references[ $post_type . ':' . $uuid ] = array(
					'uuid'      => $uuid,
					'post_type' => $post_type,
				);
			}
		};

		if ( 'field' === (string) ( $entity['type'] ?? '' ) ) {
			$meta = is_array( $entity['meta'] ?? null ) ? $entity['meta'] : array();
			foreach ( self::COLLECTION_REFERENCE_META as $key ) {
				if ( array_key_exists( $key, $meta ) ) {
					$add( $meta[ $key ], Document::POST_TYPE );
				}
			}
			foreach ( self::FIELD_REFERENCE_META as $key ) {
				if ( array_key_exists( $key, $meta ) ) {
					$add( $meta[ $key ], Field::POST_TYPE );
				}
			}
			return array_values( $references );
		}

		if ( 'document' !== (string) ( $entity['type'] ?? '' ) ) {
			return array();
		}

		$add( $entity['parent_uuid'] ?? '', Document::POST_TYPE );
		foreach ( $this->collection_uuids_from_entity( $entity ) as $uuid ) {
			$add( $uuid, Document::POST_TYPE );
		}
		foreach ( array_keys( is_array( $entity['collection_orders'] ?? null ) ? $entity['collection_orders'] : array() ) as $uuid ) {
			$add( $uuid, Document::POST_TYPE );
		}
		foreach ( (array) ( $entity['collection_field_uuids'] ?? array() ) as $uuid ) {
			$add( $uuid, Field::POST_TYPE );
		}

		$field_values = is_array( $entity['field_values'] ?? null ) ? $entity['field_values'] : array();
		foreach ( $field_values as $field_uuid => $values ) {
			$add( $field_uuid, Field::POST_TYPE );
			$field_id = $this->post_id_for_uuid_of_type( (string) $field_uuid, Field::POST_TYPE );
			if ( $field_id > 0 && $this->field_is_relation( $field_id ) ) {
				foreach ( (array) $values as $value ) {
					$add( $value, Document::POST_TYPE );
				}
			}
		}

		foreach ( $this->document_media_uuids( $entity ) as $uuid ) {
			$add( $uuid, 'attachment' );
		}

		$meta = is_array( $entity['meta'] ?? null ) ? $entity['meta'] : array();
		foreach ( (array) ( $meta[ TraitHierarchy::META_KEY ] ?? array() ) as $uuid ) {
			$add( $uuid, Document::POST_TYPE );
		}
		$this->collect_field_reference_tokens( $meta['cortext_detail_layout'] ?? array(), $add );
		$this->collect_data_view_dependencies( (string) ( $entity['content'] ?? '' ), $add );

		return array_values( $references );
	}

	/**
	 * Collects field UUIDs from known field-token containers.
	 *
	 * @param mixed    $value Nested layout or DataViews value.
	 * @param callable $add   Typed-reference collector.
	 */
	private function collect_field_reference_tokens( mixed $value, callable $add ): void {
		if ( ! is_array( $value ) ) {
			return;
		}
		foreach ( $value as $key => $entry ) {
			if ( 'field' === $key && is_string( $entry ) ) {
				$add( str_starts_with( $entry, 'field-' ) ? substr( $entry, 6 ) : $entry, Field::POST_TYPE );
			}
			$this->collect_field_reference_tokens( $entry, $add );
		}
	}

	/**
	 * Collects collection and field references from Cortext data-view blocks.
	 *
	 * @param string   $content Serialized block content.
	 * @param callable $add     Typed-reference collector.
	 */
	private function collect_data_view_dependencies( string $content, callable $add ): void {
		$walk = function ( array $blocks ) use ( &$walk, $add ): void {
			foreach ( $blocks as $block ) {
				if ( 'cortext/data-view' === (string) ( $block['blockName'] ?? '' ) ) {
					$attrs = is_array( $block['attrs'] ?? null ) ? $block['attrs'] : array();
					$add( $attrs['collectionId'] ?? '', Document::POST_TYPE );
					$this->collect_data_view_field_references( is_array( $attrs['view'] ?? null ) ? $attrs['view'] : array(), $add );
				}
				if ( is_array( $block['innerBlocks'] ?? null ) ) {
					$walk( $block['innerBlocks'] );
				}
			}
		};
		$walk( parse_blocks( $content ) );
	}

	/**
	 * Collects only schema-defined DataViews field positions, not filter values.
	 *
	 * @param array<string,mixed> $view DataViews view state.
	 * @param callable            $add  Typed-reference collector.
	 */
	private function collect_data_view_field_references( array $view, callable $add ): void {
		$add_token = static function ( mixed $value ) use ( $add ): void {
			if ( is_string( $value ) && str_starts_with( $value, 'field-' ) ) {
				$add( substr( $value, 6 ), Field::POST_TYPE );
			}
		};
		foreach ( array( 'groupByField', 'titleField', 'mediaField', 'descriptionField' ) as $key ) {
			$add_token( $view[ $key ] ?? null );
		}
		foreach ( is_array( $view['fields'] ?? null ) ? $view['fields'] : array() as $token ) {
			$add_token( $token );
		}
		if ( is_array( $view['sort'] ?? null ) ) {
			$add_token( $view['sort']['field'] ?? null );
		}
		$this->collect_data_view_filter_references( is_array( $view['filters'] ?? null ) ? $view['filters'] : array(), $add_token );
		foreach ( array_keys( is_array( $view['calculations'] ?? null ) ? $view['calculations'] : array() ) as $token ) {
			$add_token( $token );
		}
		foreach ( is_array( $view['fieldsByType'] ?? null ) ? $view['fieldsByType'] : array() as $fields ) {
			foreach ( is_array( $fields ) ? $fields : array() as $token ) {
				$add_token( $token );
			}
		}
		foreach ( array( 'layout', 'layoutByType' ) as $layout_key ) {
			$layouts = is_array( $view[ $layout_key ] ?? null ) ? $view[ $layout_key ] : array();
			if ( 'layout' === $layout_key ) {
				$layouts = array( $layouts );
			}
			foreach ( $layouts as $layout ) {
				if ( ! is_array( $layout ) ) {
					continue;
				}
				foreach ( array_keys( is_array( $layout['styles'] ?? null ) ? $layout['styles'] : array() ) as $token ) {
					$add_token( $token );
				}
				foreach ( is_array( $layout['badgeFields'] ?? null ) ? $layout['badgeFields'] : array() as $token ) {
					$add_token( $token );
				}
			}
		}
	}

	/**
	 * Collects field positions from nested DataViews filters without values.
	 *
	 * @param array<mixed> $filters   Filter node or list of nodes.
	 * @param callable     $add_token Field-token collector.
	 */
	private function collect_data_view_filter_references( array $filters, callable $add_token ): void {
		$add_token( $filters['field'] ?? null );
		if ( is_array( $filters['filters'] ?? null ) ) {
			$this->collect_data_view_filter_references( $filters['filters'], $add_token );
		}
		foreach ( $filters as $key => $entry ) {
			if ( is_int( $key ) && is_array( $entry ) ) {
				$this->collect_data_view_filter_references( $entry, $add_token );
			}
		}
	}

	/**
	 * Reports an entity that stayed untouched because a related item failed.
	 *
	 * @param array<string,mixed> $entity      Incoming entity.
	 * @param string              $related_uuid Unavailable related UUID.
	 * @return array<string,mixed>
	 */
	private function dependency_error_entry( array $entity, string $related_uuid ): array {
		return array(
			'uuid'         => (string) ( $entity['uuid'] ?? '' ),
			'code'         => 'cortext_sync_entity_dependency_unavailable',
			'message'      => __( "Cortext left this item unchanged because a related item couldn't be synced.", 'cortext' ),
			'related_uuid' => $related_uuid,
		);
	}

	/**
	 * Translates local field values into wire values.
	 *
	 * @param int              $field_id Field post ID.
	 * @param array<int,mixed> $values Raw local values.
	 * @return array<int,mixed>
	 */
	private function field_value_wire_values( int $field_id, array $values ): array {
		if ( 'files' === (string) get_post_meta( $field_id, 'type', true ) ) {
			$out = array();
			foreach ( $values as $value ) {
				$this->record_attachment_ref( (int) $value );
				$uuid = $this->uuid_for_post_id( (int) $value );
				if ( '' !== $uuid ) {
					$out[] = self::MEDIA_REF_PREFIX . $uuid;
				}
			}
			return $out;
		}
		if ( ! $this->field_is_relation( $field_id ) ) {
			return array_values( $values );
		}

		$out = array();
		foreach ( $values as $value ) {
			$uuid = $this->uuid_for_post_id( (int) $value );
			if ( '' !== $uuid ) {
				$out[] = $uuid;
			}
		}
		return $out;
	}

	private function field_is_relation( int $field_id ): bool {
		return 'relation' === (string) get_post_meta( $field_id, 'type', true );
	}

	private function collection_uuid_for_document( int $document_id ): string {
		return $this->uuid_for_post_id( $this->collection_id_for_document( $document_id ) );
	}

	private function collection_id_for_document( int $document_id ): int {
		return $this->collection_ids_for_document( $document_id )[0] ?? 0;
	}

	/**
	 * Returns every collection whose trait is applied to a document.
	 *
	 * @param int $document_id Document post ID.
	 * @return int[]
	 */
	private function collection_ids_for_document( int $document_id ): array {
		$terms = wp_get_object_terms(
			$document_id,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'slugs' )
		);
		if ( is_wp_error( $terms ) || ! is_array( $terms ) || empty( $terms ) ) {
			return array();
		}

		$collection_ids = array_values(
			array_unique(
				array_filter(
					array_map( static fn( $slug ): int => TraitTaxonomy::trait_id_from_slug( (string) $slug ), $terms )
				)
			)
		);
		sort( $collection_ids, SORT_NUMERIC );
		return $collection_ids;
	}

	private function translate_detail_layout_to_wire( mixed $value ): mixed {
		return $this->translate_detail_layout( $value, true );
	}

	private function translate_detail_layout_from_wire( mixed $value ): mixed {
		return $this->translate_detail_layout( $value, false );
	}

	private function translate_detail_layout( mixed $value, bool $to_wire ): mixed {
		if ( is_array( $value ) ) {
			$out = array();
			foreach ( $value as $key => $entry ) {
				if ( 'field' === $key && is_string( $entry ) ) {
					$out[ $key ] = $to_wire ? $this->field_ref_to_uuid( $entry ) : $this->field_ref_to_id( $entry );
					continue;
				}
				$out[ $key ] = $this->translate_detail_layout( $entry, $to_wire );
			}
			return $out;
		}
		return $value;
	}

	private function field_ref_to_uuid( string $field_ref ): string {
		if ( str_starts_with( $field_ref, 'field-' ) ) {
			$uuid = $this->uuid_for_post_id( (int) substr( $field_ref, 6 ) );
			return '' !== $uuid ? 'field-' . $uuid : $field_ref;
		}
		if ( ctype_digit( $field_ref ) ) {
			$uuid = $this->uuid_for_post_id( (int) $field_ref );
			return '' !== $uuid ? $uuid : $field_ref;
		}
		return $field_ref;
	}

	private function field_ref_to_id( string $field_ref ): string {
		if ( str_starts_with( $field_ref, 'field-' ) ) {
			$post_id = $this->post_id_for_uuid_of_type( substr( $field_ref, 6 ), Field::POST_TYPE );
			return $post_id > 0 ? 'field-' . $post_id : $field_ref;
		}
		$post_id = $this->post_id_for_uuid_of_type( $field_ref, Field::POST_TYPE );
		return $post_id > 0 ? (string) $post_id : $field_ref;
	}

	private function translate_content_to_wire( string $content ): string {
		return $this->translate_content( $content, true );
	}

	private function translate_content_from_wire( string $content ): string {
		return $this->translate_content( $content, false );
	}

	/**
	 * Rewrites local IDs embedded in block markup to sync UUIDs (and back). A
	 * `cortext/data-view` block stores a collection's local post ID in
	 * `collectionId` and field references as `field-<id>` tokens throughout its
	 * `view` object; image, cover, video, audio, file and media-text blocks
	 * store an attachment ID. Content without any of these blocks is returned
	 * untouched to avoid reserialization drift.
	 *
	 * @param string $content Post content.
	 * @param bool   $to_wire True to translate local IDs to UUIDs.
	 */
	private function translate_content( string $content, bool $to_wire ): string {
		if ( '' === $content || ! preg_match( '#<!-- wp:(cortext/data-view|image|cover|video|audio|file|media-text)\b#', $content ) ) {
			return $content;
		}

		$found = false;
		$walk  = function ( array $block ) use ( &$walk, $to_wire, &$found ): array {
			$name    = (string) ( $block['blockName'] ?? '' );
			$id_attr = self::MEDIA_BLOCK_ID_ATTRS[ $name ] ?? '';
			if ( 'cortext/data-view' === $name && is_array( $block['attrs'] ?? null ) ) {
				$block['attrs'] = $this->translate_data_view_attrs( $block['attrs'], $to_wire );
				$found          = true;
			} elseif ( 'core/image' === $name && isset( $block['attrs']['id'] ) ) {
				$block = $this->translate_image_block( $block, $to_wire );
				$found = true;
			} elseif ( '' !== $id_attr && isset( $block['attrs'][ $id_attr ] ) ) {
				$block = $this->translate_media_block( $block, $id_attr, $to_wire );
				$found = true;
			}
			if ( ! empty( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ) {
				$block['innerBlocks'] = array_map( $walk, $block['innerBlocks'] );
			}
			return $block;
		};

		$blocks = array_map( $walk, parse_blocks( $content ) );

		return $found ? serialize_blocks( $blocks ) : $content;
	}

	/**
	 * Translates a `core/image` block's attachment reference between a local ID
	 * and a sync UUID, keeping the `wp-image-<id>` class and `<img src>` in the
	 * saved markup in step. On import the `src` is regenerated from the local
	 * attachment so it is valid regardless of where the file landed.
	 *
	 * @param array<string,mixed> $block Parsed image block.
	 * @param bool                $to_wire True to translate the local ID to a UUID.
	 * @return array<string,mixed>
	 */
	private function translate_image_block( array $block, bool $to_wire ): array {
		$id = $block['attrs']['id'] ?? null;

		if ( $to_wire ) {
			$local_id = (int) $id;
			if ( $local_id < 1 ) {
				return $block;
			}
			$this->record_attachment_ref( $local_id );
			$uuid = $this->uuid_for_post_id( $local_id );
			if ( '' === $uuid ) {
				return $block;
			}
			$block['attrs']['id'] = $uuid;
			return $this->rewrite_image_markup(
				$block,
				'wp-image-' . $local_id,
				'wp-image-' . $uuid,
				self::MEDIA_REF_PREFIX . $uuid
			);
		}

		$uuid = Identity::sanitize_uuid( (string) $id );
		if ( '' === $uuid ) {
			return $block;
		}
		$local_id = $this->post_id_for_uuid_of_type( $uuid, 'attachment' );
		if ( $local_id < 1 ) {
			unset( $block['attrs']['id'] );
			return $block;
		}
		$size                 = (string) ( $block['attrs']['sizeSlug'] ?? '' );
		$url                  = wp_get_attachment_image_url( $local_id, '' !== $size ? $size : 'full' );
		$block['attrs']['id'] = $local_id;
		return $this->rewrite_image_markup( $block, 'wp-image-' . $uuid, 'wp-image-' . $local_id, is_string( $url ) ? $url : null );
	}

	/**
	 * Translates a cover, video, audio, file, or media-text block between a
	 * local attachment and a sync UUID. The attachment URL in its attributes
	 * and saved markup travels as a `cortext-media://` reference and is
	 * rebuilt from the local attachment on import.
	 *
	 * @param array<string,mixed> $block   Parsed media block.
	 * @param string              $id_attr Attribute holding the attachment ID.
	 * @param bool                $to_wire True to translate the local ID to a UUID.
	 * @return array<string,mixed>
	 */
	private function translate_media_block( array $block, string $id_attr, bool $to_wire ): array {
		if ( $to_wire ) {
			$local_id = (int) $block['attrs'][ $id_attr ];
			$uuid     = $local_id > 0 ? $this->uuid_for_post_id( $local_id ) : '';
			$urls     = '' !== $uuid ? $this->attachment_urls_by_size( $local_id ) : array();
			if ( empty( $urls ) ) {
				return $block;
			}
			$this->record_attachment_ref( $local_id );
			$block['attrs'][ $id_attr ] = $uuid;
			$replacements               = array( 'wp-image-' . $local_id => 'wp-image-' . $uuid );
			foreach ( $urls as $size => $url ) {
				$replacements[ $url ] = $this->media_ref( $uuid, $size );
			}
			return $this->replace_in_block( $block, $replacements );
		}

		$uuid = Identity::sanitize_uuid( (string) $block['attrs'][ $id_attr ] );
		if ( '' === $uuid ) {
			return $block;
		}
		$local_id = $this->post_id_for_uuid_of_type( $uuid, 'attachment' );
		$urls     = $local_id > 0 ? $this->attachment_urls_by_size( $local_id ) : array();
		if ( empty( $urls ) ) {
			unset( $block['attrs'][ $id_attr ] );
			return $block;
		}
		$block['attrs'][ $id_attr ] = $local_id;
		$block                      = $this->replace_in_block( $block, array( 'wp-image-' . $uuid => 'wp-image-' . $local_id ) );
		// Each reference is matched whole with its size. A size this site never
		// generated keeps its `?size=` suffix on the full file, which loads the
		// full image and exports the same reference.
		$pattern = '#' . preg_quote( self::MEDIA_REF_PREFIX . $uuid, '#' ) . '(\\?size=([A-Za-z0-9_-]+))?#';
		return $this->map_block_strings(
			$block,
			static fn( string $value ): string => (string) preg_replace_callback(
				$pattern,
				static fn( array $found ): string => $urls[ $found[2] ?? 'full' ] ?? $urls['full'] . $found[1],
				$value
			)
		);
	}

	/**
	 * Returns an attachment's full URL and the URL of each generated size.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return array<string,string> Size name => URL, `full` first.
	 */
	private function attachment_urls_by_size( int $attachment_id ): array {
		$full = wp_get_attachment_url( $attachment_id );
		if ( ! is_string( $full ) || '' === $full ) {
			return array();
		}
		$urls     = array( 'full' => $full );
		$metadata = wp_get_attachment_metadata( $attachment_id );
		foreach ( array_keys( is_array( $metadata['sizes'] ?? null ) ? $metadata['sizes'] : array() ) as $size ) {
			$url = wp_get_attachment_image_url( $attachment_id, (string) $size );
			if ( is_string( $url ) && '' !== $url && $url !== $full ) {
				$urls[ (string) $size ] = $url;
			}
		}
		return $urls;
	}

	/**
	 * Builds the wire reference for one size of an attachment.
	 *
	 * @param string $uuid Attachment UUID.
	 * @param string $size Size name, or `full`.
	 */
	private function media_ref( string $uuid, string $size ): string {
		return self::MEDIA_REF_PREFIX . $uuid . ( 'full' === $size ? '' : '?size=' . $size );
	}

	/**
	 * Replaces strings in a block's top-level string attributes and saved
	 * markup. strtr tries the longest match first and never rewrites a
	 * replacement, so a size named `medium` can't touch `medium_large`.
	 *
	 * @param array<string,mixed>  $block        Parsed block.
	 * @param array<string,string> $replacements Search => replacement.
	 * @return array<string,mixed>
	 */
	private function replace_in_block( array $block, array $replacements ): array {
		return $this->map_block_strings( $block, static fn( string $value ): string => strtr( $value, $replacements ) );
	}

	/**
	 * Rewrites a block's top-level string attributes and saved markup.
	 *
	 * @param array<string,mixed>      $block  Parsed block.
	 * @param callable(string): string $rewrite Rewrite for one string.
	 * @return array<string,mixed>
	 */
	private function map_block_strings( array $block, callable $rewrite ): array {
		foreach ( $block['attrs'] as $key => $value ) {
			if ( is_string( $value ) ) {
				$block['attrs'][ $key ] = $rewrite( $value );
			}
		}
		$markup = fn( string $html ): string => $this->normalize_void_images( $rewrite( $html ) );
		if ( isset( $block['innerHTML'] ) && is_string( $block['innerHTML'] ) ) {
			$block['innerHTML'] = $markup( $block['innerHTML'] );
		}
		if ( ! empty( $block['innerContent'] ) && is_array( $block['innerContent'] ) ) {
			$block['innerContent'] = array_map(
				static fn( $chunk ) => is_string( $chunk ) ? $markup( $chunk ) : $chunk,
				$block['innerContent']
			);
		}
		return $block;
	}

	/**
	 * Writes `<img .../>` as `<img ... />`, the form WordPress stores, so a
	 * translated block hashes the same before and after it is saved.
	 *
	 * @param string $html Block markup.
	 */
	private function normalize_void_images( string $html ): string {
		return (string) preg_replace( '/(<img\b[^>]*?)\s*\/>/i', '$1 />', $html );
	}

	/**
	 * Swaps the `wp-image-*` class token and, when given, the `<img src>` in an
	 * image block's saved markup.
	 *
	 * @param array<string,mixed> $block    Parsed image block.
	 * @param string              $from     Class token to replace.
	 * @param string              $to       Replacement class token.
	 * @param string|null         $new_src  New image src, or null to leave it.
	 * @return array<string,mixed>
	 */
	private function rewrite_image_markup( array $block, string $from, string $to, ?string $new_src ): array {
		$rewrite = function ( string $html ) use ( $from, $to, $new_src ): string {
			if ( '' === $html ) {
				return $html;
			}
			$html = str_replace( $from, $to, $html );
			if ( null !== $new_src ) {
				$html = (string) preg_replace_callback(
					'/(<img\b[^>]*?\bsrc=")[^"]*(")/i',
					static fn( array $matches ): string => $matches[1] . $new_src . $matches[2],
					$html,
					1
				);
			}
			return $this->normalize_void_images( $html );
		};

		if ( isset( $block['innerHTML'] ) && is_string( $block['innerHTML'] ) ) {
			$block['innerHTML'] = $rewrite( $block['innerHTML'] );
		}
		if ( ! empty( $block['innerContent'] ) && is_array( $block['innerContent'] ) ) {
			$block['innerContent'] = array_map(
				static fn( $chunk ) => is_string( $chunk ) ? $rewrite( $chunk ) : $chunk,
				$block['innerContent']
			);
		}
		return $block;
	}

	/**
	 * Translates the `collectionId` and any `field-<id>` tokens inside a
	 * data-view block's attributes.
	 *
	 * @param array<string,mixed> $attrs Block attributes.
	 * @param bool                $to_wire True to translate local IDs to UUIDs.
	 * @return array<string,mixed>
	 */
	private function translate_data_view_attrs( array $attrs, bool $to_wire ): array {
		$out = $attrs;
		if ( array_key_exists( 'collectionId', $out ) ) {
			$out['collectionId'] = $this->translate_collection_ref( $out['collectionId'], $to_wire );
		}
		if ( is_array( $out['view'] ?? null ) ) {
			$out['view'] = $this->translate_data_view( $out['view'], $to_wire );
		}
		return $out;
	}

	/**
	 * Translates only the positions defined as field references by DataViews.
	 * User-entered filter values and unrelated settings remain literal strings.
	 *
	 * @param array<string,mixed> $view    DataViews view state.
	 * @param bool                $to_wire True to translate local IDs to UUIDs.
	 * @return array<string,mixed>
	 */
	private function translate_data_view( array $view, bool $to_wire ): array {
		$out = $view;
		foreach ( array( 'groupByField', 'titleField', 'mediaField', 'descriptionField' ) as $key ) {
			if ( is_string( $out[ $key ] ?? null ) ) {
				$out[ $key ] = $this->translate_field_token( $out[ $key ], $to_wire );
			}
		}

		if ( is_array( $out['fields'] ?? null ) ) {
			$out['fields'] = $this->translate_field_list( $out['fields'], $to_wire );
		}
		if ( is_array( $out['sort'] ?? null ) && is_string( $out['sort']['field'] ?? null ) ) {
			$out['sort']['field'] = $this->translate_field_token( $out['sort']['field'], $to_wire );
		}
		if ( is_array( $out['filters'] ?? null ) ) {
			$out['filters'] = $this->translate_filter_fields( $out['filters'], $to_wire );
		}
		if ( is_array( $out['calculations'] ?? null ) ) {
			$out['calculations'] = $this->translate_field_keyed_map( $out['calculations'], $to_wire );
		}
		if ( is_array( $out['fieldsByType'] ?? null ) ) {
			foreach ( $out['fieldsByType'] as $type => $fields ) {
				if ( is_array( $fields ) ) {
					$out['fieldsByType'][ $type ] = $this->translate_field_list( $fields, $to_wire );
				}
			}
		}
		if ( is_array( $out['layout'] ?? null ) ) {
			$out['layout'] = $this->translate_data_view_layout( $out['layout'], $to_wire );
		}
		if ( is_array( $out['layoutByType'] ?? null ) ) {
			foreach ( $out['layoutByType'] as $type => $layout ) {
				if ( is_array( $layout ) ) {
					$out['layoutByType'][ $type ] = $this->translate_data_view_layout( $layout, $to_wire );
				}
			}
		}

		return $out;
	}

	/**
	 * Translates an ordered list of field IDs.
	 *
	 * @param array<int,mixed> $fields  Field ID list.
	 * @param bool             $to_wire True to translate local IDs to UUIDs.
	 * @return array<int,mixed>
	 */
	private function translate_field_list( array $fields, bool $to_wire ): array {
		return array_map(
			fn( $field ) => is_string( $field ) ? $this->translate_field_token( $field, $to_wire ) : $field,
			$fields
		);
	}

	/**
	 * Translates field references in nested filter nodes without touching values.
	 *
	 * @param array<mixed> $filters Filter node or list of nodes.
	 * @param bool         $to_wire True to translate local IDs to UUIDs.
	 * @return array<mixed>
	 */
	private function translate_filter_fields( array $filters, bool $to_wire ): array {
		$out = $filters;
		if ( is_string( $out['field'] ?? null ) ) {
			$out['field'] = $this->translate_field_token( $out['field'], $to_wire );
		}
		if ( is_array( $out['filters'] ?? null ) ) {
			$out['filters'] = $this->translate_filter_fields( $out['filters'], $to_wire );
		}
		foreach ( $out as $key => $entry ) {
			if ( is_int( $key ) && is_array( $entry ) ) {
				$out[ $key ] = $this->translate_filter_fields( $entry, $to_wire );
			}
		}
		return $out;
	}

	/**
	 * Translates the keys of maps whose keys are field IDs.
	 *
	 * @param array<string,mixed> $map     Field-keyed map.
	 * @param bool                $to_wire True to translate local IDs to UUIDs.
	 * @return array<string,mixed>
	 */
	private function translate_field_keyed_map( array $map, bool $to_wire ): array {
		$out = array();
		foreach ( $map as $field => $value ) {
			$out[ $this->translate_field_token( (string) $field, $to_wire ) ] = $value;
		}
		return $out;
	}

	/**
	 * Translates layout positions that refer to fields.
	 *
	 * @param array<string,mixed> $layout  DataViews layout state.
	 * @param bool                $to_wire True to translate local IDs to UUIDs.
	 * @return array<string,mixed>
	 */
	private function translate_data_view_layout( array $layout, bool $to_wire ): array {
		$out = $layout;
		if ( is_array( $out['styles'] ?? null ) ) {
			$out['styles'] = $this->translate_field_keyed_map( $out['styles'], $to_wire );
		}
		if ( is_array( $out['badgeFields'] ?? null ) ) {
			$out['badgeFields'] = $this->translate_field_list( $out['badgeFields'], $to_wire );
		}
		return $out;
	}

	private function translate_collection_ref( mixed $value, bool $to_wire ): mixed {
		if ( $to_wire ) {
			$uuid = $this->uuid_for_post_id( (int) $value );
			return '' !== $uuid ? $uuid : $value;
		}
		$post_id = $this->post_id_for_uuid_of_type( (string) $value, Document::POST_TYPE );
		return $post_id > 0 ? $post_id : $value;
	}

	/**
	 * Translates a single `field-<id>` token between local IDs and UUIDs.
	 * Non-custom column keys (`title`, `created_at`, `manual`, ...) and
	 * anything not matching the token shape are returned unchanged.
	 *
	 * @param string $token Candidate token.
	 * @param bool   $to_wire True to translate a local ID to a UUID.
	 */
	private function translate_field_token( string $token, bool $to_wire ): string {
		if ( ! str_starts_with( $token, 'field-' ) ) {
			return $token;
		}
		$ref = substr( $token, 6 );

		if ( $to_wire ) {
			if ( ! ctype_digit( $ref ) ) {
				return $token;
			}
			$uuid = $this->uuid_for_post_id( (int) $ref );
			return '' !== $uuid ? 'field-' . $uuid : $token;
		}

		if ( '' === Identity::sanitize_uuid( $ref ) ) {
			return $token;
		}
		$post_id = $this->post_id_for_uuid_of_type( $ref, Field::POST_TYPE );
		return $post_id > 0 ? 'field-' . $post_id : $token;
	}

	private function valid_status( string $status ): string {
		return in_array( $status, $this->post_statuses(), true ) ? $status : 'private';
	}

	/**
	 * Trashes local entities named by incoming tombstones.
	 *
	 * @param array<int,mixed> $incoming Tombstone entries.
	 * @return int Number of entities trashed.
	 */
	private function apply_tombstones( array $incoming ): int {
		$deleted = 0;
		foreach ( $incoming as $entry ) {
			if ( ! is_array( $entry ) ) {
				continue;
			}
			$uuid = Identity::sanitize_uuid( (string) ( $entry['uuid'] ?? '' ) );
			if ( '' === $uuid ) {
				continue;
			}
			if ( ! $this->tombstones->is_deleted( $uuid ) ) {
				continue;
			}
			$post_id = $this->post_id_for_uuid( $uuid );
			if ( $post_id > 0 && 'trash' !== get_post_status( $post_id ) ) {
				wp_trash_post( $post_id );
				++$deleted;
			}
		}
		return $deleted;
	}

	/**
	 * Restores local posts when an incoming active lifecycle version wins.
	 *
	 * @param array<int,mixed> $incoming Resurrection entries.
	 */
	private function apply_resurrections( array $incoming ): int {
		$restored = 0;
		foreach ( $incoming as $entry ) {
			if ( ! is_array( $entry ) ) {
				continue;
			}
			$uuid = Identity::sanitize_uuid( (string) ( $entry['uuid'] ?? '' ) );
			if ( '' === $uuid || $this->tombstones->is_deleted( $uuid ) ) {
				continue;
			}
			$post_id = $this->post_id_for_uuid( $uuid );
			if ( $post_id > 0 && 'trash' === get_post_status( $post_id ) ) {
				wp_untrash_post( $post_id );
				++$restored;
			}
		}
		return $restored;
	}

	/**
	 * Ignores entity bodies that accompany a stale deletion. Otherwise their
	 * `trash` status could undo a newer local resurrection that won the merge.
	 *
	 * @param array<int,mixed> $deletions    Incoming deletion entries.
	 * @param array<int,mixed> $resurrections Incoming resurrection entries.
	 * @return array<string,true>
	 */
	private function ignored_stale_deletions( array $deletions, array $resurrections ): array {
		$restored = array();
		foreach ( $resurrections as $entry ) {
			if ( is_array( $entry ) ) {
				$restored[ (string) ( $entry['uuid'] ?? '' ) ] = true;
			}
		}

		$ignored = array();
		foreach ( $deletions as $entry ) {
			if ( ! is_array( $entry ) ) {
				continue;
			}
			$uuid = Identity::sanitize_uuid( (string) ( $entry['uuid'] ?? '' ) );
			if ( '' !== $uuid && ! isset( $restored[ $uuid ] ) && ! $this->tombstones->is_deleted( $uuid ) ) {
				$ignored[ $uuid ] = true;
			}
		}
		return $ignored;
	}

	private function record_attachment_ref( int $attachment_id ): void {
		if ( $attachment_id > 0 ) {
			$this->referenced_attachment_ids[ $attachment_id ] = true;
		}
	}

	/**
	 * Translates a document's image icon to the wire form, swapping the local
	 * attachment ID for its sync UUID. Emoji and built-in icons pass through.
	 *
	 * @param string $raw Stored `cortext_document_icon` JSON.
	 */
	private function icon_to_wire( string $raw ): string {
		$decoded = '' !== $raw ? json_decode( $raw, true ) : null;
		if ( ! is_array( $decoded ) || 'image' !== ( $decoded['type'] ?? '' ) ) {
			return $raw;
		}

		$id = (int) ( $decoded['id'] ?? 0 );
		if ( $id < 1 ) {
			return $raw;
		}
		$this->record_attachment_ref( $id );
		$uuid = $this->uuid_for_post_id( $id );
		if ( '' === $uuid ) {
			return $raw;
		}

		return (string) wp_json_encode(
			array(
				'type' => 'image',
				'uuid' => $uuid,
			)
		);
	}

	/**
	 * Rebuilds a document's image icon from the wire form. Returns '' when the
	 * referenced media did not sync, which clears the icon.
	 *
	 * @param string $raw Wire `cortext_document_icon` JSON.
	 */
	private function icon_from_wire( string $raw ): string {
		$decoded = '' !== $raw ? json_decode( $raw, true ) : null;
		if ( ! is_array( $decoded ) || 'image' !== ( $decoded['type'] ?? '' ) ) {
			return $raw;
		}
		if ( ! isset( $decoded['uuid'] ) ) {
			return $raw;
		}

		$id = $this->post_id_for_uuid_of_type( (string) $decoded['uuid'], 'attachment' );
		if ( $id < 1 ) {
			return '';
		}

		return (string) wp_json_encode(
			array(
				'type' => 'image',
				'id'   => $id,
			)
		);
	}

	/**
	 * Returns the sync UUID for a document's cover (featured image), recording
	 * the attachment so the snapshot describes it.
	 *
	 * @param int $document_id Document post ID.
	 */
	private function cover_uuid_for_document( int $document_id ): string {
		$thumbnail_id = (int) get_post_thumbnail_id( $document_id );
		if ( $thumbnail_id < 1 ) {
			return '';
		}
		$this->record_attachment_ref( $thumbnail_id );
		return $this->uuid_for_post_id( $thumbnail_id );
	}

	/**
	 * Builds a media entity (metadata plus a hash of the file) for one attachment.
	 *
	 * @param int $attachment_id Attachment post ID.
	 * @return array<string,mixed>|null
	 */
	private function media_entity( int $attachment_id ): ?array {
		$post = get_post( $attachment_id );
		if ( ! $post instanceof WP_Post || 'attachment' !== $post->post_type ) {
			return null;
		}
		$uuid = $this->uuid_for_post_id( $attachment_id );
		if ( '' === $uuid ) {
			return null;
		}

		$file      = (string) get_attached_file( $attachment_id );
		$sha256    = '';
		$oversized = false;
		if ( '' !== $file && is_readable( $file ) ) {
			clearstatcache( true, $file );
			$size      = (int) filesize( $file );
			$key       = $file . '|' . $size . '|' . (int) filemtime( $file );
			$sha256    = $this->file_hashes[ $key ] ??= (string) hash_file( 'sha256', $file );
			$oversized = $size > self::MEDIA_BYTES_LIMIT;
		}

		return array(
			'type'        => 'media',
			'uuid'        => $uuid,
			'filename'    => '' !== $file ? wp_basename( $file ) : '',
			'mime_type'   => (string) $post->post_mime_type,
			'title'       => (string) $post->post_title,
			'alt'         => (string) get_post_meta( $attachment_id, '_wp_attachment_image_alt', true ),
			'caption'     => (string) $post->post_excerpt,
			'description' => (string) $post->post_content,
			'sha256'      => $sha256,
			'oversized'   => $oversized,
		);
	}

	/**
	 * Lists the media this site lacks or holds with different bytes.
	 *
	 * @param array<int,array{uuid?:mixed,sha256?:mixed}> $media UUID and file hash of each candidate.
	 * @return string[] UUIDs whose bytes this site needs.
	 */
	public function media_needing_bytes( array $media ): array {
		$needed = array();
		foreach ( $media as $entry ) {
			$uuid          = Identity::sanitize_uuid( (string) ( $entry['uuid'] ?? '' ) );
			$attachment_id = '' !== $uuid ? $this->post_id_for_uuid_of_type( $uuid, 'attachment' ) : 0;
			$local         = $attachment_id > 0 ? $this->media_entity( $attachment_id ) : null;
			if ( '' !== $uuid && ( null === $local || (string) ( $entry['sha256'] ?? '' ) !== $local['sha256'] ) ) {
				$needed[] = $uuid;
			}
		}
		return $needed;
	}

	/**
	 * Imports one media entity with its bytes, without touching documents or
	 * fields.
	 *
	 * @param array<string,mixed> $entity Media entity.
	 * @return array{kept:array<int,array<string,string>>,accepted:array<int,array<string,string>>,conflicts:array<int,array<string,mixed>>,errors:array<int,array<string,mixed>>}
	 */
	public function import_media_entity( array $entity ): array {
		$this->uuid_to_post_id         = array();
		$this->post_id_to_uuid         = array();
		$this->unavailable_media_uuids = array();
		return $this->import_media( array( $entity ) );
	}

	/**
	 * Returns one media entity with its file bytes, for the desktop to copy to
	 * a site that lacks them.
	 *
	 * @param string $uuid Attachment UUID.
	 * @return array<string,mixed>|WP_Error
	 */
	public function media_with_bytes( string $uuid ): array|WP_Error {
		$attachment_id = $this->post_id_for_uuid_of_type( $uuid, 'attachment' );
		$entity        = $attachment_id > 0 ? $this->media_entity( $attachment_id ) : null;
		if ( null === $entity || '' === $entity['sha256'] ) {
			return new WP_Error( 'cortext_sync_media_not_found', __( 'The media file could not be found.', 'cortext' ), array( 'status' => 404 ) );
		}
		if ( $entity['oversized'] ) {
			return new WP_Error( 'cortext_sync_media_too_large', __( 'This media file is too large to transfer automatically.', 'cortext' ), array( 'status' => 413 ) );
		}
		$bytes = file_get_contents( (string) get_attached_file( $attachment_id ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		if ( false === $bytes ) {
			return new WP_Error( 'cortext_sync_media_not_found', __( 'The media file could not be found.', 'cortext' ), array( 'status' => 404 ) );
		}

		$entity = $this->with_revisions( $attachment_id, $entity );
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Encoding attachment bytes for transfer.
		$entity['data'] = base64_encode( $bytes );
		return $entity;
	}

	/**
	 * Recreates or updates media on the destination, keyed by UUID so a re-sync
	 * reuses the existing local attachment. Bytes arrive only when the file
	 * changed or the destination lacks it.
	 *
	 * @param array<int,array<string,mixed>> $media Media entities.
	 * @return array{kept:array<int,array<string,string>>,accepted:array<int,array<string,string>>,conflicts:array<int,array<string,mixed>>,errors:array<int,array<string,mixed>>}
	 */
	private function import_media( array $media ): array {
		$summary = array(
			'kept'      => array(),
			'accepted'  => array(),
			'conflicts' => array(),
			'errors'    => array(),
		);
		foreach ( $media as $entity ) {
			$uuid = Identity::sanitize_uuid( (string) ( $entity['uuid'] ?? '' ) );
			if ( '' === $uuid ) {
				continue;
			}

			$data = (string) ( $entity['data'] ?? '' );
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Decoding transferred attachment bytes.
			$bytes = '' !== $data ? base64_decode( $data, true ) : '';
			if ( false === $bytes || ( '' !== $bytes && ! hash_equals( (string) ( $entity['sha256'] ?? '' ), hash( 'sha256', $bytes ) ) ) ) {
				$error = new WP_Error( 'cortext_sync_media_invalid_data', __( 'The media file in this snapshot is invalid.', 'cortext' ) );

				$summary['errors'][]                    = $this->error_entry( $entity, $error );
				$this->unavailable_media_uuids[ $uuid ] = true;
				continue;
			}
			$existing_id = $this->post_id_for_uuid( $uuid );
			if ( $existing_id > 0 ) {
				if ( 'attachment' !== get_post_type( $existing_id ) ) {
					$error = new WP_Error(
						'cortext_sync_media_type_mismatch',
						__( 'This media ID is already used by other content on this site.', 'cortext' )
					);

					$summary['errors'][]                    = $this->error_entry( $entity, $error );
					$this->unavailable_media_uuids[ $uuid ] = true;
					continue;
				}
				$decision = $this->media_merge_decision( $existing_id, $entity );
				if ( self::MERGE_CONFLICT === $decision ) {
					$summary['conflicts'][] = $this->conflict_entry( $entity, 'media', 'skipped' );
					continue;
				}
				if ( self::MERGE_KEEP === $decision ) {
					$summary['kept'][] = $this->kept_entry( $entity, 'media' );
					continue;
				}
				if ( self::MERGE_UNCHANGED === $decision ) {
					$this->sync_unchanged_entity( $existing_id, $entity );
					$this->record_accepted_entity( $summary, $existing_id, $entity, 'media' );
					continue;
				}

				$result = $this->update_existing_media( $existing_id, $entity, $bytes );
				if ( $result instanceof WP_Error ) {
					$summary['errors'][]                    = $this->error_entry( $entity, $result );
					$this->unavailable_media_uuids[ $uuid ] = true;
					continue;
				}
				$this->record_accepted_entity( $summary, $existing_id, $entity, 'media' );
				continue;
			}
			if ( false === $bytes || '' === $bytes ) {
				$error = new WP_Error(
					'cortext_sync_media_unavailable',
					! empty( $entity['oversized'] )
						? __( 'This media file is too large to transfer automatically.', 'cortext' )
						: __( "This media file wasn't transferred.", 'cortext' )
				);

				$summary['errors'][]                    = $this->error_entry( $entity, $error );
				$this->unavailable_media_uuids[ $uuid ] = true;
				continue;
			}

			$filename = (string) ( $entity['filename'] ?? '' );
			if ( '' === $filename ) {
				$filename = 'cortext-media';
			}
			$upload = wp_upload_bits( $filename, null, $bytes );
			if ( ! is_array( $upload ) || ! empty( $upload['error'] ) || empty( $upload['file'] ) ) {
				$upload_error = is_array( $upload ) ? (string) ( $upload['error'] ?? '' ) : '';
				$error        = new WP_Error(
					'cortext_sync_media_upload_failed',
					'' !== $upload_error
						? $upload_error
						: __( 'The media file could not be saved.', 'cortext' )
				);

				$summary['errors'][]                    = $this->error_entry( $entity, $error );
				$this->unavailable_media_uuids[ $uuid ] = true;
				continue;
			}

			$attachment_id = wp_insert_attachment(
				array(
					'post_mime_type' => wp_slash( (string) ( $entity['mime_type'] ?? '' ) ),
					'post_title'     => wp_slash( (string) ( $entity['title'] ?? '' ) ),
					'post_excerpt'   => wp_slash( (string) ( $entity['caption'] ?? '' ) ),
					'post_content'   => wp_slash( (string) ( $entity['description'] ?? '' ) ),
					'post_status'    => 'inherit',
				),
				$upload['file'],
				0,
				true
			);
			if ( $attachment_id instanceof WP_Error || (int) $attachment_id < 1 ) {
				wp_delete_file( (string) $upload['file'] );
				$error = new WP_Error(
					'cortext_sync_media_insert_failed',
					$attachment_id instanceof WP_Error
						? $attachment_id->get_error_message()
						: __( 'The media attachment could not be created.', 'cortext' )
				);

				$summary['errors'][]                    = $this->error_entry( $entity, $error );
				$this->unavailable_media_uuids[ $uuid ] = true;
				continue;
			}
			$attachment_id = (int) $attachment_id;

			$this->uuid_to_post_id[ $uuid ]          = $attachment_id;
			$this->post_id_to_uuid[ $attachment_id ] = $uuid;
			$result                                  = $this->finish_new_media( $attachment_id, $entity, (string) $upload['file'] );
			if ( $result instanceof WP_Error ) {
				unset( $this->uuid_to_post_id[ $uuid ], $this->post_id_to_uuid[ $attachment_id ] );
				wp_delete_attachment( $attachment_id, true );
				if ( file_exists( (string) $upload['file'] ) ) {
					wp_delete_file( (string) $upload['file'] );
				}
				$summary['errors'][]                    = $this->error_entry( $entity, $result );
				$this->unavailable_media_uuids[ $uuid ] = true;
				continue;
			}
			$this->record_accepted_entity( $summary, $attachment_id, $entity, 'media' );
		}

		return $summary;
	}

	/**
	 * Updates a known attachment from its latest wire entity.
	 *
	 * @param int                 $attachment_id Local attachment ID.
	 * @param array<string,mixed> $entity        Incoming media entity.
	 * @param string|false        $bytes         Decoded bytes, or false when absent/invalid.
	 * @return WP_Error|null
	 */
	private function update_existing_media( int $attachment_id, array $entity, string|false $bytes ): ?WP_Error {
		$state = $this->capture_media_state( $attachment_id );
		if ( null === $state ) {
			return new WP_Error( 'cortext_sync_media_not_found', __( 'The local media attachment could not be found.', 'cortext' ) );
		}

		$current_entity = $this->media_entity( $attachment_id );
		if ( false === $bytes ) {
			return new WP_Error( 'cortext_sync_media_invalid_data', __( 'The media file in this snapshot is invalid.', 'cortext' ) );
		}
		if ( '' === $bytes ) {
			if (
				null === $current_entity ||
				'' === $state['file'] ||
				! is_readable( $state['file'] ) ||
				(string) ( $current_entity['sha256'] ?? '' ) !== (string) ( $entity['sha256'] ?? '' )
			) {
				return new WP_Error(
					'cortext_sync_media_unavailable',
					__( 'The incoming media file is not available, so the local attachment was left unchanged.', 'cortext' )
				);
			}
		}

		$file_update = $this->prepare_media_file_update( $attachment_id, $entity, $bytes, $state['file'] );
		if ( $file_update instanceof WP_Error ) {
			return $file_update;
		}
		$result = $this->commit_media_file_update( $attachment_id, $file_update );
		if ( $result instanceof WP_Error ) {
			$file_restored  = $this->restore_media_file_update( $file_update );
			$state_restored = $this->restore_media_state( $attachment_id, $state );
			return $file_restored && $state_restored
				? $result
				: new WP_Error( 'cortext_sync_media_rollback_failed', __( 'The media update failed and could not be restored safely.', 'cortext' ) );
		}

		$post    = $state['post'];
		$updates = array( 'ID' => $attachment_id );
		$fields  = array(
			'post_mime_type' => 'mime_type',
			'post_title'     => 'title',
			'post_excerpt'   => 'caption',
			'post_content'   => 'description',
		);
		foreach ( $fields as $post_field => $entity_field ) {
			$value = (string) ( $entity[ $entity_field ] ?? '' );
			if ( $value !== $post[ $post_field ] ) {
				$updates[ $post_field ] = wp_slash( $value );
			}
		}

		$error = null;
		if ( count( $updates ) > 1 ) {
			$result = wp_update_post( $updates, true );
			if ( $result instanceof WP_Error || $attachment_id !== (int) $result ) {
				$error = $result instanceof WP_Error
					? $result
					: new WP_Error( 'cortext_sync_media_update_failed', __( 'The media details could not be updated.', 'cortext' ) );
			}
		}
		$alt_values = '' === (string) ( $entity['alt'] ?? '' ) ? array() : array( (string) $entity['alt'] );
		if ( null === $error && false === $this->replace_media_meta_values( $attachment_id, '_wp_attachment_image_alt', $alt_values ) ) {
			$error = new WP_Error( 'cortext_sync_media_meta_failed', __( 'The media details could not be saved.', 'cortext' ) );
		}
		if ( null === $error && $file_update['changed'] ) {
			$error = $this->regenerate_attachment_metadata( $attachment_id, (string) get_attached_file( $attachment_id ) );
		}
		$revision = (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) );
		if ( null === $error && ! $this->replace_media_meta_values( $attachment_id, self::REV_META_KEY, array( $revision ) ) ) {
			$error = new WP_Error( 'cortext_sync_media_meta_failed', __( 'The media revision could not be saved.', 'cortext' ) );
		}
		if ( null === $error ) {
			$current_revision = $this->revision_for_uuid( (string) ( $entity['uuid'] ?? '' ) );
			if ( $current_revision instanceof WP_Error || ! hash_equals( $revision, $current_revision ) ) {
				$error = $current_revision instanceof WP_Error
					? $current_revision
					: new WP_Error( 'cortext_sync_media_revision_mismatch', __( 'The media attachment did not match the incoming revision.', 'cortext' ) );
			}
		}

		if ( $error instanceof WP_Error ) {
			$file_restored  = $this->restore_media_file_update( $file_update );
			$state_restored = $this->restore_media_state( $attachment_id, $state );
			return $file_restored && $state_restored
				? $error
				: new WP_Error( 'cortext_sync_media_rollback_failed', __( 'The media update failed and could not be restored safely.', 'cortext' ) );
		}

		$this->discard_media_file_update( $file_update );
		return null;
	}

	/**
	 * Captures every attachment value that an existing-media update can change.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return array{post:array<string,string>,meta:array<string,array<int,mixed>>,file:string}|null
	 */
	private function capture_media_state( int $attachment_id ): ?array {
		$post = get_post( $attachment_id );
		if ( ! $post instanceof WP_Post || 'attachment' !== $post->post_type ) {
			return null;
		}

		$meta = array();
		foreach ( array( '_wp_attachment_image_alt', '_wp_attachment_metadata', '_wp_attached_file', self::REV_META_KEY ) as $key ) {
			$meta[ $key ] = array_values( get_post_meta( $attachment_id, $key, false ) );
		}

		return array(
			'post' => array(
				'post_mime_type' => (string) $post->post_mime_type,
				'post_title'     => (string) $post->post_title,
				'post_excerpt'   => (string) $post->post_excerpt,
				'post_content'   => (string) $post->post_content,
			),
			'meta' => $meta,
			'file' => (string) get_attached_file( $attachment_id ),
		);
	}

	/**
	 * Restores attachment post fields and metadata after a failed update.
	 *
	 * @param int                 $attachment_id Attachment ID.
	 * @param array<string,mixed> $state         Original state.
	 */
	private function restore_media_state( int $attachment_id, array $state ): bool {
		$restored = wp_update_post(
			array(
				'ID'             => $attachment_id,
				'post_mime_type' => wp_slash( $state['post']['post_mime_type'] ),
				'post_title'     => wp_slash( $state['post']['post_title'] ),
				'post_excerpt'   => wp_slash( $state['post']['post_excerpt'] ),
				'post_content'   => wp_slash( $state['post']['post_content'] ),
			),
			true
		);
		$success  = ! $restored instanceof WP_Error && $attachment_id === (int) $restored;
		foreach ( $state['meta'] as $key => $values ) {
			$success = $this->replace_media_meta_values( $attachment_id, $key, $values ) && $success;
		}

		$post = get_post( $attachment_id );
		if ( ! $post instanceof WP_Post ) {
			return false;
		}
		foreach ( $state['post'] as $key => $value ) {
			if ( (string) $post->{$key} !== $value ) {
				return false;
			}
		}
		return $success;
	}

	/**
	 * Replaces all rows for one attachment meta key and verifies the result.
	 *
	 * @param int              $attachment_id Attachment ID.
	 * @param string           $key           Metadata key.
	 * @param array<int,mixed> $values        Exact values to store.
	 */
	private function replace_media_meta_values( int $attachment_id, string $key, array $values ): bool {
		$values  = array_values( $values );
		$current = array_values( get_post_meta( $attachment_id, $key, false ) );
		if ( $current === $values ) {
			return true;
		}

		delete_post_meta( $attachment_id, $key );
		foreach ( $values as $value ) {
			if ( false === add_post_meta( $attachment_id, $key, wp_slash( $value ) ) ) {
				return false;
			}
		}
		wp_cache_delete( $attachment_id, 'post_meta' );
		return array_values( get_post_meta( $attachment_id, $key, false ) ) === $values;
	}

	/**
	 * Writes replacement bytes to a staging path without touching the live file.
	 *
	 * @param int                 $attachment_id Attachment ID.
	 * @param array<string,mixed> $entity        Incoming media entity.
	 * @param string|false        $bytes         Decoded bytes.
	 * @param string              $file          Current attached-file path.
	 * @return array{changed:bool,target:string,stage:string,backup:string,original_exists:bool,target_created:bool,committed:bool}|WP_Error
	 */
	private function prepare_media_file_update( int $attachment_id, array $entity, string|false $bytes, string $file ): array|WP_Error {
		unset( $attachment_id );
		$prepared = array(
			'changed'         => false,
			'target'          => $file,
			'stage'           => '',
			'backup'          => '',
			'original_exists' => '' !== $file && file_exists( $file ),
			'target_created'  => false,
			'committed'       => false,
		);
		if ( false === $bytes || '' === $bytes ) {
			return $prepared;
		}

		$current = '' !== $file && is_readable( $file )
			? file_get_contents( $file ) // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Comparing staged attachment bytes.
			: false;
		if ( is_string( $current ) && hash_equals( hash( 'sha256', $current ), hash( 'sha256', $bytes ) ) ) {
			return $prepared;
		}

		$prepared['changed'] = true;
		if ( '' === $file ) {
			$filename = (string) ( $entity['filename'] ?? 'cortext-media' );
			$upload   = wp_upload_bits( '' !== $filename ? $filename : 'cortext-media', null, $bytes );
			if ( ! is_array( $upload ) || ! empty( $upload['error'] ) || empty( $upload['file'] ) ) {
				$upload_error = is_array( $upload ) ? (string) ( $upload['error'] ?? '' ) : '';
				return new WP_Error(
					'cortext_sync_media_upload_failed',
					'' !== $upload_error ? $upload_error : __( 'The media file could not be saved.', 'cortext' )
				);
			}
			$prepared['target']         = (string) $upload['file'];
			$prepared['target_created'] = true;
			$prepared['committed']      = true;
			return $prepared;
		}

		$directory = dirname( $file );
		// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- A staging failure is converted into a scoped sync error below.
		$stage = is_dir( $directory ) ? @tempnam( $directory, '.cortext-sync-' ) : false;
		if ( ! is_string( $stage ) || realpath( dirname( $stage ) ) !== realpath( $directory ) ) {
			if ( is_string( $stage ) && file_exists( $stage ) ) {
				wp_delete_file( $stage );
			}
			return new WP_Error( 'cortext_sync_media_write_failed', __( 'The media file could not be staged for an update.', 'cortext' ) );
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents, WordPress.PHP.NoSilencedErrors.Discouraged -- This is an atomic same-directory staging file.
		$written = @file_put_contents( $stage, $bytes, LOCK_EX );
		if ( ! is_int( $written ) || strlen( $bytes ) !== $written ) {
			wp_delete_file( $stage );
			return new WP_Error( 'cortext_sync_media_write_failed', __( 'The media file could not be staged for an update.', 'cortext' ) );
		}
		$prepared['stage'] = $stage;
		return $prepared;
	}

	/**
	 * Moves staged bytes into place while retaining a rollback copy.
	 *
	 * @param int                 $attachment_id Attachment ID.
	 * @param array<string,mixed> $prepared      File update state.
	 */
	private function commit_media_file_update( int $attachment_id, array &$prepared ): ?WP_Error {
		if ( ! $prepared['changed'] ) {
			return null;
		}
		if ( $prepared['target_created'] ) {
			$updated = update_attached_file( $attachment_id, $prepared['target'] );
			if ( false === $updated || (string) get_attached_file( $attachment_id ) !== $prepared['target'] ) {
				return new WP_Error( 'cortext_sync_media_meta_failed', __( 'The uploaded media file could not be attached.', 'cortext' ) );
			}
			return null;
		}
		if ( '' === $prepared['stage'] || ! file_exists( $prepared['stage'] ) ) {
			return new WP_Error( 'cortext_sync_media_write_failed', __( 'The staged media file is no longer available.', 'cortext' ) );
		}

		if ( $prepared['original_exists'] ) {
			$directory = dirname( $prepared['target'] );
			// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- A backup failure is returned and leaves the live file untouched.
			$backup = @tempnam( $directory, '.cortext-backup-' );
			if ( ! is_string( $backup ) || realpath( dirname( $backup ) ) !== realpath( $directory ) ) {
				return new WP_Error( 'cortext_sync_media_write_failed', __( 'The existing media file could not be backed up.', 'cortext' ) );
			}
			wp_delete_file( $backup );
			// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.rename_rename -- Rename failures are handled as scoped errors.
			if ( ! @rename( $prepared['target'], $backup ) ) {
				return new WP_Error( 'cortext_sync_media_write_failed', __( 'The existing media file could not be backed up.', 'cortext' ) );
			}
			$prepared['backup'] = $backup;
		}

		// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.rename_rename -- Rename failures trigger restoration from the rollback copy.
		if ( ! @rename( $prepared['stage'], $prepared['target'] ) ) {
			if ( '' !== $prepared['backup'] ) {
				// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.rename_rename -- The caller verifies restoration.
				if ( @rename( $prepared['backup'], $prepared['target'] ) ) {
					$prepared['backup'] = '';
				}
			}
			return new WP_Error( 'cortext_sync_media_write_failed', __( 'The media file could not be replaced.', 'cortext' ) );
		}
		$prepared['stage']     = '';
		$prepared['committed'] = true;
		return null;
	}

	/**
	 * Restores the original attachment file and removes staging artifacts.
	 *
	 * @param array{changed:bool,target:string,stage:string,backup:string,original_exists:bool,target_created:bool,committed:bool} $prepared File update state.
	 */
	private function restore_media_file_update( array &$prepared ): bool {
		$success = true;
		if ( $prepared['target_created'] ) {
			if ( file_exists( $prepared['target'] ) ) {
				wp_delete_file( $prepared['target'] );
			}
			$success = ! file_exists( $prepared['target'] );
		} elseif ( $prepared['committed'] || '' !== $prepared['backup'] ) {
			if ( file_exists( $prepared['target'] ) ) {
				wp_delete_file( $prepared['target'] );
			}
			if ( '' !== $prepared['backup'] ) {
				// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged, WordPress.WP.AlternativeFunctions.rename_rename -- Failures become rollback errors.
				$success = @rename( $prepared['backup'], $prepared['target'] );
				if ( $success ) {
					$prepared['backup'] = '';
				}
			} else {
				$success = ! $prepared['original_exists'] && ! file_exists( $prepared['target'] );
			}
		}
		if ( $success ) {
			$this->discard_media_file_update( $prepared );
		} elseif ( '' !== $prepared['stage'] && file_exists( $prepared['stage'] ) ) {
			wp_delete_file( $prepared['stage'] );
			$prepared['stage'] = '';
		}
		return $success;
	}

	/**
	 * Removes staging and rollback files after success or a pre-commit failure.
	 *
	 * @param array{changed:bool,target:string,stage:string,backup:string,original_exists:bool,target_created:bool,committed:bool} $prepared File update state.
	 */
	private function discard_media_file_update( array &$prepared ): void {
		foreach ( array( 'stage', 'backup' ) as $key ) {
			if ( '' !== $prepared[ $key ] && file_exists( $prepared[ $key ] ) ) {
				wp_delete_file( $prepared[ $key ] );
			}
			$prepared[ $key ] = '';
		}
	}

	/**
	 * Completes a newly inserted media attachment and verifies its wire revision.
	 *
	 * @param int                 $attachment_id New attachment ID.
	 * @param array<string,mixed> $entity        Incoming entity.
	 * @param string              $file          Uploaded file path.
	 */
	private function finish_new_media( int $attachment_id, array $entity, string $file ): ?WP_Error {
		$uuid     = Identity::sanitize_uuid( (string) ( $entity['uuid'] ?? '' ) );
		$revision = (string) ( $entity['rev'] ?? $this->entity_hash( $entity ) );
		if ( '' === $uuid || ! $this->replace_media_meta_values( $attachment_id, Identity::META_KEY, array( $uuid ) ) ) {
			return new WP_Error( 'cortext_sync_media_meta_failed', __( 'The media identity could not be saved.', 'cortext' ) );
		}
		$alt_values = '' === (string) ( $entity['alt'] ?? '' ) ? array() : array( (string) $entity['alt'] );
		if ( ! $this->replace_media_meta_values( $attachment_id, '_wp_attachment_image_alt', $alt_values ) ) {
			return new WP_Error( 'cortext_sync_media_meta_failed', __( 'The media details could not be saved.', 'cortext' ) );
		}
		$error = $this->regenerate_attachment_metadata( $attachment_id, $file );
		if ( $error instanceof WP_Error ) {
			return $error;
		}
		if ( ! $this->replace_media_meta_values( $attachment_id, self::REV_META_KEY, array( $revision ) ) ) {
			return new WP_Error( 'cortext_sync_media_meta_failed', __( 'The media revision could not be saved.', 'cortext' ) );
		}
		$current_revision = $this->revision_for_uuid( $uuid );
		if ( $current_revision instanceof WP_Error || ! hash_equals( $revision, $current_revision ) ) {
			return $current_revision instanceof WP_Error
				? $current_revision
				: new WP_Error( 'cortext_sync_media_revision_mismatch', __( 'The new media attachment did not match the incoming revision.', 'cortext' ) );
		}
		return null;
	}

	/**
	 * Regenerates derived attachment metadata after writing media bytes.
	 *
	 * @param int    $attachment_id Local attachment ID.
	 * @param string $file          Absolute attached-file path.
	 */
	private function regenerate_attachment_metadata( int $attachment_id, string $file ): ?WP_Error {
		if ( ! file_exists( ABSPATH . 'wp-admin/includes/image.php' ) ) {
			return null;
		}
		require_once ABSPATH . 'wp-admin/includes/image.php';
		$metadata = wp_generate_attachment_metadata( $attachment_id, $file );
		if ( is_array( $metadata ) ) {
			$updated = wp_update_attachment_metadata( $attachment_id, $metadata );
			if ( false === $updated && get_post_meta( $attachment_id, '_wp_attachment_metadata', true ) !== $metadata ) {
				return new WP_Error( 'cortext_sync_media_meta_failed', __( 'The media metadata could not be generated.', 'cortext' ) );
			}
		}
		return null;
	}
}
