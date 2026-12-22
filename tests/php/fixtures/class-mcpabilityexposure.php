<?php
/**
 * Stand-in for the MCP Adapter's class that tells which abilities it shares.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace WP\MCP\Abilities;

final class McpAbilityExposure {

	public static function is_public( \WP_Ability $ability ): bool {
		return true === $ability->get_meta_item( 'public' );
	}
}
