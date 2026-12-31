<?php
/**
 * Block markup in the one shape the Markdown round trip compares.
 *
 * Two bodies count as the same when the editor would save them the same:
 * attributes left at their default are dropped, as the editor drops them,
 * line breaks around a block's HTML don't count,
 * and lists and quotes in the old format, with their items or paragraphs
 * as plain HTML, are read as the editor upgrades them, with inner blocks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlToBlocks;
use WP_Block_Type_Registry;

final class Blocks {

	/** Blocks that hold their content as inner blocks since WordPress 6.x. */
	private const UPGRADED = array( 'core/list', 'core/quote' );

	/**
	 * Top-level blocks in their canonical form, reserialized and separated
	 * by a blank line.
	 *
	 * @param string $content Serialized blocks.
	 */
	public static function normalize( string $content ): string {
		return implode( "\n\n", array_map( 'serialize_block', self::parse( $content ) ) );
	}

	/**
	 * Whether two bodies hold the same blocks. An apostrophe or a `>` written
	 * as an entity doesn't count, nor a space before `/>` or the Markdown
	 * style a block was written in.
	 *
	 * @param string $a Serialized blocks.
	 * @param string $b Serialized blocks.
	 */
	public static function same( string $a, string $b ): bool {
		$one = self::comparable( $a );
		// Nothing left of a body with blocks is PCRE giving up on it, so it
		// can't tell.
		return self::comparable( $b ) === $one && ( '' !== $one || '' === trim( $a . $b ) );
	}

	/**
	 * A body as `same()` compares it: without Markdown style, and with
	 * apostrophes as the editor saves them, not as entities.
	 *
	 * @param string $content Serialized blocks.
	 */
	private static function comparable( string $content ): string {
		$content = implode( "\n\n", array_map( 'serialize_block', array_map( array( self::class, 'without_style' ), self::parse( $content ) ) ) );
		$content = Comments::comparable( $content );
		// The editor and HTML filtering write an image's attributes in
		// different orders, and end it in different ways.
		$content = (string) preg_replace_callback(
			'#<img\b((?:\s+[\w-]+="[^"]*")*)\s*/?>#',
			static fn( array $found ): string => ImageBlock::comparable_tag( $found[1] ),
			$content
		);
		// The app's port can change.
		$content = (string) preg_replace_callback(
			Uploads::ADDRESS,
			static fn( array $found ): string => '' === Uploads::upload( $found[0] ) ? $found[0] : 'uploads:' . Uploads::upload( $found[0] ),
			$content
		);
		// HTML filtering writes `<hr />`, or `<hr>`, where the editor writes `<hr/>`.
		$content = (string) preg_replace( array( '#\s+/>#', '#(<hr\b[^>]*[^/>\s])\s*>#' ), array( '/>', '$1/>' ), $content );
		// Text typed in the editor is saved with `>` as it is.
		return str_replace( array( '&#039;', '&#39;', '&apos;', '&gt;' ), array( "'", "'", "'", '>' ), $content );
	}

	/**
	 * A block and its inner blocks without the Markdown style they were
	 * written in, which is form, not content.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array<string,mixed>
	 */
	private static function without_style( array $block ): array {
		unset( $block['attrs'][ SourceStyle::ATTRIBUTE ] );
		if ( 'core/image' === $block['blockName'] ) {
			return ImageBlock::comparable( $block );
		}
		$block['innerBlocks'] = array_map( array( self::class, 'without_style' ), $block['innerBlocks'] );
		return 'core/gallery' === $block['blockName'] ? GalleryBlock::comparable( $block ) : $block;
	}

	/**
	 * Top-level parsed blocks in their canonical form, without the
	 * whitespace between them.
	 *
	 * @param string $content Serialized blocks.
	 * @return array<int,array<string,mixed>>
	 */
	public static function parse( string $content ): array {
		$blocks = array_filter(
			parse_blocks( $content ),
			static fn( array $block ): bool => null !== $block['blockName'] || '' !== trim( $block['innerHTML'] )
		);
		return array_values( array_map( array( self::class, 'canonical' ), $blocks ) );
	}

	/**
	 * A parsed block, and its inner blocks, without default attributes and
	 * in the current format.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array<string,mixed>
	 */
	public static function canonical( array $block ): array {
		$block = self::upgrade( $block );

		$type = null === $block['blockName'] ? null : WP_Block_Type_Registry::get_instance()->get_registered( $block['blockName'] );
		if ( null !== $type ) {
			foreach ( $block['attrs'] as $name => $value ) {
				$schema = $type->attributes[ $name ] ?? array();
				if ( array_key_exists( 'default', $schema ) && $schema['default'] === $value ) {
					unset( $block['attrs'][ $name ] );
				}
			}
		}

		$block['innerBlocks'] = array_map( array( self::class, 'canonical' ), $block['innerBlocks'] );
		if ( 'core/list' === $block['blockName'] && ! empty( $block['attrs']['toDo'] ) ) {
			// The editor makes every item of a to-do list a to-do.
			foreach ( $block['innerBlocks'] as $index => $item ) {
				$block['innerBlocks'][ $index ]['attrs'] += array( 'checked' => false );
			}
		}
		return self::trim( $block );
	}

	/**
	 * A block without the line breaks the editor puts around its HTML and
	 * between its inner blocks, which don't change what it shows.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array<string,mixed>
	 */
	private static function trim( array $block ): array {
		$content = $block['innerContent'];
		$last    = count( $content ) - 1;
		foreach ( $content as $index => $chunk ) {
			if ( ! is_string( $chunk ) ) {
				continue;
			}
			if ( '' === trim( $chunk ) ) {
				$chunk = '';
			}
			if ( 0 === $index ) {
				$chunk = ltrim( $chunk );
			}
			if ( $last === $index ) {
				$chunk = rtrim( $chunk );
			}
			$content[ $index ] = $chunk;
		}
		$block['innerContent'] = $content;
		$block['innerHTML']    = implode( '', array_filter( $content, 'is_string' ) );
		return $block;
	}

	/**
	 * A list or quote in the old format as the editor upgrades it. Any
	 * other block comes back as is.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array<string,mixed>
	 */
	private static function upgrade( array $block ): array {
		if ( ! in_array( $block['blockName'], self::UPGRADED, true ) || array() !== $block['innerBlocks'] ) {
			return $block;
		}

		$upgraded = array_values(
			array_filter(
				parse_blocks( ( new HtmlToBlocks() )->convert( $block['innerHTML'] ) ),
				static fn( array $inner ): bool => null !== $inner['blockName']
			)
		);
		// Only when the upgrade keeps the HTML exactly, so nothing the
		// converter doesn't know, like a mention, is lost on the way.
		if ( 1 !== count( $upgraded ) || $upgraded[0]['blockName'] !== $block['blockName'] || self::html( $upgraded[0] ) !== trim( $block['innerHTML'] ) ) {
			return $block;
		}

		$upgraded[0]['attrs'] = array_merge( $block['attrs'], $upgraded[0]['attrs'] );
		return $upgraded[0];
	}

	/**
	 * A block's saved HTML with its inner blocks' HTML in place.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private static function html( array $block ): string {
		$html  = '';
		$index = 0;
		foreach ( $block['innerContent'] as $chunk ) {
			$html .= is_string( $chunk ) ? $chunk : self::html( $block['innerBlocks'][ $index++ ] );
		}
		return trim( $html );
	}
}
