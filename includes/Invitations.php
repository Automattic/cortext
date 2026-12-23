<?php
/**
 * Creates accounts for people who don't have one on the site.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use WP_Error;
use WP_User;

/**
 * An invited person gets a WordPress account that can't write on the blog, a
 * role in Cortext, and WordPress's own email to choose a password.
 */
final class Invitations {

	/**
	 * Each invitation emails someone who may not expect it, so a site only
	 * sends so many in a day. Attempts that send nothing count too: they can
	 * be used to find out who has an account.
	 */
	public const MAX_PER_DAY = 30;

	private const LOG_OPTION = 'cortext_invitations';

	private const LOCK_OPTION = 'cortext_invitations_lock';

	private const LOCK_TTL = 60;

	private const ACCOUNT_ROLE = 'subscriber';

	/**
	 * Capabilities that let someone write or manage outside Cortext.
	 */
	private const TOO_MUCH = array(
		'edit_posts',
		'publish_posts',
		'edit_pages',
		'upload_files',
		'moderate_comments',
		'list_users',
		'promote_users',
		'create_users',
		'edit_users',
		Capabilities::SITE_ADMINISTRATOR,
	);

	/**
	 * Whether the current user can invite people. On a network, WordPress
	 * only lets a site create accounts when the network's settings say so.
	 */
	public static function can_invite(): bool {
		return current_user_can( 'create_users' ) && self::has_account_role();
	}

	/**
	 * Whether the site still has a Subscriber role that can't write on the
	 * blog and that the current user may give.
	 */
	private static function has_account_role(): bool {
		$role = get_role( self::ACCOUNT_ROLE );
		if ( null === $role ) {
			return false;
		}
		foreach ( self::TOO_MUCH as $cap ) {
			if ( $role->has_cap( $cap ) ) {
				return false;
			}
		}
		require_once ABSPATH . 'wp-admin/includes/user.php';
		return array_key_exists( self::ACCOUNT_ROLE, get_editable_roles() );
	}

	/**
	 * Creates the account, gives the role and sends the email. Whoever calls
	 * this checks `can_invite()` and that the role may be given.
	 *
	 * @param string $email Address to invite.
	 * @param string $role  A role in Cortext.
	 * @return array{user:WP_User,sent:bool}|WP_Error
	 */
	public static function invite( string $email, string $role ) {
		// One at a time, so requests sent together can't get past the limit
		// or create two accounts for the same address.
		if ( ! OptionLock::claim( self::LOCK_OPTION, self::LOCK_TTL ) ) {
			return new WP_Error(
				'cortext_invitation_in_progress',
				__( 'Another invitation is being sent. Try again in a moment.', 'cortext' ),
				array( 'status' => 429 )
			);
		}

		try {
			if ( ! self::count_attempt() ) {
				return new WP_Error(
					'cortext_too_many_invitations',
					__( 'This site has sent all the invitations it can in a day. Try again tomorrow.', 'cortext' ),
					array( 'status' => 429 )
				);
			}

			$user = self::create_account( $email );
			if ( is_wp_error( $user ) ) {
				return $user;
			}
			Roles::choose( $user, $role );
			return array(
				'user' => $user,
				'sent' => self::send_email( $user ),
			);
		} finally {
			OptionLock::release( self::LOCK_OPTION );
		}
	}

	/**
	 * Notes an attempt, or returns false when the last day already has them
	 * all.
	 */
	private static function count_attempt(): bool {
		$since  = time() - DAY_IN_SECONDS;
		$recent = array_filter( (array) get_option( self::LOG_OPTION, array() ), static fn( $sent_at ): bool => (int) $sent_at > $since );
		if ( count( $recent ) >= self::MAX_PER_DAY ) {
			return false;
		}
		$recent[] = time();
		update_option( self::LOG_OPTION, array_values( $recent ), false );
		return true;
	}

	/**
	 * Creates an account that can't write on the blog.
	 *
	 * @param string $email Address.
	 * @return WP_User|WP_Error
	 */
	private static function create_account( string $email ) {
		$existing_id = email_exists( $email );
		if ( $existing_id ) {
			return self::already_exists( (int) $existing_id );
		}

		$login = self::free_login( $email );
		$pass  = wp_generate_password( 24 );
		if ( is_multisite() ) {
			// The network's rules: allowed and banned email domains, and
			// people waiting to confirm an account.
			if ( wpmu_validate_user_signup( $login, $email )['errors']->has_errors() ) {
				return self::refused();
			}
			$user_id = wpmu_create_user( $login, $pass, $email );
			if ( ! $user_id ) {
				return self::refused();
			}
			$added = add_user_to_blog( get_current_blog_id(), $user_id, self::ACCOUNT_ROLE );
			if ( is_wp_error( $added ) ) {
				return self::refused();
			}
		} else {
			$user_id = wp_insert_user(
				array(
					'user_login' => $login,
					'user_email' => $email,
					'user_pass'  => $pass,
					'role'       => self::ACCOUNT_ROLE,
				)
			);
			if ( is_wp_error( $user_id ) ) {
				return self::refused();
			}
		}

		return new WP_User( (int) $user_id );
	}

	/**
	 * Only people who can already look the account up are told it exists.
	 *
	 * @param int $user_id The account with that address.
	 */
	private static function already_exists( int $user_id ): WP_Error {
		if ( current_user_can( 'list_users' ) && is_user_member_of_blog( $user_id ) ) {
			return new WP_Error(
				'cortext_person_exists',
				__( 'Someone on this site already has that email. Search for it to add them.', 'cortext' ),
				array( 'status' => 409 )
			);
		}
		if ( is_multisite() && current_user_can( 'manage_network_users' ) ) {
			return new WP_Error(
				'cortext_person_on_network',
				__( "That email has an account on the network, but not on this site. Add the account to this site first, from WordPress's Users screen.", 'cortext' ),
				array( 'status' => 409 )
			);
		}
		return self::refused();
	}

	/**
	 * The same answer whatever the reason, so it doesn't say who has an
	 * account.
	 */
	private static function refused(): WP_Error {
		return new WP_Error(
			'cortext_cannot_invite',
			__( "That email can't be invited from here. Ask whoever runs the site to add the person.", 'cortext' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * A username from the part before the @, since usernames show in public
	 * addresses and the whole email shouldn't. Lowercase letters and numbers,
	 * at least four, is what networks accept.
	 *
	 * @param string $email Address.
	 */
	private static function free_login( string $email ): string {
		$name = strtolower( remove_accents( strtok( strtok( $email, '@' ), '+' ) ) );
		$name = substr( (string) preg_replace( '/[^a-z0-9]/', '', $name ), 0, 40 );

		$reserved = array_map(
			'strtolower',
			array_merge(
				(array) apply_filters( 'illegal_user_logins', array() ), // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WordPress's filter.
				(array) get_site_option( 'illegal_names', array() )
			)
		);
		if ( strlen( $name ) < 4 || ctype_digit( $name ) || in_array( $name, $reserved, true ) ) {
			$name = 'user' . $name;
		}

		$login = $name;
		$next  = 2;
		while ( username_exists( $login ) ) {
			$login = $name . $next;
			++$next;
		}
		return $login;
	}

	/**
	 * WordPress's email with the link to choose a password. Returns false
	 * when the site couldn't hand it over.
	 *
	 * @param WP_User $user The new account.
	 */
	private static function send_email( WP_User $user ): bool {
		$failed = false;
		$note   = static function () use ( &$failed ): void {
			$failed = true;
		};
		add_action( 'wp_mail_failed', $note );
		wp_send_new_user_notifications( $user->ID, 'user' );
		remove_action( 'wp_mail_failed', $note );
		return ! $failed;
	}
}
