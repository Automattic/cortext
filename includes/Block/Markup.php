<?php
/**
 * Builders for parsed-block arrays that importers serialize with
 * `serialize_blocks()`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

final class Markup {

	/**
	 * A parsed-block array. `$open` and `$close` wrap the inner blocks; a
	 * block without inner blocks puts all its HTML in `$open`.
	 *
	 * @param string $name   Block name.
	 * @param array  $attrs  Comment attributes.
	 * @param string $open   HTML before the inner blocks.
	 * @param string $close  HTML after the inner blocks.
	 * @param array  $inner  Inner parsed blocks.
	 */
	public static function block( string $name, array $attrs = array(), string $open = '', string $close = '', array $inner = array() ): array {
		$content = array_merge( array( $open ), array_fill( 0, count( $inner ), null ) );
		if ( '' !== $close ) {
			$content[] = $close;
		}

		return array(
			'blockName'    => $name,
			'attrs'        => $attrs,
			'innerBlocks'  => $inner,
			'innerHTML'    => $open . $close,
			// A block with no markup of its own, like a callout, is only
			// its inner blocks.
			'innerContent' => '' === $open && '' === $close ? array_fill( 0, count( $inner ), null ) : $content,
		);
	}

	/**
	 * Applies the escaping the code block's own save adds on top of HTML
	 * escaping, so shortcodes and lone URLs in the code aren't expanded.
	 *
	 * @param string $html Code text, already HTML-escaped.
	 */
	public static function code( string $html ): string {
		$html = str_replace( '[', '&#91;', $html );
		return (string) preg_replace( '/^(\s*https?:)\/\/([^\s<>"]+\s*)$/m', '$1&#47;&#47;$2', $html );
	}
}
