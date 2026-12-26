<?php
/**
 * One user's saved Notion connection.
 *
 * The token lives encrypted in `SecretStore` and never leaves the server:
 * REST responses only carry `to_response()`, which reports whether the user
 * is connected and to which workspace. The workspace name and the date are in
 * a user meta of their own. That meta key is not registered with
 * `register_meta()`, so core's user endpoints don't expose it.
 *
 * Cortext 0.9.0 and earlier kept the token in that meta too, unencrypted. A
 * token found there is moved to the store. It's always newer than the one in
 * the store: only a site that went back to an older version saves one there.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\SecretStore;

final class Connection {

	public const META_KEY = 'cortext_notion_connection';

	private const SECRET = 'notion';

	private int $user_id;
	private SecretStore $secrets;

	public function __construct( int $user_id ) {
		$this->user_id = $user_id;
		$this->secrets = new SecretStore( $user_id );
	}

	public function token(): ?string {
		$stored = $this->stored();
		$token  = (string) ( $stored['token'] ?? '' );
		if ( '' !== $token ) {
			$this->move_token();
			return $token;
		}
		return array() === $stored ? null : $this->secrets->get( self::SECRET );
	}

	/**
	 * Whether the user connected Notion but their token can't be read any
	 * more, so they have to enter it again.
	 */
	public function needs_token(): bool {
		return array() !== $this->stored() && null === $this->token();
	}

	public function save( #[\SensitiveParameter] string $token, string $workspace_name ): void {
		if ( ! $this->secrets->set( self::SECRET, $token ) ) {
			return;
		}
		update_user_meta(
			$this->user_id,
			self::META_KEY,
			array(
				'workspace_name' => $workspace_name,
				'connected_at'   => time(),
			)
		);
	}

	public function delete(): void {
		$this->secrets->delete( self::SECRET );
		delete_user_meta( $this->user_id, self::META_KEY );
	}

	/**
	 * What the browser may know about the connection: never the token.
	 *
	 * @return array{connected: bool, needs_token: bool, workspace_name: string, connected_at: int}
	 */
	public function to_response(): array {
		$stored = $this->stored();

		return array(
			'connected'      => null !== $this->token(),
			'needs_token'    => $this->needs_token(),
			'workspace_name' => (string) ( $stored['workspace_name'] ?? '' ),
			'connected_at'   => (int) ( $stored['connected_at'] ?? 0 ),
		);
	}

	/**
	 * Moves every token saved by Cortext 0.9.0 or earlier to the store.
	 *
	 * @return bool Whether none is left.
	 */
	public static function move_tokens(): bool {
		$user_ids = get_users(
			array(
				'blog_id'  => 0,
				'fields'   => 'ID',
				'meta_key' => self::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
			)
		);

		$done = true;
		foreach ( $user_ids as $user_id ) {
			$done = ( new self( (int) $user_id ) )->move_token() && $done;
		}
		return $done;
	}

	/**
	 * Moves a token out of the unencrypted meta. The meta only loses it once
	 * the store can read it back, so a move cut short is done again.
	 *
	 * @return bool Whether the meta has no token.
	 */
	private function move_token(): bool {
		$stored = $this->stored();
		$token  = (string) ( $stored['token'] ?? '' );
		if ( '' === $token ) {
			return true;
		}
		if ( ! SecretStore::lasts() || ! $this->secrets->set( self::SECRET, $token ) ) {
			return false;
		}
		unset( $stored['token'] );
		return (bool) update_user_meta( $this->user_id, self::META_KEY, $stored );
	}

	private function stored(): array {
		$value = get_user_meta( $this->user_id, self::META_KEY, true );
		return is_array( $value ) ? $value : array();
	}
}
