<?php
/**
 * Turns block markup into Markdown that converts back to the same blocks.
 *
 * Each top-level block is written as plain Markdown when it has a plain
 * form: paragraphs, headings, lists and to-do lists, quotes, code,
 * separators, images and simple tables. The Markdown is then read back with
 * `MarkdownToBlocks`, and only kept when it gives the same block. Any
 * other block, or one whose Markdown doesn't come back the same, is kept
 * whole in a `block` fence, with the IDs it holds swapped for UUIDs (see
 * `References`). So nothing is lost, and the file reads as Markdown
 * wherever it can.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlTree;

final class BlocksToMarkdown {

	/** Inline formats written as Markdown. */
	private const MARKS = array(
		'strong' => '**',
		'b'      => '**',
		'em'     => '*',
		'i'      => '*',
		's'      => '~~',
		'del'    => '~~',
	);

	/** Inline formats Markdown has no syntax for, kept as inline HTML. */
	private const HTML_FORMATS = array( 'kbd', 'sup', 'sub', 'mark' );

	/** Widest table whose columns are lined up, in characters. */
	private const TABLE_WIDTH = 120;

	private MarkdownToBlocks $reader;

	/**
	 * Marker the top-level list being written must not use, because the
	 * list before it did and they'd read back as one list.
	 *
	 * @var string
	 */
	private string $avoid = '';

	/**
	 * Markdown style of the block being written (see `SourceStyle`).
	 *
	 * @var array<string,mixed>
	 */
	private array $style = array();

	/**
	 * Documents of the wiki links the block being written had as mentions,
	 * by target, so reading it back tells them from text that looks like
	 * one.
	 *
	 * @var array<string,int>
	 */
	private array $wiki_links = array();

	/**
	 * Embeds the block being written had as images, for the same reason.
	 *
	 * @var array<string,bool>
	 */
	private array $embeds = array();

	/**
	 * Files too large to copy that the block being written has a notice for,
	 * with their sizes by path. Reading it back finds these, whatever is in
	 * the folder by then.
	 *
	 * @var array<string,int>
	 */
	private array $large = array();

	/**
	 * Whether the paragraph being written has a comment and nothing else.
	 *
	 * @var bool
	 */
	private bool $is_comment = false;

	/**
	 * Marker the last list written used, like `-` or `)`.
	 *
	 * @var string
	 */
	private string $last_marker = '';

	/**
	 * The last top-level block when it was a list written as Markdown: its
	 * kind and the marker it used (`bullet:-`), or null.
	 * Only a list of the same kind right after it would merge with it.
	 *
	 * @var string|null
	 */
	private ?string $previous_list = null;

	/**
	 * How many top-level blocks the last conversion wrote as Markdown and
	 * how many went to `block` fences, by block name.
	 *
	 * @var array{markdown:array<string,int>,fenced:array<string,int>}
	 */
	public array $stats = array(
		'markdown' => array(),
		'fenced'   => array(),
	);

	/**
	 * Mentions are written as links to the files of `$links`; without it,
	 * a block with a mention is fenced.
	 *
	 * @param Links|null $links Links between the folder's files.
	 */
	public function __construct( private ?Links $links = null ) {
		$this->reader = new MarkdownToBlocks( $links?->here(), fn( string $target ): int => $this->wiki_links[ $target ] ?? 0, fn( string $target, string $typed ): ?string => isset( $this->embeds[ $typed ] ) ? $this->links?->here()->embedded( $target ) : null, $this->large_file( ... ) );
	}

	/**
	 * Markdown for a document body.
	 *
	 * @param string $content Serialized blocks.
	 */
	public function convert( string $content ): string {
		$this->stats = array(
			'markdown' => array(),
			'fenced'   => array(),
		);

		$markdown            = '';
		$last                = null;
		$was_image           = false;
		$this->previous_list = null;
		foreach ( Blocks::parse( $content ) as $block ) {
			// Blocks::parse() gives canonical blocks, which is what the
			// Markdown has to come back as.
			$part      = $this->top_level( $block );
			$markdown .= ( null === $last ? '' : self::gap( $block, $last, $part, $was_image ) ) . $part;
			$last      = $part;
			$was_image = self::is_embed( $block );
		}
		return $markdown . ( null === $last ? '' : "\n" );
	}

	/**
	 * Markdown for a top-level block, checked by reading it back.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private function top_level( array $block ): string {
		$name = $block['blockName'] ?? 'freeform';
		// Two lists in a row with the same markers read back as one list, so
		// a list after a list switches markers (`*` for `-`, `1)` for `1.`).
		$kind              = 'core/list' === $name ? ( empty( $block['attrs']['ordered'] ) ? 'bullet' : 'ordered' ) : '';
		$this->avoid       = '' !== $kind && null !== $this->previous_list && str_starts_with( $this->previous_list, $kind . ':' ) ? substr( $this->previous_list, strlen( $kind ) + 1 ) : '';
		$this->last_marker = '';
		$this->wiki_links  = array();
		$this->embeds      = array();
		$this->large       = array();
		$markdown          = $this->block( $block );
		$this->avoid       = '';
		if ( null !== $markdown && Blocks::same( $this->reader->convert( $markdown ), serialize_block( $block ) ) ) {
			$this->stats['markdown'][ $name ] = ( $this->stats['markdown'][ $name ] ?? 0 ) + 1;
			$this->previous_list              = '' === $kind ? null : $kind . ':' . $this->last_marker;
			return $markdown;
		}
		$this->previous_list = null;

		$this->stats['fenced'][ $name ] = ( $this->stats['fenced'][ $name ] ?? 0 ) + 1;
		$markup                         = serialize_block( $block );
		return $this->fence( References::out( null === $this->links ? $markup : $this->links->files_out( $markup ) ), MarkdownToBlocks::BLOCK_FENCE );
	}

	/**
	 * Plain Markdown for a block, or null when it has none.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private function block( array $block ): ?string {
		$attrs       = $block['attrs'] ?? array();
		$html        = $block['innerHTML'] ?? '';
		$this->style = (array) ( $attrs[ SourceStyle::ATTRIBUTE ] ?? array() );
		unset( $attrs[ SourceStyle::ATTRIBUTE ] );

		switch ( $block['blockName'] ?? null ) {
			case 'core/paragraph':
				$this->is_comment = '<p></p>' === Comments::without( trim( $html ) );
				$inline           = $this->element_inline( $html, 'p' );
				$this->is_comment = false;
				if ( null === $inline || array() !== $attrs ) {
					return null;
				}
				// A link to a file, alone in its paragraph, would be a file block.
				$is_link = preg_match( '#^<p><a href="([^"]*)">[^<]*</a></p>$#', trim( $html ), $link ) && FolderFiles::of_url( $link[1] ) > 0 && 'image' !== FolderFiles::kind( FolderFiles::upload( $link[1] ) ) && ! str_starts_with( $inline, '!' );
				return $this->escape_line_starts( $inline ) . ( $is_link ? FileBlock::ONLY_LINK : '' );

			case 'core/heading':
				$level  = (int) ( $attrs['level'] ?? 2 );
				$inline = $this->element_inline( $html, 'h' . $level );
				if ( null === $inline || array() !== array_diff_key( $attrs, array( 'level' => true ) ) || str_contains( $inline, "\n" ) ) {
					return null;
				}
				if ( 'setext' === ( $this->style['heading'] ?? '' ) && $level <= 2 && '' !== $inline ) {
					return $inline . "\n" . str_repeat( 1 === $level ? '=' : '-', max( 3, mb_strlen( $inline ) ) );
				}
				return str_repeat( '#', $level ) . ' ' . $inline;

			case 'core/list':
				return $this->list( $block );

			case 'core/quote':
				if ( array() !== $attrs || array() === $block['innerBlocks'] ) {
					return null;
				}
				$inner = $this->blocks( $block['innerBlocks'] );
				return null === $inner ? null : $this->prefix( $inner, '> ', '>' );

			case 'core/code':
				if ( array() !== $attrs ) {
					return null;
				}
				$root  = HtmlTree::parse_fragment( $html );
				$code  = null === $root ? null : HtmlTree::find( $root, static fn( array $node ): bool => 'code' === $node['tag'] );
				$fence = (string) ( $this->style['fence'] ?? '```' );
				return null === $code ? null : $this->fence( HtmlTree::text( $code ), (string) ( $this->style['info'] ?? '' ), $fence[0], strlen( $fence ) );

			case 'cortext/callout':
				// Only a callout read from an alert goes back as one.
				$alert = (string) ( $this->style['alert'] ?? '' );
				if ( '' === $alert || array() === $block['innerBlocks'] ) {
					return null;
				}
				$inner = $this->blocks( $block['innerBlocks'] );
				return null === $inner ? null : '> [!' . $alert . "]\n" . $this->prefix( $inner, '> ', '>' );

			case 'core/details':
				if ( array() !== array_diff_key( $attrs, array( 'showContent' => true ) ) || ! preg_match( '#<summary>(.*)</summary>#s', (string) ( $block['innerContent'][0] ?? '' ), $summary ) ) {
					return null;
				}
				$inner = $this->blocks( $block['innerBlocks'] );
				if ( null === $inner ) {
					return null;
				}
				$open = '<details' . ( empty( $attrs['showContent'] ) ? '' : ' open' ) . ">\n<summary>" . $summary[1] . "</summary>\n\n";
				return $open . ( '' === $inner ? '' : $inner . "\n\n" ) . '</details>';

			case 'core/separator':
				return array() === $attrs ? '---' : null;

			case 'core/table':
				return array() === $attrs ? $this->table( $html ) : null;

			case 'core/image':
				$image = ImageBlock::describe( $block );
				if ( null === $image ) {
					return null;
				}
				$markdown = $this->image( $image['image'] );
				if ( '' !== $image['href'] ) {
					$markdown = '[' . $markdown . '](' . self::destination( $this->image_src( ImageBlock::ITSELF === $image['href'] ? $image['image']['src'] : $image['href'] ) ) . ')';
				}
				return $markdown . ImageBlock::comment( $this->with_paths( $image['settings'] ) );

			case 'core/audio':
			case 'core/video':
			case 'core/file':
				return $this->file( $block );

			case LargeFile::BLOCK_NAME:
				return $this->notice( $block );

			case 'core/gallery':
				return $this->gallery( $block );
		}

		return null;
	}

	/**
	 * A table with its columns lined up, or null for one Markdown can't
	 * carry: with a caption, a footer, merged cells, several header rows or a
	 * column whose cells aren't all aligned the same. Markdown tables always
	 * have a header, so one without it gets an empty one, which is read back
	 * as none.
	 *
	 * @param string $html The block's HTML.
	 */
	private function table( string $html ): ?string {
		$root  = HtmlTree::parse_fragment( $html, true );
		$table = null === $root ? null : HtmlTree::find( $root, static fn( array $node ): bool => 'table' === $node['tag'] );
		$rows  = array();
		$align = array();
		foreach ( null === $table ? array() : HtmlTree::elements( $table ) as $section ) {
			foreach ( HtmlTree::elements( $section ) as $row ) {
				$cells = array();
				foreach ( HtmlTree::elements( $row ) as $cell ) {
					$inline = $this->inline( $cell['children'] );
					if ( null === $inline ) {
						return null;
					}
					$align[ count( $cells ) ] = $align[ count( $cells ) ] ?? HtmlTree::attribute( $cell, 'data-align' );
					// A cell is one line, and `|` ends it even inside code.
					$cells[] = trim( (string) preg_replace( '/(?<!\\\\)\|/', '\\\\|', str_replace( "\\\n", '<br>', $inline ) ) );
				}
				if ( 'thead' !== $section['tag'] && array() === $rows ) {
					$rows[] = array_fill( 0, count( $cells ), '' );
				}
				$rows[] = $cells;
			}
		}
		if ( array() === $rows || array() === $rows[0] ) {
			return null;
		}

		$widths = array_map( static fn( int $column ): int => max( 3, ...array_map( static fn( array $cells ): int => mb_strwidth( $cells[ $column ] ?? '' ), $rows ) ), array_keys( $rows[0] ) );
		if ( array_sum( $widths ) > self::TABLE_WIDTH ) {
			// Lining up long cells would only add blanks.
			$widths = array_fill( 0, count( $widths ), 3 );
		}
		$rules = array();
		foreach ( $widths as $column => $width ) {
			$side    = $align[ $column ] ?? '';
			$rules[] = ( in_array( $side, array( 'left', 'center' ), true ) ? ':' : '-' ) . str_repeat( '-', $width - 2 ) . ( in_array( $side, array( 'right', 'center' ), true ) ? ':' : '-' );
		}
		array_splice( $rows, 1, 0, array( $rules ) );

		$lines = array();
		foreach ( $rows as $cells ) {
			foreach ( $cells as $column => $cell ) {
				$blank            = max( 0, ( $widths[ $column ] ?? 0 ) - mb_strwidth( $cell ) );
				$before           = array(
					'right'  => $blank,
					'center' => intdiv( $blank, 2 ),
				)[ $align[ $column ] ?? '' ] ?? 0;
				$cells[ $column ] = str_repeat( ' ', $before ) . $cell . str_repeat( ' ', $blank - $before );
			}
			$lines[] = '| ' . implode( ' | ', $cells ) . ' |';
		}
		return implode( "\n", $lines );
	}

	/**
	 * Markdown for sibling blocks inside a container, or null when one of
	 * them has no plain form.
	 *
	 * @param array<int,array<string,mixed>> $blocks Parsed blocks.
	 */
	private function blocks( array $blocks ): ?string {
		$markdown  = '';
		$last      = null;
		$was_image = false;
		foreach ( $blocks as $block ) {
			$part = $this->block( $block );
			if ( null === $part ) {
				return null;
			}
			$markdown .= ( null === $last ? '' : self::gap( $block, $last, $part, $was_image ) ) . $part;
			$last      = $part;
			$was_image = self::is_embed( $block );
		}
		return $markdown;
	}

	/**
	 * A list, with to-do items as task list items and nested lists
	 * indented under their item.
	 *
	 * @param array<string,mixed> $block `core/list` block.
	 */
	private function list( array $block ): ?string {
		// Only the top-level list avoids a marker; nested ones keep theirs.
		$avoid       = $this->avoid;
		$this->avoid = '';
		$attrs       = $block['attrs'] ?? array();
		$outer       = $this->style;
		$this->style = (array) ( $attrs[ SourceStyle::ATTRIBUTE ] ?? array() );
		unset( $attrs[ SourceStyle::ATTRIBUTE ] );
		$ordered = ! empty( $attrs['ordered'] );
		$own     = (string) ( $this->style['marker'] ?? ( $ordered ? '.' : '-' ) );
		if ( $own === $avoid ) {
			$own = $ordered ? ( '.' === $own ? ')' : '.' ) : ( '-' === $own ? '*' : '-' );
		}
		$this->last_marker = $own;
		$markdown          = $this->list_lines( $block, $attrs, $ordered, $own );
		$this->style       = $outer;
		return $markdown;
	}

	/**
	 * The lines of a list with a marker.
	 *
	 * @param array<string,mixed> $block   `core/list` block.
	 * @param array<string,mixed> $attrs   Its attributes, without style.
	 * @param bool                $ordered Whether it's numbered.
	 * @param string              $own     Bullet, or a number's delimiter.
	 */
	private function list_lines( array $block, array $attrs, bool $ordered, string $own ): ?string {
		$to_do = ! empty( $attrs['toDo'] );
		$start = (int) ( $attrs['start'] ?? 1 );
		if ( array() !== array_diff_key( $attrs, array_flip( array( 'ordered', 'toDo', 'start' ) ) ) ) {
			return null;
		}

		$lines  = array();
		$number = $start;
		foreach ( $block['innerBlocks'] as $item ) {
			if ( 'core/list-item' !== $item['blockName'] || array() !== array_diff_key( $item['attrs'], array( 'checked' => true ) ) ) {
				return null;
			}

			$opening = $item['innerContent'][0] ?? '';
			$inline  = $this->element_inline( $opening . '</li>', 'li' );
			if ( null === $inline || str_contains( Comments::without( $inline ), "\n" ) ) {
				return null;
			}

			$marker = $ordered ? ( $number++ ) . $own : $own;
			if ( $to_do ) {
				$marker .= ! empty( $item['attrs']['checked'] ) ? ' [x]' : ' [ ]';
			}
			// Only a comment can have more lines.
			$text = $marker . ( '' === $inline ? '' : ' ' . str_replace( "\n", "\n" . str_repeat( ' ', $ordered ? strlen( $number - 1 . $own ) + 1 : 2 ), $inline ) );

			$nested = array();
			foreach ( $item['innerBlocks'] as $child ) {
				$markdown = 'core/list' === $child['blockName'] ? $this->list( $child ) : null;
				if ( null === $markdown ) {
					return null;
				}
				$nested[] = $markdown;
			}

			$lines[] = array() === $nested ? $text : $text . "\n" . $this->prefix( implode( "\n", $nested ), str_repeat( ' ', strlen( $marker ) + 1 ), '' );
		}

		return array() === $lines ? null : implode( "\n", $lines );
	}

	/**
	 * Markdown for the inline content of the first element with a tag in
	 * an HTML fragment, or null when it holds markup Markdown can't carry.
	 *
	 * @param string $html HTML fragment.
	 * @param string $tag  Lowercase tag name.
	 */
	private function element_inline( string $html, string $tag ): ?string {
		$root    = HtmlTree::parse_fragment( trim( $html ), true );
		$element = null === $root ? null : HtmlTree::find( $root, static fn( array $node ): bool => $tag === $node['tag'] );
		return null === $element ? null : $this->inline( $element['children'] );
	}

	/**
	 * Markdown for inline nodes, or null for markup with no Markdown form,
	 * like a mention or a styled span.
	 *
	 * @param array $nodes Inline nodes.
	 */
	private function inline( array $nodes ): ?string {
		$out = '';
		foreach ( $nodes as $node ) {
			$markdown = $this->inline_node( $node );
			if ( null === $markdown ) {
				return null;
			}
			$out .= $markdown;
		}
		return $out;
	}

	/**
	 * Markdown for one inline node.
	 *
	 * @param array|string $node Node.
	 */
	private function inline_node( $node ): ?string {
		if ( is_string( $node ) ) {
			return $this->text( $node );
		}

		$tag = $node['tag'];
		if ( HtmlTree::COMMENT === $tag ) {
			return Comments::markdown( $node['attributes']['text'], (array) ( $this->style['comments'] ?? array() ), $this->is_comment );
		}
		if ( array() !== $node['attributes'] && ! in_array( $tag, array( 'a', 'img' ), true ) ) {
			return null;
		}

		if ( isset( self::MARKS[ $tag ] ) ) {
			$inner = $this->inline( $node['children'] );
			$mark  = self::MARKS[ $tag ];
			if ( '*' === $mark && '_' === ( $this->style['em'] ?? '' ) ) {
				$mark = '_';
			} elseif ( '**' === $mark && '__' === ( $this->style['strong'] ?? '' ) ) {
				$mark = '__';
			}
			return null === $inner || '' === trim( $inner ) ? null : $mark . $inner . $mark;
		}

		if ( in_array( $tag, self::HTML_FORMATS, true ) ) {
			$inner = $this->inline( $node['children'] );
			return null === $inner ? null : "<{$tag}>{$inner}</{$tag}>";
		}

		switch ( $tag ) {
			case 'code':
				return $this->code_span( HtmlTree::text( $node ) );

			case 'br':
				return "\\\n";

			case 'a':
				$mentioned = Links::mentioned( $node['attributes'] );
				$wiki_link = $mentioned > 0 ? $this->wiki_link( $mentioned ) : null;
				if ( null !== $wiki_link ) {
					$this->wiki_links[ trim( (string) strtok( $wiki_link, '|#' ) ) ] = $mentioned;
					return '[[' . $wiki_link . ']]';
				}
				if ( $mentioned > 0 ) {
					$href  = null === $this->links ? null : $this->links->href( $mentioned );
					$inner = null === $href ? null : $this->inline( $node['children'] );
					return null === $inner ? null : '[' . $inner . '](' . self::destination( $href ) . ')';
				}
				if ( array( 'href' ) !== array_keys( $node['attributes'] ) ) {
					return null;
				}
				$inner = $this->inline( $node['children'] );
				return null === $inner ? null : $this->typed_link( $node ) ?? '[' . $inner . '](' . self::destination( $this->image_src( HtmlTree::attribute( $node, 'href' ) ) ) . ')';

			case 'img':
				$image = ImageBlock::describe_inline( $node );
				return null === $image ? null : $this->image( $image );
		}

		return null;
	}

	/**
	 * An audio, video or file block (see `FileBlock`), or null when Markdown
	 * can't say all it has or its file isn't in the folder.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private function file( array $block ): ?string {
		$file = FileBlock::describe( $block );
		$href = null === $file || null === $this->links ? null : $this->links->attachment_href( $file['id'] );
		if ( null === $href ) {
			return null;
		}
		$settings = $file['settings'];
		if ( isset( $settings['poster'] ) ) {
			$settings['poster'] = $this->links->attachment_path( FolderFiles::of_url( $settings['poster'] ) ) ?? $settings['poster'];
		}
		$comment = FileBlock::comment( $file['kind'], $this->with_paths( $settings ) );
		$says    = static fn( ?array $one ): ?array => null === $one ? null : array_diff_key(
			$one,
			array(
				'address'  => true,
				'settings' => true,
			)
		);
		$typed   = $this->typed(
			$file['id'],
			function ( string $markdown ) use ( $file, $says ): bool {
				$blocks = Blocks::parse( $this->reader->convert( $markdown ) );
				return 1 === count( $blocks ) && $says( FileBlock::describe( $blocks[0] ) ) === $says( $file );
			}
		);
		if ( null !== $typed ) {
			return $typed . $comment;
		}
		if ( 'file' === $file['kind'] && 0 === $file['height'] ) {
			return '[' . self::escape( $file['label'] ) . '](' . self::destination( $href ) . ')' . $comment;
		}
		return Images::markdown(
			array(
				'src'    => $href . FileBlock::fragment( $file['height'] ),
				'alt'    => 'file' === $file['kind'] ? $file['label'] : rawurldecode( basename( $href ) ),
				'title'  => $file['caption'],
				'width'  => '',
				'height' => '',
			)
		) . $comment;
	}

	/**
	 * What a notice about a file too large to copy stands for, as it was
	 * typed while that still leads to the file.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private function notice( array $block ): ?string {
		$file = LargeFile::describe( $block );
		if ( null === $file || null === $this->links ) {
			return null;
		}
		$this->large[ $file['path'] ] = $file['size'];

		$settings = $file['settings'];
		$comment  = 'image' === $file['kind'] ? ImageBlock::comment( $settings ) : FileBlock::comment( $file['kind'], $settings );
		$typed    = $this->typed(
			0,
			function ( string $markdown ) use ( $file ): bool {
				$blocks = Blocks::parse( $this->reader->convert( $markdown ) );
				return 1 === count( $blocks ) && array( 'settings' => array() ) + (array) LargeFile::describe( $blocks[0] ) === array( 'settings' => array() ) + $file;
			}
		);
		return ( $typed ?? Images::markdown( array( 'src' => $this->links->address( $file['path'] ) . $file['anchor'] ) + $file['image'] ) ) . $comment;
	}

	/**
	 * The file with a notice in the block being written that an address or
	 * an embed is of (see `MarkdownToBlocks`).
	 *
	 * @param string $target Address, or an embed's name or path.
	 * @param string $typed  The whole embed, or empty for an address.
	 * @return array{path:string,size:int}|null
	 */
	private function large_file( string $target, string $typed ): ?array {
		if ( '' !== $typed && ! isset( $this->embeds[ $typed ] ) ) {
			return null;
		}
		foreach ( $this->large as $path => $size ) {
			if ( $this->links?->here()->leads_to( $target, (string) $path, '' !== $typed ) ) {
				return array(
					'path' => (string) $path,
					'size' => $size,
				);
			}
		}
		return null;
	}

	/**
	 * A gallery (see `GalleryBlock`), or null when Markdown can't say all it
	 * has.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private function gallery( array $block ): ?string {
		$settings = GalleryBlock::settings( $block );
		$markdown = '';
		foreach ( null === $settings ? array() : $block['innerBlocks'] as $index => $image ) {
			$part = $this->block( $image );
			if ( null === $part ) {
				return null;
			}
			$gap       = (string) ( $image['attrs'][ SourceStyle::ATTRIBUTE ]['gap'] ?? '' );
			$markdown .= ( 0 === $index ? '' : ( '' !== $gap && '' === trim( $gap, " \t" ) ? $gap : "\n" ) ) . $part;
		}
		return null === $settings ? null : $markdown . GalleryBlock::comment( $this->with_paths( $settings ) );
	}

	/**
	 * What a block's comment says, with the files its rich text links to by
	 * their path.
	 *
	 * @param array<string,mixed> $settings Settings.
	 * @return array<string,mixed>
	 */
	private function with_paths( array $settings ): array {
		foreach ( null === $this->links ? array() : array( 'caption', 'name' ) as $name ) {
			if ( isset( $settings[ $name ] ) ) {
				$settings[ $name ] = $this->links->files_out( $settings[ $name ] );
			}
		}
		return $settings;
	}

	/**
	 * A link to a file as it was typed, while it's still the same one with
	 * the same text, or null.
	 *
	 * @param array $node Link element.
	 */
	private function typed_link( array $node ): ?string {
		$href = HtmlTree::attribute( $node, 'href' );
		$id   = FolderFiles::of_url( $href );
		if ( 0 === $id && ! Links::is_relative( $href ) ) {
			return null;
		}
		// With something before it, it's never a block of its own.
		$expected = '<!-- wp:paragraph --><p>x ' . HtmlTree::html( $node ) . '</p><!-- /wp:paragraph -->';
		return $this->typed( $id, fn( string $markdown ): bool => Blocks::same( $this->reader->convert( 'x ' . $markdown ), $expected ) );
	}

	/**
	 * What was typed for a file in the block being written, if some of it
	 * still says the same. Each is used once.
	 *
	 * @param int                   $id   Attachment ID.
	 * @param callable(string):bool $says Whether it does.
	 */
	private function typed( int $id, callable $says ): ?string {
		foreach ( (array) ( $this->style['images'] ?? array() ) as $index => $packed ) {
			$typed   = Images::unpack( (string) $packed );
			$is_wiki = 1 === preg_match( '/^!?\[\[/', $typed );
			foreach ( array_filter( array( $typed, $is_wiki ? $this->links?->embed_again( $typed, $id ) : null ) ) as $markdown ) {
				$embeds       = $this->embeds;
				$this->embeds = $is_wiki ? array( $markdown => true ) + $embeds : $embeds;
				if ( $says( $markdown ) ) {
					unset( $this->style['images'][ $index ] );
					return $markdown;
				}
				$this->embeds = $embeds;
			}
		}
		return null;
	}

	/**
	 * An image, as it was typed in the file while it's still the same one.
	 *
	 * @param array<string,string> $image Image (see `ImageBlock::describe()`).
	 */
	private function image( array $image ): string {
		$parts = self::image_parts( $image );
		$src   = $this->image_src( $image['src'] );
		foreach ( (array) ( $this->style['images'] ?? array() ) as $index => $packed ) {
			$typed    = Images::unpack( (string) $packed );
			$is_embed = str_starts_with( $typed, '![[' );
			foreach ( array_filter( array( $typed, $is_embed ? $this->links?->embed_again( $typed, FolderFiles::of_url( $image['src'] ) ) : null ) ) as $markdown ) {
				$embeds       = $this->embeds;
				$this->embeds = $is_embed ? array( $markdown => true ) + $embeds : $embeds;
				$block        = Blocks::parse( $this->reader->convert( $markdown ) )[0] ?? null;
				$found        = 'core/image' === ( $block['blockName'] ?? '' ) ? ImageBlock::describe( $block ) : null;
				if ( null !== $found && self::image_parts( $found['image'] ) === $parts ) {
					unset( $this->style['images'][ $index ] );
					return $markdown;
				}
				$this->embeds = $embeds;
			}
		}
		return Images::markdown( array( 'src' => $src ) + $image );
	}

	/**
	 * What tells an image from another. The sizes of one have an address
	 * each, and are the same image.
	 *
	 * @param array<string,string> $image Image.
	 * @return array<string,string>
	 */
	private static function image_parts( array $image ): array {
		$id = FolderFiles::of_url( $image['src'] );
		return $id > 0 ? array( 'src' => '#' . $id ) + $image : $image;
	}

	/**
	 * An image's address as the file has it: from there to its file.
	 *
	 * @param string $src Address.
	 */
	private function image_src( string $src ): string {
		return ( null === $this->links ? null : $this->links->attachment_href( FolderFiles::of_url( $src ) ) ) ?? $src;
	}

	/**
	 * Text, with the files embedded in it as they were typed.
	 *
	 * @param string $text Plain text.
	 */
	private function text( string $text ): string {
		$parts = preg_split( '/(' . Embeds::PATTERN . ')/', $text, -1, PREG_SPLIT_DELIM_CAPTURE );
		foreach ( $parts as $index => $part ) {
			if ( 0 === $index % 2 ) {
				$parts[ $index ] = self::escape( $part );
				continue;
			}
			foreach ( (array) ( $this->style['images'] ?? array() ) as $packed ) {
				$typed = Images::unpack( (string) $packed );
				if ( Embeds::shown( $typed ) === $part ) {
					$parts[ $index ] = $typed;
				}
			}
		}
		return implode( '', $parts );
	}

	/**
	 * Whether a block is one that can share a paragraph with images.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 */
	private static function is_embed( array $block ): bool {
		return in_array( $block['blockName'], array( 'core/image', LargeFile::BLOCK_NAME ), true ) || in_array( $block['blockName'], FileBlock::BLOCKS, true );
	}

	/**
	 * What goes between two blocks. Images that shared a paragraph in the
	 * file still do, with the comments next to them.
	 *
	 * @param array<string,mixed> $block     The second block.
	 * @param string              $before    Markdown of the first one.
	 * @param string              $after     Markdown of the second one.
	 * @param bool                $was_image Whether the first one is an image.
	 */
	private static function gap( array $block, string $before, string $after, bool $was_image ): string {
		$gap      = (string) ( $block['attrs'][ SourceStyle::ATTRIBUTE ]['gap'] ?? '' );
		$is_image = static fn( string $markdown ): bool => (bool) preg_match( '/^\[?!\[/', $markdown );
		$comments = ( '' === Comments::without( $before ) ? 1 : 0 ) + ( '' === Comments::without( $after ) ? 1 : 0 );
		$images   = ( $was_image && $is_image( $before ) ? 1 : 0 ) + ( self::is_embed( $block ) && $is_image( $after ) ? 1 : 0 );
		return '' !== $gap && '' === trim( $gap, " \t\n|" ) && $images > 0 && 2 === $images + $comments ? str_replace( '|', '', $gap ) : "\n\n";
	}

	/**
	 * A mention that was a wiki link in the file, as it was typed, or null.
	 * When the block has several to the same document, each one is used once,
	 * in order.
	 *
	 * @param int $document_id Mentioned document.
	 */
	private function wiki_link( int $document_id ): ?string {
		foreach ( (array) ( $this->style['wiki'] ?? array() ) as $index => $link ) {
			if ( ! is_array( $link ) || (int) ( $link[0] ?? 0 ) !== $document_id ) {
				continue;
			}
			unset( $this->style['wiki'][ $index ] );
			// Saving a block can escape `&` in its attributes.
			$typed = html_entity_decode( (string) ( $link[1] ?? '' ), ENT_QUOTES | ENT_HTML5 );
			return null === $this->links ? $typed : $this->links->wiki_link( $document_id, $typed );
		}
		return null;
	}

	/**
	 * A code span long enough to hold the backticks in its text.
	 *
	 * @param string $text Code text.
	 */
	private function code_span( string $text ): string {
		preg_match_all( '/`+/', $text, $runs );
		$longest = max( array( 0, ...array_map( 'strlen', $runs[0] ) ) );
		$ticks   = str_repeat( '`', $longest + 1 );
		$pad     = str_starts_with( $text, '`' ) || str_ends_with( $text, '`' ) ? ' ' : '';
		return $ticks . $pad . $text . $pad . $ticks;
	}

	/**
	 * A fenced code block holding text, with a fence of the given character
	 * and at least the given length, longer than any run of it in the text.
	 *
	 * @param string $text   Text.
	 * @param string $info   Info string.
	 * @param string $char   Fence character, `` ` `` or `~`.
	 * @param int    $length Shortest fence.
	 */
	private function fence( string $text, string $info, string $char = '`', int $length = 3 ): string {
		preg_match_all( '/^' . preg_quote( $char, '/' ) . '{3,}/m', $text, $runs );
		$fence = str_repeat( $char, max( array( $length, ...array_map( static fn( string $run ): int => strlen( $run ) + 1, $runs[0] ) ) ) );
		return $fence . $info . "\n" . $text . "\n" . $fence;
	}

	/**
	 * A link destination, in angle brackets when it has spaces or
	 * parentheses.
	 *
	 * @param string $url URL.
	 */
	public static function destination( string $url ): string {
		return preg_match( '/[\s()<>]/', $url ) ? '<' . str_replace( array( '<', '>' ), array( '%3C', '%3E' ), $url ) . '>' : $url;
	}

	/**
	 * Text with Markdown's inline syntax escaped.
	 *
	 * @param string $text Plain text.
	 */
	public static function escape( string $text ): string {
		$text = (string) preg_replace( '/([\\\\`*_\[\]<>~|])/', '\\\\$1', $text );
		// Wiki links (`[[Plan]]`) typed as text stay as typed, so other
		// editors follow them; one that finds a document becomes a mention
		// when the file is next read. One with something in it that could
		// read as formatting stays escaped.
		$text = (string) preg_replace_callback(
			'/\\\\\[\\\\\[((?:[^\[\]\\\\]|\\\\[^\[\]])+)\\\\\]\\\\\](?!\\\\?[(\[])/',
			static function ( array $found ): string {
				$typed = (string) preg_replace( '/\\\\(\|)|(?<=[\p{L}\p{N}])\\\\(_)(?=[\p{L}\p{N}])/u', '$1$2', $found[1] );
				return str_contains( $typed, '\\' ) ? $found[0] : '[[' . $typed . ']]';
			},
			$text
		);
		// Something that reads as an entity, like `&copy;`, keeps its text.
		return (string) preg_replace( '/&(?=#?[a-zA-Z0-9]+;)/', '\\\\&', $text );
	}

	/**
	 * Escapes what would start a heading, list, quote or rule at the start
	 * of a line of paragraph text.
	 *
	 * @param string $markdown Paragraph Markdown.
	 */
	private function escape_line_starts( string $markdown ): string {
		// Not in comments, which can have several lines.
		$markdown = (string) preg_replace( '/<!--(?s:.*?)-->(*SKIP)(*F)|^( {0,3})([#>+=-])/m', '$1\\\\$2', $markdown );
		return (string) preg_replace( '/<!--(?s:.*?)-->(*SKIP)(*F)|^( {0,3}\d+)([.)])/m', '$1\\\\$2', $markdown );
	}

	/**
	 * Prefixes every line, with a different prefix for blank lines.
	 *
	 * @param string $text   Text.
	 * @param string $prefix Prefix for lines with text.
	 * @param string $blank  Prefix for blank lines.
	 */
	private function prefix( string $text, string $prefix, string $blank ): string {
		return implode(
			"\n",
			array_map( static fn( string $line ): string => '' === $line ? $blank : $prefix . $line, explode( "\n", $text ) )
		);
	}
}
