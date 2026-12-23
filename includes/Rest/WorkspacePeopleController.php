<?php
/**
 * REST endpoints for the people of the workspace and their roles.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Capabilities;
use Cortext\Invitations;
use Cortext\PostType\Document;
use Cortext\Roles;
use Cortext\Runtime\Features;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;
use WP_User;
use WP_User_Query;

/**
 * - `GET /cortext/v1/workspace/people` lists who can get in, for anyone who
 *   can. With `access=everyone` it lists the site's accounts, for people who
 *   may list users.
 * - `PUT /cortext/v1/workspace/people/<id>` gives someone a role.
 * - `POST /cortext/v1/workspace/people/invitations` creates an account.
 *
 * Each item is someone's place in this workspace, with the person inside it:
 * the role belongs to the workspace, not to the person.
 */
final class WorkspacePeopleController {

	private const NAMESPACE = 'cortext/v1';

	private const ROUTE = '/workspace/people';

	private const MAX_PER_PAGE = 100;

	/**
	 * Lets the person's WordPress role decide.
	 */
	private const FOLLOW_BLOG = 'blog';

	private const ACCESS_IN       = 'in';
	private const ACCESS_EVERYONE = 'everyone';

	public function register(): void {
		if ( ! ( new Features() )->people_enabled() ) {
			return;
		}
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			self::ROUTE,
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_people' ),
				'permission_callback' => array( $this, 'can_list' ),
				'args'                => array(
					'access'   => array(
						'type'    => 'string',
						'enum'    => array( self::ACCESS_IN, self::ACCESS_EVERYONE ),
						'default' => self::ACCESS_IN,
					),
					'search'   => array(
						'type'    => 'string',
						'default' => '',
					),
					'order'    => array(
						'type'    => 'string',
						'enum'    => array( 'asc', 'desc' ),
						'default' => 'asc',
					),
					'page'     => array(
						'type'    => 'integer',
						'minimum' => 1,
						'default' => 1,
					),
					'per_page' => array(
						'type'    => 'integer',
						'minimum' => 1,
						'maximum' => self::MAX_PER_PAGE,
						'default' => 20,
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			self::ROUTE . '/(?P<id>\d+)',
			array(
				'methods'             => 'PUT',
				'callback'            => array( $this, 'set_role' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array(
					'id'   => array(
						'type'     => 'integer',
						'required' => true,
					),
					'role' => array(
						'type'     => 'string',
						'enum'     => array( ...Roles::ALL, self::FOLLOW_BLOG ),
						'required' => true,
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			self::ROUTE . '/invitations',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'invite' ),
				'permission_callback' => array( $this, 'can_invite' ),
				'args'                => array(
					'email' => array(
						'type'     => 'string',
						'format'   => 'email',
						'required' => true,
					),
					'role'  => array(
						'type'     => 'string',
						'enum'     => array_values( array_diff( Roles::ALL, array( Roles::NONE ) ) ),
						'required' => true,
					),
				),
			)
		);
	}

	public function can_list( WP_REST_Request $request ): bool {
		return self::ACCESS_EVERYONE === $request['access'] ? $this->can_see_accounts() : current_user_can( Document::CAPABILITY );
	}

	public function can_manage(): bool {
		return current_user_can( Document::CAPABILITY ) && current_user_can( Capabilities::MANAGE );
	}

	public function can_invite(): bool {
		return $this->can_manage() && Invitations::can_invite();
	}

	/**
	 * Accounts that aren't in Cortext, and everyone's email, are the site's:
	 * managing Cortext isn't enough to see them.
	 */
	private function can_see_accounts(): bool {
		return $this->can_manage() && current_user_can( 'list_users' );
	}

	public function get_people( WP_REST_Request $request ): WP_REST_Response {
		$sees_accounts = $this->can_see_accounts();
		$only_in       = self::ACCESS_IN === $request['access'];
		$direction     = 'desc' === $request['order'] ? 'DESC' : 'ASC';
		$args          = array(
			'number'  => (int) $request['per_page'],
			'paged'   => (int) $request['page'],
			// ID breaks ties so pages never skip or repeat people.
			'orderby' => array(
				'display_name' => $direction,
				'ID'           => $direction,
			),
		);
		if ( $only_in ) {
			$args += Capabilities::user_query_args( Document::CAPABILITY );
		}

		$search = trim( (string) $request['search'] );
		if ( '' !== $search ) {
			$args['search'] = '*' . $search . '*';
			// Finding someone by an email would tell it's theirs.
			$args['search_columns'] = $sees_accounts
				? array( 'display_name', 'user_login', 'user_email' )
				: array( 'display_name' );
		}

		$query = new WP_User_Query( $args );
		$items = array();
		foreach ( $query->get_results() as $user ) {
			// Other plugins can refuse someone in ways the query can't see.
			if ( $only_in && Roles::NONE === Roles::of( $user ) ) {
				continue;
			}
			$items[] = $this->format( $user );
		}

		$total = (int) $query->get_total();
		return new WP_REST_Response(
			array(
				'people'     => $items,
				'total'      => $total,
				'totalPages' => (int) ceil( $total / (int) $request['per_page'] ),
				'siteTotal'  => $sees_accounts ? $this->count_accounts() : null,
				// What the person asking can do here.
				'can'        => array(
					'give'        => $this->roles_to_give(),
					'seeAccounts' => $sees_accounts,
					'invite'      => $this->can_invite(),
				),
			),
			200
		);
	}

	/**
	 * Gives someone a role, or lets their WordPress role decide again.
	 *
	 * @param WP_REST_Request $request Request with `id` and `role`.
	 * @return WP_REST_Response|WP_Error
	 */
	public function set_role( WP_REST_Request $request ) {
		$user = get_userdata( (int) $request['id'] );
		if (
			! $user instanceof WP_User
			|| ! is_user_member_of_blog( $user->ID )
			|| ( Roles::NONE === Roles::of( $user ) && ! $this->can_see_accounts() )
		) {
			return new WP_Error(
				'cortext_person_not_found',
				__( "That person isn't on this site.", 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( get_current_user_id() === $user->ID ) {
			return $this->forbidden( __( "You can't change your own role.", 'cortext' ) );
		}
		if ( Roles::is_site_administrator( $user ) ) {
			return $this->forbidden( __( "The site's administrators are always admins in Cortext.", 'cortext' ) );
		}

		$role   = (string) $request['role'];
		$result = self::FOLLOW_BLOG === $role ? Roles::from_blog( $user ) : $role;
		$giver  = wp_get_current_user();
		if ( ! Roles::can_give( $giver, Roles::of( $user ) ) || ! Roles::can_give( $giver, $result ) ) {
			return $this->forbidden( __( "You can't give or take away a role that can do more than yours.", 'cortext' ) );
		}

		if ( self::FOLLOW_BLOG === $role ) {
			Roles::reset( $user );
		} else {
			Roles::choose( $user, $role );
		}
		return new WP_REST_Response( $this->format( $user ), 200 );
	}

	/**
	 * Creates an account for someone new and gives them a role.
	 *
	 * @param WP_REST_Request $request Request with `email` and `role`.
	 * @return WP_REST_Response|WP_Error
	 */
	public function invite( WP_REST_Request $request ) {
		$role = (string) $request['role'];
		if ( ! Roles::can_give( wp_get_current_user(), $role ) ) {
			return $this->forbidden( __( "You can't give or take away a role that can do more than yours.", 'cortext' ) );
		}

		$invited = Invitations::invite( sanitize_email( (string) $request['email'] ), $role );
		if ( is_wp_error( $invited ) ) {
			return $invited;
		}
		return new WP_REST_Response( $this->format( $invited['user'] ) + array( 'emailSent' => $invited['sent'] ), 201 );
	}

	/**
	 * Someone's place in the workspace. People who don't manage it get names
	 * and roles only.
	 *
	 * @param WP_User $user User.
	 * @return array<string,mixed>
	 */
	private function format( WP_User $user ): array {
		$is_you = get_current_user_id() === $user->ID;
		$role   = Roles::of( $user );
		$item   = array(
			'person' => array(
				'id'   => $user->ID,
				'name' => $user->display_name,
			),
			'isYou'  => $is_you,
			'role'   => $role,
		);
		if ( ! $this->can_manage() ) {
			return $item;
		}

		if ( $this->can_see_accounts() ) {
			$item['person']['email'] = $user->user_email;
		}
		$is_site_admin = Roles::is_site_administrator( $user );
		$chosen        = Roles::chosen( $user );
		return $item + array(
			'source'    => match ( true ) {
				$is_site_admin => 'site',
				null !== $chosen => 'chosen',
				default => 'blog',
			},
			'blogRole'  => $this->blog_role_label( $user ),
			// The role they'd have if nobody had chosen one.
			'fromBlog'  => Roles::from_blog( $user ),
			'canChange' => ! $is_you && ! $is_site_admin && Roles::can_give( wp_get_current_user(), $role ),
		);
	}

	/**
	 * Roles the current user may give.
	 *
	 * @return string[]
	 */
	private function roles_to_give(): array {
		$giver = wp_get_current_user();
		return array_values( array_filter( Roles::ALL, static fn( string $role ): bool => Roles::can_give( $giver, $role ) ) );
	}

	private function blog_role_label( WP_User $user ): string {
		$names = array_intersect_key( wp_roles()->get_names(), array_flip( $user->roles ) );
		return implode( ', ', array_map( 'translate_user_role', $names ) );
	}

	private function count_accounts(): int {
		return (int) ( new WP_User_Query(
			array(
				'number' => 1,
				'fields' => 'ID',
			)
		) )->get_total();
	}

	private function forbidden( string $message ): WP_Error {
		return new WP_Error( 'cortext_role_not_allowed', $message, array( 'status' => 403 ) );
	}
}
