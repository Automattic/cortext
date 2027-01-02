<?php
/**
 * Galleries as Markdown images.
 *
 * A gallery is its images in one paragraph, a line each, with one comment
 * after the last that says so and holds its settings:
 * `<!-- gallery {"columns":2} -->`. Without it they're just images. One
 * with something else is kept in a `block` fence.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;
use Cortext\Html\HtmlTree;

final class GalleryBlock {

	/** Attribute a paragraph that's a gallery carries its settings in. */
	public const SETTINGS = 'data-md-gallery';

	private const ATTRIBUTES = array( 'align', 'className', 'columns', 'imageCrop', 'linkTo', 'linkTarget', 'sizeSlug', 'randomOrder', 'fixedHeight', 'aspectRatio', 'allowResize' );

	/**
	 * A gallery's settings, or null when Markdown can't say all it has.
	 *
	 * @param array<string,mixed> $block Parsed `core/gallery` block.
	 * @return array<string,mixed>|null
	 */
	public static function settings( array $block ): ?array {
		$settings = array_diff_key( $block['attrs'], array( SourceStyle::ATTRIBUTE => true ) );
		$root     = HtmlTree::parse_fragment( $block['innerHTML'] );
		$parts    = null === $root ? array() : HtmlTree::elements( $root );
		$inside   = 1 === count( $parts ) && 'figure' === $parts[0]['tag'] ? HtmlTree::elements( $parts[0] ) : null;
		$caption  = $inside[0] ?? null;
		if (
			null === $inside || array() === $block['innerBlocks'] || count( $inside ) > 1 || ( null !== $caption && 'figcaption' !== $caption['tag'] )
			|| array( 'class' ) !== array_keys( $parts[0]['attributes'] )
			|| array() !== array_diff_key( $settings, array_flip( self::ATTRIBUTES ) )
			|| array() !== array_filter( $block['innerBlocks'], static fn( array $inner ): bool => 'core/image' !== $inner['blockName'] )
		) {
			return null;
		}
		if ( 'none' === ( $settings['linkTo'] ?? '' ) ) {
			unset( $settings['linkTo'] );
		}
		if ( null !== $caption ) {
			$settings['caption'] = implode( '', array_map( static fn( $node ): string => is_array( $node ) ? HtmlTree::html( $node ) : htmlspecialchars( $node, ENT_NOQUOTES, 'UTF-8' ), $caption['children'] ) );
		}
		ksort( $settings );
		return $settings;
	}

	/**
	 * The comment that says some images are a gallery.
	 *
	 * @param array<string,mixed> $settings Settings.
	 */
	public static function comment( array $settings ): string {
		return '<!-- gallery ' . ( array() === $settings ? '' : serialize_block_attributes( $settings ) . ' ' ) . '-->';
	}

	/**
	 * The settings in a comment, or null when it isn't a gallery's.
	 *
	 * @param string $comment HTML comment.
	 * @return array<string,mixed>|null
	 */
	public static function settings_in( string $comment ): ?array {
		return preg_match( '/^<!--\s*gallery\s*(\{.*\})?\s*-->$/s', $comment, $match ) ? self::known( $match[1] ?? '{}' ) : null;
	}

	/**
	 * Settings a gallery can have, or null when there's anything else.
	 *
	 * @param string $json Settings.
	 * @return array<string,mixed>|null
	 */
	private static function known( string $json ): ?array {
		$found = json_decode( $json, true );
		if ( ! is_array( $found ) || array() !== array_diff_key( $found, array_flip( array( ...self::ATTRIBUTES, 'caption' ) ) ) ) {
			return null;
		}
		foreach ( $found as $name => $value ) {
			$is_right = match ( $name ) {
				'columns' => is_int( $value ) && $value >= 1 && $value <= 8,
				'imageCrop', 'randomOrder', 'fixedHeight', 'allowResize' => is_bool( $value ),
				default   => is_string( $value ),
			};
			if ( ! $is_right ) {
				return null;
			}
		}
		return $found;
	}

	/**
	 * The block for the images of a paragraph, as the editor saves it.
	 *
	 * @param array[] $images   Image blocks.
	 * @param string  $settings Settings, as the paragraph carries them.
	 */
	public static function build( array $images, string $settings ): array {
		$settings = self::known( Images::unpack( $settings ) ) ?? array();
		$caption  = ImageBlock::caption( $settings );
		$attrs    = array_diff_key( $settings, array( 'caption' => true ) ) + array( 'linkTo' => 'none' );
		$class    = array_filter(
			array(
				'wp-block-gallery',
				isset( $settings['align'] ) ? 'align' . $settings['align'] : '',
				'has-nested-images',
				'columns-' . ( $settings['columns'] ?? 'default' ),
				false === ( $settings['imageCrop'] ?? true ) ? '' : 'is-cropped',
				(string) ( $settings['className'] ?? '' ),
			)
		);
		foreach ( $images as $index => $image ) {
			// A line each is how a gallery is written.
			if ( "\n" === ( $image['attrs'][ SourceStyle::ATTRIBUTE ]['gap'] ?? '' ) ) {
				unset( $images[ $index ]['attrs'][ SourceStyle::ATTRIBUTE ]['gap'] );
				$images[ $index ]['attrs'] = array_filter( $images[ $index ]['attrs'], static fn( $value ): bool => array() !== $value );
			}
		}
		$after = '' === $caption ? '' : '<figcaption class="blocks-gallery-caption wp-element-caption">' . $caption . '</figcaption>';
		return Markup::block( 'core/gallery', $attrs, '<figure class="' . esc_attr( implode( ' ', $class ) ) . '">', $after . '</figure>', $images );
	}

	/**
	 * A gallery for `Blocks::same()`: its settings and its images.
	 *
	 * @param array<string,mixed> $block Parsed `core/gallery` block, with
	 *                                   its images ready to compare.
	 * @return array<string,mixed>
	 */
	public static function comparable( array $block ): array {
		$settings = self::settings( $block );
		return null === $settings ? $block : array(
			'attrs'        => $settings,
			'innerHTML'    => '',
			'innerContent' => array_fill( 0, count( $block['innerBlocks'] ), null ),
		) + $block;
	}
}
