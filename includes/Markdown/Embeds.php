<?php
/**
 * Keeps embedded files (`![[photo.png|300]]`) as text, as typed: a name
 * can have characters that would read as formatting.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Extension\CommonMark\Node\Inline\HtmlInline;
use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Parser\Inline\InlineParserInterface;
use League\CommonMark\Parser\Inline\InlineParserMatch;
use League\CommonMark\Parser\InlineParserContext;

final class Embeds implements InlineParserInterface {

	/** An embedded file. `![[a]](b.png)` is an image. */
	public const PATTERN = '!\[\[[^\[\]\n]+\]\](?![(\[])';

	public function getMatchDefinition(): InlineParserMatch {
		return InlineParserMatch::regex( self::PATTERN );
	}

	/**
	 * Takes an embed as text.
	 *
	 * @param InlineParserContext $context Context, at an embed.
	 */
	public function parse( InlineParserContext $context ): bool {
		$typed = $context->getFullMatch();
		$context->getCursor()->advanceBy( $context->getFullMatchLength() );
		$shown = self::shown( $typed );
		// HTML shows spaces in a row as one, so those are remembered.
		$context->getContainer()->appendChild( $shown === $typed ? new Text( $typed ) : new HtmlInline( '<span data-md-image="' . esc_attr( Images::pack( $typed ) ) . '">' . esc_html( $shown ) . '</span>' ) );
		return true;
	}

	/**
	 * An embed as the document has it.
	 *
	 * @param string $typed Embed as typed.
	 */
	public static function shown( string $typed ): string {
		return (string) preg_replace( '/[ \t]+/', ' ', $typed );
	}
}
