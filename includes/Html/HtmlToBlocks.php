<?php
/**
 * Turns HTML from outside the site into block markup: what GitHub renders
 * for issues and comments, Markdown rendered to HTML, feed items and other
 * WordPress sites' posts.
 *
 * Returns serialized core blocks for a document body. Each block's HTML
 * matches what its `save()` produces, so the editor opens the document
 * without flagging blocks as invalid.
 *
 * Paragraphs, headings, lists (with task lists as to-do lists), quotes,
 * GitHub's alerts (as callouts), code, tables, images, videos, rules and
 * details map to their blocks, keeping the inline formats the editor
 * knows. Figures give their image or table with its caption, layout
 * wrappers like a WordPress group give the blocks inside them, and an
 * embed becomes a link to it. Anything else becomes a Custom HTML block
 * with what WordPress lets an author post of it.
 *
 * Nodes are `HtmlTree` nodes: an element is an array, text a string.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Html;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;

final class HtmlToBlocks {

	/**
	 * Elements that only work on the page they came from, like a lightbox
	 * button or a sign-up form, and are left out.
	 */
	private const PAGE_ONLY = array( 'button', 'form', 'noscript', 'script', 'select', 'style', 'template', 'textarea' );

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
		'time',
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
	 * Converts HTML to block markup. HTML the parser can't handle comes
	 * back whole as one Custom HTML block.
	 *
	 * @param string $html HTML, like GitHub's `body_html`.
	 */
	public function convert( string $html ): string {
		$html = trim( $html );
		if ( '' === $html ) {
			return '';
		}

		$root = HtmlTree::parse_fragment( $html );
		return serialize_blocks( null === $root ? $this->html_block( $html ) : $this->blocks( self::noscript_fallbacks( $root )['children'] ) );
	}

	/**
	 * Swaps a lazy-loaded image's placeholder, an `img` without a usable
	 * address like a `data:` one, for the image in the `noscript` right
	 * after it. Any other `noscript` stays page-only, so no image shows
	 * twice.
	 *
	 * @param array $node Element.
	 * @return array The element with its placeholders swapped, at any depth.
	 */
	private static function noscript_fallbacks( array $node ): array {
		$children = array();
		$previous = null;
		foreach ( $node['children'] as $child ) {
			if ( is_string( $child ) ) {
				$children[] = $child;
				$previous   = '' === trim( $child ) ? $previous : null;
				continue;
			}

			$child = self::noscript_fallbacks( $child );
			if ( 'noscript' === $child['tag'] && null !== $previous && 'img' === $children[ $previous ]['tag'] && '' === esc_url( HtmlTree::attribute( $children[ $previous ], 'src' ) ) ) {
				array_splice( $children, $previous );
				array_push( $children, ...$child['children'] );
				$previous = null;
				continue;
			}
			$children[] = $child;
			$previous   = array_key_last( $children );
		}
		$node['children'] = $children;

		return $node;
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
			if ( is_array( $node ) && in_array( $node['tag'], self::PAGE_ONLY, true ) ) {
				continue;
			}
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
		$html = $this->inline( $nodes );
		return '' === $html ? array() : array( Markup::block( 'core/paragraph', array(), '<p>' . $html . '</p>' ) );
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
				$html = $this->inline( $node['children'] );
				return '' === $html ? array() : array( $this->heading( $html, (int) substr( $node['tag'], 1 ) ) );

			case 'ul':
			case 'ol':
				return $this->list( $node );

			case 'blockquote':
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
				return $this->blocks( $node['children'] );

			case 'figure':
				return $this->figure( $node );

			case 'iframe':
				// An embed can't run here, so it becomes a link to it.
				$src = esc_url( HtmlTree::attribute( $node, 'src' ) );
				return '' === $src ? array() : array( Markup::block( 'core/paragraph', array(), '<p><a href="' . $src . '">' . esc_html( $src ) . '</a></p>' ) );

			case 'article':
			case 'aside':
			case 'header':
			case 'footer':
			case 'main':
				return $this->blocks( $node['children'] );
		}
		if ( 'div' === $node['tag'] ) {
			// Layout wrappers, like a WordPress group or columns, only hold
			// the blocks inside them.
			return $this->blocks( $node['children'] );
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
				$src = esc_url( HtmlTree::attribute( $node, 'src' ) );
				return '' === $src ? array() : array(
					Markup::block( 'core/video', array(), '<figure class="wp-block-video"><video controls src="' . $src . '"></video></figure>' ),
				);

			case 'a':
			case 'picture':
			case 'p':
				$blocks = array();
				$link   = 'a' === $node['tag'] ? HtmlTree::attribute( $node, 'href' ) : $href;
				foreach ( $node['children'] as $child ) {
					if ( is_string( $child ) ? '' === trim( $child ) : in_array( $child['tag'], array( 'br', 'source', ...self::PAGE_ONLY ), true ) ) {
						continue;
					}
					$inner = $this->media( $child, $link );
					if ( null === $inner ) {
						return null;
					}
					array_push( $blocks, ...$inner );
				}
				return array() === $blocks ? null : $blocks;
		}

		return null;
	}

	/**
	 * The blocks of a `figure`, like WordPress wraps images, tables and
	 * embeds in, with its caption on the image or table it holds, or after
	 * the blocks otherwise.
	 *
	 * @param array $node Figure element.
	 * @return array[]
	 */
	private function figure( array $node ): array {
		$caption  = '';
		$children = array();
		foreach ( $node['children'] as $child ) {
			if ( is_array( $child ) && 'figcaption' === $child['tag'] ) {
				$caption = $this->inline( $child['children'] );
				continue;
			}
			$children[] = $child;
		}
		$blocks = $this->blocks( $children );
		if ( '' === $caption ) {
			return $blocks;
		}
		if ( 1 === count( $blocks ) && in_array( $blocks[0]['blockName'], array( 'core/image', 'core/table' ), true ) ) {
			$figcaption = '<figcaption class="wp-element-caption">' . $caption . '</figcaption>';
			$html       = (string) preg_replace( '#</figure>$#', $figcaption . '</figure>', $blocks[0]['innerHTML'] );
			$blocks[0]  = Markup::block( $blocks[0]['blockName'], $blocks[0]['attrs'], $html );
			return $blocks;
		}
		return array_merge( $blocks, array( Markup::block( 'core/paragraph', array(), '<p>' . $caption . '</p>' ) ) );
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
		if ( '' === esc_url( $src ) ) {
			return array();
		}

		$img = '<img src="' . esc_url( $src ) . '" alt="' . esc_attr( HtmlTree::attribute( $node, 'alt' ) ) . '"/>';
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
	 * A list, followed by any blocks its items hold that a list item can't,
	 * like code. Those split the list in two, and a numbered list carries
	 * on counting after them.
	 *
	 * @param array $node `ul` or `ol` element.
	 * @return array[]
	 */
	private function list( array $node ): array {
		$ordered = 'ol' === $node['tag'];
		$start   = $ordered ? max( 1, (int) HtmlTree::attribute( $node, 'start' ) ) : 1;
		$number  = $start;
		$items   = array_filter( HtmlTree::elements( $node ), static fn( array $child ): bool => 'li' === $child['tag'] );
		$to_do   = array() !== array_filter( $items, static fn( array $item ): bool => self::is_task_item( $item ) );

		$out        = array();
		$list_items = array();
		foreach ( $items as $item ) {
			list( $list_items[], $lifted ) = $this->list_item( $item );
			++$number;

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
		return $out;
	}

	/**
	 * A list item, and the blocks in it that have to follow the list. Its
	 * text is the item's inline content and paragraphs, with a blank line
	 * between paragraphs; nested lists stay nested. A task list item gets
	 * `checked`.
	 *
	 * @param array $item `li` element.
	 * @return array{0:array,1:array[]} The list item block, and lifted blocks.
	 */
	private function list_item( array $item ): array {
		$parts  = array();
		$inline = array();
		$nested = array();
		$lifted = array();
		foreach ( $item['children'] as $child ) {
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
					if ( 'core/list' === $block['blockName'] ) {
						$nested[] = $block;
					} else {
						$lifted[] = $block;
					}
				}
			} else {
				array_push( $lifted, ...( $this->media( $child ) ?? $this->convert_element( $child ) ) );
			}
		}
		$parts[] = $this->inline( $inline );

		$attrs = array();
		if ( self::is_task_item( $item ) ) {
			$checkbox         = $this->find( $item, 'input' );
			$attrs['checked'] = null !== $checkbox && isset( $checkbox['attributes']['checked'] );
		}

		$html = implode( '<br><br>', array_filter( $parts, static fn( string $part ): bool => '' !== $part ) );
		return array( Markup::block( 'core/list-item', $attrs, '<li>' . $html, '</li>', $nested ), $lifted );
	}

	/**
	 * Whether a list item is a task: GitHub marks it with a class, and
	 * CommonMark starts it with a checkbox, alone or in its first paragraph.
	 *
	 * @param array $item `li` element.
	 */
	private static function is_task_item( array $item ): bool {
		if ( HtmlTree::has_class( $item, 'task-list-item' ) ) {
			return true;
		}
		$first = self::first_element( $item );
		if ( null !== $first && 'p' === $first['tag'] ) {
			$first = self::first_element( $first );
		}
		return null !== $first && 'input' === $first['tag'] && 'checkbox' === HtmlTree::attribute( $first, 'type' );
	}

	/**
	 * The first child of an element when it's an element, with only
	 * whitespace before it, or null.
	 *
	 * @param array $node Element.
	 */
	private static function first_element( array $node ): ?array {
		foreach ( $node['children'] as $child ) {
			if ( is_array( $child ) ) {
				return $child;
			}
			if ( '' !== trim( $child ) ) {
				return null;
			}
		}
		return null;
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
		return Markup::block(
			'core/code',
			array(),
			'<pre class="wp-block-code"><code>' . Markup::code( $this->escape( rtrim( HtmlTree::text( $pre ), "\n" ) ) ) . '</code></pre>'
		);
	}

	/**
	 * A table block. Header rows go to the head, cells keep their inline
	 * formats and alignment.
	 *
	 * @param array $table `table` element.
	 * @return array[]
	 */
	private function table( array $table ): array {
		$sections = array(
			'thead' => '',
			'tbody' => '',
			'tfoot' => '',
		);
		foreach ( HtmlTree::elements( $table ) as $section ) {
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

		return array(
			Markup::block( 'core/table', array(), '<figure class="wp-block-table"><table class="has-fixed-layout">' . $html . '</table></figure>' ),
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
		list( $emoji, $background ) = self::ALERTS[ $type ];

		$body = array_filter( $node['children'], static fn( $child ): bool => is_string( $child ) || ! HtmlTree::has_class( $child, 'markdown-alert-title' ) );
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
			$this->blocks( $body )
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
		$html = (string) preg_replace( '/ *<br> */', '<br>', trim( $html ) );
		return trim( wp_kses_post( $html ) );
	}

	/**
	 * Inline HTML for one node.
	 *
	 * @param array|string $node Node.
	 */
	private function inline_node( $node ): string {
		if ( is_string( $node ) ) {
			return $this->escape( (string) preg_replace( '/[ \t\n\r\f]+/', ' ', $node ) );
		}

		$inner = fn(): string => implode( '', array_map( array( $this, 'inline_node' ), $node['children'] ) );
		if ( isset( self::FORMATS[ $node['tag'] ] ) ) {
			$tag = self::FORMATS[ $node['tag'] ];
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
					return $this->escape( HtmlTree::attribute( $node, 'alt' ) );
				}
				$src = esc_url( HtmlTree::attribute( $node, 'src' ) );
				return '' === $src ? '' : '<img src="' . $src . '" alt="' . esc_attr( HtmlTree::attribute( $node, 'alt' ) ) . '">';
		}

		return in_array( $node['tag'], array( ...self::DROPPED, ...self::PAGE_ONLY ), true ) ? '' : $inner();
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
		// it comes from outside the site.
		$html = trim( wp_kses_post( $html ) );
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
