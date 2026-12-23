<?php
/**
 * REST endpoints for the AI apps connected to the desktop app: what they're
 * doing, and what the person lets them do.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\AiReach;
use Cortext\Abilities\AiTools;
use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext_AI_Ledger;
use WP_REST_Request;
use WP_REST_Response;

final class AiActivityController {

	private const NAMESPACE = 'cortext/v1';

	/** Sessions sent to the app, newest first. Settings says how many. */
	private const SESSIONS = 20;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		if ( null === self::ledger() ) {
			return;
		}
		$routes = array(
			'/ai-tools/activity'                      => array(
				'GET'    => 'get_activity',
				'PUT'    => 'turn',
				'DELETE' => 'clear_activity',
			),
			'/ai-tools/connections/(?P<id>[a-f0-9]+)' => array(
				'POST'   => 'update_connection',
				'DELETE' => 'remove_connection',
			),
			'/ai-tools/sessions/(?P<id>[a-z0-9-]+)'   => array( 'POST' => 'update_session' ),
			'/ai-tools/documents/(?P<id>\d+)'         => array(
				'GET'  => 'get_document',
				'POST' => 'update_document',
			),
		);
		foreach ( $routes as $route => $methods ) {
			foreach ( $methods as $method => $callback ) {
				register_rest_route(
					self::NAMESPACE,
					$route,
					array(
						'methods'             => $method,
						'callback'            => array( $this, $callback ),
						'permission_callback' => static fn(): bool => current_user_can( 'manage_options' ),
					)
				);
			}
		}
	}

	/** The ledger the app shares with the AI tools' connections, on desktop. */
	public static function ledger(): ?Cortext_AI_Ledger {
		$file = getenv( 'CORTEXT_DESKTOP_MCP_LEDGER' );
		if ( ! is_string( $file ) || ! is_file( $file ) ) {
			return null;
		}
		require_once $file;
		return new Cortext_AI_Ledger( dirname( untrailingslashit( ABSPATH ) ) );
	}

	public function get_activity(): WP_REST_Response {
		$ledger   = self::ledger();
		$state    = $ledger->read();
		$sessions = array();
		foreach ( $state['sessions'] as $id => $session ) {
			$sessions[ $id ] = array(
				'id'          => $id,
				'connection'  => $session['connection'],
				'folder'      => basename( $session['folder'] ?? '' ),
				'since'       => $session['since'],
				'last'        => $session['since'],
				'isRunning'   => $state['on'] && $ledger->is_running( $session, $id ),
				'isStopped'   => ! empty( $session['stopped'] ),
				'used'        => false,
				'isOnce'      => ! empty( $session['once'] ),
				'opened'      => array(),
				// Documents it saw in a collection, with their properties.
				'rows'        => array(),
				// Documents it saw in a search, with a few lines.
				'found'       => array(),
				'searches'    => array(),
				// How many collections it saw the name of.
				'collections' => 0,
			);
		}
		foreach ( $ledger->activity() as $entry ) {
			if ( ! isset( $sessions[ $entry['session'] ] ) || ! empty( $entry['failed'] ) ) {
				continue;
			}
			$session         = &$sessions[ $entry['session'] ];
			$session['last'] = max( $session['last'], $entry['at'] );
			if ( ! empty( $entry['opened'] ) ) {
				$session['opened'][ $entry['opened'] ] = $entry['at'];
			}
			if ( ! empty( $entry['collection'] ) ) {
				$session['opened'][ $entry['collection'] ] = $entry['at'];
			}
			$session['collections'] = max( $session['collections'], $entry['collections'] ?? 0 );
			$session['used']        = true;
			$seen                   = empty( $entry['collection'] ) ? 'found' : 'rows';
			foreach ( $entry['found'] ?? array() as $found ) {
				$session[ $seen ][ $found ] = true;
			}
			if ( '' !== ( $entry['search'] ?? '' ) ) {
				$session['searches'][] = $entry['search'];
			}
			unset( $session );
		}
		// Tools connect every time they open, even if nobody asks them for anything.
		$sessions = array_filter( $sessions, static fn( array $session ): bool => $session['isRunning'] || $session['used'] );
		usort( $sessions, static fn( array $a, array $b ): int => array( $b['isRunning'], $b['last'] ) <=> array( $a['isRunning'], $a['last'] ) );
		$sessions = array_slice( $sessions, 0, self::SESSIONS );
		foreach ( $sessions as &$session ) {
			unset( $session['used'] );
			arsort( $session['opened'] );
			$session['found']    = count( array_diff_key( $session['found'], $session['rows'], $session['opened'] ) );
			$session['rows']     = count( array_diff_key( $session['rows'], $session['opened'] ) );
			$session['searches'] = array_values( array_unique( array_reverse( $session['searches'] ) ) );
			$session['opened']   = self::with_titles( $session['opened'] );
		}
		unset( $session );

		$connections = array();
		foreach ( $state['connections'] as $id => $connection ) {
			$connections[] = array(
				'id'        => (string) $id,
				'client'    => $connection['client'],
				'signer'    => $connection['program']['signer'] ?? '',
				'team'      => $connection['program']['team'] ?? '',
				'path'      => $connection['program']['path'] ?? '',
				'state'     => $connection['state'],
				'since'     => $connection['since'],
				'isKnown'   => $connection['known'],
				'isLimited' => null !== $connection['roots'],
				'roots'     => self::with_titles( array_fill_keys( $connection['roots'] ?? array(), 0 ) ),
			);
		}

		return new WP_REST_Response(
			array(
				'now'         => time(),
				'enabled'     => true === $state['on'],
				'command'     => AiTools::command(),
				'connections' => $connections,
				'sessions'    => $sessions,
				'hidden'      => self::with_titles( array_fill_keys( AiReach::hidden(), 0 ) ),
			)
		);
	}

	public function turn( WP_REST_Request $request ): WP_REST_Response {
		self::ledger()->turn( true === $request->get_param( 'enabled' ) );
		return $this->get_activity();
	}

	public function clear_activity(): WP_REST_Response {
		self::ledger()->clear_activity();
		return $this->get_activity();
	}

	public function update_connection( WP_REST_Request $request ): WP_REST_Response {
		$id    = $request['id'];
		$state = $request->get_param( 'state' );
		$roots = $request->get_param( 'roots' );
		// Null is a choice too: all of them.
		$has_roots = is_array( $roots ) || ( null === $roots && $request->has_param( 'roots' ) );
		self::ledger()->change(
			static function ( array $all ) use ( $id, $state, $roots, $has_roots ): array {
				if ( ! isset( $all['connections'][ $id ] ) ) {
					return $all;
				}
				if ( in_array( $state, array( Cortext_AI_Ledger::ALLOWED, Cortext_AI_Ledger::PAUSED, Cortext_AI_Ledger::BLOCKED ), true ) ) {
					$all['connections'][ $id ]['state'] = $state;
				}
				if ( $has_roots ) {
					$all['connections'][ $id ]['roots'] = null === $roots ? null : array_values( array_filter( array_map( 'intval', $roots ) ) );
				}
				return $all;
			}
		);
		return $this->get_activity();
	}

	/**
	 * Forgets a tool, so it has to ask again. Its sessions stop.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function remove_connection( WP_REST_Request $request ): WP_REST_Response {
		$id = $request['id'];
		self::ledger()->change(
			static function ( array $all ) use ( $id ): array {
				unset( $all['connections'][ $id ] );
				$all['sessions'] = array_filter( $all['sessions'], static fn( array $session ): bool => $session['connection'] !== $id );
				return $all;
			}
		);
		return $this->get_activity();
	}

	public function update_session( WP_REST_Request $request ): WP_REST_Response {
		$id      = $request['id'];
		$changes = array_filter(
			array(
				'stopped' => $request->get_param( 'stopped' ),
				'once'    => $request->get_param( 'once' ),
			),
			'is_bool'
		);
		self::ledger()->change(
			static function ( array $all ) use ( $id, $changes ): array {
				if ( isset( $all['sessions'][ $id ] ) ) {
					$all['sessions'][ $id ] = $changes + $all['sessions'][ $id ];
				}
				return $all;
			}
		);
		return $this->get_activity();
	}

	/**
	 * The document whose hiding hides this one too, or null.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function get_document( WP_REST_Request $request ): WP_REST_Response {
		$id = AiReach::hidden_with( (int) $request['id'] );
		return new WP_REST_Response( array( 'hiddenWith' => null === $id ? null : self::with_titles( array( $id => 0 ) )[0] ?? null ) );
	}

	public function update_document( WP_REST_Request $request ): WP_REST_Response {
		$id = (int) $request['id'];
		if ( Document::POST_TYPE === get_post_type( $id ) && current_user_can( 'edit_post', $id ) ) {
			if ( $request->get_param( 'hidden' ) ) {
				update_post_meta( $id, AiReach::HIDDEN_META, 1 );
				self::ledger()->note_hidden();
			} else {
				delete_post_meta( $id, AiReach::HIDDEN_META );
			}
		}
		return $this->get_activity();
	}

	/**
	 * Adds titles to documents, leaving out the ones that are gone.
	 *
	 * @param array<int,int> $documents When each one was opened, by ID.
	 * @return array<int,array{id:int,title:string,at:int}>
	 */
	private static function with_titles( array $documents ): array {
		_prime_post_caches( array_keys( $documents ), false, false );
		$list = array();
		foreach ( $documents as $id => $at ) {
			if ( get_post( $id ) ) {
				$list[] = array(
					'id'    => $id,
					'title' => self::title( $id ),
					'at'    => $at,
				);
			}
		}
		return $list;
	}

	private static function title( int $id ): string {
		$post = get_post( $id );
		return $post ? ( new Documents() )->post_title( $post ) : '';
	}
}
