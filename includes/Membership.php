<?php
/**
 * Who belongs to the Cortext workspace.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_User;

/**
 * Cortext is for the people added to its workspace, not for everyone who can
 * write on the blog. Membership is a capability given to each person.
 * Administrators are always members, since they manage the list.
 *
 * Until documents have their own access, what a member can do in Cortext
 * still follows their role, so a member also needs `publish_posts`: Cortext
 * keeps documents private, and creating private posts takes it.
 */
final class Membership {

	public const CAPABILITY = 'cortext_member';

	/** Capability that makes someone a member without being added. */
	public const ALWAYS_MEMBER_CAPABILITY = 'manage_options';

	/** Capability a member also needs while access follows roles. */
	public const ROLE_CAPABILITY = 'publish_posts';

	private const DOCUMENT_CAPS = array( 'read_post', 'edit_post', 'delete_post', 'publish_post' );

	public function register(): void {
		add_filter( 'user_has_cap', array( $this, 'apply_membership' ), 10, 1 );
		add_filter( 'map_meta_cap', array( $this, 'require_membership' ), 10, 4 );
	}

	/**
	 * Reading, editing, publishing or deleting a document needs membership on
	 * top of what the role allows, except reading a published one, which
	 * anyone can do on the web. Properties check their collection, so they
	 * follow.
	 *
	 * @param string[] $caps    Primitive caps core mapped so far.
	 * @param string   $cap     Meta capability being checked.
	 * @param int      $user_id User being checked.
	 * @param mixed[]  $args    Extra arguments; the first is the post ID.
	 * @return string[]
	 */
	public function require_membership( array $caps, string $cap, int $user_id, array $args ): array {
		unset( $user_id );
		if ( ! in_array( $cap, self::DOCUMENT_CAPS, true ) || ! isset( $args[0] ) ) {
			return $caps;
		}
		$post = get_post( (int) $args[0] );
		if ( ! $post || Document::POST_TYPE !== $post->post_type ) {
			return $caps;
		}
		if ( 'read_post' === $cap && 'publish' === $post->post_status ) {
			return $caps;
		}
		if ( ! in_array( self::CAPABILITY, $caps, true ) ) {
			$caps[] = self::CAPABILITY;
		}
		return $caps;
	}

	/**
	 * Administrators are members; anyone else is a member while they were
	 * added and can publish posts.
	 *
	 * @param array<string,bool> $allcaps Capabilities the user has.
	 * @return array<string,bool>
	 */
	public function apply_membership( array $allcaps ): array {
		if ( ! empty( $allcaps[ self::ALWAYS_MEMBER_CAPABILITY ] ) ) {
			$allcaps[ self::CAPABILITY ] = true;
		} elseif ( empty( $allcaps[ self::ROLE_CAPABILITY ] ) ) {
			unset( $allcaps[ self::CAPABILITY ] );
		}
		return $allcaps;
	}

	public static function add( WP_User $user ): void {
		$user->add_cap( self::CAPABILITY );
	}

	public static function remove( WP_User $user ): void {
		$user->remove_cap( self::CAPABILITY );
	}

	/**
	 * Whether someone was added, as opposed to being a member as an
	 * administrator.
	 *
	 * @param WP_User $user User.
	 */
	public static function was_added( WP_User $user ): bool {
		return ! empty( $user->caps[ self::CAPABILITY ] );
	}

	public static function is_always_member( WP_User $user ): bool {
		return user_can( $user, self::ALWAYS_MEMBER_CAPABILITY );
	}

	/**
	 * `get_users()` arguments that find members: people added, and
	 * administrators. Results can include people added who can no longer
	 * publish posts, so check `user_can()` on each.
	 *
	 * @return array<string,string[]>
	 */
	public static function user_query_args(): array {
		return array( 'capability__in' => array( self::CAPABILITY, self::ALWAYS_MEMBER_CAPABILITY ) );
	}

	public static function primary_role( WP_User $user ): string {
		$roles = array_values( (array) $user->roles );
		return isset( $roles[0] ) ? (string) $roles[0] : '';
	}

	public static function role_label( string $role ): string {
		$names = wp_roles()->get_names();
		if ( '' === $role || ! isset( $names[ $role ] ) ) {
			return __( 'No role', 'cortext' );
		}
		return translate_user_role( $names[ $role ] );
	}
}
