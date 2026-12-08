<?php
/**
 * Lists, adds and removes the members of the Cortext workspace.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Membership;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;
use WP_User;

/**
 * `/cortext/v1/members`, for administrators:
 *
 * - `GET` lists members.
 * - `POST` adds someone who is already a user of the site.
 * - `DELETE /members/<id>` removes someone who was added.
 * - `GET /members/candidates` finds users who can be added.
 *
 * Creating users and changing their roles stays in WordPress.
 */
final class MembersController {

	private const NAMESPACE = 'cortext/v1';

	// Past this the response says the list is partial instead of slowing the
	// request down.
	private const MAX_MEMBERS = 500;

	private const MAX_CANDIDATES = 20;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/members',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_members' ),
					'permission_callback' => array( $this, 'can_manage' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'add_member' ),
					'permission_callback' => array( $this, 'can_manage' ),
					'args'                => array(
						'user_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/members/(?P<id>\d+)',
			array(
				'methods'             => 'DELETE',
				'callback'            => array( $this, 'remove_member' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array(
					'id' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/members/candidates',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_candidates' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array(
					'search' => array(
						'type'    => 'string',
						'default' => '',
					),
				),
			)
		);
	}

	public function can_manage(): bool {
		return current_user_can( Membership::ALWAYS_MEMBER_CAPABILITY );
	}

	public function get_members(): WP_REST_Response {
		$users = get_users(
			array(
				'number'  => self::MAX_MEMBERS + 1,
				'orderby' => 'display_name',
				'order'   => 'ASC',
			) + Membership::user_query_args()
		);

		$truncated = count( $users ) > self::MAX_MEMBERS;
		$members   = array();
		foreach ( array_slice( $users, 0, self::MAX_MEMBERS ) as $user ) {
			if ( $user instanceof WP_User && user_can( $user, Membership::CAPABILITY ) ) {
				$members[] = $this->format_member( $user );
			}
		}

		return new WP_REST_Response(
			array(
				'members'   => $members,
				'truncated' => $truncated,
			),
			200
		);
	}

	/**
	 * Adds a user of the site who can publish posts.
	 *
	 * @param WP_REST_Request $request Request with `user_id`.
	 * @return WP_REST_Response|WP_Error
	 */
	public function add_member( WP_REST_Request $request ) {
		$user = $this->site_user( (int) $request['user_id'] );
		if ( null === $user ) {
			return $this->user_not_found();
		}
		if ( ! user_can( $user, Membership::ROLE_CAPABILITY ) ) {
			return new WP_Error(
				'cortext_member_needs_role',
				__( 'For now, only people who can publish posts on this site can join Cortext.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		Membership::add( $user );
		return new WP_REST_Response( $this->format_member( $user ), 201 );
	}

	/**
	 * Removes someone who was added. Administrators stay.
	 *
	 * @param WP_REST_Request $request Request with the member's `id`.
	 * @return WP_REST_Response|WP_Error
	 */
	public function remove_member( WP_REST_Request $request ) {
		$user = $this->site_user( (int) $request['id'] );
		if ( null === $user ) {
			return $this->user_not_found();
		}
		if ( Membership::is_always_member( $user ) ) {
			return new WP_Error(
				'cortext_member_always',
				__( 'Administrators are always members.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		Membership::remove( $user );
		return new WP_REST_Response( array( 'removed' => true ), 200 );
	}

	/**
	 * Users who can be added: they can publish posts and aren't members yet.
	 *
	 * @param WP_REST_Request $request Request with an optional `search`.
	 */
	public function get_candidates( WP_REST_Request $request ): WP_REST_Response {
		$args   = array(
			'capability'         => Membership::ROLE_CAPABILITY,
			'capability__not_in' => array( Membership::CAPABILITY, Membership::ALWAYS_MEMBER_CAPABILITY ),
			'number'             => self::MAX_CANDIDATES,
			'orderby'            => 'display_name',
			'order'              => 'ASC',
			'count_total'        => false,
		);
		$search = trim( (string) $request['search'] );
		if ( '' !== $search ) {
			$args['search']         = '*' . $search . '*';
			$args['search_columns'] = array( 'user_login', 'user_email', 'display_name' );
		}

		$users = array();
		foreach ( get_users( $args ) as $user ) {
			$users[] = array(
				'id'   => (int) $user->ID,
				'name' => $user->display_name,
				'role' => Membership::role_label( Membership::primary_role( $user ) ),
			);
		}
		return new WP_REST_Response( array( 'users' => $users ), 200 );
	}

	/**
	 * A member as the Members screen shows them.
	 *
	 * @param WP_User $user Member.
	 * @return array<string,mixed>
	 */
	private function format_member( WP_User $user ): array {
		return array(
			'id'            => (int) $user->ID,
			'name'          => $user->display_name,
			'email'         => $user->user_email,
			'role'          => Membership::role_label( Membership::primary_role( $user ) ),
			'avatar'        => (string) get_avatar_url( $user->ID, array( 'size' => 48 ) ),
			'isAdmin'       => Membership::is_always_member( $user ),
			'isCurrentUser' => get_current_user_id() === (int) $user->ID,
		);
	}

	private function site_user( int $user_id ): ?WP_User {
		$user = get_userdata( $user_id );
		if ( ! $user instanceof WP_User || ! is_user_member_of_blog( $user_id ) ) {
			return null;
		}
		return $user;
	}

	private function user_not_found(): WP_Error {
		return new WP_Error(
			'cortext_user_not_found',
			__( "That person isn't a user of this site.", 'cortext' ),
			array( 'status' => 404 )
		);
	}
}
