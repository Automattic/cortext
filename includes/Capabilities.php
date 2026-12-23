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
 */
final class Capabilities {

	public const MANAGE = 'manage_cortext';

	private const DOCUMENTS_SUFFIX = '_cortext_documents';

	public function register(): void {
		add_filter( 'user_has_cap', array( $this, 'fill_defaults' ), 10, 4 );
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
			self::MANAGE === $cap => 'manage_options',
			str_ends_with( $cap, self::DOCUMENTS_SUFFIX ) => substr( $cap, 0, -strlen( self::DOCUMENTS_SUFFIX ) ) . '_posts',
			default => null,
		};
	}

	/**
	 * Gives each Cortext capability being checked that the user's caps don't
	 * set the answer for the WordPress capability it follows. That answer
	 * goes through `user_has_cap` again, with the same arguments, so filters
	 * that grant or refuse the WordPress capability count too.
	 *
	 * @param array<string,bool> $allcaps Capabilities of the user's roles and the user.
	 * @param string[]           $caps    Primitive capabilities being checked.
	 * @param mixed[]            $args    The capability asked for, the user ID and any object ID.
	 * @param WP_User            $user    The user.
	 * @return array<string,bool>
	 */
	public function fill_defaults( array $allcaps, array $caps, array $args, $user ): array {
		$defaults = array();
		foreach ( $caps as $cap ) {
			$from = self::default_from( (string) $cap );
			if ( null !== $from && ! array_key_exists( $cap, $allcaps ) ) {
				$defaults[ $cap ] = $from;
			}
		}
		if ( ! $defaults ) {
			return $allcaps;
		}

		$wordpress_caps = apply_filters( 'user_has_cap', $user->allcaps, array_values( array_unique( $defaults ) ), $args, $user );
		foreach ( $defaults as $cap => $from ) {
			$allcaps[ $cap ] = ! empty( $wordpress_caps[ $from ] );
		}
		return $allcaps;
	}

	/**
	 * `WP_User_Query` arguments for the users who have `$cap` through their
	 * role, or who have it or the capability it follows set on themselves,
	 * as the `capability` argument matches them for capabilities roles store.
	 *
	 * @param string $cap A Cortext capability.
	 * @return array{role__in:string[]}
	 */
	public static function user_query_args( string $cap ): array {
		$from  = (string) self::default_from( $cap );
		$roles = array();
		foreach ( wp_roles()->roles as $name => $role ) {
			$role_caps = $role['capabilities'];
			if ( array_key_exists( $cap, $role_caps ) ? ! empty( $role_caps[ $cap ] ) : ! empty( $role_caps[ $from ] ) ) {
				$roles[] = $name;
			}
		}

		// `role__in` matches names in the user's stored capabilities, where
		// roles and capabilities set on the user are both kept.
		return array( 'role__in' => array_merge( $roles, array( $cap, $from ) ) );
	}
}
