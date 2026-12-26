<?php
/**
 * REST endpoint that explains who can see and edit a document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents\PublicPlaces;
use Cortext\PostType\Document;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;
use WP_User;

/**
 * Answers "who can see this document?" with the site's real permissions: each
 * user is checked with `user_can()`, so custom roles and the capability filters
 * Cortext adds are taken into account. People are grouped by role for display.
 */
final class DocumentVisibilityController {

	private const NAMESPACE = 'cortext/v1';

	// Checking every user is fine for a workspace-sized site; past this the
	// response says the list is partial instead of slowing the request down.
	private const MAX_USERS = 300;

	// Names shown per role group; the group still reports its full count.
	private const MAX_NAMES_PER_GROUP = 12;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/visibility',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_visibility' ),
					'permission_callback' => array( $this, 'can_view' ),
					'args'                => array(
						'id' => array(
							'type'     => 'integer',
							'required' => true,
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

	public function get_visibility( WP_REST_Request $request ): WP_REST_Response {
		$post_id = (int) $request->get_param( 'id' );
		$post    = get_post( $post_id );
		$author  = (int) $post->post_author;
		$me      = get_current_user_id();
		$caps    = get_post_type_object( Document::POST_TYPE )->cap;

		$users = get_users(
			array(
				'number'     => self::MAX_USERS + 1,
				'capability' => Document::CAPABILITY,
				'orderby'    => 'display_name',
				'order'      => 'ASC',
			)
		);

		$truncated = count( $users ) > self::MAX_USERS;
		$users     = array_slice( $users, 0, self::MAX_USERS );

		$groups = array();
		foreach ( $users as $user ) {
			if ( ! $user instanceof WP_User ) {
				continue;
			}
			// Cortext opens documents for editing, so the list is the people
			// who can edit it. Everyone else only reaches it through the web,
			// which `isPublic` covers.
			if ( ! user_can( $user, 'edit_post', $post_id ) ) {
				continue;
			}

			$role = $this->primary_role( $user );
			if ( ! isset( $groups[ $role ] ) ) {
				$groups[ $role ] = array(
					'role'  => $role,
					'label' => $this->role_label( $role ),
					'total' => 0,
					'users' => array(),
				);
			}

			$entry = array(
				'id'            => (int) $user->ID,
				'name'          => $user->display_name,
				'isAuthor'      => (int) $user->ID === $author,
				'isCurrentUser' => (int) $user->ID === $me,
				// Their role opens every document, not only their own.
				'seesWorkspace' => user_can( $user, $caps->read_private_posts ) && user_can( $user, $caps->edit_others_posts ),
			);

			++$groups[ $role ]['total'];
			$groups[ $role ]['users'][] = $entry;
		}

		foreach ( $groups as $role => $group ) {
			$groups[ $role ]['users'] = array_slice( $this->sort_users( $group['users'] ), 0, self::MAX_NAMES_PER_GROUP );
		}

		return new WP_REST_Response(
			array(
				'isPublic'  => is_post_publicly_viewable( $post ),
				'publicIn'  => PublicPlaces::showing_row( $post ),
				'groups'    => $this->sort_groups( array_values( $groups ) ),
				'truncated' => $truncated,
			),
			200
		);
	}

	private function primary_role( WP_User $user ): string {
		$roles = array_values( (array) $user->roles );
		return isset( $roles[0] ) ? (string) $roles[0] : '';
	}

	private function role_label( string $role ): string {
		$names = wp_roles()->get_names();
		if ( '' === $role || ! isset( $names[ $role ] ) ) {
			return __( 'No role', 'cortext' );
		}
		return translate_user_role( $names[ $role ] );
	}

	/**
	 * You first, then the document's author, then everyone else by name.
	 *
	 * @param array<int, array<string, mixed>> $users Group members.
	 * @return array<int, array<string, mixed>>
	 */
	private function sort_users( array $users ): array {
		usort(
			$users,
			static function ( array $a, array $b ): int {
				$rank = static fn( array $user ): int => $user['isCurrentUser'] ? 0 : ( $user['isAuthor'] ? 1 : 2 );
				return array( $rank( $a ), $a['name'] ) <=> array( $rank( $b ), $b['name'] );
			}
		);
		return $users;
	}

	/**
	 * Bigger groups first, then by name.
	 *
	 * @param array<int, array<string, mixed>> $groups Role groups.
	 * @return array<int, array<string, mixed>>
	 */
	private function sort_groups( array $groups ): array {
		usort(
			$groups,
			static function ( array $a, array $b ): int {
				return array( -$a['total'], $a['label'] ) <=> array( -$b['total'], $b['label'] );
			}
		);
		return $groups;
	}
}
