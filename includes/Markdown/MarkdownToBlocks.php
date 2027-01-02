<?php
/**
 * Turns Markdown into block markup.
 *
 * The Markdown is rendered to HTML with CommonMark and the GitHub
 * extensions for tables, strikethrough and task lists, then converted to
 * blocks by `HtmlToBlocks`. A fenced code block whose info string is
 * `block` holds serialized blocks and is kept as is; that's how blocks with
 * no Markdown equivalent are written. They can be any block, so what's
 * saved has to go through WordPress' filters, unless whoever wrote the file
 * may post any HTML.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlToBlocks;
use League\CommonMark\Environment\Environment;
use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\CommonMarkCoreExtension;
use League\CommonMark\Extension\Strikethrough\StrikethroughExtension;
use League\CommonMark\Extension\Table\TableExtension;
use League\CommonMark\Extension\TaskList\TaskListExtension;
use League\CommonMark\Node\Block\Document;
use League\CommonMark\Parser\MarkdownParser;
use League\CommonMark\Renderer\HtmlRenderer;

final class MarkdownToBlocks {

	/** Info string of a fence that holds serialized blocks. */
	public const BLOCK_FENCE = 'block';

	private ?MarkdownParser $parser = null;

	private Environment $environment;

	/**
	 * Reads Markdown, with links to other files pointed at their documents
	 * when it's told how to find them.
	 *
	 * @param FileLinks|null $file_links Finds what a file links to.
	 */
	public function __construct( private ?FileLinks $file_links = null ) {}

	/**
	 * Block markup for a Markdown body, blocks separated by a blank line.
	 *
	 * @param string $markdown Markdown, without front matter.
	 */
	public function convert( string $markdown ): string {
		$parts = array();
		foreach ( self::segments( $markdown ) as $segment ) {
			$blocks = 'markdown' === $segment['kind'] ? $this->read( $segment['text'] ) : $this->read_whole( $segment );
			if ( '' !== $blocks ) {
				$parts[] = $blocks;
			}
		}
		return implode( "\n\n", $parts );
	}

	/**
	 * Blocks of a segment with nothing to read as Markdown.
	 *
	 * @param array{kind:string,text:string} $segment Segment.
	 */
	private function read_whole( array $segment ): string {
		return Blocks::normalize( 'literal' === $segment['kind'] ? Literals::paragraph( $segment['text'] ) : $segment['text'] );
	}

	/**
	 * Blocks of a run of Markdown.
	 *
	 * @param string $markdown Markdown.
	 */
	private function read( string $markdown ): string {
		$to_blocks = new HtmlToBlocks( ImageBlock::build( ... ), ImageBlock::build_inline( ... ), GalleryBlock::build( ... ) );
		$blocks    = Links::restore_relative( $to_blocks->convert( $this->render( $markdown ) ) );
		return Blocks::normalize( null === $this->file_links ? $blocks : $this->file_links->settle( $blocks ) );
	}

	/**
	 * The Markdown split into runs of Markdown, the contents of `block`
	 * fences and literal text of several lines (see `Literals`), in order.
	 * Only what's at the start of a line, outside other fences, counts.
	 *
	 * @param string $markdown Markdown.
	 * @return array<int,array{kind:string,text:string}> `markdown`, `block` or
	 *         `literal`.
	 */
	private static function segments( string $markdown ): array {
		$segments = array();
		$lines    = preg_split( '/\r\n|\r|\n/', $markdown );
		$last     = count( $lines );
		$start    = 0;
		$add      = static function ( string $kind, int $from, int $to, int $edge = 0 ) use ( &$segments, $lines ): void {
			$text = implode( "\n", array_slice( $lines, $from + $edge, max( 0, $to - $from - $edge - ( $edge > 0 && preg_match( '/^[`~]{3,}\s*$/', $lines[ $to - 1 ] ) ? 1 : 0 ) ) ) );
			if ( '' !== trim( $text ) ) {
				$segments[] = array(
					'kind' => $kind,
					'text' => $text,
				);
			}
		};
		for ( $at = 0; $at < $last; $at++ ) {
			$end = Literals::end( $lines, $at );
			if ( null !== $end ) {
				$add( 'markdown', $start, $at );
				$add( 'literal', $at, $end + 1 );
				$start = $end + 1;
				$at    = $end;
				continue;
			}
			if ( ! preg_match( '/^(`{3,}|~{3,})\s*(\S*)\s*$/', $lines[ $at ], $match ) && ! preg_match( '/^ {0,3}(`{3,}(?=[^`]*$)|~{3,})()/', $lines[ $at ], $match ) ) {
				continue;
			}
			$from   = $at;
			$closes = '/^ {0,3}' . $match[1][0] . '{' . strlen( $match[1] ) . ',}\s*$/';
			do {
				++$at;
			} while ( $at < $last && ! preg_match( $closes, $lines[ $at ] ) );
			if ( self::BLOCK_FENCE === $match[2] ) {
				// An unclosed one runs to the end, as CommonMark reads it.
				$add( 'markdown', $start, $from );
				$add( 'block', $from, min( $at + 1, $last ), 1 );
				$start = min( $at + 1, $last );
			}
		}
		$add( 'markdown', $start, $last );
		return $segments;
	}

	/**
	 * Markdown as a tree, with what its blocks need to know marked in it.
	 *
	 * @param string $markdown Markdown.
	 */
	private function parse( string $markdown ): Document {
		if ( null === $this->parser ) {
			$environment = new Environment(
				array(
					'html_input'         => 'allow',
					'allow_unsafe_links' => false,
				)
			);
			$environment->addExtension( new CommonMarkCoreExtension() );
			$environment->addExtension( new StrikethroughExtension() );
			$environment->addExtension( new TableExtension() );
			$environment->addExtension( new TaskListExtension() );
			// Ahead of CommonMark's own parsers.
			$environment->addInlineParser( new Literals(), 85 );
			$environment->addInlineParser( new Images(), 35 );
			// Ahead of CommonMark's own for HTML.
			$comments = new Comments();
			$environment->addBlockStartParser( $comments, 45 );
			$environment->addEventListener( DocumentParsedEvent::class, array( $comments, 'read_text' ) );
			if ( null !== $this->file_links ) {
				$environment->addInlineParser( $this->file_links, 80 );
				$environment->addEventListener( DocumentParsedEvent::class, $this->file_links );
			}
			$environment->addEventListener( DocumentParsedEvent::class, new SourceStyle() );
			$environment->addEventListener( DocumentParsedEvent::class, array( Images::class, 'mark' ) );
			$environment->addEventListener( DocumentParsedEvent::class, new Alerts() );
			$environment->addEventListener( DocumentParsedEvent::class, array( Comments::class, 'mark' ) );
			$this->environment = $environment;
			$this->parser      = new MarkdownParser( $environment );
		}
		return $this->parser->parse( Comments::in_cells( Literals::with_footnotes( $markdown ), $this->environment ) );
	}

	/**
	 * HTML for Markdown.
	 *
	 * @param string $markdown Markdown.
	 */
	private function render( string $markdown ): string {
		$document = $this->parse( $markdown );
		$html     = ( new HtmlRenderer( $this->environment ) )->renderDocument( $document )->getContent();
		// Markdown tables can't go without a header: an empty one is none.
		$html = (string) preg_replace( '#<thead>\s*<tr>(?:\s*<th[^>]*></th>)+\s*</tr>\s*</thead>\s*(?=<tbody>)#', '', $html );
		return Links::keep_relative( Images::settle( $html ) );
	}
}
