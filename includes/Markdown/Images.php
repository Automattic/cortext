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
	private const TYPED = 'data-md-image';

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
		if ( $from >= 0 && $image instanceof Image ) {
			$typed = $cursor->getSubstring( $from, $cursor->getPosition() - $from );
			if ( '](' === mb_substr( $typed, $close - $from, 2 ) && str_ends_with( $typed, ')' ) ) {
				$image->data->set( 'attributes/' . self::TYPED, self::pack( $typed ) );
			}
		}
		return true;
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
				self::mark_gaps( $node );
			} elseif ( ( $node instanceof HtmlBlock || $node instanceof HtmlInline ) && preg_match( '/^\s*<(?:img|p|a|picture)\b/i', $node->getLiteral() ) && 1 === preg_match_all( '/<img\b/i', $node->getLiteral() ) && '' === trim( wp_strip_all_tags( $node->getLiteral() ) ) ) {
				$html = new \WP_HTML_Tag_Processor( $node->getLiteral() );
				if ( $html->next_tag( 'IMG' ) ) {
					$html->set_attribute( self::TYPED, self::pack( trim( $node->getLiteral() ) ) );
					$node->setLiteral( $html->get_updated_html() );
				}
			}
		}
	}

	/**
	 * Marks each image of a paragraph with what's between it and the one
	 * before: a line break or spaces.
	 *
	 * @param Paragraph $paragraph Paragraph.
	 */
	private static function mark_gaps( Paragraph $paragraph ): void {
		$gap  = '';
		$last = null;
		foreach ( $paragraph->children() as $node ) {
			$image = self::image_in( $node );
			if ( null !== $image ) {
				if ( null !== $last && '' !== $gap ) {
					$image->data->set( 'attributes/data-md-gap', $gap );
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
	private static function image_in( Node $node ): ?Image {
		$only = $node instanceof Link && $node->firstChild() === $node->lastChild() ? $node->firstChild() : $node;
		return $only instanceof Image ? $only : null;
	}

	/**
	 * HTML from Markdown whose images already in Cortext's own form no
	 * longer carry what was typed. One that's there twice, typed in
	 * different ways, does: they're told apart by their order.
	 *
	 * @param string $html HTML.
	 */
	public static function settle( string $html ): string {
		$other = array();
		foreach ( array( false, true ) as $is_known ) {
			$tags = new \WP_HTML_Tag_Processor( $html );
			while ( $tags->next_tag( 'IMG' ) ) {
				$typed = $tags->get_attribute( self::TYPED );
				$image = array( Links::stored( (string) $tags->get_attribute( 'src' ) ), (string) $tags->get_attribute( 'alt' ), (string) $tags->get_attribute( 'title' ) );
				$key   = (string) wp_json_encode( $image );
				if ( ! is_string( $typed ) ) {
					continue;
				}
				if ( '' === esc_url( $image[0] ) || self::unpack( $typed ) !== self::markdown( ...$image ) ) {
					$other[ $key ] = true;
				} elseif ( $is_known && ! isset( $other[ $key ] ) ) {
					$tags->remove_attribute( self::TYPED );
				}
			}
		}
		return $tags->get_updated_html();
	}

	/**
	 * An image in Cortext's own form.
	 *
	 * @param string $src   Address.
	 * @param string $alt   Alternative text.
	 * @param string $title Title.
	 */
	public static function markdown( string $src, string $alt, string $title ): string {
		return '![' . BlocksToMarkdown::escape( $alt ) . '](' . BlocksToMarkdown::destination( $src ) . ( '' === $title ? '' : ' "' . addcslashes( $title, '"\\' ) . '"' ) . ')';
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
