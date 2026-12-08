<?php
/**
 * Test default for workspace membership.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Membership;

/**
 * Most tests use roles to stand for "can use Cortext" or not, like a site
 * right after the upgrade that made everyone who could publish posts a
 * member. The bootstrap adds this filter for every test; tests about
 * membership itself remove it with `MembersByRole::stop()`.
 */
final class MembersByRole {

	/**
	 * Makes people who can publish posts members.
	 *
	 * @param array<string,bool> $allcaps Capabilities the user has.
	 * @return array<string,bool>
	 */
	public static function grant( array $allcaps ): array {
		if ( ! empty( $allcaps[ Membership::ROLE_CAPABILITY ] ) ) {
			$allcaps[ Membership::CAPABILITY ] = true;
		}
		return $allcaps;
	}

	public static function start(): void {
		add_filter( 'user_has_cap', array( self::class, 'grant' ), 5 );
	}

	public static function stop(): void {
		remove_filter( 'user_has_cap', array( self::class, 'grant' ), 5 );
	}
}
