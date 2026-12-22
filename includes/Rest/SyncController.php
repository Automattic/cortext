<?php
/**
 * Snapshot-backed sync REST surface.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Sync\ChangeMarker;
use Cortext\Sync\Codec;
use Cortext\Sync\Identity;
use Cortext\Sync\Instance;
use Cortext\Sync\SnapshotStore;
use Cortext\Sync\SnapshotValidator;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class SyncController {

	private const NAMESPACE  = 'cortext/v1';
	private const CAPABILITY = 'manage_options';

	/**
	 * Blocks whose saved attributes do not contain site-local object IDs.
	 * Unknown, reusable, pattern, and media blocks stay on the conflict-copy path.
	 */
	private const PORTABLE_CRDT_BLOCKS = array(
		'core/paragraph',
		'core/heading',
		'core/list',
		'core/list-item',
		'core/quote',
		'core/pullquote',
		'core/verse',
		'core/code',
		'core/preformatted',
		'core/math',
		'core/footnotes',
		'core/details',
		'core/post-title',
		'core/columns',
		'core/column',
		'core/group',
		'core/separator',
		'core/spacer',
		'core/button',
		'core/buttons',
		'core/accordion',
		'core/accordion-item',
		'core/accordion-heading',
		'core/accordion-panel',
		'core/social-link',
		'core/social-links',
		'core/table',
		'core/embed',
		'core/table-of-contents',
		'core/icon',
		'core/post-date',
		'core/post-time-to-read',
		'cortext/document-icon',
		'cortext/document-cover',
		'cortext/document-properties',
	);

	public function __construct(
		private ?Codec $codec = null,
		private ?Instance $instance = null,
		private ?SnapshotStore $snapshots = null
	) {}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/sync/manifest',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'manifest' ),
				'permission_callback' => array( $this, 'can_sync' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/documents/(?P<uuid>[a-f0-9-]{36})',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_document_state' ),
				'permission_callback' => array( $this, 'can_sync' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/changes',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'changes' ),
				'permission_callback' => array( $this, 'can_sync' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/snapshots',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'create_snapshot' ),
					'permission_callback' => array( $this, 'can_sync' ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/snapshots/capture',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'capture_snapshot' ),
				'permission_callback' => array( $this, 'can_sync' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/snapshots/(?P<snapshot_id>[0-9a-fA-F-]+)',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_snapshot' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'snapshot_id' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/snapshots/(?P<snapshot_id>[0-9a-fA-F-]+)/apply',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'apply_snapshot' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'snapshot_id' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/media/(?P<uuid>[a-f0-9-]{36})',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_media' ),
				'permission_callback' => array( $this, 'can_sync' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/media/status',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'media_status' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'media' => array(
						'type'     => 'array',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/media',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'apply_media' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'media' => array(
						'type'     => 'object',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/crdt',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'save_crdt' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'uuid'                  => array(
						'type'     => 'string',
						'required' => true,
					),
					'doc'                   => array(
						'type'     => 'string',
						'required' => true,
					),
					'content'               => array(
						'type'     => 'string',
						'required' => true,
					),
					'expected_doc_hash'     => array(
						'type'     => 'string',
						'required' => true,
					),
					'expected_content_hash' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/crdt/seed',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'seed_crdt' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'uuid'                  => array(
						'type'     => 'string',
						'required' => true,
					),
					'doc'                   => array(
						'type'     => 'string',
						'required' => true,
					),
					'expected_doc_hash'     => array(
						'type'     => 'string',
						'required' => true,
					),
					'expected_content_hash' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/sync/revisions/ack',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'acknowledge_revisions' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'revisions' => array(
						'type'     => 'array',
						'required' => true,
						'items'    => array( 'type' => 'object' ),
					),
				),
			)
		);
	}

	public function can_sync(): bool {
		return current_user_can( self::CAPABILITY );
	}

	public function manifest(): WP_REST_Response {
		$capabilities = array(
			'snapshots',
			'capture',
			'apply',
			'revision-ack',
		);
		if ( $this->crdt_available() ) {
			$capabilities[] = 'crdt-cas';
		}

		return new WP_REST_Response(
			array(
				'protocol_version' => Codec::SCHEMA_VERSION,
				'instance_uuid'    => $this->instance()->uuid(),
				'capabilities'     => $capabilities,
			),
			200
		);
	}

	/**
	 * Whether this site can persist and publish Gutenberg collaboration state.
	 */
	private function crdt_available(): bool {
		$available = function_exists( 'wp_is_collaboration_enabled' )
			&& wp_is_collaboration_enabled()
			&& class_exists( '\\WP_Sync_Post_Meta_Storage' );

		/**
		 * Filters whether this site advertises CRDT merge support.
		 *
		 * @param bool $available Whether an active collaboration backend is available.
		 */
		return (bool) apply_filters( 'cortext_sync_crdt_available', $available );
	}

	/**
	 * Returns a document's local ID and collaboration state by UUID. Live
	 * editing between sites needs the local ID to find the document's
	 * collaboration room, and both states to check they share one history.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function get_document_state( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$post_id = $this->post_id_for_sync_entity( Identity::sanitize_uuid( (string) $request->get_param( 'uuid' ) ), 'document' );
		if ( $post_id < 1 || ! current_user_can( 'edit_post', $post_id ) ) {
			return new WP_Error(
				'cortext_sync_crdt_not_found',
				__( 'No local document matches that UUID.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		return new WP_REST_Response(
			array(
				'post_id' => $post_id,
				'crdt'    => (string) get_post_meta( $post_id, '_crdt_document', true ),
			),
			200
		);
	}

	/**
	 * Tells the desktop when synced content last changed, so an automatic
	 * sync can be skipped when neither site changed.
	 */
	public function changes(): WP_REST_Response {
		return new WP_REST_Response( array( 'changed_at' => ChangeMarker::current() ), 200 );
	}

	public function create_snapshot( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$payload = $this->payload_from_request( $request );
		if ( $payload instanceof WP_Error ) {
			return $payload;
		}

		$metadata = $this->snapshots()->create(
			$payload,
			(string) ( $payload['instance_uuid'] ?? '' ),
			'stored'
		);
		if ( $metadata instanceof WP_Error ) {
			return $metadata;
		}

		return new WP_REST_Response( $metadata, 201 );
	}

	public function capture_snapshot(): WP_REST_Response|WP_Error {
		$payload  = $this->codec()->export();
		$metadata = $this->snapshots()->create(
			$payload,
			(string) $payload['instance_uuid'],
			'captured'
		);
		if ( $metadata instanceof WP_Error ) {
			return $metadata;
		}

		return new WP_REST_Response( $metadata, 201 );
	}

	public function get_snapshot( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$snapshot = $this->snapshots()->get( (string) $request->get_param( 'snapshot_id' ) );
		if ( null === $snapshot ) {
			return new WP_Error(
				'cortext_sync_snapshot_not_found',
				__( 'Sync snapshot not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return new WP_REST_Response( $snapshot, 200 );
	}

	public function apply_snapshot( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$snapshot_id = (string) $request->get_param( 'snapshot_id' );
		$snapshot    = $this->snapshots()->get( $snapshot_id );
		if ( null === $snapshot ) {
			return new WP_Error(
				'cortext_sync_snapshot_not_found',
				__( 'Sync snapshot not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$payload = is_array( $snapshot['payload'] ?? null ) ? $snapshot['payload'] : array();
		$valid   = SnapshotValidator::validate( $payload );
		if ( $valid instanceof WP_Error ) {
			return $valid;
		}
		$result = $this->codec()->import( $payload );
		if ( $result instanceof WP_Error ) {
			return $result;
		}

		$this->snapshots()->mark_applied( $snapshot_id );

		return new WP_REST_Response(
			array(
				'snapshot_id' => $snapshot_id,
				'result'      => $result,
			),
			200
		);
	}

	/**
	 * Returns one media entity with its bytes.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function get_media( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$media = $this->codec()->media_with_bytes( (string) $request->get_param( 'uuid' ) );
		return $media instanceof WP_Error ? $media : new WP_REST_Response( array( 'media' => $media ), 200 );
	}

	/**
	 * Tells the desktop which media files this site needs.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function media_status( WP_REST_Request $request ): WP_REST_Response {
		$media = array_filter( (array) $request->get_param( 'media' ), 'is_array' );
		return new WP_REST_Response( array( 'needed' => $this->codec()->media_needing_bytes( array_values( $media ) ) ), 200 );
	}

	/**
	 * Imports one media entity with its bytes, ahead of the snapshot that
	 * references it, so no request has to carry every file at once.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function apply_media( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$media = $request->get_param( 'media' );
		$valid = SnapshotValidator::validate_media_entity( $media );
		if ( $valid instanceof WP_Error ) {
			return $valid;
		}
		return new WP_REST_Response( array( 'result' => $this->codec()->import_media_entity( $media ) ), 200 );
	}

	/**
	 * Advances source-side merge bases after the other peer accepts a revision.
	 *
	 * Each entry is independent. A stale acknowledgement is harmless and remains
	 * visible to the runner without preventing unrelated revisions from settling.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function acknowledge_revisions( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$revisions = $request->get_param( 'revisions' );
		if ( ! is_array( $revisions ) || ! array_is_list( $revisions ) || count( $revisions ) > 1000 ) {
			return new WP_Error(
				'cortext_sync_invalid_revision_ack',
				__( 'The revision acknowledgement is invalid.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$acknowledged = array();
		$stale        = array();
		$errors       = array();
		foreach ( $revisions as $raw_entry ) {
			$entry = is_array( $raw_entry ) ? $raw_entry : array();
			$uuid  = Identity::sanitize_uuid( (string) ( $entry['uuid'] ?? '' ) );
			$type  = (string) ( $entry['type'] ?? '' );
			$base  = strtolower( (string) ( $entry['expected_base_rev'] ?? '' ) );
			$rev   = strtolower( (string) ( $entry['accepted_rev'] ?? '' ) );
			$label = array(
				'uuid' => $uuid,
				'type' => $type,
			);

			if (
				'' === $uuid ||
				! in_array( $type, array( 'field', 'document', 'media' ), true ) ||
				( '' !== $base && 1 !== preg_match( '/^[a-f0-9]{64}$/', $base ) ) ||
				1 !== preg_match( '/^[a-f0-9]{64}$/', $rev )
			) {
				$errors[] = array_merge(
					$label,
					array(
						'code'    => 'cortext_sync_invalid_revision_ack',
						'message' => __( 'This revision acknowledgement is incomplete or invalid.', 'cortext' ),
					)
				);
				continue;
			}

			$post_id = $this->post_id_for_sync_entity( $uuid, $type );
			if ( $post_id < 1 ) {
				$errors[] = array_merge(
					$label,
					array(
						'code'    => 'cortext_sync_entity_not_found',
						'message' => __( 'The sync entity could not be found.', 'cortext' ),
					)
				);
				continue;
			}
			if ( ! current_user_can( 'edit_post', $post_id ) ) {
				$errors[] = array_merge(
					$label,
					array(
						'code'    => 'cortext_sync_revision_ack_forbidden',
						'message' => __( 'You cannot acknowledge that sync entity.', 'cortext' ),
					)
				);
				continue;
			}

			if ( '' === $base ) {
				$result = $this->acknowledge_initial_revision( $post_id, $rev );
				if ( $result instanceof WP_Error ) {
					$errors[] = array_merge(
						$label,
						array(
							'code'    => $result->get_error_code(),
							'message' => $result->get_error_message(),
						)
					);
				} elseif ( 'acknowledged' === $result ) {
					$acknowledged[] = array_merge( $label, array( 'rev' => $rev ) );
				} else {
					$stale[] = $label;
				}
				continue;
			}

			$expected_values = array( $base );
			$values          = array_values( array_map( 'strval', get_post_meta( $post_id, Codec::REV_META_KEY, false ) ) );
			if ( array( $rev ) === $values ) {
				$acknowledged[] = array_merge( $label, array( 'rev' => $rev ) );
				continue;
			}
			if ( $expected_values !== $values ) {
				$stale[] = $label;
				continue;
			}

			update_post_meta( $post_id, Codec::REV_META_KEY, $rev, $base );
			// A failed conditional update does not always invalidate this request's
			// metadata cache. Reload before deciding whether another sync won.
			wp_cache_delete( $post_id, 'post_meta' );
			$values = array_values( array_map( 'strval', get_post_meta( $post_id, Codec::REV_META_KEY, false ) ) );
			if ( array( $rev ) === $values ) {
				$acknowledged[] = array_merge( $label, array( 'rev' => $rev ) );
			} elseif ( $expected_values !== $values ) {
				$stale[] = $label;
			} else {
				$errors[] = array_merge(
					$label,
					array(
						'code'    => 'cortext_sync_revision_ack_failed',
						'message' => __( 'The shared revision could not be updated.', 'cortext' ),
					)
				);
			}
		}

		return new WP_REST_Response(
			compact( 'acknowledged', 'stale', 'errors' ),
			200
		);
	}

	/**
	 * Stores the first shared revision while the metadata key is still absent.
	 *
	 * @param int    $post_id Sync entity post ID.
	 * @param string $revision Revision accepted by the peer.
	 * @return string|WP_Error Either acknowledged, stale, or a storage error.
	 */
	private function acknowledge_initial_revision( int $post_id, string $revision ): string|WP_Error {
		$error       = $this->revision_ack_error();
		$transaction = $this->begin_post_transaction( $post_id, $error, true );
		if ( $transaction instanceof WP_Error ) {
			return $transaction;
		}

		try {
			if ( ! $this->lock_post_row( $post_id ) ) {
				return $this->abort_revision_transaction( $post_id, $transaction );
			}

			$values = $this->lock_revision_meta_values( $post_id );
			if ( $values instanceof WP_Error ) {
				return $this->abort_revision_transaction( $post_id, $transaction );
			}
			if ( array( $revision ) === $values ) {
				return $this->commit_post_transaction( $post_id, $transaction )
					? 'acknowledged'
					: $this->abort_revision_transaction( $post_id, $transaction );
			}
			if ( array() !== $values ) {
				return $this->commit_post_transaction( $post_id, $transaction )
					? 'stale'
					: $this->abort_revision_transaction( $post_id, $transaction );
			}

			// The direct reads above bypass WordPress's metadata cache.
			wp_cache_delete( $post_id, 'post_meta' );
			$stored = add_post_meta( $post_id, Codec::REV_META_KEY, $revision, true );
			if ( false === $stored || array( $revision ) !== $this->meta_values( $post_id, Codec::REV_META_KEY ) ) {
				return $this->abort_revision_transaction( $post_id, $transaction );
			}

			return $this->commit_post_transaction( $post_id, $transaction )
				? 'acknowledged'
				: $this->abort_revision_transaction( $post_id, $transaction );
		} catch ( \Throwable $throwable ) {
			unset( $throwable );
			return $this->abort_revision_transaction( $post_id, $transaction );
		}
	}

	/**
	 * Persists a merged CRDT content document and its materialized block content
	 * onto the local post that carries a sync UUID.
	 *
	 * The authenticated desktop runner derives both values from one Yjs document.
	 * PHP can validate the transport and block allowlist, but cannot decode Yjs to
	 * independently prove that the blob and serialized content match.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function save_crdt( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$uuid                  = Identity::sanitize_uuid( (string) $request->get_param( 'uuid' ) );
		$doc                   = (string) $request->get_param( 'doc' );
		$content               = $request->get_param( 'content' );
		$expected_doc_hash     = strtolower( (string) $request->get_param( 'expected_doc_hash' ) );
		$expected_content_hash = strtolower( (string) $request->get_param( 'expected_content_hash' ) );
		if (
			'' === $uuid ||
			'' === $doc ||
			! is_string( $content ) ||
			! SnapshotValidator::is_valid_crdt( $doc ) ||
			! $this->is_valid_crdt_precondition( $expected_doc_hash, $expected_content_hash )
		) {
			return new WP_Error(
				'cortext_sync_invalid_crdt',
				__( 'The CRDT save request is incomplete or invalid.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$post_id = $this->post_id_for_uuid( $uuid );
		if ( $post_id < 1 ) {
			return new WP_Error(
				'cortext_sync_crdt_not_found',
				__( 'No local document matches that UUID.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		if ( ! current_user_can( 'edit_post', $post_id ) ) {
			return new WP_Error(
				'cortext_sync_crdt_forbidden',
				__( 'You cannot update that document.', 'cortext' ),
				array( 'status' => 403 )
			);
		}
		if ( ! $this->is_portable_crdt_content( $content ) ) {
			return new WP_Error(
				'cortext_sync_crdt_not_portable',
				__( 'This document contains blocks that cannot be merged safely between sites.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		$transaction = $this->begin_post_transaction( $post_id, $this->crdt_transaction_error() );
		if ( $transaction instanceof WP_Error ) {
			return $transaction;
		}

		try {
			$state = $this->lock_crdt_state( $post_id );
			if ( $state instanceof WP_Error ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $state );
			}

			$previous_doc = $state['docs'][0] ?? null;
			if (
				! is_string( $previous_doc ) ||
				! hash_equals( $expected_doc_hash, hash( 'sha256', $previous_doc ) ) ||
				! hash_equals( $expected_content_hash, hash( 'sha256', $state['content'] ) )
			) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_changed_error() );
			}

			// Make the normal WordPress write APIs reload the rows locked above.
			wp_cache_delete( $post_id, 'posts' );
			wp_cache_delete( $post_id, 'post_meta' );

			$updated = wp_update_post(
				array(
					'ID'           => $post_id,
					'post_content' => wp_slash( $content ),
				),
				true
			);
			if ( $updated instanceof WP_Error || $post_id !== (int) $updated ) {
				$error = $updated instanceof WP_Error ? $updated : $this->crdt_store_error();
				return $this->abort_crdt_transaction( $post_id, $transaction, $error );
			}

			$stored = update_post_meta( $post_id, '_crdt_document', wp_slash( $doc ) );
			if ( false === $stored && $this->meta_values( $post_id, '_crdt_document' ) !== array( $doc ) ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
			}

			if ( ! $this->crdt_state_matches( $post_id, $content, $doc ) ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
			}

			$revision = $this->codec()->revision_for_uuid( $uuid );
			if ( $revision instanceof WP_Error ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $revision );
			}
			$revision_stored = update_post_meta( $post_id, Codec::REV_META_KEY, $revision );
			if ( false === $revision_stored && $this->meta_values( $post_id, Codec::REV_META_KEY ) !== array( $revision ) ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
			}

			if ( ! $this->crdt_state_matches( $post_id, $content, $doc, $revision ) ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
			}

			$published = $this->publish_crdt_update( $post_id, $doc );
			if ( $published instanceof WP_Error ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $published );
			}

			if ( ! $this->commit_post_transaction( $post_id, $transaction ) ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
			}
		} catch ( \Throwable $throwable ) {
			unset( $throwable );
			return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
		}

		return new WP_REST_Response(
			array(
				'uuid'    => $uuid,
				'post_id' => $post_id,
			),
			200
		);
	}

	/**
	 * Gives a document the CRDT state the other site holds, so later edits on
	 * both sites descend from one history and can merge.
	 *
	 * Only the persisted state changes: post content, revisions and live
	 * editors are left alone. The other site's author, dates, terms and meta in
	 * that state are harmless, because Gutenberg replaces every field that
	 * differs from the stored post when it loads the state.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function seed_crdt( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$uuid                  = Identity::sanitize_uuid( (string) $request->get_param( 'uuid' ) );
		$doc                   = (string) $request->get_param( 'doc' );
		$expected_doc_hash     = strtolower( (string) $request->get_param( 'expected_doc_hash' ) );
		$expected_content_hash = strtolower( (string) $request->get_param( 'expected_content_hash' ) );
		if (
			'' === $uuid ||
			! SnapshotValidator::is_valid_crdt( $doc ) ||
			! $this->is_valid_crdt_precondition( $expected_doc_hash, $expected_content_hash )
		) {
			return new WP_Error(
				'cortext_sync_invalid_crdt',
				__( 'The CRDT save request is incomplete or invalid.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$post_id = $this->post_id_for_uuid( $uuid );
		if ( $post_id < 1 ) {
			return new WP_Error(
				'cortext_sync_crdt_not_found',
				__( 'No local document matches that UUID.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		if ( ! current_user_can( 'edit_post', $post_id ) ) {
			return new WP_Error(
				'cortext_sync_crdt_forbidden',
				__( 'You cannot update that document.', 'cortext' ),
				array( 'status' => 403 )
			);
		}

		$transaction = $this->begin_post_transaction( $post_id, $this->crdt_transaction_error() );
		if ( $transaction instanceof WP_Error ) {
			return $transaction;
		}

		try {
			$state = $this->lock_crdt_state( $post_id );
			if ( $state instanceof WP_Error ) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $state );
			}
			// An empty expected hash stands for a document without CRDT state.
			$previous_doc = $state['docs'][0] ?? '';
			if (
				count( $state['docs'] ) > 1 ||
				! hash_equals( $expected_doc_hash, hash( 'sha256', $previous_doc ) ) ||
				! hash_equals( $expected_content_hash, hash( 'sha256', $state['content'] ) ) ||
				! $this->is_portable_crdt_content( $state['content'] )
			) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_changed_error() );
			}

			wp_cache_delete( $post_id, 'post_meta' );
			$stored = update_post_meta( $post_id, '_crdt_document', wp_slash( $doc ) );
			if (
				( false === $stored && $this->meta_values( $post_id, '_crdt_document' ) !== array( $doc ) ) ||
				! $this->crdt_state_matches( $post_id, $state['content'], $doc ) ||
				! $this->commit_post_transaction( $post_id, $transaction )
			) {
				return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
			}
		} catch ( \Throwable $throwable ) {
			unset( $throwable );
			return $this->abort_crdt_transaction( $post_id, $transaction, $this->crdt_store_error() );
		}

		return new WP_REST_Response(
			array(
				'uuid'    => $uuid,
				'post_id' => $post_id,
			),
			200
		);
	}

	/**
	 * Starts a transaction for a post and reserves SQLite's single writer slot.
	 *
	 * WorDBless keeps posts and metadata outside its no-op wpdb implementation,
	 * so tests snapshot those stores and restore them on rollback.
	 *
	 * @param int      $post_id     Post ID whose SQLite row reserves the writer slot.
	 * @param WP_Error $error       Error returned when the transaction cannot start.
	 * @param bool     $serializable Whether MySQL must protect an absent-row gap.
	 * @return array<string,mixed>|WP_Error
	 */
	private function begin_post_transaction( int $post_id, WP_Error $error, bool $serializable = false ): array|WP_Error {
		global $wpdb;

		if ( $this->is_wordbless_active() ) {
			$posts = array();
			foreach ( \WorDBless\Posts::init()->posts as $stored_post_id => $post ) {
				$posts[ $stored_post_id ] = clone $post;
			}
			return array(
				'wordbless' => true,
				'posts'     => $posts,
				'meta'      => \WorDBless\PostMeta::init()->meta,
			);
		}

		if ( $serializable && ! $this->is_sqlite_database() ) {
			// This makes the metadata range lock below a gap lock even when the
			// site's normal isolation level is READ COMMITTED.
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			if ( false === $wpdb->query( 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE' ) ) {
				return $error;
			}
		}

		// SQLite's legacy translator handles this below before the first read.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		if ( false === $wpdb->query( 'START TRANSACTION' ) ) {
			return $error;
		}

		if ( $this->is_sqlite_database() ) {
			/*
			 * The bundled SQLite drop-in's legacy translator maps START TRANSACTION
			 * to a deferred BEGIN and cannot execute SELECT ... FOR UPDATE. Make a
			 * harmless write first so SQLite reserves the single writer slot before
			 * any optimistic-lock state is read.
			 */
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$locked = $wpdb->query(
				$wpdb->prepare( "UPDATE {$wpdb->posts} SET post_content = post_content WHERE ID = %d", $post_id )
			);
			if ( false === $locked ) {
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
				$wpdb->query( 'ROLLBACK' );
				return $error;
			}
		}

		return array( 'wordbless' => false );
	}

	/**
	 * Locks the post that owns a new revision acknowledgement.
	 *
	 * @param int $post_id Sync entity post ID.
	 */
	private function lock_post_row( int $post_id ): bool {
		if ( $this->is_wordbless_active() ) {
			return isset( \WorDBless\Posts::init()->posts[ $post_id ] );
		}

		global $wpdb;
		if ( $this->is_sqlite_database() ) {
			// The harmless write in begin_post_transaction already owns SQLite's writer slot.
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$locked_id = $wpdb->get_var(
				$wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE ID = %d", $post_id )
			);
		} else {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$locked_id = $wpdb->get_var(
				$wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE ID = %d FOR UPDATE", $post_id )
			);
		}

		return '' === (string) $wpdb->last_error && $post_id === (int) $locked_id;
	}

	/**
	 * Locks every revision row, including the gap where the first row will go.
	 *
	 * The standard post_id index makes MySQL scan and lock the full metadata range
	 * for this post. That gap lock also blocks ordinary add_post_meta() writers,
	 * even when they do not lock the post row themselves.
	 *
	 * @param int $post_id Sync entity post ID.
	 * @return array<int,string>|WP_Error
	 */
	private function lock_revision_meta_values( int $post_id ): array|WP_Error {
		if ( $this->is_wordbless_active() ) {
			wp_cache_delete( $post_id, 'post_meta' );
			return $this->meta_values( $post_id, Codec::REV_META_KEY );
		}

		global $wpdb;
		if ( $this->is_sqlite_database() ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$rows = $wpdb->get_col(
				$wpdb->prepare(
					"SELECT meta_value FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s ORDER BY meta_id ASC",
					$post_id,
					Codec::REV_META_KEY
				)
			);
		} else {
			// FORCE INDEX keeps an absent key inside the post_id range lock rather
			// than letting the optimizer choose a scan that cannot protect its gap.
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$rows = $wpdb->get_col(
				$wpdb->prepare(
					"SELECT meta_value FROM {$wpdb->postmeta} FORCE INDEX (post_id) WHERE post_id = %d AND meta_key = %s ORDER BY meta_id ASC FOR UPDATE",
					$post_id,
					Codec::REV_META_KEY
				)
			);
		}
		if ( '' !== (string) $wpdb->last_error ) {
			return $this->revision_ack_error();
		}

		return array_values(
			array_map(
				static fn( $value ): string => (string) maybe_unserialize( $value ),
				is_array( $rows ) ? $rows : array()
			)
		);
	}

	/**
	 * Locks and reads the post row, followed by every matching CRDT meta row.
	 *
	 * @param int $post_id Document post ID.
	 * @return array{content:string,docs:array<int,string>}|WP_Error
	 */
	private function lock_crdt_state( int $post_id ): array|WP_Error {
		if ( $this->is_wordbless_active() ) {
			$post = \WorDBless\Posts::init()->posts[ $post_id ] ?? null;
			if ( ! is_object( $post ) ) {
				return $this->crdt_changed_error();
			}
			return array(
				'content' => (string) $post->post_content,
				'docs'    => array_values( array_map( 'strval', get_post_meta( $post_id, '_crdt_document', false ) ) ),
			);
		}

		global $wpdb;
		if ( $this->is_sqlite_database() ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$row = $wpdb->get_row(
				$wpdb->prepare( "SELECT post_content FROM {$wpdb->posts} WHERE ID = %d", $post_id ),
				ARRAY_A
			);
		} else {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$row = $wpdb->get_row(
				$wpdb->prepare( "SELECT post_content FROM {$wpdb->posts} WHERE ID = %d FOR UPDATE", $post_id ),
				ARRAY_A
			);
		}
		if ( ! is_array( $row ) ) {
			return $this->crdt_changed_error();
		}

		return array(
			'content' => (string) $row['post_content'],
			'docs'    => $this->meta_values( $post_id, '_crdt_document', true ),
		);
	}

	/**
	 * Reads every value for one post meta key directly from the transaction.
	 *
	 * @param int    $post_id   Document post ID.
	 * @param string $meta_key  Meta key.
	 * @param bool   $for_update Whether to lock the selected rows.
	 * @return array<int,string>
	 */
	private function meta_values( int $post_id, string $meta_key, bool $for_update = false ): array {
		if ( $this->is_wordbless_active() ) {
			return array_values( array_map( 'strval', get_post_meta( $post_id, $meta_key, false ) ) );
		}

		global $wpdb;
		$query = $wpdb->prepare(
			"SELECT meta_value FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s ORDER BY meta_id ASC",
			$post_id,
			$meta_key
		);
		if ( $for_update && ! $this->is_sqlite_database() ) {
			$query .= ' FOR UPDATE';
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared
		$rows = $wpdb->get_col( $query );

		return array_values(
			array_map(
				static fn( $value ): string => (string) maybe_unserialize( $value ),
				is_array( $rows ) ? $rows : array()
			)
		);
	}

	/**
	 * Checks that the transaction contains the exact state it will publish.
	 *
	 * @param int         $post_id Document post ID.
	 * @param string      $content Materialized block content.
	 * @param string      $doc     CRDT blob.
	 * @param string|null $revision Canonical entity revision, when already stored.
	 */
	private function crdt_state_matches( int $post_id, string $content, string $doc, ?string $revision = null ): bool {
		$state = $this->lock_crdt_state( $post_id );
		if ( $state instanceof WP_Error || $state['content'] !== $content || array( $doc ) !== $state['docs'] ) {
			return false;
		}
		return null === $revision || array( $revision ) === $this->meta_values( $post_id, Codec::REV_META_KEY );
	}

	/**
	 * Commits one post transaction and clears objects cached before the commit.
	 *
	 * @param int                 $post_id     Document post ID.
	 * @param array<string,mixed> $transaction Transaction context.
	 */
	private function commit_post_transaction( int $post_id, array $transaction ): bool {
		if ( ! $transaction['wordbless'] ) {
			global $wpdb;
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			if ( false === $wpdb->query( 'COMMIT' ) ) {
				return false;
			}
		}
		$this->clean_transaction_caches( $post_id );
		return true;
	}

	/**
	 * Rolls back a failed transaction and preserves its original error.
	 *
	 * @param int                 $post_id     Document post ID.
	 * @param array<string,mixed> $transaction Transaction context.
	 * @param WP_Error            $error       Error that aborted the save.
	 */
	private function abort_crdt_transaction( int $post_id, array $transaction, WP_Error $error ): WP_Error {
		if ( ! $this->rollback_post_transaction( $post_id, $transaction ) ) {
			return $this->crdt_rollback_error();
		}
		return $error;
	}

	/**
	 * Rolls back an unsuccessful first-revision acknowledgement.
	 *
	 * @param int                 $post_id     Sync entity post ID.
	 * @param array<string,mixed> $transaction Transaction context.
	 */
	private function abort_revision_transaction( int $post_id, array $transaction ): WP_Error {
		$this->rollback_post_transaction( $post_id, $transaction );
		return $this->revision_ack_error();
	}

	/**
	 * Rolls back SQL, or restores WorDBless's in-memory transaction snapshot.
	 *
	 * @param int                 $post_id     Document post ID.
	 * @param array<string,mixed> $transaction Transaction context.
	 */
	private function rollback_post_transaction( int $post_id, array $transaction ): bool {
		if ( $transaction['wordbless'] ) {
			\WorDBless\Posts::init()->posts = $transaction['posts'];

			\WorDBless\PostMeta::init()->meta = $transaction['meta'];

			$rolled_back = true;
		} else {
			global $wpdb;
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$rolled_back = false !== $wpdb->query( 'ROLLBACK' );
		}
		$this->clean_transaction_caches( $post_id );
		return $rolled_back;
	}

	/**
	 * Clears post and metadata objects after a transaction boundary.
	 *
	 * @param int $post_id Document post ID.
	 */
	private function clean_transaction_caches( int $post_id ): void {
		clean_post_cache( $post_id );
		wp_cache_delete( $post_id, 'post_meta' );
	}

	/**
	 * Whether tests are running against WorDBless's non-SQL stores.
	 */
	private function is_wordbless_active(): bool {
		return defined( 'WP_REPAIRING' ) && WP_REPAIRING
			&& class_exists( '\\WorDBless\\Posts' )
			&& class_exists( '\\WorDBless\\PostMeta' );
	}

	/**
	 * Whether the active wpdb drop-in stores WordPress data in SQLite.
	 */
	private function is_sqlite_database(): bool {
		global $wpdb;

		return ( defined( 'DB_ENGINE' ) && 'sqlite' === strtolower( (string) DB_ENGINE ) )
			|| ( defined( 'DATABASE_TYPE' ) && 'sqlite' === strtolower( (string) DATABASE_TYPE ) )
			|| defined( 'SQLITE_DB_DROPIN_VERSION' )
			|| $wpdb instanceof \WP_SQLite_DB;
	}

	/**
	 * Reports that a CRDT transaction could not start.
	 */
	private function crdt_transaction_error(): WP_Error {
		return new WP_Error(
			'cortext_sync_crdt_transaction_failed',
			__( 'The merged document could not be saved safely.', 'cortext' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Reports that a shared revision could not be stored safely.
	 */
	private function revision_ack_error(): WP_Error {
		return new WP_Error(
			'cortext_sync_revision_ack_failed',
			__( 'The shared revision could not be updated.', 'cortext' )
		);
	}

	/**
	 * Reports a failed transactional save.
	 */
	private function crdt_store_error(): WP_Error {
		return new WP_Error(
			'cortext_sync_crdt_store_failed',
			__( 'The merged document could not be saved.', 'cortext' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Checks every parsed block against the site-neutral CRDT allowlist.
	 * Whitespace between serialized blocks is ignored, but freeform HTML is not.
	 *
	 * @param string $content Serialized block content.
	 */
	private function is_portable_crdt_content( string $content ): bool {
		return $this->are_portable_crdt_blocks( parse_blocks( $content ) );
	}

	/**
	 * Validates optimistic-lock hashes supplied by the desktop runner.
	 *
	 * @param string $doc_hash     Hash of the captured site-local CRDT blob.
	 * @param string $content_hash Hash of the captured post content.
	 */
	private function is_valid_crdt_precondition( string $doc_hash, string $content_hash ): bool {
		return 1 === preg_match( '/^[a-f0-9]{64}$/', $doc_hash ) && 1 === preg_match( '/^[a-f0-9]{64}$/', $content_hash );
	}

	/**
	 * Recursively checks parsed blocks for site-local references.
	 *
	 * @param array<int,array<string,mixed>> $blocks Parsed blocks.
	 */
	private function are_portable_crdt_blocks( array $blocks ): bool {
		foreach ( $blocks as $block ) {
			$name = $block['blockName'] ?? null;
			if ( null === $name ) {
				if ( '' !== trim( (string) ( $block['innerHTML'] ?? '' ) ) ) {
					return false;
				}
				continue;
			}
			if ( ! is_string( $name ) || ! in_array( $name, self::PORTABLE_CRDT_BLOCKS, true ) ) {
				return false;
			}
			$attributes = $block['attrs'] ?? array();
			if ( ! is_array( $attributes ) || ! $this->has_portable_crdt_attributes( $attributes ) ) {
				return false;
			}

			$inner_blocks = $block['innerBlocks'] ?? array();
			if ( ! is_array( $inner_blocks ) || ! $this->are_portable_crdt_blocks( $inner_blocks ) ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Rejects block attributes that can point at site-local objects.
	 *
	 * @param array<mixed> $attributes Block attributes or a nested attribute value.
	 */
	private function has_portable_crdt_attributes( array $attributes ): bool {
		foreach ( $attributes as $key => $value ) {
			if ( is_string( $key ) && $this->is_site_local_crdt_attribute( $key ) ) {
				return false;
			}
			if ( is_array( $value ) && ! $this->has_portable_crdt_attributes( $value ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Checks attribute names commonly used for post, media, pattern, or field IDs.
	 *
	 * @param string $key Attribute key.
	 */
	private function is_site_local_crdt_attribute( string $key ): bool {
		return 1 === preg_match( '/^(?:id|ids|ref|refs)$/i', $key )
			|| 1 === preg_match( '/(?:Id|Ids|ID|IDs|Ref|Refs)$/', $key )
			|| 1 === preg_match( '/(?:^|[_-])(?:id|ids|ref|refs)$/i', $key )
			|| 'backgroundImage' === $key
			|| 'bindings' === $key;
	}

	/**
	 * Reports that the original save failed and safe rollback was not possible.
	 */
	private function crdt_rollback_error(): WP_Error {
		return new WP_Error(
			'cortext_sync_crdt_rollback_failed',
			__( 'The merged document could not be saved or safely restored. Run sync again.', 'cortext' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Reports that optimistic-lock state changed during a CRDT save.
	 */
	private function crdt_changed_error(): WP_Error {
		return new WP_Error(
			'cortext_sync_crdt_changed',
			__( 'This document changed while it was being synced. Run sync again.', 'cortext' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Publishes the merged state to Gutenberg's polling room when its storage
	 * backend is active. Full Yjs state updates are idempotent, so a retry is
	 * safe even if the first request reached storage before its response failed.
	 *
	 * @param int    $post_id Local document post ID.
	 * @param string $doc     Persisted Gutenberg CRDT document JSON.
	 * @return true|WP_Error
	 */
	private function publish_crdt_update( int $post_id, string $doc ): bool|WP_Error {
		if ( ! class_exists( '\\WP_Sync_Post_Meta_Storage' ) ) {
			return true;
		}

		$decoded = json_decode( $doc, true );
		$data    = is_array( $decoded ) ? ( $decoded['document'] ?? null ) : null;
		if ( ! is_string( $data ) || '' === $data ) {
			return new WP_Error(
				'cortext_sync_invalid_crdt',
				__( 'The CRDT document is invalid.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$storage = new \WP_Sync_Post_Meta_Storage();
		$stored  = $storage->add_update(
			'postType/' . Document::POST_TYPE . ':' . $post_id,
			array(
				'client_id' => wp_rand( 1, 0x7fffffff ),
				'data'      => $data,
				'type'      => 'update',
			)
		);
		if ( ! $stored ) {
			return new WP_Error(
				'cortext_sync_crdt_publish_failed',
				__( 'The merged document could not be published to active editors.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		return true;
	}

	/**
	 * Resolves a typed sync UUID for revision acknowledgement.
	 *
	 * @param string $uuid Sync UUID.
	 * @param string $type Wire entity type.
	 */
	private function post_id_for_sync_entity( string $uuid, string $type ): int {
		$post_type = match ( $type ) {
			'field' => Field::POST_TYPE,
			'document' => Document::POST_TYPE,
			'media' => 'attachment',
			default => '',
		};
		if ( '' === $post_type ) {
			return 0;
		}

		$ids = get_posts(
			array(
				'post_type'        => $post_type,
				'post_status'      => array( 'publish', 'future', 'draft', 'pending', 'private', 'trash', 'inherit' ),
				'fields'           => 'ids',
				'posts_per_page'   => 1,
				'no_found_rows'    => true,
				'meta_key'         => Identity::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'       => $uuid, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'suppress_filters' => false,
			)
		);

		return isset( $ids[0] ) ? (int) $ids[0] : 0;
	}

	/**
	 * Resolves a sync UUID to a local document post ID.
	 *
	 * @param string $uuid Sync UUID.
	 */
	private function post_id_for_uuid( string $uuid ): int {
		$ids = get_posts(
			array(
				'post_type'        => Document::POST_TYPE,
				'post_status'      => array( 'publish', 'future', 'draft', 'pending', 'private', 'trash' ),
				'fields'           => 'ids',
				'posts_per_page'   => 1,
				'no_found_rows'    => true,
				'meta_key'         => Identity::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'       => $uuid, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'suppress_filters' => false,
			)
		);

		return isset( $ids[0] ) ? (int) $ids[0] : 0;
	}

	private function codec(): Codec {
		if ( null === $this->codec ) {
			$this->codec = new Codec();
		}
		return $this->codec;
	}

	private function instance(): Instance {
		if ( null === $this->instance ) {
			$this->instance = new Instance();
		}
		return $this->instance;
	}

	private function snapshots(): SnapshotStore {
		if ( null === $this->snapshots ) {
			$this->snapshots = new SnapshotStore();
		}
		return $this->snapshots;
	}

	/**
	 * Reads a snapshot payload from the request body.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @return array<string,mixed>|WP_Error
	 */
	private function payload_from_request( WP_REST_Request $request ): array|WP_Error {
		$params = $request->get_json_params();
		if ( ! is_array( $params ) || empty( $params ) ) {
			$params = $request->get_body_params();
		}
		$payload = is_array( $params['payload'] ?? null ) ? $params['payload'] : null;
		if ( null === $payload ) {
			$payload = is_array( $params ) ? $params : array();
		}

		$valid = SnapshotValidator::validate( $payload );
		return $valid instanceof WP_Error ? $valid : $payload;
	}
}
