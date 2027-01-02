<?php
/**
 * REST endpoint that explains who can see and edit a document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\People;
use Cortext\PostType\Document;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;
use WP_User;

/**
 * Answers "who can edit this document?" with the site's real permissions: each
 * user is checked with `user_can()`, so custom roles and the capability filters
 * Cortext adds are taken into account. Names leave this class, never emails.
 */
final class DocumentVisibilityController {

	private const NAMESPACE = 'cortext/v1';

	// How many people get checked to count them. Past this the count is a
	// minimum, and `hasMore` says so.
	private const MAX_CHECKED = 300;

	// Up to this many people are listed by name straight away.
	private const MAX_NAMES = 5;

	// Names that stand for the rest otherwise.
	private const PREVIEW_NAMES = 3;

	private const PER_PAGE = 20;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		$id = array(
			'type'     => 'integer',
			'required' => true,
		);
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/visibility',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_visibility' ),
					'permission_callback' => array( $this, 'can_view' ),
					'args'                => array( 'id' => $id ),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/visibility/people',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_people' ),
					'permission_callback' => array( $this, 'can_view' ),
					'args'                => array(
						'id'     => $id,
						'search' => array(
							'type'    => 'string',
							'default' => '',
						),
						'offset' => array(
							'type'    => 'integer',
							'default' => 0,
							'minimum' => 0,
						),
					),
				),
			)
		);
	}

	/**
	 * Only people who can edit the document see who else has access to it.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @return bool|WP_Error
	 */
	public function can_view( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( Document::CAPABILITY ) && current_user_can( 'edit_post', $id );
	}

	/**
	 * How many people can edit the document, and the names to show first.
	 *
	 * - `total`: people who can edit it; at least that many with `hasMore`.
	 * - `everyone`: whether that is every member of the workspace.
	 * - `people`: all of them when they are few, or the first ones.
	 * - `others`: people counted in `total` whose role doesn't open every
	 *   document. Empty when `people` has everybody, or when they are many.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function get_visibility( WP_REST_Request $request ): WP_REST_Response {
		$post_id  = (int) $request->get_param( 'id' );
		$members  = $this->members( array( Document::CAPABILITY ), self::MAX_CHECKED + 1 );
		$has_more = count( $members ) > self::MAX_CHECKED;
		if ( $has_more ) {
			// Not everyone gets checked, so start with who most likely can.
			$members = array_merge(
				$this->members( array( Document::CAPABILITY, ...$this->workspace_capabilities() ), self::MAX_CHECKED ),
				$members
			);
		}

		$author    = get_userdata( (int) get_post( $post_id )->post_author );
		$is_member = $author instanceof WP_User && user_can( $author, Document::CAPABILITY );
		$checked   = array();
		foreach ( array( wp_get_current_user(), ...( $is_member ? array( $author ) : array() ), ...$members ) as $user ) {
			$checked[ $user->ID ] = $user;
		}
		if ( $has_more ) {
			$checked = array_slice( $checked, 0, self::MAX_CHECKED, true );
		}

		$editors = array_map(
			array( $this, 'entry' ),
			array_values( array_filter( $checked, static fn( WP_User $user ): bool => user_can( $user, 'edit_post', $post_id ) ) )
		);
		$total   = count( $editors );
		$people  = $editors;
		$others  = array();
		if ( $has_more || $total > self::MAX_NAMES ) {
			$everywhere = array_values( array_filter( $editors, static fn( array $person ): bool => $person['seesWorkspace'] ) );
			$apart      = array_values( array_filter( $editors, static fn( array $person ): bool => ! $person['seesWorkspace'] ) );
			if ( $everywhere && count( $apart ) <= self::MAX_NAMES ) {
				$people = $everywhere;
				$others = $apart;
			}
			$people = array_slice( $people, 0, self::PREVIEW_NAMES );
		}

		return new WP_REST_Response(
			array(
				'total'    => $total,
				'hasMore'  => $has_more,
				'everyone' => ! $has_more && count( $checked ) === $total,
				'people'   => $people,
				'others'   => $others,
			),
			200
		);
	}

	/**
	 * One page of the people who can edit the document, you first, then by
	 * name. `next` is the offset of the following page, or null at the end.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function get_people( WP_REST_Request $request ): WP_REST_Response {
		$search = trim( (string) $request->get_param( 'search' ) );
		$offset = (int) $request->get_param( 'offset' );
		$page   = ( new People() )->page( $search, (int) $request->get_param( 'id' ), self::PER_PAGE, $offset, 'edit_post' );
		$users  = $page['users'];
		if ( '' === $search ) {
			$me    = wp_get_current_user();
			$users = array_filter( $users, static fn( WP_User $user ): bool => $user->ID !== $me->ID );
			if ( 0 === $offset ) {
				array_unshift( $users, $me );
			}
		}

		return new WP_REST_Response(
			array(
				'people' => array_map( array( $this, 'entry' ), array_values( $users ) ),
				'next'   => $page['next'],
			),
			200
		);
	}

	/**
	 * Members whose roles have all the given capabilities, by name.
	 *
	 * @param string[] $capabilities Capabilities.
	 * @param int      $number       Most users to return.
	 * @return WP_User[]
	 */
	private function members( array $capabilities, int $number ): array {
		return get_users(
			array(
				'number'      => $number,
				'capability'  => $capabilities,
				'orderby'     => array(
					'display_name' => 'ASC',
					'ID'           => 'ASC',
				),
				'count_total' => false,
			)
		);
	}

	/**
	 * What opens every document, not only your own.
	 *
	 * @return string[]
	 */
	private function workspace_capabilities(): array {
		$caps = get_post_type_object( Document::POST_TYPE )->cap;
		return array( $caps->read_private_posts, $caps->edit_others_posts );
	}

	/**
	 * What the list shows of a person.
	 *
	 * @param WP_User $user User.
	 * @return array{id:int,name:string,isCurrentUser:bool,seesWorkspace:bool}
	 */
	private function entry( WP_User $user ): array {
		$sees_workspace = true;
		foreach ( $this->workspace_capabilities() as $capability ) {
			$sees_workspace = $sees_workspace && user_can( $user, $capability );
		}
		return array(
			'id'            => (int) $user->ID,
			'name'          => (string) $user->display_name,
			'isCurrentUser' => get_current_user_id() === (int) $user->ID,
			'seesWorkspace' => $sees_workspace,
		);
	}
}
