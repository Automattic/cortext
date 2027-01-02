<?php
/**
 * Text that other apps give a meaning, kept letter by letter.
 *
 * Math (`$x$`, `$$x$$`), Templater commands (`<% %>`), Obsidian comments
 * (`%% %%`) and footnotes (`[^1]`) are plain text in Cortext, but not
 * Markdown: read as such, `\,` would lose its backslash and `a_1 b_1` would
 * turn into italics. So they're read as typed and written the same way.
 *
 * One that starts a line and goes on for several is a paragraph with a line
 * break for each (see `MarkdownToBlocks::segments()`).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Parser\Inline\InlineParserInterface;
use League\CommonMark\Parser\Inline\InlineParserMatch;
use League\CommonMark\Parser\InlineParserContext;

final class Literals implements InlineParserInterface {

	/**
	 * One in the text. A price isn't math: `$` counts next to what's inside,
	 * and not before a number.
	 */
	private const PATTERN = '<%[^\0]+?%>|%%[^%]+%%|\$\$[^$]+\$\$|\$(?=[^\s$])[^$`\n]*(?<=[^\s$])\$(?!\d)|\[\^[^\]\[\s]+\]';

	/** A line that starts one, in text of several lines. */
	public const OPENS = '/^ {0,3}(?:\$\$(?!\$)|%%|<%)/m';

	/** What closes each one that can take several lines. */
	private const PAIRS = array(
		'$$' => '$$',
		'%%' => '%%',
		'<%' => '%>',
	);

	public function getMatchDefinition(): InlineParserMatch {
		return InlineParserMatch::regex( self::PATTERN );
	}

	/**
	 * Takes it as text.
	 *
	 * @param InlineParserContext $context Context, at one of them.
	 */
	public function parse( InlineParserContext $context ): bool {
		$context->getCursor()->advanceBy( $context->getFullMatchLength() );
		$context->getContainer()->appendChild( new Text( $context->getFullMatch() ) );
		return true;
	}

	/**
	 * Text split so that every other part, from the second one, is literal.
	 *
	 * @param string $text Plain text.
	 * @return string[]
	 */
	public static function split( string $text ): array {
		$parts = preg_split( '/(' . self::PATTERN . ')/u', $text, -1, PREG_SPLIT_DELIM_CAPTURE );
		return false === $parts ? array( $text ) : $parts;
	}

	/**
	 * The last line of one that starts at a line and takes several, or null.
	 *
	 * @param string[] $lines Lines.
	 * @param int      $at    Where it would start.
	 */
	public static function end( array $lines, int $at ): ?int {
		if ( ! preg_match( '/^ {0,3}(\$\$(?!\$)|%%|<%)(.*)$/s', $lines[ $at ], $open ) || str_contains( $open[2], self::PAIRS[ $open[1] ] ) ) {
			return null;
		}
		for ( $line = $at + 1, $last = count( $lines ); $line < $last; $line++ ) {
			if ( str_contains( $lines[ $line ], self::PAIRS[ $open[1] ] ) ) {
				return $line;
			}
		}
		return null;
	}

	/**
	 * The paragraph for one of several lines.
	 *
	 * @param string $text Its lines.
	 */
	public static function paragraph( string $text ): string {
		$lines = array_map( static fn( string $line ): string => htmlspecialchars( trim( (string) preg_replace( '/[ \t]+/', ' ', $line ) ), ENT_NOQUOTES | ENT_SUBSTITUTE, 'UTF-8' ), explode( "\n", $text ) );
		return '<!-- wp:paragraph --><p>' . implode( '<br>', $lines ) . '</p><!-- /wp:paragraph -->';
	}

	/**
	 * Markdown whose footnotes (`[^1]: Text`) aren't taken for the address
	 * of a link, which would leave them out. Each one starts a paragraph, or
	 * those on lines in a row would be one. What a comment says stays as it is.
	 *
	 * @param string $markdown Markdown.
	 */
	public static function with_footnotes( string $markdown ): string {
		if ( ! str_contains( $markdown, '[^' ) ) {
			return $markdown;
		}
		$fence   = null;
		$comment = null;
		$lines   = explode( "\n", $markdown );
		foreach ( $lines as $at => $line ) {
			if ( null !== $comment ) {
				// One in a paragraph ends with it, and in indented code it isn't one.
				$comment = str_contains( $line, '-->' ) || ( 'text' === $comment && '' === trim( $line, " \t>" ) ) ? null : $comment;
			} elseif ( null !== $fence ) {
				$fence = preg_match( '/^[ >]*' . $fence[0] . '{' . strlen( $fence ) . ',}\s*$/', $line ) ? null : $fence;
			} elseif ( preg_match( '/^[ >]*(`{3,}(?=[^`]*$)|~{3,})/', $line, $open ) ) {
				$fence = $open[1];
			} else {
				$lines[ $at ] = preg_replace( '/^((?: {0,3}>)*)( {0,3})(?=\[\^[^\]\[\s]+\]:)/', ( $at > 0 ? "\$1\n" : '' ) . '$1$2\\\\', $line );
				$opens        = strrpos( $line, '<!--' );
				if ( false !== $opens && ! str_contains( substr( $line, $opens ), '-->' ) ) {
					$comment = preg_match( '/^(?: {0,3}>)* {0,3}$/', substr( $line, 0, $opens ) ) ? 'block' : 'text';
				}
			}
		}
		return implode( "\n", $lines );
	}
}
