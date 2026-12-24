<?php
/**
 * What each person's role in the workspace is, and where it's kept.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_User;

/**
 * The only place that reads or writes the role someone has in the workspace.
 * The site is the workspace, so a chosen role is kept with the person's
 * capabilities on this site, under a name that gives nothing on its own:
 * WordPress keeps one list per site of a network and drops it when the person
 * leaves the site. `Capabilities` turns the role into Cortext's capabilities.
 *
 * Without a chosen role, the person's WordPress role decides, or they stay out
 * while the workspace is only for people someone added.
 */
final class Roles {

	public const ADMIN  = 'admin';
	public const EDITOR = 'editor';
	public const AUTHOR = 'author';
	public const NONE   = 'none';

	/**
	 * Lowest first: if two ever end up stored, the lower one counts.
	 */
	public const ALL = array( self::NONE, self::AUTHOR, self::EDITOR, self::ADMIN );

	private const PREFIX = 'cortext_role_';

	/**
	 * Set while only people with a chosen role get in. Each site of a network
	 * has its own.
	 */
	private const ONLY_ADDED_OPTION = 'cortext_only_added_people';

	private static bool $is_asking_if_open = false;

	private const AUTHOR_CAPS = array(
		Document::CAPABILITY,
		'edit_cortext_documents',
		'edit_published_cortext_documents',
		'publish_cortext_documents',
		'delete_cortext_documents',
		'delete_published_cortext_documents',
	);

	private const EDIT_OTHERS = 'edit_others_cortext_documents';

	private const OTHERS_CAPS = array(
		self::EDIT_OTHERS,
		'edit_private_cortext_documents',
		'read_private_cortext_documents',
		'delete_others_cortext_documents',
		'delete_private_cortext_documents',
	);

	/**
	 * The role someone chose for this person, or null while their WordPress
	 * role decides.
	 *
	 * @param WP_User $user User.
	 */
	public static function chosen( WP_User $user ): ?string {
		// `caps` holds what is set on the person, without their roles'.
		foreach ( self::ALL as $role ) {
			if ( ! empty( $user->caps[ self::stored_name( $role ) ] ) ) {
				return $role;
			}
		}
		return null;
	}

	/**
	 * Gives someone a role. The new one is stored before the old one goes, so
	 * a request in between sees the lower of the two and never the
	 * WordPress role.
	 *
	 * @param WP_User $user User.
	 * @param string  $role One of the roles.
	 */
	public static function choose( WP_User $user, string $role ): void {
		$user->add_cap( self::stored_name( $role ) );
		self::forget_except( $user, $role );
	}

	/**
	 * Lets the person's WordPress role decide again.
	 *
	 * @param WP_User $user User.
	 */
	public static function reset( WP_User $user ): void {
		self::forget_except( $user, null );
	}

	private static function forget_except( WP_User $user, ?string $kept ): void {
		foreach ( self::ALL as $role ) {
			if ( $role !== $kept && isset( $user->caps[ self::stored_name( $role ) ] ) ) {
				$user->remove_cap( self::stored_name( $role ) );
			}
		}
	}

	/**
	 * Whether people without a chosen role stay out, whatever their WordPress
	 * role. The site's administrators always get in.
	 */
	public static function only_added(): bool {
		return ! self::$is_asking_if_open && (bool) get_option( self::ONLY_ADDED_OPTION );
	}

	public static function set_only_added( bool $only_added ): void {
		if ( $only_added ) {
			update_option( self::ONLY_ADDED_OPTION, 1 );
		} else {
			delete_option( self::ONLY_ADDED_OPTION );
		}
	}

	/**
	 * Answers something as if WordPress roles counted, to tell what opening
	 * the workspace again would do.
	 *
	 * @template T
	 * @param callable():T $callback What to ask.
	 * @return T
	 */
	public static function if_open( callable $callback ) {
		self::$is_asking_if_open = true;
		try {
			return $callback();
		} finally {
			self::$is_asking_if_open = false;
		}
	}

	/**
	 * The role the person has now, chosen or not.
	 *
	 * @param WP_User $user User.
	 */
	public static function of( WP_User $user ): string {
		return match ( true ) {
			! user_can( $user, Document::CAPABILITY ) => self::NONE,
			user_can( $user, Capabilities::MANAGE ) => self::ADMIN,
			user_can( $user, self::EDIT_OTHERS ) => self::EDITOR,
			default => self::AUTHOR,
		};
	}

	/**
	 * The role their WordPress role gives them, whatever was chosen.
	 *
	 * @param WP_User $user User.
	 */
	public static function from_blog( WP_User $user ): string {
		$without = clone $user;
		foreach ( self::ALL as $role ) {
			unset( $without->caps[ self::stored_name( $role ) ] );
		}
		return self::of( $without );
	}

	/**
	 * Whether the person runs the site. They're always admins of Cortext,
	 * whatever anyone chose.
	 *
	 * @param WP_User $user User.
	 */
	public static function is_site_administrator( WP_User $user ): bool {
		return user_can( $user, Capabilities::SITE_ADMINISTRATOR );
	}

	/**
	 * Whether a role includes a Cortext capability.
	 *
	 * @param string $role One of the roles.
	 * @param string $cap  A Cortext capability.
	 */
	public static function grants( string $role, string $cap ): bool {
		return match ( $role ) {
			self::ADMIN => true,
			self::EDITOR => Capabilities::MANAGE !== $cap,
			self::AUTHOR => in_array( $cap, self::AUTHOR_CAPS, true ),
			default => false,
		};
	}

	/**
	 * Whether someone may give a role, or take it away: they manage Cortext
	 * and can do everything the role can.
	 *
	 * @param WP_User $giver Who gives it.
	 * @param string  $role  One of the roles.
	 */
	public static function can_give( WP_User $giver, string $role ): bool {
		$needed = array( Document::CAPABILITY, Capabilities::MANAGE );
		foreach ( array_merge( self::AUTHOR_CAPS, self::OTHERS_CAPS ) as $cap ) {
			if ( self::grants( $role, $cap ) ) {
				$needed[] = $cap;
			}
		}
		foreach ( $needed as $cap ) {
			if ( ! user_can( $giver, $cap ) ) {
				return false;
			}
		}
		return true;
	}

	public static function label( string $role ): string {
		return match ( $role ) {
			self::ADMIN => __( 'Admin', 'cortext' ),
			self::EDITOR => __( 'Editor', 'cortext' ),
			self::AUTHOR => __( 'Author', 'cortext' ),
			default => __( 'No access', 'cortext' ),
		};
	}

	/**
	 * The name a chosen role is stored under.
	 *
	 * @param string $role One of the roles.
	 */
	public static function stored_name( string $role ): string {
		return self::PREFIX . $role;
	}

	/**
	 * WordPress lists the capabilities set on a person in their profile. A
	 * role chosen in Cortext isn't one to manage there, so it doesn't count.
	 *
	 * @param mixed   $display Whether to list them.
	 * @param WP_User $user    The person whose profile it is.
	 * @return mixed
	 */
	public static function leave_out_of_profile( $display, $user ) {
		$others = array_diff(
			array_keys( $user->caps ),
			$user->roles,
			array_map( array( self::class, 'stored_name' ), self::ALL )
		);
		return $others ? $display : false;
	}
}
