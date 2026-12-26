<?php
/**
 * One person's secrets for other services, encrypted in the database.
 *
 * Each secret is a user meta of its own, so it belongs to the person who
 * saved it and goes away with their account. The meta isn't registered, so
 * core's user endpoints don't show it. Only server code that needs the secret
 * to call a service should read it: never send it to the browser.
 *
 * The key comes from `CORTEXT_SECRET_KEY` when it's defined, as the desktop
 * app does, and from the site's salts otherwise. A secret can't be read once
 * its key changes, and whoever saved it has to enter it again.
 *
 * This protects a copy of the database that doesn't come with the key. It
 * doesn't protect from someone who can run code on the site or read both.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use SodiumException;

final class SecretStore {

	private const META_PREFIX = 'cortext_secret_';

	private int $user_id;

	public function __construct( int $user_id ) {
		$this->user_id = $user_id;
	}

	/**
	 * The secret, or null when there is none or it can't be read with the
	 * current key.
	 *
	 * @param string $name Which secret, like `notion`.
	 */
	public function get( string $name ): ?string {
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Encrypted bytes, stored as text.
		$stored = base64_decode( (string) get_user_meta( $this->user_id, self::META_PREFIX . $name, true ), true );
		if ( false === $stored || strlen( $stored ) <= SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES ) {
			return null;
		}

		try {
			$secret = sodium_crypto_aead_xchacha20poly1305_ietf_decrypt(
				substr( $stored, SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES ),
				$this->owner( $name ),
				substr( $stored, 0, SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES ),
				self::key()
			);
		} catch ( SodiumException $e ) {
			return null;
		}

		return false === $secret ? null : $secret;
	}

	/**
	 * Saves the secret over the one with the same name.
	 *
	 * @param string $name   Which secret, like `notion`.
	 * @param string $secret The secret.
	 * @return bool Whether it was saved and can be read back.
	 */
	public function set( string $name, #[\SensitiveParameter] string $secret ): bool {
		$nonce     = random_bytes( SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES );
		$encrypted = sodium_crypto_aead_xchacha20poly1305_ietf_encrypt( $secret, $this->owner( $name ), $nonce, self::key() );

		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Encrypted bytes, stored as text.
		update_user_meta( $this->user_id, self::META_PREFIX . $name, base64_encode( $nonce . $encrypted ) );

		return $secret === $this->get( $name );
	}

	public function delete( string $name ): void {
		delete_user_meta( $this->user_id, self::META_PREFIX . $name );
	}

	/**
	 * Removes everyone's secrets.
	 */
	public static function delete_all(): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$keys = $wpdb->get_col(
			$wpdb->prepare( "SELECT DISTINCT meta_key FROM $wpdb->usermeta WHERE meta_key LIKE %s", $wpdb->esc_like( self::META_PREFIX ) . '%' )
		);
		foreach ( $keys as $key ) {
			delete_metadata( 'user', 0, $key, '', true );
		}
	}

	/**
	 * Whether a secret saved now can still be read later. The desktop app
	 * changes the salts on every launch, so without its key from the keychain
	 * a secret only lasts until the app closes.
	 */
	public static function lasts(): bool {
		return self::has_own_key() || ! ( defined( 'CORTEXT_DESKTOP' ) && CORTEXT_DESKTOP );
	}

	/**
	 * Ties a secret to its person and name, so a copy of it under another
	 * person or name can't be read.
	 *
	 * @param string $name Which secret.
	 */
	private function owner( string $name ): string {
		return $this->user_id . ':' . $name;
	}

	private static function has_own_key(): bool {
		return defined( 'CORTEXT_SECRET_KEY' ) && '' !== (string) CORTEXT_SECRET_KEY;
	}

	private static function key(): string {
		// The `auth` salt comes from wp-config.php on most sites. WordPress
		// keeps the salt of a scheme it doesn't know in the database.
		return hash_hmac( 'sha256', 'cortext-secrets', self::has_own_key() ? (string) CORTEXT_SECRET_KEY : wp_salt( 'auth' ), true );
	}
}
