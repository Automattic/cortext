<?php
/**
 * A page of a Notion HTML export, as a tree of elements and text.
 *
 * Built with core's HTML processor, which parses the way browsers do, so
 * the export reads the same as when Notion's own HTML opens in a browser.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use WP_HTML_Processor;

final class HtmlTree {

	/**
	 * Parses a whole HTML document.
	 *
	 * @param string $html HTML document.
	 * @return array|null The root node, or null when the processor can't
	 *                    parse the document.
	 */
	public static function parse( string $html ): ?array {
		$processor = WP_HTML_Processor::create_full_parser( $html );
		if ( null === $processor ) {
			return null;
		}

		$root  = self::element( '#document', array() );
		$stack = array( &$root );
		while ( $processor->next_token() ) {
			$depth = $processor->get_current_depth();
			// What's open below this token's parent closed before it.
			for ( $open = count( $stack ); $open > $depth; $open-- ) {
				array_pop( $stack );
			}
			$parent = &$stack[ count( $stack ) - 1 ];

			$type = $processor->get_token_type();
			if ( '#text' === $type ) {
				$parent['children'][] = $processor->get_modifiable_text();
			} elseif ( '#tag' === $type && ! $processor->is_tag_closer() ) {
				$attributes = array();
				foreach ( (array) $processor->get_attribute_names_with_prefix( '' ) as $name ) {
					$value               = $processor->get_attribute( $name );
					$attributes[ $name ] = true === $value ? '' : (string) $value;
				}
				$tag                  = strtolower( (string) $processor->get_tag() );
				$parent['children'][] = self::element( $tag, $attributes );
				if ( $processor->expects_closer() ) {
					$stack[] = &$parent['children'][ count( $parent['children'] ) - 1 ];
				}
			}
			unset( $parent );
		}

		return null === $processor->get_last_error() ? $root : null;
	}

	/**
	 * First element below `$node`, depth first, that `$accepts` accepts.
	 *
	 * @param array    $node    Element.
	 * @param callable $accepts Given an element, whether it's the one.
	 */
	public static function find( array $node, callable $accepts ): ?array {
		foreach ( $node['children'] as $child ) {
			if ( ! is_array( $child ) ) {
				continue;
			}
			if ( $accepts( $child ) ) {
				return $child;
			}
			$found = self::find( $child, $accepts );
			if ( null !== $found ) {
				return $found;
			}
		}
		return null;
	}

	/**
	 * Elements directly below `$node`.
	 *
	 * @param array $node Element.
	 * @return array[]
	 */
	public static function elements( array $node ): array {
		return array_values( array_filter( $node['children'], 'is_array' ) );
	}

	/**
	 * Whether an element has a class.
	 *
	 * @param array  $node       Element.
	 * @param string $class_name Class.
	 */
	public static function has_class( array $node, string $class_name ): bool {
		return in_array( $class_name, preg_split( '/\s+/', $node['attributes']['class'] ?? '' ), true );
	}

	/**
	 * An attribute's value, empty when the element doesn't have it.
	 *
	 * @param array  $node Element.
	 * @param string $name Attribute name.
	 */
	public static function attribute( array $node, string $name ): string {
		return (string) ( $node['attributes'][ $name ] ?? '' );
	}

	/**
	 * The text in an element and everything below it.
	 *
	 * @param array $node Element.
	 */
	public static function text( array $node ): string {
		$text = '';
		foreach ( $node['children'] as $child ) {
			$text .= is_array( $child ) ? self::text( $child ) : $child;
		}
		return $text;
	}

	private static function element( string $tag, array $attributes ): array {
		return array(
			'tag'        => $tag,
			'attributes' => $attributes,
			'children'   => array(),
		);
	}
}
