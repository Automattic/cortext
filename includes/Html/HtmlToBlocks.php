<?php
/**
 * Turns HTML written elsewhere, like the one Markdown becomes, into block
 * markup.
 *
 * Returns serialized core blocks for a document body. Each block's HTML
 * matches what its `save()` produces, so the editor opens the document
 * without flagging blocks as invalid. It knows the HTML GitHub renders for
 * issues and comments, with its alerts and task lists.
 *
 * Paragraphs, headings, lists (with task lists as to-do lists), quotes,
 * alerts (as callouts), code, tables, images, videos, rules and details
 * map to their blocks, keeping the inline formats the editor knows.
 * Anything else becomes a Custom HTML block with its HTML, so nothing is
 * dropped without a trace.
 *
 * Nodes are `HtmlTree` nodes: an element is an array, text a string.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Html;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;
use Cortext\Markdown\Comments;
use Cortext\Markdown\GalleryBlock;
use Cortext\Markdown\ImageBlock;
use Cortext\Markdown\Images;
use Cortext\Markdown\SourceStyle;

final class HtmlToBlocks {

	/**
	 * Elements that sit inside text. A run of them, with the text around
	 * them, makes a paragraph.
	 */
	private const INLINE = array(
		'a',
		'abbr',
		'b',
		'br',
		'cite',
		'code',
		'del',
		'em',
		'g-emoji',
		'i',
		'img',
		'input',
		'ins',
		'kbd',
		'mark',
		'math-renderer',
		'q',
		's',
		'samp',
		'small',
		'span',
		'strike',
		'strong',
		'sub',
		'sup',
		'svg',
		'tt',
		'u',
		'var',
	);

	/**
	 * Inline elements kept as formats, with the tag the editor uses for
	 * each. Other inline elements leave only their text.
	 */
	private const FORMATS = array(
		'strong' => 'strong',
		'b'      => 'strong',
		'em'     => 'em',
		'i'      => 'em',
		'code'   => 'code',
		's'      => 's',
		'del'    => 's',
		'strike' => 's',
		'kbd'    => 'kbd',
		'sup'    => 'sup',
		'sub'    => 'sub',
		'mark'   => 'mark',
	);

	/**
	 * Inline elements that hold nothing worth keeping: icons, and the task
	 * list checkbox, which the list item's `checked` attribute replaces.
	 */
	private const DROPPED = array( 'svg', 'input' );

	/**
	 * Elements that start and end a line where only text fits, like a table
	 * cell.
	 */
	private const LINES = array( 'blockquote', 'dd', 'div', 'dt', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'p', 'pre', 'tr' );

	/** Highest number a list starts at, the browsers' own limit. */
	private const MAX_START = 2147483647;

	/**
	 * Markdown style the inline content converted since the last reset was
	 * written in, like `_` for emphasis.
	 *
	 * @var array<string,mixed>
	 */
	private array $inline_style = array();

	/**
	 * GitHub alert types as callout icon and background, after the
	 * callout's own presets where there's one.
	 */
	private const ALERTS = array(
		'note'      => array( 'ℹ️', 'blue-tint' ),
		'tip'       => array( '💡', 'green-tint' ),
		'important' => array( '❗', 'purple-tint' ),
		'warning'   => array( '⚠️', 'orange-tint' ),
		'caution'   => array( '🛑', 'red-tint' ),
	);

	/**
	 * Images can be made elsewhere, as those of a Markdown file are.
	 *
	 * @param \Closure|null $image        Block for an image element, given
	 *                                    the link around it.
	 * @param \Closure|null $inline_image Tag for an image element in text.
	 * @param \Closure|null $gallery      Block for the images of a paragraph
	 *                                    that says it's a gallery.
	 */
	public function __construct( private ?\Closure $image = null, private ?\Closure $inline_image = null, private ?\Closure $gallery = null ) {}

	/**
	 * Converts HTML to block markup. HTML the parser can't handle comes back
	 * whole as one Custom HTML block.
	 *
	 * @param string $html HTML fragment.
	 */
	public function convert( string $html ): string {
		$html = trim( $html );
		if ( '' === $html ) {
			return '';
		}

		$root = HtmlTree::parse_fragment( $html );
		return serialize_blocks( null === $root ? $this->html_block( $html ) : $this->blocks( $root['children'] ) );
	}

	/**
	 * Blocks for a list of sibling nodes. Text and inline elements between
	 * blocks are gathered into paragraphs.
	 *
	 * @param array $nodes Sibling nodes.
	 * @return array[]
	 */
	private function blocks( array $nodes ): array {
		$blocks = array();
		$inline = array();
		foreach ( $nodes as $node ) {
			$media = $this->media( $node );
			if ( null === $media && $this->is_inline( $node ) ) {
				$inline[] = $node;
				continue;
			}

			array_push( $blocks, ...$this->paragraphs( $inline ) );
			$inline = array();
			array_push( $blocks, ...( $media ?? $this->convert_element( $node ) ) );
		}
		array_push( $blocks, ...$this->paragraphs( $inline ) );

		return $blocks;
	}

	/**
	 * A paragraph holding inline nodes, or nothing when they hold no text.
	 *
	 * @param array $nodes Inline nodes.
	 * @return array[]
	 */
	private function paragraphs( array $nodes ): array {
		$this->inline_style = array();
		$html               = $this->inline( $nodes );
		return '' === $html ? array() : array( $this->styled( Markup::block( 'core/paragraph', array(), '<p>' . $html . '</p>' ), $this->inline_style ) );
	}

	/**
	 * A block with the Markdown style it was written in, when there's any
	 * (see `SourceStyle`).
	 *
	 * @param array               $block Block.
	 * @param array<string,mixed> $style Style.
	 */
	private function styled( array $block, array $style ): array {
		if ( array() !== $style ) {
			ksort( $style );
			$block['attrs'][ SourceStyle::ATTRIBUTE ] = $style;
		}
		return $block;
	}

	/**
	 * Blocks for one element that isn't inline.
	 *
	 * @param array $node Element.
	 * @return array[]
	 */
	private function convert_element( array $node ): array {
		switch ( $node['tag'] ) {
			case 'p':
				return $this->paragraphs( $node['children'] );

			case 'h1':
			case 'h2':
			case 'h3':
			case 'h4':
			case 'h5':
			case 'h6':
				$this->inline_style = array();
				$html               = $this->inline( $node['children'] );
				$style              = $this->inline_style;
				if ( '' !== HtmlTree::attribute( $node, 'data-md-setext' ) ) {
					$style['heading'] = 'setext';
				}
				return '' === $html ? array() : array( $this->styled( $this->heading( $html, (int) substr( $node['tag'], 1 ) ), $style ) );

			case 'ul':
			case 'ol':
				return $this->list( $node );

			case 'blockquote':
				$alert = HtmlTree::attribute( $node, 'data-md-alert' );
				if ( isset( self::ALERTS[ strtolower( $alert ) ] ) ) {
					// A Markdown alert keeps its marker as written.
					return array( $this->styled( $this->callout( strtolower( $alert ), $node['children'] ), array( 'alert' => $alert ) ) );
				}
				return array(
					Markup::block( 'core/quote', array(), '<blockquote class="wp-block-quote">', '</blockquote>', $this->blocks( $node['children'] ) ),
				);

			case 'pre':
				return array( $this->code( $node ) );

			case 'table':
				return $this->table( $node );

			case 'hr':
				return array( Markup::block( 'core/separator', array(), '<hr class="wp-block-separator has-alpha-channel-opacity"/>' ) );

			case 'details':
				return $this->details( $node );

			case 'markdown-accessiblity-table':
			case 'markdown-accessibility-table':
				// GitHub's wrapper around tables.
				return $this->blocks( $node['children'] );

			case 'div':
				if ( HtmlTree::has_class( $node, 'markdown-heading' ) ) {
					// The heading and its permalink anchor, which is dropped.
					return $this->blocks( $node['children'] );
				}
				if ( HtmlTree::has_class( $node, 'markdown-alert' ) ) {
					return array( $this->alert( $node ) );
				}
				if ( HtmlTree::has_class( $node, 'highlight' ) || HtmlTree::has_class( $node, 'snippet-clipboard-content' ) ) {
					// A code fence: only the code matters, not the copy button.
					$pre = $this->find( $node, 'pre' );
					if ( null !== $pre ) {
						return array( $this->code( $pre ) );
					}
				}
				break;

			case 'section':
				// Diagrams GitHub draws from a code fence, like Mermaid, keep
				// their source as code.
				$pre = $this->find( $node, 'pre' );
				if ( null !== $pre && HtmlTree::has_class( $node, 'js-render-needs-enrichment' ) ) {
					return array( $this->code( $pre ) );
				}
				break;
		}

		return $this->html_block( HtmlTree::html( $node ) );
	}

	/**
	 * Whether a node belongs inside text: text itself, or an inline
	 * element.
	 *
	 * @param array|string $node Node.
	 */
	private function is_inline( $node ): bool {
		return is_string( $node ) || in_array( $node['tag'], self::INLINE, true );
	}

	/**
	 * Image and video blocks for a node that holds nothing but media: an
	 * image or video, one inside a link or a `picture`, or a paragraph of
	 * them. Null for anything else, including emoji images, which stay in
	 * the text.
	 *
	 * @param array|string $node Node.
	 * @param string       $href Link around the node, if any.
	 * @return array[]|null
	 */
	private function media( $node, string $href = '' ): ?array {
		if ( is_string( $node ) ) {
			return null;
		}

		switch ( $node['tag'] ) {
			case 'img':
				return HtmlTree::has_class( $node, 'emoji' ) ? null : $this->image( $node, $href );

			case 'video':
				$source = HtmlTree::find( $node, static fn( array $child ): bool => 'source' === $child['tag'] && '' !== esc_url( HtmlTree::attribute( $child, 'src' ) ) );
				$src    = esc_url( HtmlTree::attribute( $node, 'src' ) );
				$src    = '' === $src && null !== $source ? esc_url( HtmlTree::attribute( $source, 'src' ) ) : $src;
				return '' === $src ? null : array(
					Markup::block( 'core/video', array(), '<figure class="wp-block-video"><video controls src="' . $src . '"></video></figure>' ),
				);

			case 'a':
			case 'picture':
			case 'p':
				$blocks = array();
				$link   = 'a' === $node['tag'] ? HtmlTree::attribute( $node, 'href' ) : $href;
				$found  = false;
				foreach ( $node['children'] as $child ) {
					if ( is_string( $child ) ? '' === trim( $child ) : in_array( $child['tag'], array( 'br', 'source' ), true ) ) {
						continue;
					}
					if ( is_array( $child ) && '' !== HtmlTree::attribute( $child, Comments::TYPED ) ) {
						// One next to an image is a paragraph of its own.
						foreach ( $this->paragraphs( array( $child ) ) as $comment ) {
							$blocks[] = $this->styled( $comment, array_filter( ( $comment['attrs'][ SourceStyle::ATTRIBUTE ] ?? array() ) + array( 'gap' => HtmlTree::attribute( $child, Comments::GAP ) ) ) );
						}
						continue;
					}
					$inner = $this->media( $child, $link );
					if ( null === $inner ) {
						return null;
					}
					$found = true;
					array_push( $blocks, ...$inner );
				}
				$gallery = HtmlTree::attribute( $node, GalleryBlock::SETTINGS );
				if ( $found && '' !== $gallery && null !== $this->gallery && array( 'core/image' ) === array_unique( array_column( $blocks, 'blockName' ) ) ) {
					return array( ( $this->gallery )( $blocks, $gallery ) );
				}
				return $found && array() !== $blocks ? $blocks : null;
		}

		return null;
	}

	/**
	 * An image block for an `img`. GitHub links every image to itself;
	 * only a link somewhere else is kept.
	 *
	 * @param array  $node Image element.
	 * @param string $href Link around the image, if any.
	 * @return array[]
	 */
	private function image( array $node, string $href ): array {
		$src = HtmlTree::attribute( $node, 'src' );
		$img = $this->img( $node, '/>' );
		if ( '' === $img ) {
			return array();
		}
		if ( null !== $this->image ) {
			return array( $this->styled( ( $this->image )( $node, $href ), self::typed( $node ) ) );
		}
		if ( '' === esc_url( $href ) || in_array( $href, array( $src, HtmlTree::attribute( $node, 'data-canonical-src' ) ), true ) ) {
			return array( Markup::block( 'core/image', array(), '<figure class="wp-block-image">' . $img . '</figure>' ) );
		}

		return array(
			Markup::block(
				'core/image',
				array( 'linkDestination' => 'custom' ),
				'<figure class="wp-block-image"><a href="' . esc_url( $href ) . '">' . $img . '</a></figure>'
			),
		);
	}

	/**
	 * How a Markdown file has an image, when it isn't Cortext's own form.
	 *
	 * @param array $node Image element.
	 * @return array<string,mixed>
	 */
	private static function typed( array $node ): array {
		return array_filter(
			array(
				'images' => array_filter( array( HtmlTree::attribute( $node, Images::TYPED ) ) ),
				'gap'    => HtmlTree::attribute( $node, Comments::GAP ),
			)
		);
	}

	/**
	 * An `img` tag with its address, description and title, or nothing when
	 * WordPress doesn't take its address. One from a Markdown file goes
	 * without the address then, and the file keeps it (see `Images`).
	 *
	 * @param array  $node Image element.
	 * @param string $end  How the tag ends.
	 */
	private function img( array $node, string $end ): string {
		$src = esc_url( HtmlTree::attribute( $node, 'src' ) );
		if ( '' === $src && '' === HtmlTree::attribute( $node, Images::TYPED ) ) {
			return '';
		}
		$title = HtmlTree::attribute( $node, 'title' );
		return '<img' . ( '' === $src ? '' : ' src="' . $src . '"' ) . ' alt="' . esc_attr( HtmlTree::attribute( $node, 'alt' ) ) . '"' . ( '' === $title ? '' : ' title="' . esc_attr( $title ) . '"' ) . $end;
	}

	/**
	 * A list, followed by any blocks its items hold that a list item can't,
	 * like code. Those split the list in two, and a numbered list carries
	 * on counting after them.
	 *
	 * @param array $node `ul` or `ol` element.
	 * @return array[]
	 */
	private function list( array $node ): array {
		$ordered = 'ol' === $node['tag'];
		$start   = $ordered ? min( self::MAX_START, max( 1, (int) HtmlTree::attribute( $node, 'start' ) ) ) : 1;
		$number  = $start;
		$items   = array_filter( HtmlTree::elements( $node ), static fn( array $child ): bool => 'li' === $child['tag'] );
		$to_do   = array() !== array_filter( $items, array( $this, 'is_task_item' ) );

		// Items' emphasis belongs to this list; a nested list keeps its own.
		$outer              = $this->inline_style;
		$this->inline_style = array();
		$styles             = array();
		$out                = array();
		$list_items         = array();
		foreach ( $items as $item ) {
			list( $list_items[], $lifted ) = $this->list_item( $item );
			++$number;
			// Images and comments add up; a delimiter is the same for all of it.
			foreach ( array( 'images', 'comments' ) as $key ) {
				$this->inline_style[ $key ] = array_merge( $styles[ $key ] ?? array(), $this->inline_style[ $key ] ?? array() );
			}
			$styles             = array_merge( $styles, array_filter( $this->inline_style ) );
			$this->inline_style = array();

			if ( array() !== $lifted ) {
				$out[]      = $this->list_block( $list_items, $ordered, $start, $to_do );
				$list_items = array();
				$start      = $number;
				array_push( $out, ...$lifted );
			}
		}

		if ( array() !== $list_items ) {
			$out[] = $this->list_block( $list_items, $ordered, $start, $to_do );
		}

		$marker = HtmlTree::attribute( $node, 'data-md-marker' );
		if ( '' !== $marker ) {
			$styles['marker'] = $marker;
		}
		$this->inline_style = $outer;
		return array_map( fn( array $block ): array => 'core/list' === $block['blockName'] ? $this->styled( $block, $styles ) : $block, $out );
	}

	/**
	 * A list item, and the blocks in it that have to follow the list: the
	 * first one an item can't hold, and everything after it. Its text is the
	 * item's inline content and paragraphs, with a blank line between
	 * paragraphs; nested lists stay nested. A task list item gets `checked`.
	 *
	 * @param array $item `li` element.
	 * @return array{0:array,1:array[]} The list item block, and lifted blocks.
	 */
	private function list_item( array $item ): array {
		$parts  = array();
		$inline = array();
		$nested = array();
		$lifted = array();
		foreach ( array_values( $item['children'] ) as $index => $child ) {
			if ( $this->is_inline( $child ) ) {
				$inline[] = $child;
				continue;
			}

			$parts[] = $this->inline( $inline );
			$inline  = array();
			if ( 'p' === $child['tag'] ) {
				$parts[] = $this->inline( $child['children'] );
			} elseif ( 'ul' === $child['tag'] || 'ol' === $child['tag'] ) {
				foreach ( $this->list( $child ) as $block ) {
					if ( 'core/list' === $block['blockName'] && array() === $lifted ) {
						$nested[] = $block;
					} else {
						$lifted[] = $block;
					}
				}
			} else {
				array_push( $lifted, ...( $this->media( $child ) ?? $this->convert_element( $child ) ) );
			}
			if ( array() !== $lifted ) {
				array_push( $lifted, ...$this->blocks( array_slice( $item['children'], $index + 1 ) ) );
				break;
			}
		}
		$parts[] = $this->inline( $inline );

		$attrs = array();
		if ( $this->is_task_item( $item ) ) {
			$checkbox         = $this->find( $item, 'input' );
			$attrs['checked'] = null !== $checkbox && isset( $checkbox['attributes']['checked'] );
		}

		$html = '';
		foreach ( array_filter( $parts, static fn( string $part ): bool => '' !== $part ) as $part ) {
			// A comment on its own goes on with the text.
			$break = '' === trim( Comments::without( $part ) ) || '' === trim( Comments::without( $html ) ) ? ' ' : '<br><br>';
			$html .= ( '' === $html ? '' : $break ) . $part;
		}
		return array( Markup::block( 'core/list-item', $attrs, '<li>' . $html, '</li>', $nested ), $lifted );
	}

	/**
	 * Whether a list item is a task: GitHub says so with a class, others only
	 * start it with a checkbox.
	 *
	 * @param array $item `li` element.
	 */
	private function is_task_item( array $item ): bool {
		if ( HtmlTree::has_class( $item, 'task-list-item' ) ) {
			return true;
		}

		$first = $item;
		do {
			$first = array_values( array_filter( $first['children'], static fn( $child ): bool => is_array( $child ) || '' !== trim( $child ) ) )[0] ?? '';
		} while ( is_array( $first ) && in_array( $first['tag'], array( 'p', 'label' ), true ) );
		return is_array( $first ) && 'input' === $first['tag'] && 'checkbox' === strtolower( HtmlTree::attribute( $first, 'type' ) );
	}

	/**
	 * A `core/list` holding the given list items.
	 *
	 * @param array[] $list_items `core/list-item` blocks.
	 * @param bool    $ordered    Whether the list is numbered.
	 * @param int     $start      Number of the first item.
	 * @param bool    $to_do      Whether it's a to-do list.
	 */
	private function list_block( array $list_items, bool $ordered, int $start, bool $to_do ): array {
		if ( ! $ordered ) {
			return Markup::block( 'core/list', $to_do ? array( 'toDo' => true ) : array(), '<ul class="wp-block-list">', '</ul>', $list_items );
		}

		$attrs = array( 'ordered' => true );
		$open  = '<ol';
		if ( $start > 1 ) {
			$attrs['start'] = $start;
			$open          .= ' start="' . $start . '"';
		}
		return Markup::block( 'core/list', $attrs, $open . ' class="wp-block-list">', '</ol>', $list_items );
	}

	/**
	 * A code block with the text of a `pre`, without the spans GitHub adds
	 * for syntax highlighting.
	 *
	 * @param array $pre `pre` element.
	 */
	private function code( array $pre ): array {
		$code  = $this->find( $pre, 'code' ) ?? $pre;
		$style = array_filter(
			array(
				'fence' => HtmlTree::attribute( $code, 'data-md-fence' ),
				'info'  => HtmlTree::attribute( $code, 'data-md-info' ),
			)
		);
		return $this->styled(
			Markup::block(
				'core/code',
				array(),
				'<pre class="wp-block-code"><code>' . Markup::code( $this->escape( rtrim( HtmlTree::text( $pre ), "\n" ) ) ) . '</code></pre>'
			),
			$style
		);
	}

	/**
	 * A table block. Header rows go to the head, cells keep their inline
	 * formats, alignment and how many columns and rows they take.
	 *
	 * @param array $table `table` element.
	 * @return array[]
	 */
	private function table( array $table ): array {
		$sections           = array(
			'thead' => '',
			'tbody' => '',
			'tfoot' => '',
		);
		$caption            = '';
		$this->inline_style = array();
		foreach ( HtmlTree::elements( $table ) as $section ) {
			if ( 'caption' === $section['tag'] ) {
				$caption = $this->inline( $section['children'] );
			}
			if ( ! isset( $sections[ $section['tag'] ] ) ) {
				continue;
			}
			foreach ( HtmlTree::elements( $section ) as $row ) {
				if ( 'tr' !== $row['tag'] ) {
					continue;
				}
				$sections[ $section['tag'] ] .= '<tr>';
				foreach ( HtmlTree::elements( $row ) as $cell ) {
					if ( 'td' === $cell['tag'] || 'th' === $cell['tag'] ) {
						$sections[ $section['tag'] ] .= $this->cell( $cell );
					}
				}
				$sections[ $section['tag'] ] .= '</tr>';
			}
		}

		$html = '';
		foreach ( $sections as $tag => $rows ) {
			$html .= '' === $rows ? '' : "<{$tag}>{$rows}</{$tag}>";
		}
		if ( '' === $html ) {
			return array();
		}

		$html = '<table class="has-fixed-layout">' . $html . '</table>' . ( '' === $caption ? '' : '<figcaption class="wp-element-caption">' . $caption . '</figcaption>' );
		return array(
			$this->styled( Markup::block( 'core/table', array(), '<figure class="wp-block-table">' . $html . '</figure>' ), $this->inline_style ),
		);
	}

	/**
	 * A table cell as the table block saves it. GitHub aligns cells with
	 * the `align` attribute.
	 *
	 * @param array $cell `td` or `th` element.
	 */
	private function cell( array $cell ): string {
		$align = strtolower( HtmlTree::attribute( $cell, 'align' ) );
		$attrs = in_array( $align, array( 'left', 'center', 'right' ), true )
			? ' class="has-text-align-' . $align . '" data-align="' . $align . '"'
			: '';
		foreach ( array( 'colspan', 'rowspan' ) as $span ) {
			$count  = (int) HtmlTree::attribute( $cell, $span );
			$attrs .= $count > 1 ? " {$span}=\"{$count}\"" : '';
		}
		return "<{$cell['tag']}{$attrs}>" . $this->inline( $cell['children'] ) . "</{$cell['tag']}>";
	}

	/**
	 * A details block. GitHub shows an uploaded video as an open `details`
	 * named after the file; that's only the video.
	 *
	 * @param array $node `details` element.
	 * @return array[]
	 */
	private function details( array $node ): array {
		$video = $this->find( $node, 'video' );
		if ( null !== $video && HtmlTree::has_class( $node, 'details-reset' ) ) {
			return $this->media( $video ) ?? array();
		}

		$summary = null;
		$body    = array();
		foreach ( $node['children'] as $child ) {
			if ( null === $summary && is_array( $child ) && 'summary' === $child['tag'] ) {
				$summary = $this->inline( $child['children'] );
			} else {
				$body[] = $child;
			}
		}

		$open = isset( $node['attributes']['open'] );
		return array(
			Markup::block(
				'core/details',
				$open ? array( 'showContent' => true ) : array(),
				'<details class="wp-block-details"' . ( $open ? ' open' : '' ) . '><summary>' . ( '' === (string) $summary ? esc_html__( 'Details', 'cortext' ) : $summary ) . '</summary>',
				'</details>',
				$this->blocks( $body )
			),
		);
	}

	/**
	 * A callout for a GitHub alert, without the alert's title.
	 *
	 * @param array $node `div.markdown-alert` element.
	 */
	private function alert( array $node ): array {
		$type = 'note';
		foreach ( array_keys( self::ALERTS ) as $name ) {
			if ( HtmlTree::has_class( $node, 'markdown-alert-' . $name ) ) {
				$type = $name;
			}
		}

		$body = array_filter( $node['children'], static fn( $child ): bool => is_string( $child ) || ! HtmlTree::has_class( $child, 'markdown-alert-title' ) );
		return $this->callout( $type, $body );
	}

	/**
	 * A callout for an alert type, holding the blocks of some nodes.
	 *
	 * @param string $type  Alert type, a key of `ALERTS`.
	 * @param array  $nodes Body nodes.
	 */
	private function callout( string $type, array $nodes ): array {
		list( $emoji, $background ) = self::ALERTS[ $type ];
		return Markup::block(
			'cortext/callout',
			array(
				'icon'            => array(
					'type'  => 'emoji',
					'value' => $emoji,
				),
				'backgroundColor' => $background,
			),
			'',
			'',
			$this->blocks( $nodes )
		);
	}

	/**
	 * Inline HTML for rich text: the formats the editor knows, links with
	 * only their address, and the text of everything else. Whitespace
	 * collapses the way the browser shows it.
	 *
	 * @param array $nodes Inline nodes.
	 */
	private function inline( array $nodes ): string {
		$html = implode( '', array_map( array( $this, 'inline_node' ), $nodes ) );
		// The line breaks in it are the edges of `LINES`. Only those between two
		// pieces of text show, so not one next to a `<br>` or just inside a link.
		$html = (string) preg_replace( array( '/<br>\s*\n\s*/', '/(<(?!br|img)[a-z][^>]*>)\s*\n\s*/', '/\s*\n\s*(?=<\/)/' ), array( "\n", '$1', '' ), $html );
		$html = (string) preg_replace( array( '/\s*\n\s*/', '/ *<br> */' ), '<br>', trim( $html ) );
		return Comments::restore( trim( wp_kses_post( $html ) ) );
	}

	/**
	 * Inline HTML for one node.
	 *
	 * @param array|string $node Node.
	 */
	private function inline_node( $node ): string {
		if ( is_string( $node ) ) {
			return $this->escape( $this->collapse( $node ) );
		}

		$inner = fn(): string => implode( '', array_map( array( $this, 'inline_node' ), $node['children'] ) );
		if ( isset( self::FORMATS[ $node['tag'] ] ) ) {
			$tag   = self::FORMATS[ $node['tag'] ];
			$delim = HtmlTree::attribute( $node, 'data-md-delim' );
			if ( '' !== $delim ) {
				$this->inline_style[ 'em' === $tag ? 'em' : 'strong' ] = $delim;
			}
			return "<{$tag}>" . $inner() . "</{$tag}>";
		}

		switch ( $node['tag'] ) {
			case 'br':
				return '<br>';

			case 'a':
				if ( HtmlTree::has_class( $node, 'anchor' ) ) {
					// The permalink icon next to a heading.
					return '';
				}
				$href = esc_url( HtmlTree::attribute( $node, 'href' ) );
				return '' === $href ? $inner() : '<a href="' . $href . '">' . $inner() . '</a>';

			case 'img':
				if ( HtmlTree::has_class( $node, 'emoji' ) ) {
					// Custom emoji like :shipit: read as their name.
					return $this->escape( $this->collapse( HtmlTree::attribute( $node, 'alt' ) ) );
				}
				$typed = HtmlTree::attribute( $node, Images::TYPED );
				if ( '' !== $typed ) {
					$this->inline_style['images'][] = $typed;
				}
				$img = $this->img( $node, '>' );
				return $this->collapse( null === $this->inline_image || '' === $img ? $img : ( $this->inline_image )( $node ) );

			case 'td':
			case 'th':
				// Of a table inside another one's cell.
				return $inner() . ' ';

			case 'span':
				$comment = HtmlTree::attribute( $node, Comments::TYPED );
				if ( '' === $comment ) {
					break;
				}
				if ( Comments::is_remembered( rawurldecode( $comment ) ) ) {
					$this->inline_style['comments'][] = $comment;
				}
				return '<span ' . Comments::TYPED . '="' . rawurlencode( rawurldecode( $comment ) ) . '"></span>';
		}

		if ( in_array( $node['tag'], self::LINES, true ) ) {
			return "\n" . $inner() . "\n";
		}
		return in_array( $node['tag'], self::DROPPED, true ) ? '' : $inner();
	}

	/**
	 * Turns each run of whitespace into a space.
	 *
	 * @param string $text Text.
	 */
	private function collapse( string $text ): string {
		return (string) preg_replace( '/[ \t\n\r\f]+/', ' ', $text );
	}

	/**
	 * The first element with a tag below a node, depth first.
	 *
	 * @param array  $node Element to search.
	 * @param string $tag  Lowercase tag name.
	 */
	private function find( array $node, string $tag ): ?array {
		return HtmlTree::find( $node, static fn( array $child ): bool => $tag === $child['tag'] );
	}

	private function heading( string $html, int $level ): array {
		return Markup::block(
			'core/heading',
			2 === $level ? array() : array( 'level' => $level ),
			"<h{$level} class=\"wp-block-heading\">{$html}</h{$level}>"
		);
	}

	/**
	 * A Custom HTML block, or none when nothing an author could post is
	 * left of it.
	 *
	 * @param string $html Outer HTML.
	 * @return array[]
	 */
	private function html_block( string $html ): array {
		// Saving keeps it as it is for someone with `unfiltered_html`, and
		// it comes from outside the site. Comments go because blocks are
		// written as comments, and this is text to show, not blocks to run.
		// Any `<!--` still there is text too. Those of a Markdown file come
		// back last, or they'd be text as well. How the file wrote the rest
		// is for other blocks.
		$html = (string) preg_replace( array( '/' . Comments::OPEN . '(?:-->|\z)/', '/ data-md-(?!comment)[a-z]+="[^"]*"/' ), '', $html );
		$html = Comments::restore( trim( str_replace( '<!--', '&lt;!--', wp_kses_post( $html ) ) ) );
		return '' === $html ? array() : array( Markup::block( 'core/html', array(), $html ) );
	}

	/**
	 * Escapes text for HTML the way the editor does: `&`, `<` and `>`, but
	 * not quotes, so the text reads the same in search.
	 *
	 * @param string $text Plain text.
	 */
	private function escape( string $text ): string {
		return htmlspecialchars( $text, ENT_NOQUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
}
