<?php
/**
 * Image blocks, and images in text, as Markdown images.
 *
 * Markdown has room for an address, alternative text and a title, and
 * other editors read a width after the text. So an image is
 * `![Alt|400x300](address "Caption")`, and whatever else its block has goes
 * right after it in a comment they don't show:
 * `<!-- image {"align":"right"} -->`. A block with something neither can
 * hold has no Markdown form, and is kept in a `block` fence.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;
use Cortext\Html\HtmlTree;

final class ImageBlock {

	/** Attribute an image carries its comment's settings in, on the way to a block. */
	public const SETTINGS = 'data-md-settings';

	/** Attributes an image carries the sizes written after its text in. */
	public const WIDTH  = 'data-md-width';
	public const HEIGHT = 'data-md-height';

	/** Settings that are attributes of the block. */
	private const ATTRIBUTES = array( 'align', 'width', 'height', 'aspectRatio', 'scale', 'className', 'lightbox', 'isDecorative' );

	/** Those that are in its style, with their property. */
	private const STYLES = array(
		'aspectRatio' => 'aspect-ratio',
		'scale'       => 'object-fit',
		'width'       => 'width',
		'height'      => 'height',
	);

	/** Settings of the link around it, by their HTML attribute. */
	private const LINK = array(
		'target' => 'linkTarget',
		'rel'    => 'rel',
		'class'  => 'linkClass',
	);

	/** Link of an image to its own file, wherever that is. */
	public const ITSELF = 'itself';

	private const PIXELS = '/^(\d+)px$/';

	/**
	 * An image as Markdown says it, or null when it can't.
	 *
	 * @param array<string,mixed> $block Parsed `core/image` block.
	 * @return array{image:array<string,string>,href:string,settings:array<string,mixed>}|null
	 */
	public static function describe( array $block ): ?array {
		$attrs  = array_diff_key( $block['attrs'] ?? array(), array( SourceStyle::ATTRIBUTE => true ) );
		$root   = HtmlTree::parse_fragment( $block['innerHTML'] ?? '' );
		$figure = null === $root ? null : HtmlTree::find( $root, static fn( array $node ): bool => 'figure' === $node['tag'] );
		$known  = array_flip( array_merge( self::ATTRIBUTES, array( 'id', 'sizeSlug', 'linkDestination' ) ) );
		if ( null === $figure || array() !== array_diff_key( $attrs, $known ) ) {
			return null;
		}
		$is      = static fn( string $tag ): callable => static fn( array $node ): bool => $tag === $node['tag'];
		$img     = HtmlTree::find( $figure, $is( 'img' ) );
		$link    = HtmlTree::find( $figure, $is( 'a' ) );
		$link    = null !== $link && null !== HtmlTree::find( $link, $is( 'img' ) ) ? $link : null;
		$caption = HtmlTree::find( $figure, $is( 'figcaption' ) );
		if ( null === $img ) {
			return null;
		}

		$src      = HtmlTree::attribute( $img, 'src' );
		$id       = Uploads::of_url( $src );
		$settings = array_intersect_key( $attrs, array_flip( self::ATTRIBUTES ) );
		$sizes    = self::sizes( (string) ( $attrs['width'] ?? '' ), (string) ( $attrs['height'] ?? '' ) );
		if ( '' !== $sizes['width'] ) {
			unset( $settings['width'], $settings['height'] );
		} elseif ( 'auto' === ( $settings['height'] ?? '' ) ) {
			unset( $settings['height'] );
		}
		if ( $id > 0 ) {
			$size = Uploads::size_of( $id, $src );
			if ( null === $size ) {
				return null;
			}
			if ( Uploads::default_size( $id ) !== $size ) {
				$settings['size'] = $size;
			}
		}

		$text = null === $caption ? '' : HtmlTree::text( $caption );
		if ( null !== $caption ) {
			$html = implode( '', array_map( static fn( $node ): string => is_array( $node ) ? HtmlTree::html( $node ) : htmlspecialchars( $node, ENT_NOQUOTES, 'UTF-8' ), $caption['children'] ) );
			if ( array() !== HtmlTree::elements( $caption ) ) {
				$settings['caption'] = $html;
			}
		}
		$title = HtmlTree::attribute( $img, 'title' );
		if ( '' !== $title ) {
			$settings['title'] = $title;
		}

		$href = null === $link ? '' : HtmlTree::attribute( $link, 'href' );
		if ( '' !== $href ) {
			$to = (string) ( $attrs['linkDestination'] ?? '' );
			if ( $id > 0 && self::own_link( $id, 'media' ) === $href ) {
				$href = self::ITSELF;
			} elseif ( $id > 0 && self::own_link( $id, $to ) === $href ) {
				// Its page: that address says nothing outside here.
				$settings['linkDestination'] = $to;
				$href                        = '';
			}
			foreach ( self::LINK as $name => $setting ) {
				if ( '' !== HtmlTree::attribute( $link, $name ) ) {
					$settings[ $setting ] = HtmlTree::attribute( $link, $name );
				}
			}
		}

		return array(
			'image'    => array(
				'src'   => $src,
				'alt'   => HtmlTree::attribute( $img, 'alt' ),
				'title' => $text,
			) + $sizes,
			'href'     => $href,
			'settings' => $settings,
		);
	}

	/**
	 * An image in text as Markdown says it.
	 *
	 * @param array $node Image element.
	 * @return array<string,string>|null Null when it has more than Markdown
	 *                                   can say.
	 */
	public static function describe_inline( array $node ): ?array {
		$style = self::style( HtmlTree::attribute( $node, 'style' ) );
		$sizes = self::sizes( $style['width'] ?? '', $style['height'] ?? '' );
		$class = trim( (string) preg_replace( '/(?:^|\s)wp-image-\d+(?=\s|$)/', ' ', HtmlTree::attribute( $node, 'class' ) ) );
		if ( '' !== $class || array() !== array_diff_key( $style, array_flip( array( 'width', 'height' ) ) ) || ( array() !== $style && '' === $sizes['width'] ) ) {
			return null;
		}
		return array(
			'src'   => HtmlTree::attribute( $node, 'src' ),
			'alt'   => HtmlTree::attribute( $node, 'alt' ),
			'title' => HtmlTree::attribute( $node, 'title' ),
		) + $sizes;
	}

	/**
	 * Sizes in pixels as numbers, or empty when Markdown can't say them.
	 *
	 * @param string $width  Width.
	 * @param string $height Height.
	 * @return array{width:string,height:string}
	 */
	private static function sizes( string $width, string $height ): array {
		$is_auto = in_array( $height, array( '', 'auto' ), true );
		$fits    = preg_match( self::PIXELS, $width ) && ( $is_auto || preg_match( self::PIXELS, $height ) );
		return array(
			'width'  => $fits ? (string) (int) $width : '',
			'height' => $fits && ! $is_auto ? (string) (int) $height : '',
		);
	}

	/**
	 * The comment for a block's settings, or nothing without any.
	 *
	 * @param array<string,mixed> $settings Settings.
	 */
	public static function comment( array $settings ): string {
		return array() === $settings ? '' : '<!-- image ' . serialize_block_attributes( $settings ) . ' -->';
	}

	/**
	 * The settings in a comment, or null when it isn't one of an image's.
	 *
	 * @param string $comment HTML comment.
	 * @return array<string,mixed>|null
	 */
	public static function settings_in( string $comment ): ?array {
		return preg_match( '/^\s*<!--\s*image\s+(\{.*\})\s*-->\s*$/s', $comment, $match ) ? self::known( $match[1] ) : null;
	}

	/**
	 * Settings an image can have, or null when there's anything else: the
	 * file is typed by hand, and its HTML can come from anywhere.
	 *
	 * @param string $json Settings.
	 * @return array<string,mixed>|null
	 */
	private static function known( string $json ): ?array {
		$found = json_decode( $json, true );
		$known = array_merge( self::ATTRIBUTES, array_values( self::LINK ), array( 'size', 'caption', 'title', 'linkDestination' ) );
		if ( ! is_array( $found ) || array() !== array_diff_key( $found, array_flip( $known ) ) ) {
			return null;
		}
		foreach ( $found as $name => $value ) {
			if ( 'lightbox' === $name ? ! is_array( $value ) : ( 'isDecorative' === $name ? true !== $value : ! is_string( $value ) ) ) {
				return null;
			}
			if ( isset( self::STYLES[ $name ] ) && str_contains( $value, ';' ) ) {
				return null;
			}
		}
		return $found;
	}

	/**
	 * The block for an image of a Markdown file, as the editor saves it.
	 *
	 * @param array  $node Image element, with what the file says of it.
	 * @param string $href Link around it, if any.
	 */
	public static function build( array $node, string $href ): array {
		$settings = self::known( Images::unpack( HtmlTree::attribute( $node, self::SETTINGS ) ) ) ?? array();
		$src      = Links::original( HtmlTree::attribute( $node, 'src' ) );
		$id       = Uploads::of_url( $src );
		$size     = 0 === $id ? '' : (string) ( $settings['size'] ?? '' );
		if ( $id > 0 && ( '' === $size || ( 'full' !== $size && Uploads::url( $id, $size ) === Uploads::url( $id ) ) ) ) {
			// One this image has.
			$size = Uploads::default_size( $id );
		}
		foreach ( array(
			'width'  => self::WIDTH,
			'height' => self::HEIGHT,
		) as $name => $from ) {
			if ( ctype_digit( HtmlTree::attribute( $node, $from ) ) ) {
				$settings[ $name ] = HtmlTree::attribute( $node, $from ) . 'px';
			}
		}
		$is_resized = isset( $settings['width'] ) || isset( $settings['height'] );
		if ( $is_resized ) {
			$settings += array( 'height' => 'auto' );
		}

		$own  = $id > 0 ? self::own_link( $id, (string) ( $settings['linkDestination'] ?? '' ) ) : '';
		$to   = '' !== $own ? $settings['linkDestination'] : ( '' === esc_url( $href ) ? 'none' : 'custom' );
		$href = '' !== $own ? $own : $href;
		if ( $id > 0 && 'custom' === $to && Uploads::of_url( Links::original( $href ) ) === $id ) {
			$to   = 'media';
			$href = self::own_link( $id, $to );
		}

		$attrs = $id > 0 ? array( 'id' => $id ) : array();
		foreach ( self::ATTRIBUTES as $name ) {
			if ( isset( $settings[ $name ] ) ) {
				$attrs[ $name ] = $settings[ $name ];
			}
		}
		if ( $id > 0 ) {
			$attrs['sizeSlug'] = $size;
		}
		if ( $id > 0 || 'none' !== $to ) {
			$attrs['linkDestination'] = $to;
		}

		$class = array_filter(
			array(
				'wp-block-image',
				isset( $settings['align'] ) ? 'align' . $settings['align'] : '',
				'' === $size ? '' : 'size-' . $size,
				$is_resized ? 'is-resized' : '',
				(string) ( $settings['className'] ?? '' ),
			)
		);
		$style = array();
		foreach ( self::STYLES as $name => $property ) {
			if ( isset( $settings[ $name ] ) ) {
				$style[] = $property . ':' . $settings[ $name ];
			}
		}
		$title = (string) ( $settings['title'] ?? '' );
		$url   = esc_url( $id > 0 ? Uploads::url( $id, $size ) : HtmlTree::attribute( $node, 'src' ) );
		$img   = '<img' . ( '' === $url ? '' : ' src="' . $url . '"' ) . ' alt="' . esc_attr( HtmlTree::attribute( $node, 'alt' ) ) . '"'
			. ( $id > 0 ? ' class="wp-image-' . $id . '"' : '' )
			. ( array() === $style ? '' : ' style="' . esc_attr( implode( ';', $style ) ) . '"' )
			. ( '' === $title ? '' : ' title="' . esc_attr( $title ) . '"' )
			. ( empty( $settings['isDecorative'] ) ? '' : ' role="none"' ) . '/>';
		if ( 'none' !== $to ) {
			$open = '<a href="' . esc_url( $href ) . '"';
			foreach ( array( 'class', 'target', 'rel' ) as $name ) {
				$value = (string) ( $settings[ self::LINK[ $name ] ] ?? '' );
				$open .= '' === $value ? '' : ' ' . $name . '="' . esc_attr( $value ) . '"';
			}
			$img = $open . '>' . $img . '</a>';
		}

		$text = HtmlTree::attribute( $node, 'title' );
		$rich = self::caption( $settings );
		$tree = '' === $rich ? null : HtmlTree::parse_fragment( $rich );
		// Someone who edits the title in the file means that one.
		$caption = null !== $tree && self::flat( HtmlTree::text( $tree ) ) === self::flat( $text ) ? $rich : htmlspecialchars( $text, ENT_NOQUOTES | ENT_SUBSTITUTE, 'UTF-8' );
		$caption = '' === $caption ? '' : '<figcaption class="wp-element-caption">' . $caption . '</figcaption>';
		return Markup::block( 'core/image', $attrs, '<figure class="' . esc_attr( implode( ' ', $class ) ) . '">' . $img . $caption . '</figure>' );
	}

	/**
	 * The tag for an image in text, as the editor saves it.
	 *
	 * @param array $node Image element, with what the file says of it.
	 */
	public static function build_inline( array $node ): string {
		$id    = Uploads::of_url( Links::original( HtmlTree::attribute( $node, 'src' ) ) );
		$style = '';
		foreach ( array(
			'width'  => self::WIDTH,
			'height' => self::HEIGHT,
		) as $name => $from ) {
			$style .= '' === HtmlTree::attribute( $node, $from ) ? '' : ' ' . $name . ': ' . (int) HtmlTree::attribute( $node, $from ) . 'px;';
		}
		$title = HtmlTree::attribute( $node, 'title' );
		$url   = esc_url( $id > 0 ? Uploads::url( $id, Uploads::default_size( $id ) ) : HtmlTree::attribute( $node, 'src' ) );
		return '<img' . ( $id > 0 ? ' class="wp-image-' . $id . '"' : '' ) . ( '' === $style ? '' : ' style="' . trim( $style ) . '"' ) . ( '' === $url ? '' : ' src="' . $url . '"' ) . ' alt="' . esc_attr( HtmlTree::attribute( $node, 'alt' ) ) . '"' . ( '' === $title ? '' : ' title="' . esc_attr( $title ) . '"' ) . '>';
	}

	/**
	 * The formatted caption in some settings. A comment in it could be read
	 * as a block, so it has none.
	 *
	 * @param array<string,mixed> $settings Settings of an image or a gallery.
	 */
	public static function caption( array $settings ): string {
		return (string) preg_replace( '/' . Comments::OPEN . '(?:-->|\z)/', '', wp_kses_post( (string) ( $settings['caption'] ?? '' ) ) );
	}

	/**
	 * Text with its spaces as HTML shows them.
	 *
	 * @param string $text Text.
	 */
	public static function flat( string $text ): string {
		return trim( (string) preg_replace( '/\s+/u', ' ', $text ) );
	}

	/**
	 * Where an image that links to itself does: its file or its page.
	 *
	 * @param int    $id Attachment ID.
	 * @param string $to `linkDestination`.
	 */
	private static function own_link( int $id, string $to ): string {
		if ( 'media' === $to ) {
			return (string) wp_get_attachment_url( $id );
		}
		return 'attachment' === $to ? (string) get_attachment_link( $id ) : '';
	}

	/**
	 * A style attribute's properties.
	 *
	 * @param string $style Style.
	 * @return array<string,string>
	 */
	private static function style( string $style ): array {
		$properties = array();
		foreach ( explode( ';', $style ) as $declaration ) {
			$parts = explode( ':', $declaration, 2 );
			if ( isset( $parts[1] ) ) {
				$properties[ trim( $parts[0] ) ] = trim( $parts[1] );
			}
		}
		return $properties;
	}

	/**
	 * An image block without what follows from its address, like its ID and
	 * size, for `Blocks::same()`: what's left is what two of them can differ
	 * in.
	 *
	 * @param array<string,mixed> $block Parsed `core/image` block.
	 * @return array<string,mixed>
	 */
	public static function comparable( array $block ): array {
		$html      = (string) $block['innerHTML'];
		$is_upload = preg_match( '/<img\b[^>]*\bsrc="([^"]*)"/', $html, $src ) && '' !== Uploads::upload( $src[1] );
		$attrs     = array_diff_key( $block['attrs'], array( 'sizeSlug' => true ) + ( $is_upload ? array( 'id' => true ) : array() ) );
		if ( in_array( $attrs['linkDestination'] ?? '', array( 'none', 'custom' ), true ) ) {
			unset( $attrs['linkDestination'] );
		}
		if ( 'auto' === ( $attrs['height'] ?? '' ) ) {
			unset( $attrs['height'] );
		}
		ksort( $attrs );
		$html = (string) preg_replace_callback(
			'/<figure class="([^"]*)"/',
			static function ( array $found ): string {
				$classes = array_filter( preg_split( '/\s+/', $found[1] ), static fn( string $name ): bool => ! preg_match( '/^size-/', $name ) );
				sort( $classes );
				return '<figure class="' . implode( ' ', $classes ) . '"';
			},
			$html
		);
		$html = (string) preg_replace_callback(
			'/<a\b([^>]*)>/',
			static function ( array $found ): string {
				preg_match_all( '#[\w-]+="[^"]*"#', $found[1], $attributes );
				sort( $attributes[0] );
				return '<a ' . implode( ' ', $attributes[0] ) . '>';
			},
			$html
		);
		return array(
			'attrs'        => $attrs,
			'innerHTML'    => $html,
			'innerContent' => array( $html ),
		) + $block;
	}

	/**
	 * An image's tag as `Blocks::same()` compares it: its attributes in one
	 * order, its address in uploads without the site's, and its class and
	 * style without what follows from the rest.
	 *
	 * @param string $attributes The tag's attributes.
	 */
	public static function comparable_tag( string $attributes ): string {
		preg_match_all( '#([\w-]+)="([^"]*)"#', $attributes, $found );
		$values = array_combine( $found[1], $found[2] );
		$upload = Uploads::upload( html_entity_decode( $values['src'] ?? '', ENT_QUOTES | ENT_HTML5 ) );
		if ( '' !== $upload ) {
			$values['src'] = 'uploads:' . $upload;
		}
		if ( isset( $values['class'] ) && '' !== $upload ) {
			$values['class'] = trim( (string) preg_replace( '/(?:^|\s)wp-image-\d+(?=\s|$)/', ' ', $values['class'] ) );
		}
		if ( isset( $values['style'] ) ) {
			$style = self::style( $values['style'] );
			if ( 'auto' === ( $style['height'] ?? '' ) ) {
				unset( $style['height'] );
			}
			ksort( $style );
			$values['style'] = implode( ';', array_map( static fn( string $name, string $value ): string => $name . ':' . $value, array_keys( $style ), $style ) );
		}
		$values = array_filter( $values, static fn( string $value, string $name ): bool => '' !== $value || ! in_array( $name, array( 'class', 'style' ), true ), ARRAY_FILTER_USE_BOTH );
		ksort( $values );
		return '<img ' . implode( ' ', array_map( static fn( string $name, string $value ): string => $name . '="' . $value . '"', array_keys( $values ), $values ) ) . '>';
	}
}
