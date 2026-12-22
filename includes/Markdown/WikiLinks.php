<?php
/**
 * Reads wiki links (`[[Plan]]`, `[[Plan|text]]`, `[[Folder/Plan#Part]]`)
 * in a Markdown file as mentions.
 *
 * A wiki link names a document by its file name, the way Obsidian and other
 * Markdown editors do. One that finds its document becomes a link the
 * mention step picks up (see `Links::mentions()`), and its block remembers
 * the link as typed in `markdownStyle`, so the file gets it back as typed.
 * One that finds nothing stays as text, and the app can offer to create
 * the document.
 *
 * The idea comes from Whitman (https://github.com/bacoords/whitman); no
 * code is taken from it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Inline\Code;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Node\Inline\Text;

final class WikiLinks {

	/** A wiki link: target, then an optional `#part` and `|text`. */
	public const PATTERN = '/\[\[([^\[\]|#\n]+)(#[^\[\]|\n]*)?(?:\|([^\[\]\n]+))?\]\]/';

	/**
	 * Wiki links resolve with the given function, which takes the target as
	 * typed and returns a document ID, or 0.
	 *
	 * @param callable(string):int $resolve Finds a document by name.
	 */
	public function __construct( private $resolve ) {}

	/**
	 * Turns the wiki links of a parsed document that find a document into
	 * links to it.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public function __invoke( DocumentParsedEvent $event ): void {
		$texts = array();
		foreach ( $event->getDocument()->iterator() as $node ) {
			if ( $node instanceof Text && ! $node->parent() instanceof Link && ! $node->parent() instanceof Code && str_contains( $node->getLiteral(), '[[' ) ) {
				$texts[] = $node;
			}
		}
		foreach ( $texts as $text ) {
			$this->split( $text );
		}
	}

	/**
	 * Splits a text node around the wiki links in it that find a document.
	 *
	 * @param Text $text Text node.
	 */
	private function split( Text $text ): void {
		$literal = $text->getLiteral();
		if ( ! preg_match_all( self::PATTERN, $literal, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE ) ) {
			return;
		}

		$parts = array();
		$from  = 0;
		foreach ( $matches as $match ) {
			$id = (int) ( $this->resolve )( trim( $match[1][0] ) );
			if ( $id <= 0 ) {
				continue;
			}
			$raw   = substr( $match[0][0], 2, -2 );
			$label = trim( $match[3][0] ?? '' );
			$label = '' === $label ? trim( $match[1][0] ) : $label;
			$link  = new Link( Links::PLACEHOLDER . $id, $label );
			$link->data->set( 'attributes/data-md-wiki', $raw );
			$link->data->set( 'attributes/data-md-wiki-id', (string) $id );
			$parts[] = substr( $literal, $from, $match[0][1] - $from );
			$parts[] = $link;
			$from    = $match[0][1] + strlen( $match[0][0] );
		}
		if ( array() === $parts ) {
			return;
		}
		$parts[] = substr( $literal, $from );

		foreach ( $parts as $part ) {
			if ( is_string( $part ) ) {
				if ( '' !== $part ) {
					$text->insertBefore( new Text( $part ) );
				}
				continue;
			}
			$text->insertBefore( $part );
		}
		$text->detach();
	}
}
