<?php
/**
 * Turns Markdown into block markup.
 *
 * The Markdown is rendered to HTML with CommonMark and the GitHub
 * extensions for tables, strikethrough and task lists, then converted to
 * blocks by `HtmlToBlocks`, the same converter live collections use. A
 * fenced code block whose info string is `block` holds serialized blocks
 * and is kept as is; that's how blocks with no Markdown equivalent are
 * written.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlToBlocks;
use Cortext\Html\HtmlTree;
use League\CommonMark\Environment\Environment;
use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\CommonMarkCoreExtension;
use League\CommonMark\Extension\Strikethrough\StrikethroughExtension;
use League\CommonMark\Extension\Table\TableExtension;
use League\CommonMark\Extension\TaskList\TaskListExtension;
use League\CommonMark\MarkdownConverter;

final class MarkdownToBlocks {

	/** Info string of a fence that holds serialized blocks. */
	public const BLOCK_FENCE = 'block';

	private ?MarkdownConverter $converter = null;

	/**
	 * Links to files of `$links` become mentions; without it, they stay
	 * links.
	 *
	 * @param Links|null                                                $links Links between the folder's files.
	 * @param callable(string):int|null                                 $wiki  Finds the document a wiki link
	 *                                                                         names; `$links` does by
	 *                                                                         default.
	 * @param callable(string,string):?string|null                      $embed Finds the image an
	 *                                                              embed names; `$links` does by
	 *                                                              default.
	 * @param callable(string,string):?array{path:string,size:int}|null $large Finds the
	 *                                         file too large to copy an address
	 *                                         is of, or an embed, given as it
	 *                                         was typed; `$links` does by
	 *                                         default.
	 */
	public function __construct( private ?Links $links = null, $wiki = null, $embed = null, $large = null ) {
		$this->wiki  = $wiki ?? ( null === $links ? null : array( $links, 'wiki' ) );
		$this->embed = $embed ?? static fn( string $target ): ?string => $links?->embedded( $target );
		$this->large = $large ?? static fn( string $target, string $typed ): ?array => $links?->large( $target, '' !== $typed );
	}

	/**
	 * Finds a file too large to copy, or null when there's none.
	 *
	 * @var callable(string,string):?array{path:string,size:int}
	 */
	private $large;

	/**
	 * Finds the address of the image an embed names, or null to leave it as
	 * text.
	 *
	 * @var callable(string,string):?string
	 */
	private $embed;

	/**
	 * Finds the document a wiki link names, or null to leave wiki links as text.
	 *
	 * @var callable(string):int|null
	 */
	private $wiki;

	/**
	 * Block markup for a Markdown body, blocks separated by a blank line.
	 *
	 * @param string $markdown Markdown, without front matter.
	 */
	public function convert( string $markdown ): string {
		$parts = array();
		foreach ( $this->segments( $markdown ) as $segment ) {
			$blocks = $segment['raw']
				? Blocks::normalize( $this->fenced( $segment['text'] ) )
				: Blocks::normalize( Links::mentions( $this->blocks( $this->html( $segment['text'] ) ) ) );
			if ( '' !== $blocks ) {
				$parts[] = $blocks;
			}
		}
		return implode( "\n\n", $parts );
	}

	/**
	 * Block markup for HTML from Markdown.
	 *
	 * @param string $html HTML.
	 */
	private function blocks( string $html ): string {
		return ( new HtmlToBlocks(
			fn( array $node, string $href ): array => $this->notice( $node, $href ) ?? ( null !== $this->links && '' !== HtmlTree::attribute( $node, FileBlock::KIND ) ? FileBlock::build( $node, $this->links ) : ImageBlock::build( $node, $href, $this->links ) ),
			fn( array $node ): string => ImageBlock::build_inline( $node, $this->links ),
			fn( array $images, string $settings ): array => GalleryBlock::build( $images, $settings, $this->links )
		) )->convert( $html );
	}

	/**
	 * The notice for a file too large to copy, or null for any other. An
	 * image with a link around it stays one, to keep the link.
	 *
	 * @param array  $node Image or link element.
	 * @param string $href Link around it, if any.
	 */
	private function notice( array $node, string $href ): ?array {
		$file = 'img' === $node['tag'] && '' === $href ? ( $this->large )( Links::original( HtmlTree::attribute( $node, 'src' ) ), '' ) : null;
		return null === $file ? null : LargeFile::build( $node, $file );
	}

	/**
	 * The blocks in a fence, with IDs and addresses of this workspace.
	 *
	 * @param string $markup Serialized blocks.
	 */
	private function fenced( string $markup ): string {
		$markup = References::in( $markup );
		return null === $this->links ? $markup : $this->links->files_in( $markup );
	}

	/**
	 * The Markdown split into runs of Markdown and the contents of `block`
	 * fences, in order. Only fences at the start of a line, outside other
	 * fences, count.
	 *
	 * @param string $markdown Markdown.
	 * @return array<int,array{raw:bool,text:string}>
	 */
	private function segments( string $markdown ): array {
		$segments = array();
		$buffer   = array();
		$fence    = null;
		$raw      = array();

		foreach ( preg_split( '/\r\n|\r|\n/', $markdown ) as $line ) {
			if ( null === $fence ) {
				if ( preg_match( '/^(`{3,}|~{3,})\s*(\S*)\s*$/', $line, $match ) ) {
					if ( self::BLOCK_FENCE === $match[2] ) {
						$segments[] = array(
							'raw'  => false,
							'text' => implode( "\n", $buffer ),
						);
						$buffer     = array();
						$fence      = array( $match[1], true );
						continue;
					}
					$fence = array( $match[1], false );
				}
				$buffer[] = $line;
				continue;
			}

			list( $marker, $is_block ) = $fence;
			$closes                    = (bool) preg_match( '/^' . preg_quote( $marker[0], '/' ) . '{' . strlen( $marker ) . ',}\s*$/', $line );
			if ( $is_block ) {
				if ( $closes ) {
					$segments[] = array(
						'raw'  => true,
						'text' => implode( "\n", $raw ),
					);
					$raw        = array();
					$fence      = null;
				} else {
					$raw[] = $line;
				}
				continue;
			}

			$buffer[] = $line;
			if ( $closes ) {
				$fence = null;
			}
		}

		if ( array() !== $raw ) {
			// An unclosed block fence runs to the end, as CommonMark reads it.
			$segments[] = array(
				'raw'  => true,
				'text' => implode( "\n", $raw ),
			);
		}
		$segments[] = array(
			'raw'  => false,
			'text' => implode( "\n", $buffer ),
		);

		return array_values( array_filter( $segments, static fn( array $segment ): bool => '' !== trim( $segment['text'] ) ) );
	}

	/**
	 * HTML for Markdown.
	 *
	 * @param string $markdown Markdown.
	 */
	private function html( string $markdown ): string {
		if ( null === $this->converter ) {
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
			// Ahead of CommonMark's own parsers for `]` and `![`.
			$environment->addInlineParser( new Images(), 35 );
			$environment->addInlineParser( new Embeds( $this->embed, $this->large_embed( ... ) ), 35 );
			// Ahead of CommonMark's own for HTML.
			$comments = new Comments();
			$environment->addBlockStartParser( $comments, 45 );
			$environment->addEventListener( DocumentParsedEvent::class, array( $comments, 'read_text' ) );
			$environment->addEventListener( DocumentParsedEvent::class, new SourceStyle() );
			$environment->addEventListener( DocumentParsedEvent::class, new FileBlock( $this->links, $this->large ) );
			$environment->addEventListener( DocumentParsedEvent::class, array( Images::class, 'mark' ) );
			$environment->addEventListener( DocumentParsedEvent::class, new Alerts() );
			if ( null !== $this->wiki ) {
				$environment->addEventListener( DocumentParsedEvent::class, new WikiLinks( $this->wiki ) );
			}
			$environment->addEventListener( DocumentParsedEvent::class, array( Comments::class, 'mark' ) );
			$this->converter = new MarkdownConverter( $environment );
		}

		$html = (string) $this->converter->convert( Comments::in_cells( $markdown, $this->converter->getEnvironment() ) );
		// Markdown tables can't go without a header: an empty one is none.
		$html = (string) preg_replace( '#<thead>\s*<tr>(?:\s*<th[^>]*></th>)+\s*</tr>\s*</thead>\s*(?=<tbody>)#', '', $html );
		return Links::keep_relative( Images::settle( null === $this->links ? $html : $this->links->mark( $html ), $this->links, $this->large ) );
	}

	/**
	 * The address of the file an embed names, when it's too large to copy.
	 *
	 * @param string $target Name or path, as typed.
	 * @param string $typed  The whole embed.
	 */
	private function large_embed( string $target, string $typed ): ?string {
		$file = null === $this->links ? null : ( $this->large )( $target, $typed );
		return null === $file ? null : $this->links->address( $file['path'] );
	}
}
