<?php
/**
 * REST endpoint for locking Cortext documents and templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Editor\RevisionThrottle;
use Cortext\PostType\DocumentFingerprint;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Template;
use Cortext\Templates;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class PostLocksController {

	private const NAMESPACE = 'cortext/v1';

	/**
	 * Heartbeat key that carries every lock the shell holds.
	 */
	public const HEARTBEAT_KEY = 'cortext-refresh-post-locks';

	/**
	 * Most locks refreshed per heartbeat. The shell holds one or two.
	 */
	private const MAX_HEARTBEAT_LOCKS = 20;

	/**
	 * Times to read the lock again when it changes while it's being claimed.
	 */
	private const MAX_CLAIM_ATTEMPTS = 3;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_filter( 'heartbeat_received', array( $this, 'refresh_locks' ), 10, 3 );
	}

	/**
	 * Refreshes every document lock the shell holds in one heartbeat.
	 *
	 * Core's `wp-refresh-post-lock` takes one post per request, but a page and
	 * a row open in a peek each hold a lock. Taking turns would refresh each
	 * lock every other tick, and in a background tab two 120-second ticks
	 * outlast the 150-second lock window. Core's handler still answers for the
	 * locks someone else has, and each reply names its post so the client can
	 * route it.
	 *
	 * @param array  $response  Heartbeat response.
	 * @param array  $data      Data sent by the client.
	 * @param string $screen_id Screen id of the sending page.
	 *
	 * @return array
	 */
	public function refresh_locks( array $response, array $data, string $screen_id ): array {
		if ( ! isset( $data[ self::HEARTBEAT_KEY ] ) || ! is_array( $data[ self::HEARTBEAT_KEY ] ) ) {
			return $response;
		}

		$this->ensure_post_lock_functions();
		if ( ! function_exists( 'wp_refresh_post_lock' ) ) {
			require_once ABSPATH . 'wp-admin/includes/misc.php';
		}

		$replies = array();
		foreach ( array_slice( $data[ self::HEARTBEAT_KEY ], 0, self::MAX_HEARTBEAT_LOCKS ) as $received ) {
			if ( ! is_array( $received ) || ! isset( $received['post_id'] ) ) {
				continue;
			}

			$post_id = absint( $received['post_id'] );
			if ( ! $this->is_lockable( get_post( $post_id ) ) || ! current_user_can( 'edit_post', $post_id ) ) {
				continue;
			}

			$lock = $this->claim_lock( $post_id );
			if ( null !== $lock ) {
				$replies[] = array(
					'post_id'  => $post_id,
					'new_lock' => $lock,
				);
				continue;
			}

			$refreshed = wp_refresh_post_lock( array(), array( 'wp-refresh-post-lock' => $received ), $screen_id );
			if ( isset( $refreshed['wp-refresh-post-lock'] ) ) {
				$replies[] = array( 'post_id' => $post_id ) + $refreshed['wp-refresh-post-lock'];
			}
		}

		$response[ self::HEARTBEAT_KEY ] = $replies;
		return $response;
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/lock',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'lock' ),
					'permission_callback' => array( $this, 'can_lock' ),
					'args'                => array(
						'id'           => array(
							'type'     => 'integer',
							'required' => true,
						),
						'force'        => array(
							'type'    => 'boolean',
							'default' => false,
						),
						'fingerprint'  => array(
							'type'        => 'string',
							'description' => __( 'Fingerprint of the copy to edit. A document that no longer matches it comes back with the lock.', 'cortext' ),
						),
						'keep_version' => array(
							'type'        => 'boolean',
							'default'     => false,
							'description' => __( 'Whether to keep the document as it is in its history before it gets replaced. A template, which has no history, is kept as a copy.', 'cortext' ),
						),
					),
				),
			)
		);
	}

	/**
	 * Whether a post is one that the app locks: a document or a template.
	 *
	 * @param WP_Post|null $post Post.
	 */
	private function is_lockable( ?WP_Post $post ): bool {
		return $post && ( Template::POST_TYPE === $post->post_type || post_type_supports( $post->post_type, 'cortext-document' ) );
	}

	/**
	 * Permission check for the lock endpoint.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function can_lock( WP_REST_Request $request ) {
		$post = get_post( (int) $request->get_param( 'id' ) );
		if ( ! $this->is_lockable( $post ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( 'edit_post', (int) $post->ID );
	}

	public function lock( WP_REST_Request $request ) {
		$this->ensure_post_lock_functions();

		$post_id = (int) $request->get_param( 'id' );
		$post    = get_post( $post_id );
		if ( ! $post instanceof WP_Post ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$read_only_error = DocumentWriteGuard::read_only_error( $post );
		if ( $read_only_error instanceof WP_Error ) {
			return $read_only_error;
		}

		if ( rest_sanitize_boolean( $request->get_param( 'force' ) ) ) {
			$active_post_lock = implode( ':', (array) wp_set_post_lock( $post_id ) );
			$locked_user_id   = false;
		} else {
			$active_post_lock = $this->claim_lock( $post_id );
			$locked_user_id   = null === $active_post_lock ? wp_check_post_lock( $post_id ) : false;
		}
		if ( $locked_user_id ) {
			return new WP_REST_Response(
				array(
					'postLock'      => $this->locked_post_lock( (int) $locked_user_id ),
					'postLockUtils' => $this->post_lock_utils( $post_id ),
				) + $this->post_if_changed( $post_id, $request ),
				200
			);
		}

		if ( ! $active_post_lock ) {
			return new WP_Error(
				'cortext_document_lock_failed',
				__( 'Couldn\'t start editing this document.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		$data = array(
			'postLock'      => array(
				'isLocked'       => false,
				'activePostLock' => esc_attr( $active_post_lock ),
			),
			'postLockUtils' => $this->post_lock_utils( $post_id ),
		);

		$changed = $this->post_if_changed( $post_id, $request );
		if ( $request->get_param( 'keep_version' ) ) {
			if ( Template::POST_TYPE !== $post->post_type ) {
				RevisionThrottle::keep( $post_id );
			} elseif ( ! $changed ) {
				// One that changed yet again isn't replaced until it's asked for again.
				$copy = ( new Templates() )->duplicate( $post_id );
				if ( $copy instanceof WP_Error ) {
					return $copy;
				}
			}
		}

		return new WP_REST_Response( $data + $changed, 200 );
	}

	/**
	 * Takes or renews the lock for the current user, unless someone else has it.
	 *
	 * Core checks the lock and then writes it, so a takeover that lands between
	 * the two gets undone. This write only goes through while the stored lock is
	 * still the one that was checked.
	 *
	 * @param int $post_id Post id.
	 *
	 * @return string|null The lock, or null when someone else has it.
	 */
	private function claim_lock( int $post_id ): ?string {
		for ( $attempt = 0; $attempt < self::MAX_CLAIM_ATTEMPTS; $attempt++ ) {
			if ( wp_check_post_lock( $post_id ) ) {
				return null;
			}

			$stored = (string) get_post_meta( $post_id, '_edit_lock', true );
			$lock   = time() . ':' . get_current_user_id();
			if ( $stored === $lock || update_post_meta( $post_id, '_edit_lock', $lock, $stored ) ) {
				return $lock;
			}

			// The lock changed after it was read, so read it again.
			wp_cache_delete( $post_id, 'post_meta' );
		}

		return null;
	}

	/**
	 * The document, when the copy the client has doesn't match it anymore or
	 * the client is taking over from someone else. It's read once the lock is
	 * set, so nobody else can change it in between.
	 *
	 * @param int             $post_id Post id.
	 * @param WP_REST_Request $request The lock request.
	 *
	 * @return array{post?:array<string,mixed>|null}
	 */
	private function post_if_changed( int $post_id, WP_REST_Request $request ): array {
		$post = get_post( $post_id );
		if ( ! $post instanceof WP_Post ) {
			return array();
		}
		$fingerprint = $request->get_param( 'fingerprint' );
		$is_changed  = null !== $fingerprint && DocumentFingerprint::of( $post ) !== $fingerprint;

		return $is_changed || $request->get_param( 'force' )
			? array( 'post' => $this->prepare_post_for_response( $post ) )
			: array();
	}

	/**
	 * Builds the locked postLock object expected by core/editor.
	 *
	 * @param int $user_id Lock owner's user id.
	 *
	 * @return array<string,mixed>
	 */
	private function locked_post_lock( int $user_id ): array {
		$user = get_userdata( $user_id );
		$lock = array(
			'isLocked' => true,
			'user'     => array(
				'name' => $user ? $user->display_name : __( 'Someone', 'cortext' ),
			),
		);

		if ( $user && get_option( 'show_avatars' ) ) {
			$lock['user']['avatar'] = get_avatar_url( $user_id, array( 'size' => 128 ) );
		}

		return $lock;
	}

	/**
	 * Builds the nonce and AJAX URL bundle used by core/editor lock code.
	 *
	 * @param int $post_id Post id.
	 *
	 * @return array<string,string>
	 */
	private function post_lock_utils( int $post_id ): array {
		return array(
			'nonce'       => wp_create_nonce( 'lock-post_' . $post_id ),
			'unlockNonce' => wp_create_nonce( 'update-post_' . $post_id ),
			'ajaxUrl'     => admin_url( 'admin-ajax.php' ),
		);
	}

	private function ensure_post_lock_functions(): void {
		if ( function_exists( 'wp_check_post_lock' ) && function_exists( 'wp_set_post_lock' ) ) {
			return;
		}

		require_once ABSPATH . 'wp-admin/includes/post.php';
	}

	/**
	 * Builds a fresh core REST post payload.
	 *
	 * @param WP_Post $post Post to prepare.
	 *
	 * @return array<string,mixed>|null
	 */
	private function prepare_post_for_response( WP_Post $post ): ?array {
		$post_type = get_post_type_object( $post->post_type );
		if ( ! $post_type || ! $post_type->show_in_rest ) {
			return null;
		}

		$controller = $post_type->get_rest_controller();
		if ( ! $controller || ! method_exists( $controller, 'prepare_item_for_response' ) ) {
			return null;
		}

		$request = new WP_REST_Request( 'GET', rest_get_route_for_post( $post ) );
		$request->set_param( 'context', 'edit' );
		$response = $controller->prepare_item_for_response( $post, $request );

		return rest_get_server()->response_to_data( $response, false );
	}
}
