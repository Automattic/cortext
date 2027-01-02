<?php
/**
 * Keeps the comments of a Markdown file (`<!-- like this -->`).
 *
 * A comment stays in the text as an HTML comment, which the editor shows
 * as a label and keeps while the text around it changes. One on its own is
 * a paragraph with nothing else. What WordPress wouldn't keep as typed, or
 * would read as something of its own (`<!-- wp:list -->`, `<!--more-->`),
 * is a little different there, and the block remembers what was typed in
 * `markdownStyle`. So does one written the other way Markdown has,
 * `[//]: # (like this)`.
 *
 * On its way through HTML a comment is an empty `span`, because the
 * filters and parsers there would take it away.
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
use League\CommonMark\Extension\Table\Table;
use League\CommonMark\Node\Block\Paragraph;
use League\CommonMark\Node\Node;
use League\CommonMark\Parser\Block\BlockStart;
use League\CommonMark\Parser\Block\BlockStartParserInterface;
use League\CommonMark\Parser\Cursor;
use League\CommonMark\Parser\InlineParserEngine;
use League\CommonMark\Parser\MarkdownParser;
use League\CommonMark\Parser\MarkdownParserStateInterface;
use League\CommonMark\Util\RegexHelper;

final class Comments implements BlockStartParserInterface, EnvironmentAwareInterface {

	/** Attribute of the `span` a comment is in HTML, with what was typed. */
	public const TYPED = 'data-md-comment';

	/** What's between a comment or an image and the one before it. */
	public const GAP = 'data-md-gap';

	/** `[//]: # (text)`, a link's address that no link uses. */
	private const DEFINITION = '/^\[(?:\/\/|comment)\]:\s+(?:#|<>)\s+(?:\((.*)\)|"(.*)"|\'(.*)\')\s*$/i';

	/**
	 * A comment up to its `-->`, or to the end when it has none. It never
	 * goes back over the text, so PCRE doesn't give up on a long one.
	 */
	public const OPEN = '<!--' . self::TEXT;

	/** What a comment says, for a pattern. */
	private const TEXT = '(?:[^-]++|-(?!->))*+';

	/** A comment in blocks, which isn't one of theirs. */
	private const IN_BLOCKS = '/<!--(?!\s+\/?wp:[a-z])(' . self::TEXT . ')-->/';

	private EnvironmentInterface $environment;

	/**
	 * Gives the environment that the text after a comment is read with.
	 *
	 * @param EnvironmentInterface $environment Environment.
	 */
	public function setEnvironment( EnvironmentInterface $environment ): void {
		$this->environment = $environment;
	}

	/**
	 * Has a line that starts with a comment and goes on with text read as
	 * text. CommonMark would take all of it as HTML, `**` included.
	 *
	 * @param Cursor                       $cursor Cursor, at the start of a line.
	 * @param MarkdownParserStateInterface $state  What the line is in.
	 */
	public function tryStart( Cursor $cursor, MarkdownParserStateInterface $state ): ?BlockStart {
		if ( $cursor->isIndented() ) {
			return BlockStart::none();
		}
		$line = ltrim( $cursor->getRemainder() );
		if ( preg_match( self::DEFINITION, $line ) && ! $state->getActiveBlockParser()->getBlock() instanceof Paragraph ) {
			$cursor->advanceToEnd();
			return BlockStart::of( new CommentLine( trim( $line ) ) )->at( $cursor );
		}
		return self::has_text_after( $line ) ? BlockStart::abort() : BlockStart::none();
	}

	/**
	 * Whether something starts with a comment and goes on with text.
	 *
	 * @param string $text Markdown.
	 */
	private static function has_text_after( string $text ): bool {
		if ( ! preg_match( '/^(?:(?:<!-->|<!--->|' . self::OPEN . '-->)\s*)+/', $text, $comments ) ) {
			return false;
		}
		$rest = substr( $text, strlen( $comments[0] ) );
		foreach ( range( HtmlBlock::TYPE_1_CODE_CONTAINER, HtmlBlock::TYPE_6_BLOCK_ELEMENT ) as $type ) {
			if ( preg_match( RegexHelper::getHtmlBlockOpenRegex( $type ), $rest ) ) {
				return false;
			}
		}
		return '' !== $rest;
	}

	/**
	 * Reads the text after a comment of several lines, which CommonMark took
	 * as HTML with it. Goes before the listeners that look at the text.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public function read_text( DocumentParsedEvent $event ): void {
		$document = $event->getDocument();
		foreach ( iterator_to_array( $document->iterator(), false ) as $node ) {
			if ( $node instanceof HtmlBlock && HtmlBlock::TYPE_2_COMMENT === $node->getType() && self::has_text_after( ltrim( $node->getLiteral() ) ) ) {
				$paragraph = new Paragraph();
				$node->replaceWith( $paragraph );
				( new InlineParserEngine( $this->environment, $document->getReferenceMap() ) )->parse( trim( $node->getLiteral() ), $paragraph );
			}
		}
	}

	/**
	 * Markdown whose tables have the comments typed before or after a row in
	 * its first or last cell. There they'd count as one more cell, and a row
	 * loses the ones it has over its header's.
	 *
	 * @param string               $markdown    Markdown.
	 * @param EnvironmentInterface $environment What it's read with.
	 */
	public static function in_cells( string $markdown, EnvironmentInterface $environment ): string {
		$before = '/^([ >]*)((?:' . self::OPEN . '-->[ \t]*)+)\|/';
		$after  = '/\|[ \t]*((?:' . self::OPEN . '-->[ \t]*)+)$/';
		$lines  = explode( "\n", $markdown );
		if ( array() === preg_grep( $before, $lines ) && array() === preg_grep( $after, $lines ) ) {
			return $markdown;
		}
		foreach ( ( new MarkdownParser( $environment ) )->parse( $markdown )->iterator() as $node ) {
			if ( $node instanceof Table ) {
				$last = (int) $node->getEndLine();
				for ( $line = (int) $node->getStartLine() + 1; $line < $last; $line++ ) {
					$lines[ $line ] = (string) preg_replace( array( $before, $after ), array( '$1| $2', '$1 |' ), $lines[ $line ] );
				}
			}
		}
		return implode( "\n", $lines );
	}

	/**
	 * Turns the comments of a parsed document into their `span`. Goes after
	 * the listeners that look for theirs, like an image's settings.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public static function mark( DocumentParsedEvent $event ): void {
		foreach ( iterator_to_array( $event->getDocument()->iterator(), false ) as $node ) {
			if ( $node instanceof HtmlBlock ) {
				// One that never closes goes on to the end.
				$node->setLiteral(
					preg_match( self::DEFINITION, $node->getLiteral() )
						? self::span( $node->getLiteral() )
						: (string) preg_replace_callback( '/<!-->|<!--->|' . self::OPEN . '(?:-->|\z)/', static fn( array $found ): string => self::span( $found[0] ), $node->getLiteral() )
				);
			} elseif ( self::is_comment( $node ) ) {
				self::mark_inline( $node );
			}
		}
	}

	/**
	 * Marks a comment in the text. An image's description can't have any.
	 *
	 * @param HtmlInline $node Comment.
	 */
	private static function mark_inline( HtmlInline $node ): void {
		$around = $node->parent();
		while ( null !== $around && ! $around instanceof Image ) {
			$around = $around->parent();
		}
		if ( null === $around ) {
			$node->setLiteral( self::span( $node->getLiteral(), (string) $node->data->get( 'attributes/' . self::GAP, '' ) ) );
		}
	}

	/**
	 * Whether a node is a comment in the text.
	 *
	 * @param Node $node Node.
	 */
	public static function is_comment( Node $node ): bool {
		return $node instanceof HtmlInline && str_starts_with( $node->getLiteral(), '<!--' );
	}

	/**
	 * The `span` a comment is in HTML.
	 *
	 * @param string $typed What was typed.
	 * @param string $gap   What's between it and an image before it.
	 */
	private static function span( string $typed, string $gap = '' ): string {
		return '<span ' . self::TYPED . '="' . rawurlencode( $typed ) . '"' . ( '' === $gap ? '' : ' ' . self::GAP . '="' . $gap . '"' ) . '></span>';
	}

	/**
	 * HTML with the comments in it again.
	 *
	 * @param string $html HTML with their `span`s.
	 */
	public static function restore( string $html ): string {
		return (string) preg_replace_callback(
			'/<span ' . self::TYPED . '="([^"]*)"[^>]*><\/span>/',
			static fn( array $found ): string => '<!--' . self::shown( rawurldecode( $found[1] ) ) . '-->',
			$html
		);
	}

	/**
	 * Whether the block has to remember what was typed, because the comment
	 * in its text doesn't say.
	 *
	 * @param string $typed What was typed.
	 */
	public static function is_remembered( string $typed ): bool {
		return '<!--' . self::saved( self::shown( $typed ) ) . '-->' !== $typed;
	}

	/**
	 * A comment as the file has it: what was typed, or else as it is.
	 *
	 * @param string            $text       The comment's text.
	 * @param array<int,string> $remembered What was typed, for those that
	 *                                      need it.
	 * @param bool              $is_alone   Whether there's nothing else in
	 *                                      the paragraph.
	 */
	public static function markdown( string $text, array $remembered, bool $is_alone ): string {
		foreach ( $remembered as $typed ) {
			$typed = rawurldecode( (string) $typed );
			if ( self::saved( self::shown( $typed ) ) === self::saved( $text ) && ( $is_alone || ! str_starts_with( $typed, '[' ) ) ) {
				return str_starts_with( $typed, '[' ) ? $typed : '<!--' . self::text( $typed ) . '-->';
			}
		}
		return '<!--' . $text . '-->';
	}

	/**
	 * Blocks with their comments as they are for someone who can't post any
	 * HTML, to compare them.
	 *
	 * @param string $content Serialized blocks.
	 */
	public static function comparable( string $content ): string {
		return (string) preg_replace_callback( self::IN_BLOCKS, static fn( array $found ): string => '<!--' . self::saved( $found[1] ) . '-->', $content );
	}

	/**
	 * Text or HTML without its comments.
	 *
	 * @param string $html Text or HTML.
	 */
	public static function without( string $html ): string {
		return (string) preg_replace( '/' . self::OPEN . '-->/', '', $html );
	}

	/**
	 * What a comment says.
	 *
	 * @param string $typed What was typed.
	 */
	private static function text( string $typed ): string {
		if ( preg_match( self::DEFINITION, $typed, $found ) ) {
			return ' ' . end( $found ) . ' ';
		}
		return in_array( $typed, array( '<!-->', '<!--->' ), true ) ? '' : (string) preg_replace( '/^<!--|-->$/', '', $typed );
	}

	/**
	 * A comment's text in blocks, where it can't read as one of theirs, nor
	 * end before it does. The text can be anything: HTML from elsewhere can
	 * have the `span` too, and nothing filters the comment after this.
	 * WordPress takes control characters away when it saves, which could
	 * join a `-->` they were in the middle of.
	 *
	 * @param string $typed What was typed.
	 */
	private static function shown( string $typed ): string {
		return (string) preg_replace(
			array( '/((?:^|<!--)\s+\/?wp:)(?=\S)/', '/(^|<!--)(?=more|nextpage|noteaser)/', '/^(?=-?>)/', '/--(!?>)/' ),
			array( '$1 ', '$1 ', ' ', '-- $1' ),
			wp_kses_no_null( self::text( $typed ) )
		);
	}

	/**
	 * A comment's text as saved by someone who can't post any HTML. The
	 * filter gives nothing back for a very long one.
	 *
	 * @param string $text Text.
	 */
	private static function saved( string $text ): string {
		$saved = (string) wp_kses_post( '<!--' . $text . '-->' );
		return '' === $saved ? $text : (string) preg_replace( '/^<!--|-->$/', '', $saved );
	}
}
