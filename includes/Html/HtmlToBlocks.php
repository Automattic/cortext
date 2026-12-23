<?php
/**
 * Turns the HTML GitHub renders for issues and comments into block markup.
 *
 * Takes `body_html` as the GitHub REST API returns it (a sanitized subset
 * of HTML produced from GitHub Flavored Markdown) and returns serialized
 * core blocks for a document body. Each block's HTML matches what its
 * `save()` produces, so the editor opens the document without flagging
 * blocks as invalid.
 *
 * Paragraphs, headings, lists (with task lists as to-do lists), quotes,
 * alerts (as callouts), code, tables, images, videos, rules, footnotes and
 * details map to their blocks, keeping the inline formats the editor knows.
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
		'tt'     => 'code',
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
	 * Converts GitHub's rendered HTML to block markup. HTML the parser
	 * can't handle comes back whole as one Custom HTML block.
	 *
	 * @param string $html GitHub `body_html`.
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
				return array( $this->separator() );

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
				$lines = HtmlTree::has_class( $node, 'js-suggested-changes-blob' ) || null !== $this->find_class( $node, 'blob-wrapper-embedded' )
					? $this->find_class( $node, 'blob-wrapper' )
					: null;
				if ( null !== $lines ) {
					return $this->snippet( $node, $lines );
				}
				if ( array() === array_diff( array_keys( $node['attributes'] ), array( 'align', 'dir' ) ) ) {
					// Only there to align what it holds.
					return $this->blocks( $node['children'] );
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
				$notes = $this->find( $node, 'ol' );
				if ( null !== $notes && HtmlTree::has_class( $node, 'footnotes' ) ) {
					return array_merge( array( $this->separator() ), $this->list( $notes ) );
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
					if ( is_string( $child ) ? '' === trim( $child ) : in_array( $child['tag'], array( 'br', 'source' ), true ) ) {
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

		// Screenshots from sharp screens show at half their size on GitHub.
		$width = (int) HtmlTree::attribute( $node, 'width' );
		$width = ctype_digit( HtmlTree::attribute( $node, 'width' ) ) && $width > 0 ? $width . 'px' : '';
		$attrs = '' === $width ? array() : array( 'width' => $width );
		$class = '' === $width ? 'wp-block-image' : 'wp-block-image is-resized';
		$img   = '<img src="' . esc_url( $src ) . '" alt="' . esc_attr( HtmlTree::attribute( $node, 'alt' ) ) . '"' . ( '' === $width ? '' : ' style="width:' . $width . ';height:auto"' ) . '/>';
		if ( '' === esc_url( $href ) || in_array( $href, array( $src, HtmlTree::attribute( $node, 'data-canonical-src' ) ), true ) ) {
			return array( Markup::block( 'core/image', $attrs, '<figure class="' . $class . '">' . $img . '</figure>' ) );
		}

		return array(
			Markup::block(
				'core/image',
				array_merge( $attrs, array( 'linkDestination' => 'custom' ) ),
				'<figure class="' . $class . '"><a href="' . esc_url( $href ) . '">' . $img . '</a></figure>'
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
		$to_do   = array() !== array_filter( $items, static fn( array $item ): bool => HtmlTree::has_class( $item, 'task-list-item' ) );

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
		if ( HtmlTree::has_class( $item, 'task-list-item' ) ) {
			$checkbox         = $this->find( $item, 'input' );
			$attrs['checked'] = null !== $checkbox && isset( $checkbox['attributes']['checked'] );
		}

		$html = implode( '<br><br>', array_filter( $parts, static fn( string $part ): bool => '' !== $part ) );
		return array( Markup::block( 'core/list-item', $attrs, '<li>' . $html, '</li>', $nested ), $lifted );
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
		return $this->code_block( HtmlTree::text( $pre ) );
	}

	/**
	 * A code block.
	 *
	 * @param string $text Its code.
	 */
	private function code_block( string $text ): array {
		return Markup::block(
			'core/code',
			array(),
			'<pre class="wp-block-code"><code>' . Markup::code( $this->escape( rtrim( $text, "\n" ) ) ) . '</code></pre>'
		);
	}

	/**
	 * Lines of code GitHub shows as a table: a suggested change, or the
	 * lines a link to a file points at, under a paragraph with that link.
	 *
	 * @param array $node  Element.
	 * @param array $lines The element in it that holds the lines.
	 * @return array[]
	 */
	private function snippet( array $node, array $lines ): array {
		$code = array();
		foreach ( HtmlTree::elements( $this->find( $lines, 'tbody' ) ?? $lines ) as $row ) {
			$cells = HtmlTree::elements( $row );
			$cell  = end( $cells );
			if ( false === $cell ) {
				continue;
			}
			$sign = match ( true ) {
				HtmlTree::has_class( $cell, 'blob-code-deletion' ) => '- ',
				HtmlTree::has_class( $cell, 'blob-code-addition' ) => '+ ',
				default => '',
			};
			$code[] = $sign . trim( HtmlTree::text( $cell ), "\r\n" );
		}

		$link = $this->find( $node, 'a' );
		return array_merge(
			null === $link ? array() : $this->paragraphs( array( $link ) ),
			array( $this->code_block( implode( "\n", $code ) ) )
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
		$html = (string) preg_replace( array( '/ *<br> */', '/^(?:<br>)+|(?:<br>)+$/' ), array( '<br>', '' ), trim( $html ) );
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

			case 'details':
			case 'video':
				// Table cells only hold text, so an uploaded video in one
				// becomes a link named after the file.
				$video = 'video' === $node['tag'] ? $node : $this->find( $node, 'video' );
				if ( null === $video || '' === esc_url( HtmlTree::attribute( $video, 'src' ) ) ) {
					return $inner();
				}
				$summary = $this->find( $node, 'summary' );
				$name    = null === $summary ? '' : trim( HtmlTree::text( $summary ) );
				return '<a href="' . esc_url( HtmlTree::attribute( $video, 'src' ) ) . '">' . ( '' === $name ? esc_html__( 'Video', 'cortext' ) : $this->escape( $name ) ) . '</a>';

			case 'a':
				if ( HtmlTree::has_class( $node, 'anchor' ) || HtmlTree::has_class( $node, 'data-footnote-backref' ) ) {
					// The permalink icon next to a heading, and the way back
					// from a footnote.
					return '';
				}
				if ( isset( $node['attributes']['data-footnote-ref'] ) ) {
					// Its address is only good on GitHub's page.
					return $inner();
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

		return in_array( $node['tag'], self::DROPPED, true ) ? '' : $inner();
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

	/**
	 * The first element with a class below a node, depth first.
	 *
	 * @param array  $node       Element to search.
	 * @param string $class_name Class name.
	 */
	private function find_class( array $node, string $class_name ): ?array {
		return HtmlTree::find( $node, static fn( array $child ): bool => HtmlTree::has_class( $child, $class_name ) );
	}

	private function separator(): array {
		return Markup::block( 'core/separator', array(), '<hr class="wp-block-separator has-alpha-channel-opacity"/>' );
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
