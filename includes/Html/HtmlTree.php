<?php
/**
 * HTML as a tree of elements and text.
 *
 * Built with core's HTML processor, which parses the way browsers do, so
 * the HTML reads the same as when it opens in a browser.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Html;

defined( 'ABSPATH' ) || exit;

use WP_HTML_Processor;

final class HtmlTree {

	/** Tag of a comment, which has its `text` as an attribute. */
	public const COMMENT = '#comment';

	/**
	 * Parses a whole HTML document.
	 *
	 * @param string $html HTML document.
	 * @return array|null The root node, or null when the processor can't
	 *                    parse the document.
	 */
	public static function parse( string $html ): ?array {
		return self::build( WP_HTML_Processor::create_full_parser( $html ), '#document', 0 );
	}

	/**
	 * Parses an HTML fragment, read as if it were inside `body`.
	 *
	 * @param string $html     HTML fragment.
	 * @param bool   $comments Whether comments are nodes too.
	 * @return array|null The root node, holding the fragment's top-level
	 *                    nodes, or null when the processor can't parse it.
	 */
	public static function parse_fragment( string $html, bool $comments = false ): ?array {
		// The fragment's nodes sit below the `html` and `body` it's read in.
		return self::build( WP_HTML_Processor::create_fragment( $html ), '#fragment', 2, $comments );
	}

	/**
	 * Builds the tree from a processor that hasn't started.
	 *
	 * @param WP_HTML_Processor|null $processor     Processor, or null when
	 *                                              core couldn't create one.
	 * @param string                 $root_tag      Tag of the root node.
	 * @param int                    $context_depth How deep the processor's
	 *                                              first tokens are, less one.
	 * @param bool                   $comments      Whether comments are nodes too.
	 */
	private static function build( ?WP_HTML_Processor $processor, string $root_tag, int $context_depth, bool $comments = false ): ?array {
		if ( null === $processor ) {
			return null;
		}

		$root  = self::element( $root_tag, array() );
		$stack = array( &$root );
		while ( $processor->next_token() ) {
			$type       = $processor->get_token_type();
			$is_comment = $comments && self::COMMENT === $type;
			// Only text and opening tags add nodes. A closing tag's depth is
			// its parent's, so it can't place the next node.
			if ( ! $is_comment && '#text' !== $type && ( '#tag' !== $type || $processor->is_tag_closer() ) ) {
				continue;
			}

			// The depth counts the token itself. What's open below its
			// parent closed before it.
			$depth = $processor->get_current_depth() - $context_depth;
			for ( $open = count( $stack ); $open > $depth; $open-- ) {
				array_pop( $stack );
			}
			$parent = &$stack[ count( $stack ) - 1 ];

			if ( '#text' === $type ) {
				$parent['children'][] = $processor->get_modifiable_text();
			} elseif ( $is_comment ) {
				$parent['children'][] = self::element( self::COMMENT, array( 'text' => $processor->get_modifiable_text() ) );
			} else {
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

	/**
	 * An element as HTML, with everything below it. Attributes without a
	 * value come out empty, like `open=""`.
	 *
	 * @param array $node Element.
	 */
	public static function html( array $node ): string {
		$html = '<' . $node['tag'];
		foreach ( $node['attributes'] as $name => $value ) {
			$html .= ' ' . $name . '="' . htmlspecialchars( $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' ) . '"';
		}
		$html .= '>';
		if ( WP_HTML_Processor::is_void( $node['tag'] ) ) {
			return $html;
		}

		foreach ( $node['children'] as $child ) {
			$html .= is_array( $child ) ? self::html( $child ) : htmlspecialchars( $child, ENT_NOQUOTES | ENT_SUBSTITUTE, 'UTF-8' );
		}
		return $html . '</' . $node['tag'] . '>';
	}

	private static function element( string $tag, array $attributes ): array {
		return array(
			'tag'        => $tag,
			'attributes' => $attributes,
			'children'   => array(),
		);
	}
}
