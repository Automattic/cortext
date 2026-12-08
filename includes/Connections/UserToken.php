<?php
/**
 * One user's saved connection to another service.
 *
 * The token lives in user meta and never leaves the server: REST responses
 * only carry `to_response()`, which reports whether the user is connected
 * and as what. The meta key is not registered with `register_meta()`, so
 * core's user endpoints don't expose it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Connections;

defined( 'ABSPATH' ) || exit;

abstract class UserToken {

	/**
	 * Ties the connection to a user.
	 *
	 * @param int    $user_id  User the connection belongs to.
	 * @param string $meta_key User meta key it's kept in.
	 * @param string $name_key Key the account's name is kept and reported
	 *                         under, like the Notion workspace's name.
	 */
	protected function __construct(
		private readonly int $user_id,
		private readonly string $meta_key,
		private readonly string $name_key
	) {}

	public function token(): ?string {
		$token = (string) ( $this->stored()['token'] ?? '' );
		return '' === $token ? null : $token;
	}

	/**
	 * Saves the token, replacing any earlier one.
	 *
	 * @param string $token Token.
	 * @param string $name  Name of the account it connects to.
	 */
	public function save( string $token, string $name ): void {
		update_user_meta(
			$this->user_id,
			$this->meta_key,
			array(
				'token'         => $token,
				$this->name_key => $name,
				'connected_at'  => time(),
			)
		);
	}

	public function delete(): void {
		delete_user_meta( $this->user_id, $this->meta_key );
	}

	public function to_response(): array {
		$stored = $this->stored();

		return array(
			'connected'     => null !== $this->token(),
			$this->name_key => (string) ( $stored[ $this->name_key ] ?? '' ),
			'connected_at'  => (int) ( $stored['connected_at'] ?? 0 ),
		);
	}

	private function stored(): array {
		$value = get_user_meta( $this->user_id, $this->meta_key, true );
		return is_array( $value ) ? $value : array();
	}
}
