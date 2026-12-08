<?php
/**
 * One user's application passwords for other WordPress sites.
 *
 * They live in user meta as a map of site address to `{ username,
 * password, name }`, and never leave the server: REST responses only carry
 * `to_response()`, which reports whether the user signed in to a site and
 * as whom. The meta key is not registered with `register_meta()`, so core's
 * user endpoints don't expose it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\WordPressSite;

defined( 'ABSPATH' ) || exit;

final class Credentials {

	public const META_KEY = 'cortext_wordpress_sites';

	public function __construct( private readonly int $user_id ) {}

	/**
	 * The username and application password for a site, or null.
	 *
	 * @param string $site Site address, as `Site::address` gives it.
	 * @return array{username:string,password:string,name:string}|null
	 */
	public function get( string $site ): ?array {
		$saved = $this->stored()[ $site ] ?? null;
		if ( ! is_array( $saved ) || '' === (string) ( $saved['username'] ?? '' ) || '' === (string) ( $saved['password'] ?? '' ) ) {
			return null;
		}
		return array(
			'username' => (string) $saved['username'],
			'password' => (string) $saved['password'],
			'name'     => (string) ( $saved['name'] ?? '' ),
		);
	}

	/**
	 * Saves the credentials for a site, replacing any earlier ones.
	 *
	 * @param string $site     Site address.
	 * @param string $username Username.
	 * @param string $password Application password.
	 * @param string $name     Name the site shows for the account.
	 */
	public function save( string $site, string $username, string $password, string $name ): void {
		$sites          = $this->stored();
		$sites[ $site ] = array(
			'username' => $username,
			'password' => $password,
			'name'     => $name,
		);
		update_user_meta( $this->user_id, self::META_KEY, $sites );
	}

	/**
	 * Forgets the credentials for a site.
	 *
	 * @param string $site Site address.
	 */
	public function delete( string $site ): void {
		$sites = $this->stored();
		unset( $sites[ $site ] );
		if ( array() === $sites ) {
			delete_user_meta( $this->user_id, self::META_KEY );
			return;
		}
		update_user_meta( $this->user_id, self::META_KEY, $sites );
	}

	/**
	 * Whether the user signed in to a site, and as whom.
	 *
	 * @param string $site Site address.
	 * @return array{connected:bool,username:string,name:string}
	 */
	public function to_response( string $site ): array {
		$saved = $this->get( $site );
		return array(
			'connected' => null !== $saved,
			'username'  => (string) ( $saved['username'] ?? '' ),
			'name'      => (string) ( $saved['name'] ?? '' ),
		);
	}

	private function stored(): array {
		$value = get_user_meta( $this->user_id, self::META_KEY, true );
		return is_array( $value ) ? $value : array();
	}
}
