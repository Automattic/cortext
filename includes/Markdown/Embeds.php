<?php
/**
 * Reads embedded images (`![[photo.png|300]]`), which is how Obsidian
 * writes the ones people paste. Any other embedded file, or an image that
 * isn't there, stays as text, as typed: a name can have characters that
 * would read as formatting.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Extension\CommonMark\Node\Inline\HtmlInline;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Node\Node;
use League\CommonMark\Parser\Inline\InlineParserInterface;
use League\CommonMark\Parser\Inline\InlineParserMatch;
use League\CommonMark\Parser\InlineParserContext;

final class Embeds implements InlineParserInterface {

	/** An embedded file. `![[a]](b.png)` is an image. */
	public const PATTERN = '!\[\[[^\[\]\n]+\]\](?![(\[])';

	/** The same, or a link to a file that isn't a document. */
	private const ALL = '!?\[\[[^\[\]\n]+\]\](?![(\[])';

	/**
	 * Images are found with the given function, which takes the name as
	 * typed and the whole embed, and returns the image's address or null.
	 *
	 * @param callable(string,string):?string $find  Finds an image.
	 * @param callable(string,string):?string $large The same, for a file too
	 *                                               large to copy.
	 */
	public function __construct( private $find, private $large ) {}

	public function getMatchDefinition(): InlineParserMatch {
		return InlineParserMatch::regex( self::ALL );
	}

	/**
	 * Takes an embed, as an image when it's one.
	 *
	 * @param InlineParserContext $context Context, at an embed.
	 */
	public function parse( InlineParserContext $context ): bool {
		$typed = $context->getFullMatch();
		if ( '[' === $typed[0] ) {
			return $this->parse_link( $context, $typed );
		}
		$context->getCursor()->advanceBy( $context->getFullMatchLength() );
		$parts   = explode( '|', substr( $typed, 3, -2 ) );
		$address = ( $this->find )( $parts[0], $typed ) ?? ( $this->large )( $parts[0], $typed );
		if ( null !== $address ) {
			$sizes = count( $parts ) > 1 && preg_match( '/^(\d+)(?:x(\d+))?$/', trim( end( $parts ) ), $found ) ? $found : array();
			$image = new Image( $address, trim( implode( '|', array_slice( $parts, 1, array() === $sizes ? null : -1 ) ) ) );
			$image->data->set( 'attributes/' . Images::TYPED, Images::pack( $typed ) );
			foreach ( array( ImageBlock::WIDTH, ImageBlock::HEIGHT ) as $index => $name ) {
				if ( isset( $sizes[ $index + 1 ] ) ) {
					$image->data->set( 'attributes/' . $name, $sizes[ $index + 1 ] );
				}
			}
			$context->getContainer()->appendChild( $image );
			return true;
		}
		$context->getContainer()->appendChild( self::as_text( $typed ) );
		return true;
	}

	/**
	 * An embed that finds nothing, as text.
	 *
	 * @param string $typed Embed as typed.
	 */
	public static function as_text( string $typed ): Node {
		$shown = self::shown( $typed );
		// HTML shows spaces in a row as one, so those are remembered.
		return $shown === $typed ? new Text( $typed ) : new HtmlInline( '<span data-md-image="' . esc_attr( Images::pack( $typed ) ) . '">' . esc_html( $shown ) . '</span>' );
	}

	/**
	 * Takes a wiki link to a file, like `[[plan.pdf]]`. The ones to documents
	 * are for `WikiLinks`.
	 *
	 * @param InlineParserContext $context Context, at the link.
	 * @param string              $typed   Link as typed.
	 */
	private function parse_link( InlineParserContext $context, string $typed ): bool {
		$parts   = explode( '|', substr( $typed, 2, -2 ), 2 );
		$name    = trim( (string) strtok( $parts[0], '#' ) );
		$address = FolderFiles::has_file_name( $name ) ? ( $this->find )( $name, $typed ) : null;
		if ( null === $address ) {
			return false;
		}
		$link = new Link( $address, trim( $parts[1] ?? $parts[0] ) );
		$link->data->set( 'attributes/' . Images::TYPED, Images::pack( $typed ) );
		$context->getCursor()->advanceBy( $context->getFullMatchLength() );
		$context->getContainer()->appendChild( $link );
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
