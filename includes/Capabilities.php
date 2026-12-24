<?php
/**
 * Cortext's own capabilities and their defaults.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_User;

/**
 * Documents, properties and templates check `*_cortext_documents`
 * capabilities, opening Cortext checks `use_cortext` and changing its
 * settings checks `manage_cortext`. No role stores them: a role or user
 * that doesn't set one gets the value of the WordPress capability it
 * follows, so `edit_others_cortext_documents` follows `edit_others_posts`,
 * `use_cortext` follows `publish_posts` and `manage_cortext` follows
 * `manage_options`. A role or user that sets one, true or false, keeps it.
 *
 * A role chosen for someone in Cortext (see `Roles`) decides all of them, and
 * the site's administrators have them all whatever is set.
 */
final class Capabilities {

	public const MANAGE = 'manage_cortext';

	/**
	 * The WordPress capability of whoever runs the site.
	 */
	public const SITE_ADMINISTRATOR = 'manage_options';

	private const DOCUMENTS_SUFFIX = '_cortext_documents';

	public function register(): void {
		add_filter( 'user_has_cap', array( $this, 'set_cortext_caps' ), 10, 4 );
		add_filter( 'map_meta_cap', array( $this, 'close_unpublished_reads' ), 10, 4 );
		add_filter( 'additional_capabilities_display', array( Roles::class, 'leave_out_of_profile' ), 10, 2 );
	}

	/**
	 * The WordPress capability a Cortext capability follows, or null for any
	 * other capability.
	 *
	 * @param string $cap Capability name.
	 */
	public static function default_from( string $cap ): ?string {
		return match ( true ) {
			Document::CAPABILITY === $cap => 'publish_posts',
			self::MANAGE === $cap => self::SITE_ADMINISTRATOR,
			str_ends_with( $cap, self::DOCUMENTS_SUFFIX ) => substr( $cap, 0, -strlen( self::DOCUMENTS_SUFFIX ) ) . '_posts',
			default => null,
		};
	}

	/**
	 * Answers for each Cortext capability being checked: yes for the site's
	 * administrators, what the role chosen in Cortext says for whoever has
	 * one, and no for everyone else while only added people get in. Otherwise,
	 * unless the user's caps set it, the answer for the WordPress capability
	 * it follows. WordPress capabilities go through
	 * `user_has_cap` again, with the same arguments, so filters that grant or
	 * refuse them count too.
	 *
	 * @param array<string,bool> $allcaps Capabilities of the user's roles and the user.
	 * @param string[]           $caps    Primitive capabilities being checked.
	 * @param mixed[]            $args    The capability asked for, the user ID and any object ID.
	 * @param WP_User            $user    The user.
	 * @return array<string,bool>
	 */
	public function set_cortext_caps( array $allcaps, array $caps, array $args, $user ): array {
		$follows = array();
		foreach ( $caps as $cap ) {
			$from = self::default_from( (string) $cap );
			if ( null !== $from ) {
				$follows[ $cap ] = $from;
			}
		}
		if ( ! $follows ) {
			return $allcaps;
		}

		$asked          = array_values( array_unique( array( ...array_values( $follows ), self::SITE_ADMINISTRATOR ) ) );
		$wordpress_caps = apply_filters( 'user_has_cap', $user->allcaps, $asked, $args, $user );
		$is_site_admin  = ! empty( $wordpress_caps[ self::SITE_ADMINISTRATOR ] );
		$chosen         = Roles::chosen( $user );
		foreach ( $follows as $cap => $from ) {
			if ( $is_site_admin ) {
				$allcaps[ $cap ] = true;
			} elseif ( null !== $chosen ) {
				$allcaps[ $cap ] = Roles::grants( $chosen, $cap );
			} elseif ( Roles::only_added() ) {
				$allcaps[ $cap ] = false;
			} elseif ( ! array_key_exists( $cap, $allcaps ) ) {
				$allcaps[ $cap ] = ! empty( $wordpress_caps[ $from ] );
			}
		}
		return $allcaps;
	}

	/**
	 * WordPress lets authors read what they wrote with `read` alone. Someone
	 * without access to Cortext doesn't keep reading their unpublished
	 * documents, only what anyone can.
	 *
	 * @param string[] $caps    Primitive caps core mapped so far.
	 * @param string   $cap     Meta capability being checked.
	 * @param int      $user_id User being checked.
	 * @param mixed[]  $args    Extra arguments; the first is the post ID.
	 * @return string[]
	 */
	public function close_unpublished_reads( array $caps, string $cap, int $user_id, array $args ): array {
		unset( $user_id );
		if ( 'read_post' !== $cap || ! isset( $args[0] ) ) {
			return $caps;
		}
		$post = get_post( $args[0] );
		if ( $post && 'revision' === $post->post_type ) {
			$post = get_post( $post->post_parent );
		}
		if ( ! $post || ! post_type_supports( $post->post_type, 'cortext-document' ) || is_post_publicly_viewable( $post ) ) {
			return $caps;
		}
		$caps[] = Document::CAPABILITY;
		return $caps;
	}

	/**
	 * `WP_User_Query` arguments for the users who have `$cap`: through their
	 * role, because it or the capability it follows is set on them, or
	 * through a role chosen in Cortext. Whoever has a chosen role without it
	 * is left out, unless they run the site.
	 *
	 * @param string $cap A Cortext capability.
	 * @return array{role__in:string[],meta_query:array<int|string,mixed>}
	 */
	public static function user_query_args( string $cap ): array {
		global $wpdb;

		$from       = (string) self::default_from( $cap );
		$only_added = Roles::only_added();
		$granted    = array();
		$admins     = array();
		foreach ( wp_roles()->roles as $name => $role ) {
			$role_caps = $role['capabilities'];
			$is_admin  = ! empty( $role_caps[ self::SITE_ADMINISTRATOR ] );
			if ( $is_admin ) {
				$admins[] = '"' . $name . '"';
			}
			$from_blog = array_key_exists( $cap, $role_caps ) ? ! empty( $role_caps[ $cap ] ) : ! empty( $role_caps[ $from ] );
			if ( $is_admin || ( $from_blog && ! $only_added ) ) {
				$granted[] = $name;
			}
		}

		$stored      = $wpdb->get_blog_prefix() . 'capabilities';
		$not_refused = array( 'relation' => 'AND' );
		foreach ( Roles::ALL as $role ) {
			if ( Roles::grants( $role, $cap ) ) {
				$granted[] = Roles::stored_name( $role );
				continue;
			}
			$not_refused[] = array(
				'key'     => $stored,
				'value'   => '"' . Roles::stored_name( $role ) . '"',
				'compare' => 'NOT LIKE',
			);
		}

		$runs_the_site = array( 'relation' => 'OR' );
		foreach ( array( ...$admins, '"' . self::SITE_ADMINISTRATOR . '";b:1' ) as $value ) {
			$runs_the_site[] = array(
				'key'     => $stored,
				'value'   => $value,
				'compare' => 'LIKE',
			);
		}

		// `role__in` matches names in the user's stored capabilities, where
		// roles and capabilities set on the user are both kept.
		return array(
			'role__in'   => array_merge( $granted, $only_added ? array() : array( $cap, $from ), array( self::SITE_ADMINISTRATOR ) ),
			'meta_query' => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
				'relation' => 'OR',
				$not_refused,
				$runs_the_site,
			),
		);
	}

	/**
	 * `WP_User_Query` arguments for the users whose WordPress role alone lets
	 * them in, or would if the workspace weren't only for added people:
	 * nobody chose a role for them and they don't run the site.
	 *
	 * @return array{role__in:string[],meta_query:array<int|string,mixed>}
	 */
	public static function blog_role_query_args(): array {
		global $wpdb;

		$values = array( '"' . Roles::stored_name( '' ), '"' . self::SITE_ADMINISTRATOR . '";b:1' );
		foreach ( wp_roles()->roles as $name => $role ) {
			if ( ! empty( $role['capabilities'][ self::SITE_ADMINISTRATOR ] ) ) {
				$values[] = '"' . $name . '"';
			}
		}
		$conditions = array( 'relation' => 'AND' );
		foreach ( $values as $value ) {
			$conditions[] = array(
				'key'     => $wpdb->get_blog_prefix() . 'capabilities',
				'value'   => $value,
				'compare' => 'NOT LIKE',
			);
		}
		return array(
			'role__in'   => Roles::if_open( static fn(): array => self::user_query_args( Document::CAPABILITY )['role__in'] ),
			'meta_query' => $conditions, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
		);
	}
}
