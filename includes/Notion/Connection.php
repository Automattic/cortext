<?php
/**
 * One user's saved Notion connection.
 *
 * The token lives in user meta and never leaves the server: REST
 * responses only carry `to_response()`, which reports whether the user
 * is connected and to which workspace. The meta key is not registered
 * with `register_meta()`, so core's user endpoints don't expose it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

final class Connection {

	public const META_KEY = 'cortext_notion_connection';

	private int $user_id;

	public function __construct( int $user_id ) {
		$this->user_id = $user_id;
	}

	public function token(): ?string {
		$token = (string) ( $this->stored()['token'] ?? '' );
		return '' === $token ? null : $token;
	}

	public function save( string $token, string $workspace_name ): void {
		update_user_meta(
			$this->user_id,
			self::META_KEY,
			array(
				'token'          => $token,
				'workspace_name' => $workspace_name,
				'connected_at'   => time(),
			)
		);
	}

	public function delete(): void {
		delete_user_meta( $this->user_id, self::META_KEY );
	}

	/**
	 * What the browser may know about the connection: never the token.
	 *
	 * @return array{connected: bool, workspace_name: string, connected_at: int}
	 */
	public function to_response(): array {
		$stored = $this->stored();

		return array(
			'connected'      => null !== $this->token(),
			'workspace_name' => (string) ( $stored['workspace_name'] ?? '' ),
			'connected_at'   => (int) ( $stored['connected_at'] ?? 0 ),
		);
	}

	private function stored(): array {
		$value = get_user_meta( $this->user_id, self::META_KEY, true );
		return is_array( $value ) ? $value : array();
	}
}
