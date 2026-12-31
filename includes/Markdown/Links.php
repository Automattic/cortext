<?php
/**
 * Keeps the relative addresses of a Markdown file as they are.
 *
 * WordPress reads `plan.md` as a site and makes it `http://plan.md`. So on
 * their way through its filters they're whole addresses, of a site that
 * can't exist.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

final class Links {

	/** What a relative address goes after while blocks are made. */
	private const RELATIVE = 'https://cortext.invalid/relative/';

	/**
	 * HTML whose relative addresses WordPress leaves alone.
	 *
	 * @param string $html HTML.
	 */
	public static function keep_relative( string $html ): string {
		$processor = new \WP_HTML_Tag_Processor( $html );
		while ( $processor->next_tag() ) {
			$name = 'A' === $processor->get_tag() ? 'href' : 'src';
			$url  = $processor->get_attribute( $name );
			if ( is_string( $url ) && self::is_relative( $url ) ) {
				$processor->set_attribute( $name, self::RELATIVE . rawurlencode( 'src' === $name ? self::stored( $url ) : $url ) );
			}
		}
		return $processor->get_updated_html();
	}

	/**
	 * The address of an image as its block has it. WordPress takes what's
	 * before a colon for a protocol, and drops it.
	 *
	 * @param string $url Address in the file.
	 */
	public static function stored( string $url ): string {
		return self::is_relative( $url ) ? str_replace( ':', '%3A', $url ) : $url;
	}

	/**
	 * An address as the file has it, from what `keep_relative()` made of it.
	 *
	 * @param string $url Address.
	 */
	public static function original( string $url ): string {
		return str_starts_with( $url, self::RELATIVE ) ? rawurldecode( substr( $url, strlen( self::RELATIVE ) ) ) : $url;
	}

	/**
	 * Block markup with relative addresses as they were. One that isn't
	 * relative was typed whole in the file, and stays as it is.
	 *
	 * @param string $markup Serialized blocks.
	 */
	public static function restore_relative( string $markup ): string {
		return (string) preg_replace_callback(
			'#="' . preg_quote( self::RELATIVE, '#' ) . '([^"]*)"#',
			static function ( array $found ): string {
				$url = rawurldecode( $found[1] );
				return self::is_relative( $url ) ? '="' . esc_attr( $url ) . '"' : $found[0];
			},
			$markup
		);
	}

	/**
	 * Whether an address is relative: no scheme, not from the root, not
	 * only a fragment or query. Browsers skip line breaks and tabs in an
	 * address, and what's blank before it.
	 *
	 * @param string $href Address.
	 */
	public static function is_relative( string $href ): bool {
		$href = (string) preg_replace( '/^[\x00-\x20]+|[\t\n\r]+/', '', $href );
		return '' !== $href && ! preg_match( '#^(?:[a-z][a-z0-9+.-]*:|/|\\\\|\#|\?)#i', $href );
	}
}
