<?php
/**
 * Tests for the per-user Notion connection routes.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\Connection;
use Cortext\Rest\NotionController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Notion_Connection extends BaseTestCase {

	private const GOOD_TOKEN = 'ntn_good_token';

	/**
	 * Authorization headers sent to Notion, in order.
	 *
	 * @var string[]
	 */
	private array $sent_auth = array();

	private int $user_id;

	public function set_up(): void {
		parent::set_up();

		$this->sent_auth = array();
		add_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10, 3 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotionController() )->register();
		do_action( 'rest_api_init' );

		$this->user_id = $this->create_user( 'editor' );
		wp_set_current_user( $this->user_id );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10 );
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_starts_disconnected(): void {
		$response = $this->request( 'GET' );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( $response->get_data()['connected'] );
		$this->assertFalse( $response->get_data()['needs_token'] );
	}

	public function test_connect_saves_the_token_and_reports_the_workspace(): void {
		$response = $this->request( 'PUT', self::GOOD_TOKEN );

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertTrue( $data['connected'] );
		$this->assertSame( 'Ada’s Notion', $data['workspace_name'] );
		$this->assertStringNotContainsString( self::GOOD_TOKEN, (string) wp_json_encode( $data ) );
		$this->assertSame( self::GOOD_TOKEN, ( new Connection( $this->user_id ) )->token() );
	}

	public function test_get_never_returns_the_token(): void {
		$this->request( 'PUT', self::GOOD_TOKEN );

		$response = $this->request( 'GET' );

		$this->assertTrue( $response->get_data()['connected'] );
		$this->assertStringNotContainsString( self::GOOD_TOKEN, (string) wp_json_encode( $response->get_data() ) );
	}

	public function test_rejected_token_is_not_saved(): void {
		$response = $this->request( 'PUT', 'ntn_bad_token' );

		$this->assertSame( 401, $response->get_status() );
		$this->assertSame( 'unauthorized', $response->as_error()->get_error_code() );
		$this->assertNull( ( new Connection( $this->user_id ) )->token() );
	}

	public function test_rejected_token_keeps_the_previous_connection(): void {
		$this->request( 'PUT', self::GOOD_TOKEN );

		$this->request( 'PUT', 'ntn_bad_token' );

		$this->assertSame( self::GOOD_TOKEN, ( new Connection( $this->user_id ) )->token() );
	}

	public function test_imports_use_the_saved_token(): void {
		$this->request( 'PUT', self::GOOD_TOKEN );

		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Bearer ' . self::GOOD_TOKEN, end( $this->sent_auth ) );
	}

	public function test_disconnect_deletes_the_token_and_stops_imports(): void {
		$this->request( 'PUT', self::GOOD_TOKEN );

		$response = $this->request( 'DELETE' );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( $response->get_data()['connected'] );
		$this->assertSame( '', get_user_meta( $this->user_id, Connection::META_KEY, true ) );

		$collections = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) );
		$this->assertSame( 400, $collections->get_status() );
		$this->assertSame( 'cortext_notion_not_connected', $collections->as_error()->get_error_code() );
	}

	public function test_asks_for_the_token_again_when_the_salts_change(): void {
		$this->request( 'PUT', self::GOOD_TOKEN );
		$change = static fn( string $salt ): string => 'new' . $salt;
		add_filter( 'salt', $change );

		$data        = $this->request( 'GET' )->get_data();
		$collections = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) );
		$again       = $this->request( 'PUT', self::GOOD_TOKEN )->get_data();
		remove_filter( 'salt', $change );

		$this->assertFalse( $data['connected'] );
		$this->assertTrue( $data['needs_token'] );
		$this->assertSame( 400, $collections->get_status() );
		$this->assertSame( 'cortext_notion_secret_unreadable', $collections->as_error()->get_error_code() );
		$this->assertTrue( $again['connected'] );
		$this->assertFalse( $again['needs_token'] );
	}

	public function test_connections_are_per_user(): void {
		$this->request( 'PUT', self::GOOD_TOKEN );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$response = $this->request( 'GET' );

		$this->assertFalse( $response->get_data()['connected'] );
	}

	public function test_requires_edit_posts(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = $this->request( 'PUT', self::GOOD_TOKEN );

		$this->assertSame( 403, $response->get_status() );
	}

	/**
	 * Answers Notion API calls: `/users/me` accepts only GOOD_TOKEN,
	 * `/search` returns an empty list.
	 *
	 * @param false|array|\WP_Error $preempt Value to short-circuit with.
	 * @param array                 $args    Request arguments.
	 * @param string                $url     Request URL.
	 * @return false|array
	 */
	public function fake_notion( $preempt, $args, $url ) {
		if ( ! str_starts_with( (string) $url, 'https://api.notion.com/' ) ) {
			return $preempt;
		}

		$auth              = (string) ( $args['headers']['Authorization'] ?? '' );
		$this->sent_auth[] = $auth;

		if ( 'Bearer ' . self::GOOD_TOKEN !== $auth ) {
			return $this->json_response(
				401,
				array(
					'object'  => 'error',
					'status'  => 401,
					'code'    => 'unauthorized',
					'message' => 'API token is invalid.',
				)
			);
		}

		if ( str_ends_with( (string) $url, '/users/me' ) ) {
			return $this->json_response(
				200,
				array(
					'object' => 'user',
					'type'   => 'bot',
					'bot'    => array(
						'owner'          => array(
							'type'      => 'workspace',
							'workspace' => true,
						),
						'workspace_name' => 'Ada’s Notion',
					),
				)
			);
		}

		return $this->json_response(
			200,
			array(
				'results'  => array(),
				'has_more' => false,
			)
		);
	}

	private function request( string $method, ?string $token = null ): \WP_REST_Response {
		$request = new WP_REST_Request( $method, '/cortext/v1/notion/connection' );
		if ( null !== $token ) {
			$request->set_param( 'token', $token );
		}

		return rest_do_request( $request );
	}

	private function json_response( int $code, array $body ): array {
		return array(
			'headers'  => array(),
			'body'     => (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => $code,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_notion_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
