<?php
/**
 * Turns block markup into Markdown that converts back to the same blocks.
 *
 * Each top-level block is written as plain Markdown when it has a plain
 * form: paragraphs, headings, lists and to-do lists, quotes, code,
 * separators, images and simple tables. The Markdown is then read back with
 * `MarkdownToBlocks`, and only kept when it gives the same block. Any
 * other block, or one whose Markdown doesn't come back the same, is kept
 * whole in a `block` fence. So nothing is lost, and the file reads as
 * Markdown wherever it can.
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
	 * Markers the top-level list being written must not use, because a list
	 * next to it does and they'd read back as one list.
	 *
	 * @var string[]
	 */
	private array $avoid = array();

	/**
	 * Whether text that other apps give a meaning (see `Literals`) is
	 * escaped like any other, since as it is it doesn't read back the same.
	 *
	 * @var bool
	 */
	private bool $is_strict = false;

	/**
	 * Markdown style of the block being written (see `SourceStyle`).
	 *
	 * @var array<string,mixed>
	 */
	private array $style = array();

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

	public function __construct() {
		$this->reader = new MarkdownToBlocks();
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

		$this->previous_list = null;
		// Blocks::parse() gives canonical blocks, which is what the Markdown
		// has to come back as.
		$blocks = Blocks::parse( $content );
		$parts  = array_map( array( $this, 'top_level' ), $blocks );
		foreach ( preg_grep( Literals::OPENS, $parts ) as $at => $part ) {
			$parts[ $at ] = $this->apart( $blocks[ $at ], $part, self::join( array_slice( $blocks, $at + 1 ), array_slice( $parts, $at + 1 ) ) );
		}
		return self::join( $blocks, $parts ) . ( array() === $parts ? '' : "\n" );
	}

	/**
	 * Blocks written as Markdown, one after the other. Images that shared a
	 * paragraph in the file still do, with the comments next to them.
	 *
	 * @param array[]  $blocks Parsed blocks.
	 * @param string[] $parts  Markdown of each.
	 */
	private static function join( array $blocks, array $parts ): string {
		$is_image = static fn( int $at ): bool => 'core/image' === $blocks[ $at ]['blockName'] && preg_match( '/^\[?!\[/', $parts[ $at ] );
		$is_near  = static fn( int $at ): bool => $is_image( $at ) || '' === Comments::without( $parts[ $at ] );
		$markdown = '';
		foreach ( $parts as $at => $part ) {
			$gap = (string) ( $blocks[ $at ]['attrs'][ SourceStyle::ATTRIBUTE ]['gap'] ?? '' );
			if ( $at > 0 ) {
				$is_one    = '' !== $gap && '' === trim( $gap, " \t\n|" ) && ( $is_image( $at - 1 ) || $is_image( $at ) ) && $is_near( $at - 1 ) && $is_near( $at );
				$markdown .= $is_one ? str_replace( '|', '', $gap ) : "\n\n";
			}
			$markdown .= $part;
		}
		return $markdown;
	}

	/**
	 * A block's Markdown that doesn't take in what comes after it: a lone
	 * `%%` or `$$` in the text would go on to the next one in the file.
	 *
	 * @param array<string,mixed> $block    Parsed block.
	 * @param string              $markdown Its Markdown.
	 * @param string              $after    The rest of the file.
	 */
	private function apart( array $block, string $markdown, string $after ): string {
		$own    = explode( "\n", $markdown );
		$lines  = explode( "\n", $markdown . "\n\n" . $after );
		$last   = count( $own );
		$is_new = false;
		for ( $at = 0; $at < $last; $at++ ) {
			$end = Literals::end( $lines, $at );
			if ( null !== $end && $end >= $last ) {
				$own[ $at ] = (string) preg_replace( '/^ */', '$0\\\\', $own[ $at ] );
				$is_new     = true;
			} elseif ( null !== $end ) {
				$at = $end;
			}
		}
		$escaped = implode( "\n", $own );
		if ( ! $is_new || str_starts_with( $markdown, '```' ) || str_starts_with( $markdown, '~~~' ) ) {
			return $markdown;
		}
		return Blocks::same( $this->reader->convert( $escaped ), serialize_block( $block ) ) ? $escaped : $this->fence( serialize_block( $block ), MarkdownToBlocks::BLOCK_FENCE );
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
		$avoid             = '' !== $kind && null !== $this->previous_list && str_starts_with( $this->previous_list, $kind . ':' ) ? array( substr( $this->previous_list, strlen( $kind ) + 1 ) ) : array();
		$this->last_marker = '';
		foreach ( array( false, true ) as $is_strict ) {
			$this->is_strict = $is_strict;
			$this->avoid     = $avoid;
			$markdown        = $this->block( $block );
			$this->avoid     = array();
			$this->is_strict = false;
			if ( null !== $markdown && Blocks::same( $this->reader->convert( $markdown ), serialize_block( $block ) ) ) {
				$this->stats['markdown'][ $name ] = ( $this->stats['markdown'][ $name ] ?? 0 ) + 1;
				$this->previous_list              = '' === $kind ? null : $kind . ':' . $this->last_marker;
				return $markdown;
			}
		}
		$this->previous_list = null;

		$this->stats['fenced'][ $name ] = ( $this->stats['fenced'][ $name ] ?? 0 ) + 1;
		return $this->fence( serialize_block( $block ), MarkdownToBlocks::BLOCK_FENCE );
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
				$literal = $this->is_strict || array() !== $attrs ? null : self::literal( $html );
				if ( null !== $literal ) {
					return $literal;
				}
				$this->is_comment = '<p></p>' === Comments::without( trim( $html ) );
				$inline           = $this->element_inline( $html, 'p' );
				$this->is_comment = false;
				if ( null === $inline || array() !== $attrs ) {
					return null;
				}
				return $this->escape_line_starts( $inline );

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
				if ( null !== $inner && ! $this->is_strict ) {
					// Another app's callout, like `[!example]- Title`.
					$inner = (string) preg_replace_callback( '/^\\\\\[!((?:[^\[\]\\\\\n]|\\\\\|)+)\\\\\]/', static fn( array $found ): string => '[!' . str_replace( '\\|', '|', $found[1] ) . ']', $inner );
				}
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
					$markdown = '[' . $markdown . '](' . self::destination( ImageBlock::ITSELF === $image['href'] ? $image['image']['src'] : $image['href'] ) . ')';
				}
				return $markdown . ImageBlock::comment( $image['settings'] );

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
		$parts = array();
		foreach ( $blocks as $block ) {
			$part = $this->block( $block );
			if ( null === $part ) {
				return null;
			}
			$parts[] = $part;
		}
		return self::join( $blocks, $parts );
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
		$this->avoid = array();
		$attrs       = $block['attrs'] ?? array();
		$outer       = $this->style;
		$this->style = (array) ( $attrs[ SourceStyle::ATTRIBUTE ] ?? array() );
		unset( $attrs[ SourceStyle::ATTRIBUTE ] );
		$ordered = ! empty( $attrs['ordered'] );
		$own     = (string) ( $this->style['marker'] ?? ( $ordered ? '.' : '-' ) );
		if ( in_array( $own, $avoid, true ) ) {
			$own = array_values( array_diff( $ordered ? array( '.', ')' ) : array( '-', '*', '+' ), $avoid ) )[0] ?? $own;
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
			if ( null === $inline ) {
				return null;
			}

			$marker = $ordered ? ( $number++ ) . $own : $own;
			$indent = str_repeat( ' ', strlen( $marker ) + 1 );
			if ( $to_do ) {
				$marker .= ! empty( $item['attrs']['checked'] ) ? ' [x]' : ' [ ]';
			}
			if ( ! $this->is_strict && preg_match( '/^\\\\\[([^\s\[\]\\\\xX])\\\\\] (?=\S)/', $inline, $mark ) ) {
				// Another app's to-do, like `[/]` for one half done.
				$inline = '[' . $mark[1] . '] ' . substr( $inline, strlen( $mark[0] ) );
				$marker = str_replace( ' [ ]', '', $marker );
			}
			$text = $marker . ( '' === $inline ? '' : ' ' . str_replace( "\n", "\n" . $indent, $inline ) );

			$nested = array();
			foreach ( $item['innerBlocks'] as $child ) {
				$markdown = 'core/list' === $child['blockName'] ? $this->list( $child ) : null;
				if ( null === $markdown ) {
					return null;
				}
				$nested[] = $markdown;
			}

			$lines[] = array() === $nested ? $text : $text . "\n" . $this->prefix( implode( "\n", $nested ), $indent, '' );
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
			return $this->is_strict ? self::escape( $node ) : self::escape_around( $node );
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
				if ( array( 'href' ) !== array_keys( $node['attributes'] ) ) {
					return null;
				}
				$inner = $this->inline( $node['children'] );
				return null === $inner ? null : '[' . $inner . '](' . self::destination( HtmlTree::attribute( $node, 'href' ) ) . ')';

			case 'img':
				$image = ImageBlock::describe_inline( $node );
				return null === $image ? null : $this->image( $image );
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
		return null === $settings ? null : $markdown . GalleryBlock::comment( $settings );
	}

	/**
	 * An image, as it was typed in the file while it's still the same one.
	 *
	 * @param array<string,string> $image Image (see `ImageBlock::describe()`).
	 */
	private function image( array $image ): string {
		$parts = self::image_parts( $image );
		foreach ( (array) ( $this->style['images'] ?? array() ) as $index => $packed ) {
			$typed  = Images::unpack( (string) $packed );
			$blocks = Blocks::parse( $this->reader->convert( $typed ) );
			$found  = 1 === count( $blocks ) && 'core/image' === $blocks[0]['blockName'] ? ImageBlock::describe( $blocks[0] ) : null;
			if ( null !== $found && self::image_parts( $found['image'] ) === $parts ) {
				unset( $this->style['images'][ $index ] );
				return $typed;
			}
		}
		return Images::markdown( $image );
	}

	/**
	 * What tells an image from another. The sizes of one have an address
	 * each, and are the same image.
	 *
	 * @param array<string,string> $image Image.
	 * @return array<string,string>
	 */
	private static function image_parts( array $image ): array {
		$id = Uploads::of_url( $image['src'] );
		return $id > 0 ? array( 'src' => '#' . $id ) + $image : $image;
	}

	/**
	 * Text escaped, except what other apps read: literal text (see
	 * `Literals`) and Dataview's fields (`[due:: 2027-01-30]`).
	 *
	 * @param string $text Plain text.
	 */
	private static function escape_around( string $text ): string {
		$out = '';
		foreach ( Literals::split( $text ) as $index => $part ) {
			$out .= 1 === $index % 2 ? $part : preg_replace( '/\\\\\[(\p{L}(?:[^\\\\\[\]:]|\\\\[_*])*::(?:[^\\\\\[\]]|\\\\[^\[\]])*)\\\\\](?![(\[])/u', '[$1]', self::escape( $part ) );
		}
		return $out;
	}

	/**
	 * A paragraph that is literal text of several lines, or null.
	 *
	 * @param string $html The paragraph's HTML.
	 */
	private static function literal( string $html ): ?string {
		if ( ! preg_match( '#^<p>((?:[^<]|<br\s*/?>)*)</p>$#', trim( $html ), $found ) || ! str_contains( $found[1], '<br' ) ) {
			return null;
		}
		$lines = explode( "\n", html_entity_decode( (string) preg_replace( '#<br\s*/?>#', "\n", str_replace( "\n", ' ', $found[1] ) ), ENT_QUOTES | ENT_HTML5 ) );
		return count( $lines ) - 1 === Literals::end( $lines, 0 ) ? implode( "\n", $lines ) : null;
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
		// Wiki links (`[[Plan]]`) stay as typed, so other editors follow
		// them. One with something in it that could read as formatting stays
		// escaped.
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
		$markdown = (string) preg_replace( '/' . Comments::OPEN . '-->(*SKIP)(*F)|^( {0,3})([#>+=-])/m', '$1\\\\$2', $markdown );
		return (string) preg_replace( '/' . Comments::OPEN . '-->(*SKIP)(*F)|^( {0,3}\d+)([.)])/m', '$1\\\\$2', $markdown );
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
