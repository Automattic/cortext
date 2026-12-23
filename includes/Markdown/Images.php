<?php
/**
 * Keeps images as a Markdown file wrote them.
 *
 * An address can be written in several ways (`my%20photo.png`,
 * `<my photo.png>`), and so can a title, or the whole image as HTML with a
 * width. Reading a file, each image not written in Cortext's own form
 * carries what was typed in `data-md-image`, which `HtmlToBlocks` keeps in
 * its block's `markdownStyle`. `BlocksToMarkdown` writes that again while
 * the image is still the same one.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Environment\EnvironmentAwareInterface;
use League\CommonMark\Environment\EnvironmentInterface;
use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Block\HtmlBlock;
use League\CommonMark\Extension\CommonMark\Node\Inline\HtmlInline;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Extension\CommonMark\Parser\Inline\CloseBracketParser;
use League\CommonMark\Node\Block\Paragraph;
use League\CommonMark\Node\Inline\Newline;
use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Node\Node;
use League\CommonMark\Parser\Inline\InlineParserInterface;
use League\CommonMark\Parser\Inline\InlineParserMatch;
use League\CommonMark\Parser\InlineParserContext;

final class Images implements InlineParserInterface, EnvironmentAwareInterface {

	/** Attribute an image carries what was typed in. */
	public const TYPED = 'data-md-image';

	private CloseBracketParser $links;

	public function __construct() {
		$this->links = new CloseBracketParser();
	}

	/**
	 * Gives the environment to the parser this one stands in for.
	 *
	 * @param EnvironmentInterface $environment Environment.
	 */
	public function setEnvironment( EnvironmentInterface $environment ): void {
		$this->links->setEnvironment( $environment );
	}

	public function getMatchDefinition(): InlineParserMatch {
		return $this->links->getMatchDefinition();
	}

	/**
	 * Ends a link or an image as CommonMark does, and has an image remember
	 * its source. One written with a reference (`![Desk][1]`) doesn't: the
	 * line it refers to isn't kept.
	 *
	 * @param InlineParserContext $context Context, at a `]`.
	 */
	public function parse( InlineParserContext $context ): bool {
		$cursor = $context->getCursor();
		$opener = $context->getDelimiterStack()->getLastBracket();
		$from   = null !== $opener && $opener->isImage() ? $opener->getPosition() - 2 : -1;
		$close  = $cursor->getPosition();
		if ( ! $this->links->parse( $context ) ) {
			// CommonMark's own parser comes next, and would take away another
			// opening bracket.
			$context->getContainer()->appendChild( new Text( ']' ) );
			$cursor->advanceBy( 1 );
			return true;
		}
		$image = $context->getContainer()->lastChild();
		if ( $from < 0 && null !== $opener && $image instanceof Link && Links::is_relative( $image->getUrl() ) && FolderFiles::has_file_name( (string) strtok( $image->getUrl(), '#?' ) ) ) {
			$start = $opener->getPosition() - 1;
			$typed = $cursor->getSubstring( $start, $cursor->getPosition() - $start );
			if ( str_ends_with( $typed, ')' ) ) {
				$image->data->set( 'attributes/' . self::TYPED, self::pack( $typed ) );
			}
		}
		if ( $from >= 0 && $image instanceof Image ) {
			$typed = $cursor->getSubstring( $from, $cursor->getPosition() - $from );
			if ( '](' === mb_substr( $typed, $close - $from, 2 ) && str_ends_with( $typed, ')' ) ) {
				$image->data->set( 'attributes/' . self::TYPED, self::pack( $typed ) );
			}
			self::take_sizes( $image, mb_substr( $typed, 2, $close - $from - 2 ) );
		}
		return true;
	}

	/**
	 * Takes the sizes off the end of an image's text: `Desk|400x300`.
	 *
	 * @param Image  $image Image.
	 * @param string $label Its text, as typed.
	 */
	private static function take_sizes( Image $image, string $label ): void {
		$text = $image->lastChild();
		if ( ! $text instanceof Text || ! preg_match( '/(?<!\\\\)\|(\d+)(?:x(\d+))?$/', $label, $sizes ) || ! str_ends_with( $text->getLiteral(), $sizes[0] ) ) {
			return;
		}
		$text->setLiteral( substr( $text->getLiteral(), 0, -strlen( $sizes[0] ) ) );
		$image->data->set( 'attributes/' . ImageBlock::WIDTH, $sizes[1] );
		if ( isset( $sizes[2] ) ) {
			$image->data->set( 'attributes/' . ImageBlock::HEIGHT, $sizes[2] );
		}
	}

	/**
	 * Gives the images on their own in a paragraph the settings in the
	 * comment after each (see `ImageBlock`).
	 *
	 * @param Paragraph $paragraph Paragraph.
	 */
	private static function take_settings( Paragraph $paragraph ): void {
		$end     = $paragraph->lastChild();
		$gallery = $end instanceof HtmlInline ? GalleryBlock::settings_in( $end->getLiteral() ) : null;
		if ( null !== $gallery && ! self::is_all_images( $paragraph ) ) {
			return;
		}
		if ( null !== $gallery ) {
			$paragraph->data->set( 'attributes/' . GalleryBlock::SETTINGS, self::pack( (string) wp_json_encode( $gallery, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_FORCE_OBJECT ) ) );
			$end->detach();
		}
		$taken = array();
		$last  = null;
		foreach ( $paragraph->children() as $node ) {
			$image    = self::image_in( $node );
			$kind     = null === $last ? '' : (string) $last->data->get( 'attributes/' . FileBlock::KIND, '' );
			$settings = null;
			if ( $node instanceof HtmlInline && null !== $last ) {
				$settings = in_array( $kind, array( '', 'image' ), true ) ? ImageBlock::settings_in( $node->getLiteral() ) : FileBlock::settings_in( $node->getLiteral(), $kind );
			}
			if ( null !== $settings ) {
				$taken[] = array( $last, $settings, $node );
			} elseif ( null === $image && ! Comments::is_comment( $node ) && ! $node instanceof Newline && ! ( $node instanceof Text && '' === trim( $node->getLiteral() ) ) ) {
				return;
			}
			$last = $image;
		}
		foreach ( $taken as list( $image, $settings, $comment ) ) {
			FileBlock::give_settings( $image, $settings );
			$comment->detach();
		}
	}

	/**
	 * Whether a paragraph has images, their settings and nothing else.
	 *
	 * @param Paragraph $paragraph Paragraph.
	 */
	private static function is_all_images( Paragraph $paragraph ): bool {
		$images = 0;
		foreach ( $paragraph->children() as $node ) {
			$image    = self::image_in( $node );
			$is_plain = $node instanceof Newline || $node === $paragraph->lastChild() || ( $node instanceof Text && '' === trim( $node->getLiteral() ) ) || ( $node instanceof HtmlInline && null !== ImageBlock::settings_in( $node->getLiteral() ) );
			if ( null === $image ? ! $is_plain : null !== $image->data->get( 'attributes/' . FileBlock::KIND, null ) ) {
				return false;
			}
			$images += null === $image ? 0 : 1;
		}
		return $images > 0;
	}

	/**
	 * Marks what's between images on their own in a paragraph, which become
	 * a block each, and the images written as HTML.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public static function mark( DocumentParsedEvent $event ): void {
		foreach ( $event->getDocument()->iterator() as $node ) {
			if ( $node instanceof Paragraph ) {
				self::take_settings( $node );
				self::mark_gaps( $node );
			} elseif ( ( $node instanceof HtmlBlock || $node instanceof HtmlInline ) && preg_match( '/^\s*<(?:img|p|a|picture)\b/i', $node->getLiteral() ) && 1 === preg_match_all( '/<img\b/i', $node->getLiteral() ) && '' === trim( wp_strip_all_tags( $node->getLiteral() ) ) ) {
				$html = new \WP_HTML_Tag_Processor( $node->getLiteral() );
				if ( $html->next_tag( 'IMG' ) ) {
					$html->set_attribute( self::TYPED, self::pack( trim( $node->getLiteral() ) ) );
					foreach ( array(
						'width'  => ImageBlock::WIDTH,
						'height' => ImageBlock::HEIGHT,
					) as $name => $to ) {
						$size = (string) $html->get_attribute( $name );
						if ( ctype_digit( $size ) && ( 'width' === $name || null !== $html->get_attribute( ImageBlock::WIDTH ) ) ) {
							$html->set_attribute( $to, $size );
						}
					}
					$node->setLiteral( $html->get_updated_html() );
				}
			}
		}
	}

	/**
	 * Marks each image and comment of a paragraph with what's between it and
	 * the one before: a line break, spaces, or nothing (`|`) next to a comment.
	 *
	 * @param Paragraph $paragraph Paragraph.
	 */
	private static function mark_gaps( Paragraph $paragraph ): void {
		$gap  = '';
		$last = null;
		foreach ( $paragraph->children() as $node ) {
			$is_comment = Comments::is_comment( $node );
			$image      = $is_comment ? $node : self::image_in( $node );
			if ( null !== $image ) {
				if ( null !== $last && ( '' !== $gap || $is_comment || Comments::is_comment( $last ) ) ) {
					$image->data->set( 'attributes/' . Comments::GAP, '' === $gap ? '|' : $gap );
				}
				$last = $image;
				$gap  = '';
			} elseif ( $node instanceof Newline && Newline::SOFTBREAK === $node->getType() ) {
				$gap .= "\n";
			} elseif ( $node instanceof Text && '' === trim( $node->getLiteral() ) ) {
				$gap .= $node->getLiteral();
			} else {
				$last = null;
			}
		}
	}

	/**
	 * The image a node is, or that a link holds and nothing else.
	 *
	 * @param Node $node Node.
	 */
	public static function image_in( Node $node ): ?Image {
		$only = $node instanceof Link && $node->firstChild() === $node->lastChild() ? $node->firstChild() : $node;
		return $only instanceof Image ? $only : null;
	}

	/**
	 * HTML from Markdown whose images already in Cortext's own form no
	 * longer carry what was typed. One that's there twice, typed in
	 * different ways, does: they're told apart by their order.
	 *
	 * @param string     $html  HTML.
	 * @param Links|null $links Links between the folder's files.
	 * @param callable   $large Finds a file too large to copy (see
	 *                          `MarkdownToBlocks`).
	 */
	public static function settle( string $html, ?Links $links, callable $large ): string {
		$other = array();
		foreach ( array( false, true ) as $is_known ) {
			$tags = new \WP_HTML_Tag_Processor( $html );
			while ( $tags->next_tag( 'IMG' ) ) {
				$typed = $tags->get_attribute( self::TYPED );
				if ( ! is_string( $typed ) ) {
					continue;
				}
				$src   = Links::stored( (string) $tags->get_attribute( 'src' ) );
				$id    = null === $links ? 0 : $links->attachment( $src );
				$big   = null === $links || $id > 0 ? null : $large( $src, '' );
				$image = array(
					'src'    => ( $id > 0 ? $links->attachment_href( $id ) : ( null === $big ? null : $links->address( $big['path'] ) ) ) ?? $src,
					'alt'    => (string) $tags->get_attribute( 'alt' ),
					'title'  => (string) $tags->get_attribute( 'title' ),
					'width'  => (string) $tags->get_attribute( ImageBlock::WIDTH ),
					'height' => (string) $tags->get_attribute( ImageBlock::HEIGHT ),
				);
				$kind  = (string) $tags->get_attribute( FileBlock::KIND );
				if ( in_array( $kind, array( 'audio', 'video' ), true ) ) {
					// Cortext doesn't show its name, and writes its file's.
					$image['alt'] = rawurldecode( basename( $image['src'] ) );
				} elseif ( 'file' === $kind && null === $big && preg_match( '/#height=\d+$/', $src, $height ) ) {
					$image['src'] .= $height[0];
				}
				if ( null !== $big ) {
					$image['src'] .= (string) strstr( $src, '#' );
				}
				$key     = (string) wp_json_encode( $image );
				$is_link = 'file' === $kind && 'pdf' !== strtolower( pathinfo( (string) strtok( $src, '#?' ), PATHINFO_EXTENSION ) );
				if ( $is_link || '' === esc_url( $image['src'] ) || self::unpack( $typed ) !== self::markdown( $image ) ) {
					$other[ $key ] = true;
				} elseif ( $is_known && ! isset( $other[ $key ] ) ) {
					$tags->remove_attribute( self::TYPED );
				}
			}
		}
		$links_to = new \WP_HTML_Tag_Processor( $tags->get_updated_html() );
		while ( null !== $links && $links_to->next_tag( 'A' ) ) {
			$typed = $links_to->get_attribute( self::TYPED );
			$typed = is_string( $typed ) ? self::unpack( $typed ) : '';
			$href  = str_starts_with( $typed, '[' ) && ! str_starts_with( $typed, '[[' ) ? $links->attachment_href( FolderFiles::of_url( (string) $links_to->get_attribute( 'href' ) ) ) : null;
			if ( null !== $href && str_ends_with( $typed, '](' . BlocksToMarkdown::destination( $href ) . ')' ) ) {
				$links_to->remove_attribute( self::TYPED );
			}
		}
		return $links_to->get_updated_html();
	}

	/**
	 * An image in Cortext's own form.
	 *
	 * @param array<string,string> $image Its `src`, `alt`, `title`, `width`
	 *                                    and `height`.
	 */
	public static function markdown( array $image ): string {
		$sizes = '' === $image['width'] ? '' : '|' . $image['width'] . ( '' === $image['height'] ? '' : 'x' . $image['height'] );
		$title = (string) preg_replace( '/&(?=#?[a-zA-Z0-9]+;)/', '\\\\&', addcslashes( $image['title'], '"\\' ) );
		return '![' . BlocksToMarkdown::escape( $image['alt'] ) . $sizes . '](' . BlocksToMarkdown::destination( $image['src'] ) . ( '' === $title ? '' : ' "' . $title . '"' ) . ')';
	}

	/**
	 * What was typed, in characters that go through WordPress's HTML
	 * filters, which look in block attributes too.
	 *
	 * @param string $typed Markdown or HTML.
	 */
	public static function pack( string $typed ): string {
		return strtr(
			$typed,
			array(
				'%' => '%25',
				'<' => '%3C',
				'>' => '%3E',
				'&' => '%26',
				'"' => '%22',
			)
		);
	}

	/**
	 * What was typed, from `pack()`.
	 *
	 * @param string $packed Packed text.
	 */
	public static function unpack( string $packed ): string {
		return rawurldecode( $packed );
	}
}
