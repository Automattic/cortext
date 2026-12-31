<?php
/**
 * REST endpoints for the current user's notifications.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\People;
use Cortext\Notifications\Notifications;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

/**
 * Lists the notifications and marks them read. The unread count also rides
 * the heartbeat the Cortext screen already runs, so the sidebar stays current
 * without a poller of its own.
 */
final class NotificationsController {

	private const NAMESPACE = 'cortext/v1';

	private const HEARTBEAT_KEY = 'cortext_notifications';

	private Notifications $notifications;

	public function __construct( ?Notifications $notifications = null ) {
		$this->notifications = $notifications ?? new Notifications();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_filter( 'heartbeat_received', array( $this, 'heartbeat' ), 10, 2 );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/notifications',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_notifications' ),
				'permission_callback' => array( $this, 'can_read' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/notifications/read-all',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'mark_all_read' ),
				'permission_callback' => array( $this, 'can_read' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/notifications/(?P<id>[a-f0-9-]+)/read',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'mark_read' ),
				'permission_callback' => array( $this, 'can_read' ),
			)
		);
	}

	public function can_read(): bool {
		return current_user_can( People::MEMBER_CAPABILITY );
	}

	public function get_notifications(): WP_REST_Response {
		return $this->response();
	}

	public function mark_read( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! $this->notifications->mark_read( (string) $request->get_param( 'id' ) ) ) {
			return new WP_Error(
				'cortext_notification_not_found',
				__( 'Notification not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		return $this->response();
	}

	public function mark_all_read(): WP_REST_Response {
		$this->notifications->mark_all_read();
		return $this->response();
	}

	/**
	 * Adds the unread count to a heartbeat that asks for it.
	 *
	 * @param array<string,mixed> $response Heartbeat response.
	 * @param array<string,mixed> $data     Heartbeat data from the client.
	 * @return array<string,mixed>
	 */
	public function heartbeat( $response, $data ) {
		if ( ! empty( $data[ self::HEARTBEAT_KEY ] ) && $this->can_read() ) {
			$response[ self::HEARTBEAT_KEY ] = array( 'unread_count' => $this->notifications->unread_count() );
		}
		return $response;
	}

	private function response(): WP_REST_Response {
		$items = $this->notifications->visible();
		return new WP_REST_Response(
			array(
				'notifications' => $items,
				'unread_count'  => count( array_filter( $items, static fn( $item ) => ! $item['read'] ) ),
			),
			200
		);
	}
}
