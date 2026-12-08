<?php
/**
 * Answers user queries by capability in tests.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use WP_User_Query;

/**
 * WorDBless can't run `WP_User_Query`. This answers it from the users the test
 * lists in `$query_users`, honoring `capability`, `capability__in`,
 * `capability__not_in`, `search` and `number` the way core does: a
 * capability matches when the user's role or the user has it.
 */
trait UserQueryByCapability {

	/**
	 * Users the next user queries can return.
	 *
	 * @var int[]
	 */
	private array $query_users = array();

	protected function install_user_query_by_capability(): void {
		add_filter( 'users_pre_query', array( $this, 'answer_user_query_by_capability' ), 10, 2 );
	}

	protected function uninstall_user_query_by_capability(): void {
		remove_filter( 'users_pre_query', array( $this, 'answer_user_query_by_capability' ), 10 );
	}

	/**
	 * Returns the listed users the query's capabilities match.
	 *
	 * @param mixed         $result Short-circuit value.
	 * @param WP_User_Query $query  User query.
	 * @return int[] User IDs, which is what core expects for `fields => all`.
	 */
	public function answer_user_query_by_capability( $result, WP_User_Query $query ): array {
		unset( $result );
		$vars = $query->query_vars;
		$ids  = array();
		foreach ( $this->query_users as $user_id ) {
			$user = get_userdata( $user_id );
			if ( ! $user ) {
				continue;
			}
			$caps = array_merge( $user->caps, wp_roles()->get_role( (string) ( $user->roles[0] ?? '' ) )->capabilities ?? array() );
			$has  = static fn( string $cap ): bool => ! empty( $caps[ $cap ] );

			$required = (array) ( $vars['capability'] ?? array() );
			$any      = (array) ( $vars['capability__in'] ?? array() );
			$none     = (array) ( $vars['capability__not_in'] ?? array() );
			if ( array_filter( $required ) && count( array_filter( $required, $has ) ) !== count( array_filter( $required ) ) ) {
				continue;
			}
			if ( $any && ! array_filter( $any, $has ) ) {
				continue;
			}
			if ( $none && array_filter( $none, $has ) ) {
				continue;
			}
			$search = trim( (string) ( $vars['search'] ?? '' ), '*' );
			if ( '' !== $search && false === stripos( $user->display_name . ' ' . $user->user_login . ' ' . $user->user_email, $search ) ) {
				continue;
			}
			$ids[] = (int) $user_id;
		}

		$number = (int) ( $vars['number'] ?? -1 );
		if ( $number > 0 ) {
			$ids = array_slice( $ids, 0, $number );
		}
		$query->total_users = count( $ids );
		return $ids;
	}
}
