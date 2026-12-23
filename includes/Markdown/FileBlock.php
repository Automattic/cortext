<?php
/**
 * Audio, video and file blocks as Markdown.
 *
 * Audio, video and PDFs with a preview are written like images, which is
 * how Obsidian plays and shows them: `![fado.mp3](fado.mp3 "Caption")`,
 * and `![plan.pdf](plan.pdf#height=320)` for a preview that isn't the usual
 * height. Any other file is a link on its own: `[maps.zip](maps.zip)`.
 * Whatever else the block has goes right after it in a comment, as for
 * images: `<!-- audio {"loop":true} -->`. A block with something none of
 * that can hold is kept in a `block` fence.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;
use Cortext\Html\HtmlTree;
use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Block\ListItem;
use League\CommonMark\Extension\CommonMark\Node\Inline\HtmlInline;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Node\Block\Paragraph;
use League\CommonMark\Node\Inline\Newline;
use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Node\Node;
use League\CommonMark\Node\StringContainerHelper;

final class FileBlock {

	/** Blocks this is about, by kind. */
	public const BLOCKS = array(
		'audio' => 'core/audio',
		'video' => 'core/video',
		'file'  => 'core/file',
	);

	/**
	 * Attribute an element that becomes one of these blocks has, with its
	 * kind. An image has it when it's too large to copy.
	 */
	public const KIND = 'data-md-file';

	/** Comment after a link alone in its paragraph that's no file block. */
	public const ONLY_LINK = '<!-- link -->';

	/** Settings that are on or off, by their HTML attribute. */
	private const SWITCHES = array(
		'autoplay'    => 'autoplay',
		'loop'        => 'loop',
		'muted'       => 'muted',
		'playsinline' => 'playsInline',
	);

	/** Settings each kind of block can have. */
	private const SETTINGS = array(
		'audio' => array( 'align', 'className', 'autoplay', 'loop', 'preload', 'caption' ),
		'video' => array( 'align', 'className', 'autoplay', 'loop', 'preload', 'caption', 'muted', 'playsInline', 'controls', 'poster' ),
		'file'  => array( 'align', 'className', 'button', 'target', 'link', 'name' ),
	);

	/** Height of a PDF's preview when the block doesn't say. */
	private const HEIGHT = 600;

	/**
	 * Finds the files among a document's images and links.
	 *
	 * @param Links|null                                           $links Links between the folder's files.
	 * @param callable(string,string):?array{path:string,size:int} $large Finds a file too large
	 *                                                                    to copy.
	 */
	public function __construct( private ?Links $links, private $large ) {}

	/**
	 * Marks the files that are blocks: the ones embedded on their own in a
	 * paragraph, next to other embeds or images at most, and a link that's
	 * all of its paragraph. One embedded in the middle of text is a link
	 * there, since text can't hold a player. One too large to copy counts
	 * too, images as well, but in text it stays as typed.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public function __invoke( DocumentParsedEvent $event ): void {
		$embeds     = array();
		$paragraphs = array();
		foreach ( $event->getDocument()->iterator() as $node ) {
			if ( $node instanceof Image && '' !== self::kind( $node->getUrl() ) ) {
				$embeds[] = $node;
			} elseif ( $node instanceof Paragraph && ! self::is_in_list( $node ) ) {
				$paragraphs[] = $node;
			}
		}
		foreach ( $embeds as $image ) {
			$kind     = self::kind( $image->getUrl() );
			$is_large = null !== ( $this->large )( $image->getUrl(), '' );
			if ( 'image' === $kind && ! $is_large ) {
				continue;
			}
			if ( $image->parent() instanceof Paragraph && ! self::is_in_list( $image ) && self::is_only_embeds( $image->parent() ) && ( $is_large || $this->is_there( $image->getUrl() ) ) ) {
				$image->data->set( 'attributes/' . self::KIND, $kind );
				continue;
			}
			$typed = Images::unpack( (string) $image->data->get( 'attributes/' . Images::TYPED, '' ) );
			if ( $is_large && str_starts_with( $typed, '![[' ) ) {
				$image->replaceWith( Embeds::as_text( $typed ) );
				continue;
			}
			if ( 'image' === $kind ) {
				continue;
			}
			$text = StringContainerHelper::getChildText( $image );
			$link = new Link( $image->getUrl(), '' === $text ? rawurldecode( basename( (string) strtok( $image->getUrl(), '#?' ) ) ) : $text );
			$link->data->set( 'attributes/' . Images::TYPED, $image->data->get( 'attributes/' . Images::TYPED, '' ) );
			$image->replaceWith( $link );
		}
		foreach ( $paragraphs as $paragraph ) {
			$this->mark_link( $paragraph );
		}
	}

	/**
	 * Marks the link a paragraph consists of, when it's to a file.
	 *
	 * @param Paragraph $paragraph Paragraph.
	 */
	private function mark_link( Paragraph $paragraph ): void {
		$link    = $paragraph->firstChild();
		$comment = $link?->next();
		if ( ! $link instanceof Link || null !== $comment?->next() || str_starts_with( (string) $link->data->get( 'attributes/' . Images::TYPED, '' ), '!' ) ) {
			return;
		}
		$is_comment = $comment instanceof HtmlInline;
		if ( $is_comment && self::ONLY_LINK === $comment->getLiteral() ) {
			$comment->detach();
			return;
		}
		$settings = $is_comment ? self::settings_in( $comment->getLiteral(), 'file' ) : null;
		if ( ( null !== $comment && null === $settings ) || in_array( self::kind( $link->getUrl() ), array( '', 'image' ), true ) || ! $link->firstChild() instanceof Text || $link->firstChild() !== $link->lastChild() || ! $this->is_there( $link->getUrl() ) ) {
			return;
		}
		$link->data->set( 'attributes/' . self::KIND, 'file' );
		if ( null !== $settings ) {
			self::give_settings( $link, $settings );
			$comment->detach();
		}
	}

	/**
	 * What a file is, from its address in a Markdown file. Only files of the
	 * folder count: other apps show nothing for an address on the web.
	 *
	 * @param string $url Address.
	 */
	private static function kind( string $url ): string {
		return Links::is_relative( $url ) ? FolderFiles::kind( rawurldecode( (string) strtok( $url, '#?' ) ) ) : '';
	}

	private function is_there( string $url ): bool {
		return null !== $this->links && $this->links->attachment( $url ) > 0;
	}

	private static function is_in_list( Node $node ): bool {
		for ( $parent = $node->parent(); null !== $parent; $parent = $parent->parent() ) {
			if ( $parent instanceof ListItem ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether a paragraph has images, embedded files, comments and nothing
	 * else.
	 *
	 * @param Paragraph $paragraph Paragraph.
	 */
	private static function is_only_embeds( Paragraph $paragraph ): bool {
		foreach ( $paragraph->children() as $node ) {
			$is_blank = $node instanceof Newline || ( $node instanceof Text && '' === trim( $node->getLiteral() ) );
			if ( ! $is_blank && ! Comments::is_comment( $node ) && null === Images::image_in( $node ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Gives an element the settings in its comment.
	 *
	 * @param Node                $node     Image or link.
	 * @param array<string,mixed> $settings Settings.
	 */
	public static function give_settings( Node $node, array $settings ): void {
		$node->data->set( 'attributes/' . ImageBlock::SETTINGS, Images::pack( (string) wp_json_encode( $settings, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) ) );
	}

	/**
	 * The comment for a block's settings, or nothing without any.
	 *
	 * @param string              $kind     Kind of block.
	 * @param array<string,mixed> $settings Settings.
	 */
	public static function comment( string $kind, array $settings ): string {
		return array() === $settings ? '' : '<!-- ' . $kind . ' ' . serialize_block_attributes( $settings ) . ' -->';
	}

	/**
	 * The settings in a comment, or null when it isn't one for a kind.
	 *
	 * @param string $comment HTML comment.
	 * @param string $kind    Kind of block.
	 * @return array<string,mixed>|null
	 */
	public static function settings_in( string $comment, string $kind ): ?array {
		$found = preg_match( '/^\s*<!--\s*' . $kind . '\s+(\{.*\})\s*-->\s*$/s', $comment, $match ) ? json_decode( $match[1], true ) : null;
		if ( ! is_array( $found ) || array() !== array_diff_key( $found, array_flip( self::SETTINGS[ $kind ] ) ) ) {
			return null;
		}
		foreach ( $found as $name => $value ) {
			$is_right = match ( $name ) {
				'autoplay', 'loop', 'muted', 'playsInline' => true === $value,
				'controls' => false === $value,
				'button'   => false === $value || is_string( $value ),
				default    => is_string( $value ),
			};
			if ( ! $is_right ) {
				return null;
			}
		}
		return $found;
	}

	/**
	 * A block as Markdown says it, or null when it can't. The file is
	 * `address` in uploads, `label` is its name in the block, or empty when
	 * the block has none, and `height` the preview's, 0 without one.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array{kind:string,id:int,address:string,label:string,caption:string,height:int,settings:array<string,mixed>}|null
	 */
	public static function describe( array $block ): ?array {
		$kind  = (string) array_search( $block['blockName'], self::BLOCKS, true );
		$attrs = array_diff_key( $block['attrs'] ?? array(), array( SourceStyle::ATTRIBUTE => true ) );
		$root  = HtmlTree::parse_fragment( $block['innerHTML'] ?? '' );
		$outer = null === $root ? array() : HtmlTree::elements( $root );
		$outer = 1 === count( $outer ) ? $outer[0] : null;
		$known = array(
			'audio' => array( 'id', 'align', 'className' ),
			'video' => array( 'id', 'align', 'className', 'width', 'height' ),
			'file'  => array( 'id', 'align', 'className', 'href', 'displayPreview', 'previewHeight', 'showDownloadButton' ),
		)[ $kind ] ?? null;
		if ( null === $known || null === $outer || ! self::has_only( $outer, array( 'class' ) ) || array() !== array_diff_key( $attrs, array_flip( $known ) ) ) {
			return null;
		}
		$found = 'file' === $kind ? self::describe_file( $attrs, $outer ) : self::describe_player( $kind, $attrs, $outer );
		if ( null === $found ) {
			return null;
		}
		$settings = array_intersect_key( $attrs, array_flip( array( 'align', 'className' ) ) ) + $found['settings'];
		ksort( $settings );
		return array(
			'kind'     => $kind,
			'id'       => FolderFiles::of_url( $found['address'] ),
			'settings' => $settings,
		) + $found + array(
			'label'   => '',
			'caption' => '',
			'height'  => 0,
		);
	}

	/**
	 * What an audio or video block has.
	 *
	 * @param string              $kind   Kind of block.
	 * @param array<string,mixed> $attrs  Block attributes.
	 * @param array               $figure Its element.
	 * @return array{address:string,caption:string,settings:array<string,mixed>}|null
	 */
	private static function describe_player( string $kind, array $attrs, array $figure ): ?array {
		$parts   = HtmlTree::elements( $figure );
		$player  = $parts[0] ?? null;
		$caption = $parts[1] ?? null;
		$allowed = array( 'controls', 'src', 'preload', 'autoplay', 'loop', ...( 'video' === $kind ? array( 'muted', 'playsinline', 'poster', 'width', 'height', 'style' ) : array() ) );
		if ( null === $player || $kind !== $player['tag'] || count( $parts ) > 2 || array() !== HtmlTree::elements( $player ) || ! self::has_only( $player, $allowed ) || ( null !== $caption && 'figcaption' !== $caption['tag'] ) ) {
			return null;
		}
		$is       = $player['attributes'];
		$settings = array();
		foreach ( self::SWITCHES as $name => $setting ) {
			if ( isset( $is[ $name ] ) ) {
				$settings[ $setting ] = true;
			}
		}
		foreach ( array( 'preload', 'poster' ) as $name ) {
			if ( isset( $is[ $name ] ) ) {
				$settings[ $name ] = (string) $is[ $name ];
			}
		}
		if ( ! isset( $is['controls'] ) ) {
			if ( 'audio' === $kind ) {
				return null;
			}
			$settings['controls'] = false;
		}
		// WordPress adds a video's own size when it shows it, so it isn't kept.
		$size    = ( $attrs['width'] ?? '' ) . '/' . ( $attrs['height'] ?? '' );
		$style   = (string) preg_replace( '/\s*([:\/;])\s*/', '$1', rtrim( trim( (string) ( $is['style'] ?? '' ) ), ';' ) );
		$is_same = ( $is['width'] ?? '' ) . '/' . ( $is['height'] ?? '' ) === $size && in_array( $style, array( '', 'aspect-ratio:' . $size, 'aspect-ratio:auto ' . $size ), true );
		$is_own  = '/' === $size ? '' === $style : self::own_size( FolderFiles::of_url( (string) ( $is['src'] ?? '' ) ) ) === $size;
		if ( ! $is_same || ! $is_own ) {
			return null;
		}
		$text = null === $caption ? '' : HtmlTree::text( $caption );
		if ( null !== $caption && array() !== HtmlTree::elements( $caption ) ) {
			$settings['caption'] = References::out( self::inner( $caption ) );
		}
		return array(
			'address'  => (string) ( $is['src'] ?? '' ),
			'caption'  => $text,
			'settings' => $settings,
		);
	}

	/**
	 * What a file block has.
	 *
	 * @param array<string,mixed> $attrs Block attributes.
	 * @param array               $outer Its element.
	 * @return array{address:string,label:string,height:int,settings:array<string,mixed>}|null
	 */
	private static function describe_file( array $attrs, array $outer ): ?array {
		$parts   = HtmlTree::elements( $outer );
		$preview = 'object' === ( $parts[0]['tag'] ?? '' ) ? array_shift( $parts ) : null;
		$name    = $parts[0] ?? null;
		$button  = $parts[1] ?? null;
		$address = (string) ( $attrs['href'] ?? '' );
		$height  = empty( $attrs['displayPreview'] ) ? 0 : (int) ( $attrs['previewHeight'] ?? self::HEIGHT );
		if (
			null === $name || 'a' !== $name['tag'] || HtmlTree::has_class( $name, 'wp-block-file__button' ) || count( $parts ) > 2 || ! self::has_only( $name, array( 'id', 'href', 'target', 'rel' ) )
			|| ( null === $preview ) !== ( 0 === $height )
			|| ( null !== $button && ( 'a' !== $button['tag'] || HtmlTree::attribute( $button, 'href' ) !== $address || array() !== HtmlTree::elements( $button ) || ! self::has_only( $button, array( 'href', 'class', 'download', 'aria-describedby' ) ) ) )
			|| ( null === $button && false !== ( $attrs['showDownloadButton'] ?? true ) )
			|| ( $height > 0 && 'pdf' !== strtolower( pathinfo( FolderFiles::upload( $address ), PATHINFO_EXTENSION ) ) )
		) {
			return null;
		}
		$settings = array();
		if ( null === $button ) {
			$settings['button'] = false;
		} elseif ( self::button() !== HtmlTree::text( $button ) ) {
			$settings['button'] = HtmlTree::text( $button );
		}
		if ( '' !== HtmlTree::attribute( $name, 'target' ) ) {
			$settings['target'] = HtmlTree::attribute( $name, 'target' );
		}
		if ( HtmlTree::attribute( $name, 'href' ) !== $address ) {
			$page = get_attachment_link( FolderFiles::of_url( $address ) );
			if ( HtmlTree::attribute( $name, 'href' ) !== $page ) {
				return null;
			}
			$settings['link'] = 'attachment';
		}
		if ( array() !== HtmlTree::elements( $name ) ) {
			$settings['name'] = References::out( self::inner( $name ) );
		}
		return array(
			'address'  => $address,
			'label'    => HtmlTree::text( $name ),
			'height'   => $height,
			'settings' => $settings,
		);
	}

	/**
	 * The block for a file of the folder, as the editor saves it.
	 *
	 * @param array $node  Image or link element, with what the file says of it.
	 * @param Links $links Links between the folder's files.
	 */
	public static function build( array $node, Links $links ): array {
		$kind     = HtmlTree::attribute( $node, self::KIND );
		$is_embed = 'img' === $node['tag'];
		$address  = Links::original( HtmlTree::attribute( $node, $is_embed ? 'src' : 'href' ) );
		$id       = $links->attachment( $address );
		$url      = FolderFiles::url( $id );
		$settings = (array) json_decode( Images::unpack( HtmlTree::attribute( $node, ImageBlock::SETTINGS ) ), true );
		$class    = implode(
			' ',
			array_filter(
				array(
					'wp-block-' . $kind,
					isset( $settings['align'] ) ? 'align' . $settings['align'] : '',
					(string) ( $settings['className'] ?? '' ),
				)
			)
		);
		$attrs    = array( 'id' => $id ) + array_intersect_key( $settings, array_flip( array( 'align', 'className' ) ) );

		if ( 'file' === $kind ) {
			$typed = Images::unpack( HtmlTree::attribute( $node, Images::TYPED ) );
			$label = $is_embed ? HtmlTree::attribute( $node, 'alt' ) : HtmlTree::text( $node );
			$label = '' === $label ? rawurldecode( basename( (string) $links->attachment_path( $id ) ) ) : $label;
			$name  = self::rich( (string) ( $settings['name'] ?? '' ), $label, $links );
			$tag   = 'wp-block-file--media-' . substr( md5( $url ), 0, 12 );
			$href  = esc_url( $url );
			$html  = '';

			$attrs = array(
				'id'   => $id,
				'href' => $url,
			) + $attrs;
			if ( $is_embed && 'pdf' === strtolower( pathinfo( $url, PATHINFO_EXTENSION ) ) ) {
				$height = preg_match( '/^[^|\]]*[#&]height=(\d+)/', '' === $typed ? $address : $typed, $found ) ? (int) $found[1] : self::HEIGHT;
				$attrs += array( 'displayPreview' => true ) + ( self::HEIGHT === $height ? array() : array( 'previewHeight' => $height ) );
				$html   = '<object class="wp-block-file__embed" data="' . $href . '" type="application/pdf" style="width:100%;height:' . $height . 'px" aria-label="' . esc_attr( $label ) . '"></object>';
			}
			$to    = 'attachment' === ( $settings['link'] ?? '' ) ? esc_url( (string) get_attachment_link( $id ) ) : $href;
			$blank = isset( $settings['target'] ) ? ' target="' . esc_attr( $settings['target'] ) . '" rel="noreferrer noopener"' : '';
			$html .= '<a id="' . $tag . '" href="' . $to . '"' . $blank . '>' . $name . '</a>';
			if ( false === ( $settings['button'] ?? '' ) ) {
				$attrs['showDownloadButton'] = false;
			} else {
				$html .= '<a href="' . $href . '" class="wp-block-file__button wp-element-button" download aria-describedby="' . $tag . '">' . esc_html( $settings['button'] ?? self::button() ) . '</a>';
			}
			return Markup::block( 'core/file', $attrs, '<div class="' . esc_attr( $class ) . '">' . $html . '</div>' );
		}

		$tag  = false === ( $settings['controls'] ?? true ) ? '' : ' controls';
		$tag .= ' src="' . esc_url( $url ) . '"';
		foreach ( self::SWITCHES as $name => $setting ) {
			$tag .= empty( $settings[ $setting ] ) ? '' : ' ' . $name;
		}
		if ( isset( $settings['poster'] ) ) {
			$poster = $links->attachment( $settings['poster'] );
			$tag   .= ' poster="' . esc_url( $poster > 0 ? FolderFiles::url( $poster ) : $settings['poster'] ) . '"';
		}
		$tag    .= isset( $settings['preload'] ) ? ' preload="' . esc_attr( $settings['preload'] ) . '"' : '';
		$caption = self::rich( (string) ( $settings['caption'] ?? '' ), HtmlTree::attribute( $node, 'title' ), $links );
		$caption = '' === $caption ? '' : '<figcaption class="wp-element-caption">' . $caption . '</figcaption>';
		return Markup::block( self::BLOCKS[ $kind ], $attrs, '<figure class="' . esc_attr( $class ) . '"><' . $kind . $tag . '></' . $kind . '>' . $caption . '</figure>' );
	}

	/**
	 * A block for `Blocks::same()`: only what Markdown says of it, when
	 * that's all there is.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array<string,mixed>
	 */
	public static function comparable( array $block ): array {
		$found = self::describe( $block );
		if ( null === $found || 0 === $found['id'] ) {
			return $block;
		}
		unset( $found['address'] );
		$found['settings'] = array_map( static fn( $value ) => is_string( $value ) && '' !== FolderFiles::upload( $value ) ? 'uploads:' . FolderFiles::upload( $value ) : $value, $found['settings'] );
		$text              = (string) wp_json_encode( $found );
		return array(
			'attrs'        => array(),
			'innerHTML'    => $text,
			'innerContent' => array( $text ),
		) + $block;
	}

	/**
	 * Rich text while its words are still the ones in the file, or those
	 * when someone changed them there.
	 *
	 * @param string $rich  HTML from the comment.
	 * @param string $text  Text in the file.
	 * @param Links  $links Links between the folder's files.
	 */
	private static function rich( string $rich, string $text, Links $links ): string {
		$rich = '' === $rich ? '' : wp_kses_post( $links->files_in( References::in( $rich ) ) );
		$tree = '' === $rich ? null : HtmlTree::parse_fragment( $rich );
		return null !== $tree && ImageBlock::flat( HtmlTree::text( $tree ) ) === ImageBlock::flat( $text ) ? $rich : htmlspecialchars( $text, ENT_NOQUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}

	/**
	 * What says how high a PDF's preview is at the end of its address.
	 *
	 * @param int $height Height, or 0 without a preview.
	 */
	public static function fragment( int $height ): string {
		return in_array( $height, array( 0, self::HEIGHT ), true ) ? '' : '#height=' . $height;
	}

	/** The text WordPress gives the download button. */
	private static function button(): string {
		// phpcs:ignore WordPress.WP.I18n.MissingArgDomain -- WordPress's own string.
		return __( 'Download' );
	}

	/**
	 * A video's size, as `1280/720`, by its file, or empty.
	 *
	 * @param int $id Attachment ID.
	 */
	private static function own_size( int $id ): string {
		$meta = $id > 0 ? wp_get_attachment_metadata( $id ) : array();
		return empty( $meta['width'] ) || empty( $meta['height'] ) ? '' : $meta['width'] . '/' . $meta['height'];
	}

	/**
	 * Whether an element has no attributes but these.
	 *
	 * @param array    $node  Element.
	 * @param string[] $names Attribute names.
	 */
	private static function has_only( array $node, array $names ): bool {
		return array() === array_diff( array_keys( $node['attributes'] ), $names );
	}

	private static function inner( array $node ): string {
		return implode( '', array_map( static fn( $child ): string => is_array( $child ) ? HtmlTree::html( $child ) : htmlspecialchars( $child, ENT_NOQUOTES, 'UTF-8' ), $node['children'] ) );
	}
}
