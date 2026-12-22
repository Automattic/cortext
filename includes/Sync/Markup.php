<?php
/**
 * Compares block markup by what it says rather than how it is written.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

use WP_HTML_Tag_Processor;

defined( 'ABSPATH' ) || exit;

final class Markup {

	/**
	 * Whether two pieces of markup hold the same tags, attributes, text and
	 * comments, however they are written: attribute order and quoting,
	 * character references and a void tag's closing slash don't count.
	 *
	 * @param string $a Markup.
	 * @param string $b Markup.
	 */
	public static function equivalent( string $a, string $b ): bool {
		return $a === $b || self::tokens( $a ) === self::tokens( $b );
	}

	/**
	 * Lists the markup's tokens with their decoded values.
	 *
	 * @param string $html Markup.
	 * @return list<array<int,mixed>>
	 */
	private static function tokens( string $html ): array {
		$processor = new WP_HTML_Tag_Processor( $html );
		$tokens    = array();
		while ( $processor->next_token() ) {
			$type = $processor->get_token_type();
			if ( '#tag' !== $type ) {
				$tokens[] = array( $type, $processor->get_modifiable_text() );
				continue;
			}
			$attributes = array();
			foreach ( $processor->get_attribute_names_with_prefix( '' ) ?? array() as $name ) {
				$attributes[ $name ] = $processor->get_attribute( $name );
			}
			ksort( $attributes );
			$tokens[] = array( $processor->get_tag(), $processor->is_tag_closer(), $attributes );
		}
		return $tokens;
	}
}
