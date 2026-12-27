<?php
/**
 * Thin Notion API client used by Cortext's import controller.
 *
 * Stateless aside from the integration token. Mirrors Notion's status
 * codes back to WP_Error so REST callers see the upstream failure
 * shape (`code`, `message`) and can react to e.g. `rate_limited`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class Client implements Source {

	private const BASE_URL     = 'https://api.notion.com/v1';
	private const API_VERSION  = '2026-03-11';
	private const TIMEOUT_SECS = 15;

	private string $key;

	public function __construct( #[\SensitiveParameter] string $key ) {
		$this->key = $key;
	}

	/**
	 * GET `$path` on the Notion API.
	 *
	 * @param string $path Path under `/v1` (must start with `/`).
	 * @return array|WP_Error Decoded response array, or WP_Error on failure.
	 */
	public function get( string $path ) {
		return $this->request( 'GET', $path, null );
	}

	public function page( string $page_id ) {
		return $this->get( '/pages/' . rawurlencode( $page_id ) );
	}

	public function data_source( string $data_source_id ) {
		return $this->get( '/data_sources/' . rawurlencode( $data_source_id ) );
	}

	public function database( string $database_id ) {
		return $this->get( '/databases/' . rawurlencode( $database_id ) );
	}

	public function query( string $data_source_id, int $page_size, ?string $cursor = null ) {
		$body = array( 'page_size' => $page_size );
		if ( null !== $cursor ) {
			$body['start_cursor'] = $cursor;
		}

		return $this->post( '/data_sources/' . rawurlencode( $data_source_id ) . '/query', $body );
	}

	/**
	 * Unlike data source queries, this endpoint is a GET, so the cursor
	 * goes in the URL.
	 *
	 * @param string      $block_id Block or page id.
	 * @param string|null $cursor   `next_cursor` from the previous page.
	 */
	public function children( string $block_id, ?string $cursor = null ) {
		$query = array( 'page_size' => 100 );
		if ( null !== $cursor ) {
			$query['start_cursor'] = $cursor;
		}

		return $this->get(
			add_query_arg(
				rawurlencode_deep( $query ),
				'/blocks/' . rawurlencode( $block_id ) . '/children'
			)
		);
	}

	public function property_items( string $page_id, string $property_id, ?string $cursor = null ) {
		$query = array( 'page_size' => 100 );
		if ( null !== $cursor ) {
			$query['start_cursor'] = $cursor;
		}

		return $this->get(
			add_query_arg(
				rawurlencode_deep( $query ),
				'/pages/' . rawurlencode( $page_id ) . '/properties/' . rawurlencode( rawurldecode( $property_id ) )
			)
		);
	}

	public function templates( string $data_source_id, ?string $cursor = null ) {
		$query = array( 'page_size' => 100 );
		if ( null !== $cursor ) {
			$query['start_cursor'] = $cursor;
		}

		return $this->get( add_query_arg( rawurlencode_deep( $query ), '/data_sources/' . rawurlencode( $data_source_id ) . '/templates' ) );
	}

	public function views( string $database_id, ?string $cursor = null, int $page_size = 100 ) {
		$query = array(
			'database_id' => $database_id,
			'page_size'   => $page_size,
		);
		if ( null !== $cursor ) {
			$query['start_cursor'] = $cursor;
		}

		return $this->get( add_query_arg( rawurlencode_deep( $query ), '/views' ) );
	}

	public function view( string $view_id ) {
		return $this->get( '/views/' . rawurlencode( $view_id ) );
	}

	/**
	 * POST `$path` with the given JSON body.
	 *
	 * @param string $path Path under `/v1` (must start with `/`).
	 * @param array  $body JSON body, encoded as an object.
	 * @return array|WP_Error Decoded response array, or WP_Error on failure.
	 */
	public function post( string $path, array $body = array() ) {
		return $this->request( 'POST', $path, $body );
	}

	/**
	 * POSTs to `$path` once per page, accumulating `results` until
	 * `has_more` is false. Returns the merged result list, or the first
	 * `WP_Error` encountered. The starting body is reused for every
	 * page; `start_cursor` is appended automatically.
	 *
	 * @param string $path Path under `/v1` (must start with `/`).
	 * @param array  $body Base body merged into every page request.
	 * @return array|WP_Error Merged `results` array, or WP_Error on failure.
	 */
	public function paginate( string $path, array $body = array() ) {
		$accumulated = array();
		$cursor      = null;

		do {
			$page_body = null === $cursor
				? $body
				: array_merge( $body, array( 'start_cursor' => $cursor ) );

			$page = $this->post( $path, $page_body );
			if ( is_wp_error( $page ) ) {
				return $page;
			}

			if ( isset( $page['results'] ) && is_array( $page['results'] ) ) {
				array_push( $accumulated, ...$page['results'] );
			}

			$cursor = ! empty( $page['has_more'] )
				? ( $page['next_cursor'] ?? null )
				: null;
		} while ( null !== $cursor );

		return $accumulated;
	}

	/**
	 * Issue one request to the Notion API and decode the response.
	 *
	 * @param string     $method HTTP verb.
	 * @param string     $path   Path under `/v1` (must start with `/`).
	 * @param array|null $body   Optional JSON body for POST requests.
	 * @return array|WP_Error Decoded response array, or WP_Error on failure.
	 */
	private function request( string $method, string $path, ?array $body ) {
		$args = array(
			'method'  => $method,
			'headers' => array(
				'Authorization'  => 'Bearer ' . $this->key,
				'Notion-Version' => self::API_VERSION,
				'Content-Type'   => 'application/json',
			),
			'timeout' => self::TIMEOUT_SECS,
		);

		// Cast to object so an empty POST body encodes as `{}` rather
		// than `[]`. Notion rejects array bodies with a validation error.
		if ( 'POST' === $method && null !== $body ) {
			$args['body'] = wp_json_encode( (object) $body );
		}

		$response = wp_remote_request( self::BASE_URL . $path, $args );
		if ( is_wp_error( $response ) ) {
			return new WP_Error(
				'cortext_notion_request_failed',
				$response->get_error_message(),
				array( 'status' => 502 )
			);
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		$json   = json_decode( wp_remote_retrieve_body( $response ), true );

		if ( $status < 200 || $status >= 300 ) {
			$message = is_array( $json ) && isset( $json['message'] )
				? (string) $json['message']
				: __( 'Notion couldn\'t handle the request.', 'cortext' );
			$data    = array( 'status' => $status > 0 ? $status : 502 );

			if ( 429 === $status ) {
				$data['retry_after'] = max(
					1,
					(int) wp_remote_retrieve_header( $response, 'retry-after' )
				);
			}

			return new WP_Error(
				is_array( $json ) && isset( $json['code'] )
					? (string) $json['code']
					: 'cortext_notion_api_error',
				$message,
				$data
			);
		}

		return is_array( $json ) ? $json : array();
	}
}
