<?php
/**
 * Turns the content of a Notion page into block markup.
 *
 * Takes the page's block tree (each Notion block carrying its fetched
 * children under `children`) and returns serialized blocks for the
 * document body. Blocks without a Cortext counterpart keep their text as a
 * paragraph where they have any, and are tallied by Notion type so the
 * import can report them.
 *
 * The markup has to match what each block's `save()` produces in the
 * editor, or the editor flags the block as invalid. That's why rich text is
 * serialized with the same format nesting the editor uses (see
 * `rich_text_html`).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

final class BlockConverter {

	/**
	 * Notion annotations that map to inline formats, outermost first. The
	 * editor keeps formats in the order it parsed them, so a fixed order
	 * gives markup that survives a round trip.
	 */
	private const ANNOTATION_TAGS = array(
		'bold'          => 'strong',
		'italic'        => 'em',
		'strikethrough' => 's',
		'code'          => 'code',
	);

	/**
	 * Count of blocks that didn't map, keyed by Notion block type.
	 *
	 * @var array<string,int>
	 */
	private array $skipped = array();

	/**
	 * Serializes a list of Notion blocks (with their `children`) as block
	 * markup.
	 *
	 * @param array $blocks Notion block objects, in page order.
	 */
	public function to_markup( array $blocks ): string {
		return serialize_blocks( $this->convert_list( $blocks ) );
	}

	/**
	 * Blocks that didn't map since this converter was created, keyed by
	 * Notion block type.
	 *
	 * @return array<string,int>
	 */
	public function skipped(): array {
		return $this->skipped;
	}

	/**
	 * Converts sibling Notion blocks, grouping consecutive list items into
	 * one list.
	 *
	 * @param array $blocks Notion block objects.
	 * @return array[] Parsed-block arrays for `serialize_blocks()`.
	 */
	private function convert_list( array $blocks ): array {
		$out   = array();
		$count = count( $blocks );
		for ( $i = 0; $i < $count; $i++ ) {
			$block = $blocks[ $i ];
			if ( ! is_array( $block ) ) {
				continue;
			}
			$type = (string) ( $block['type'] ?? '' );

			if ( 'bulleted_list_item' === $type || 'numbered_list_item' === $type ) {
				$items = array();
				while ( $i < $count && is_array( $blocks[ $i ] ) && ( $blocks[ $i ]['type'] ?? '' ) === $type ) {
					$items[] = $blocks[ $i ];
					++$i;
				}
				--$i;
				array_push( $out, ...$this->list_blocks( $items, 'numbered_list_item' === $type ) );
				continue;
			}

			array_push( $out, ...$this->convert_block( $block ) );
		}
		return $out;
	}

	/**
	 * Converts one Notion block. Returns a list because blocks that can't
	 * hold children in Cortext are followed by their children as siblings.
	 *
	 * @param array $block Notion block object.
	 * @return array[]
	 */
	private function convert_block( array $block ): array {
		$type     = (string) ( $block['type'] ?? '' );
		$data     = is_array( $block[ $type ] ?? null ) ? $block[ $type ] : array();
		$children = is_array( $block['children'] ?? null ) ? $block['children'] : array();
		$text     = $this->rich_text_html( (array) ( $data['rich_text'] ?? array() ) );

		switch ( $type ) {
			case 'paragraph':
				return $this->with_children( $this->paragraph( $text ), $children );

			case 'heading_1':
			case 'heading_2':
			case 'heading_3':
				if ( ! empty( $data['is_toggleable'] ) ) {
					return array( $this->details( $text, $children ) );
				}
				// The document title is the page's only h1, so Notion's
				// headings shift down one level.
				$level = (int) substr( $type, -1 ) + 1;
				return $this->with_children( $this->heading( $text, $level ), $children );

			case 'toggle':
				return array( $this->details( $text, $children ) );

			case 'quote':
				$inner = array_merge( array( $this->paragraph( $text ) ), $this->convert_list( $children ) );
				return array(
					$this->block( 'core/quote', array(), '<blockquote class="wp-block-quote">', '</blockquote>', $inner ),
				);

			case 'divider':
				return array(
					$this->block( 'core/separator', array(), '<hr class="wp-block-separator has-alpha-channel-opacity"/>' ),
				);

			case 'code':
				return array(
					$this->block(
						'core/code',
						array(),
						'<pre class="wp-block-code"><code>' . $this->code_html( (array) ( $data['rich_text'] ?? array() ) ) . '</code></pre>'
					),
				);

			case 'equation':
				$latex = (string) ( $data['expression'] ?? '' );
				if ( '' === $latex ) {
					return array();
				}
				// MathML is left empty: the editor renders it from the LaTeX
				// when the document opens.
				return array(
					$this->block( 'core/math', array( 'latex' => $latex ), '<div class="wp-block-math"><math display="block"></math></div>' ),
				);

			case 'column':
			case 'table_row':
				// Parts of a column layout or a table. The parent is what
				// gets counted when it doesn't map; a column's content still
				// comes across.
				return $this->convert_list( $children );
		}

		return $this->unmapped( $type, $data, $children );
	}

	/**
	 * Keeps what it can of a block with no Cortext counterpart and counts
	 * it as skipped.
	 *
	 * @param string $type     Notion block type.
	 * @param array  $data     The block's type-specific payload.
	 * @param array  $children Fetched children.
	 * @return array[]
	 */
	private function unmapped( string $type, array $data, array $children ): array {
		$key                   = '' === $type ? 'unsupported' : $type;
		$this->skipped[ $key ] = ( $this->skipped[ $key ] ?? 0 ) + 1;

		$text = $this->rich_text_html( (array) ( $data['rich_text'] ?? array() ) );
		if ( '' === $text && isset( $data['title'] ) && is_string( $data['title'] ) ) {
			// Child pages and databases only carry a title.
			$text = $this->escape( $data['title'] );
		}

		$out = '' === $text ? array() : array( $this->paragraph( $text ) );
		return array_merge( $out, $this->convert_list( $children ) );
	}

	/**
	 * Builds `core/list` blocks from consecutive Notion list items. Nested
	 * list items become nested lists, and indented text becomes a nested
	 * item. Anything else under an item, like an image or a code block,
	 * can't live inside a list item: the list ends after that item, the
	 * content follows it, and the list picks up again after it, numbering
	 * included.
	 *
	 * @param array $items   Notion list item blocks of one kind.
	 * @param bool  $ordered Whether the list is numbered.
	 * @return array[]
	 */
	private function list_blocks( array $items, bool $ordered ): array {
		$out        = array();
		$list_items = array();
		$start      = 1;
		$number     = 1;

		foreach ( $items as $item ) {
			$type     = (string) ( $item['type'] ?? '' );
			$data     = is_array( $item[ $type ] ?? null ) ? $item[ $type ] : array();
			$children = is_array( $item['children'] ?? null ) ? $item['children'] : array();

			list( $nested, $lifted ) = $this->list_item_children( $children );

			$list_items[] = $this->block(
				'core/list-item',
				array(),
				'<li>' . $this->rich_text_html( (array) ( $data['rich_text'] ?? array() ) ),
				'</li>',
				$nested
			);
			++$number;

			if ( array() !== $lifted ) {
				$out[]      = $this->list( $list_items, $ordered, $start );
				$list_items = array();
				$start      = $number;
				array_push( $out, ...$lifted );
			}
		}

		if ( array() !== $list_items ) {
			$out[] = $this->list( $list_items, $ordered, $start );
		}
		return $out;
	}

	/**
	 * A `core/list` holding the given list items.
	 *
	 * @param array[] $list_items `core/list-item` blocks.
	 * @param bool    $ordered    Whether the list is numbered.
	 * @param int     $start      Number of the first item.
	 */
	private function list( array $list_items, bool $ordered, int $start ): array {
		if ( ! $ordered ) {
			return $this->block( 'core/list', array(), '<ul class="wp-block-list">', '</ul>', $list_items );
		}

		$attrs = array( 'ordered' => true );
		$open  = '<ol class="wp-block-list">';
		if ( $start > 1 ) {
			$attrs['start'] = $start;
			$open           = '<ol start="' . $start . '" class="wp-block-list">';
		}
		return $this->block( 'core/list', $attrs, $open, '</ol>', $list_items );
	}

	/**
	 * Splits a list item's children into the nested lists the item holds
	 * and the blocks that have to follow the list instead.
	 *
	 * @param array $children Notion blocks nested under a list item.
	 * @return array{0: array[], 1: array[]} Nested lists, then lifted blocks.
	 */
	private function list_item_children( array $children ): array {
		$items  = array();
		$others = array();
		foreach ( $children as $child ) {
			if ( ! is_array( $child ) ) {
				continue;
			}
			$type = (string) ( $child['type'] ?? '' );
			if ( 'bulleted_list_item' === $type || 'numbered_list_item' === $type ) {
				$items[] = $child;
			} elseif ( 'paragraph' === $type ) {
				// Indented text reads best as a nested item.
				$items[] = array(
					'type'               => 'bulleted_list_item',
					'bulleted_list_item' => array( 'rich_text' => (array) ( $child['paragraph']['rich_text'] ?? array() ) ),
					'children'           => $child['children'] ?? array(),
				);
			} else {
				$others[] = $child;
			}
		}

		$nested = array();
		$lifted = array();
		// Deeper levels can lift blocks too; they follow this list as well.
		foreach ( $this->convert_list( $items ) as $block ) {
			if ( 'core/list' === $block['blockName'] ) {
				$nested[] = $block;
			} else {
				$lifted[] = $block;
			}
		}

		return array( $nested, array_merge( $lifted, $this->convert_list( $others ) ) );
	}

	/**
	 * Follows a block that can't hold children with its children as
	 * siblings, so indented content isn't lost.
	 *
	 * @param array $block    Parsed block.
	 * @param array $children Notion children.
	 * @return array[]
	 */
	private function with_children( array $block, array $children ): array {
		return array_merge( array( $block ), $this->convert_list( $children ) );
	}

	private function paragraph( string $html ): array {
		return $this->block( 'core/paragraph', array(), '<p>' . $html . '</p>' );
	}

	private function heading( string $html, int $level ): array {
		return $this->block(
			'core/heading',
			2 === $level ? array() : array( 'level' => $level ),
			"<h{$level} class=\"wp-block-heading\">{$html}</h{$level}>"
		);
	}

	/**
	 * A `core/details` block. The editor saves "Details" as the summary when
	 * it's empty, so an empty Notion toggle gets the same.
	 *
	 * @param string $summary  Summary HTML.
	 * @param array  $children Notion children shown when open.
	 */
	private function details( string $summary, array $children ): array {
		$summary = '' === $summary ? 'Details' : $summary;
		return $this->block(
			'core/details',
			array(),
			'<details class="wp-block-details"><summary>' . $summary . '</summary>',
			'</details>',
			$this->convert_list( $children )
		);
	}

	/**
	 * A parsed-block array. `$open` and `$close` wrap the inner blocks; a
	 * block without inner blocks puts all its HTML in `$open`.
	 *
	 * @param string $name   Block name.
	 * @param array  $attrs  Comment attributes.
	 * @param string $open   HTML before the inner blocks.
	 * @param string $close  HTML after the inner blocks.
	 * @param array  $inner  Inner parsed blocks.
	 */
	private function block( string $name, array $attrs = array(), string $open = '', string $close = '', array $inner = array() ): array {
		$content = array_merge( array( $open ), array_fill( 0, count( $inner ), null ) );
		if ( '' !== $close ) {
			$content[] = $close;
		}

		return array(
			'blockName'    => $name,
			'attrs'        => $attrs,
			'innerBlocks'  => $inner,
			'innerHTML'    => $open . $close,
			'innerContent' => '' === $open && '' === $close ? array() : $content,
		);
	}

	/**
	 * Serializes Notion rich text the way the editor serializes its own: a
	 * format stays open across fragments that share it, so bold text with
	 * an italic word inside comes out as one `<strong>` holding an `<em>`.
	 * Formats are nested link first, then bold, italic, strikethrough and
	 * code. Colors and underline have no format in Cortext and are dropped;
	 * the text stays.
	 *
	 * @param array $fragments Notion `rich_text` array.
	 */
	private function rich_text_html( array $fragments ): string {
		$html = '';
		$open = array();

		foreach ( $fragments as $fragment ) {
			if ( ! is_array( $fragment ) ) {
				continue;
			}
			$text = (string) ( $fragment['plain_text'] ?? '' );
			if ( '' === $text ) {
				continue;
			}

			$formats = $this->fragment_formats( $fragment );

			// Keep the formats this fragment shares with the open ones,
			// close the rest, open the new ones.
			$shared = 0;
			$limit  = min( count( $open ), count( $formats ) );
			while ( $shared < $limit && $open[ $shared ] === $formats[ $shared ] ) {
				++$shared;
			}
			for ( $i = count( $open ) - 1; $i >= $shared; $i-- ) {
				$html .= $this->closing_tag( $open[ $i ] );
			}
			for ( $i = $shared, $n = count( $formats ); $i < $n; $i++ ) {
				$html .= $formats[ $i ];
			}
			$open = $formats;

			$html .= str_replace( "\n", '<br>', $this->escape( $text ) );
		}

		for ( $i = count( $open ) - 1; $i >= 0; $i-- ) {
			$html .= $this->closing_tag( $open[ $i ] );
		}

		return $html;
	}

	/**
	 * Opening tags for a rich-text fragment, outermost first.
	 *
	 * @param array $fragment Notion rich-text fragment.
	 * @return string[]
	 */
	private function fragment_formats( array $fragment ): array {
		$formats = array();

		$href = (string) ( $fragment['href'] ?? '' );
		if ( '' !== $href ) {
			$url = esc_url( $href );
			if ( '' !== $url ) {
				$formats[] = '<a href="' . $url . '">';
			}
		}

		$annotations = (array) ( $fragment['annotations'] ?? array() );
		foreach ( self::ANNOTATION_TAGS as $annotation => $tag ) {
			if ( ! empty( $annotations[ $annotation ] ) ) {
				$formats[] = "<{$tag}>";
			}
		}

		return $formats;
	}

	private function closing_tag( string $opening ): string {
		return '</' . strtok( substr( $opening, 1 ), ' >' ) . '>';
	}

	/**
	 * Code block text: plain, with the escaping the code block's own save
	 * applies so shortcodes and lone URLs aren't expanded.
	 *
	 * @param array $fragments Notion `rich_text` array.
	 */
	private function code_html( array $fragments ): string {
		$text = '';
		foreach ( $fragments as $fragment ) {
			if ( is_array( $fragment ) ) {
				$text .= (string) ( $fragment['plain_text'] ?? '' );
			}
		}

		$html = str_replace( '[', '&#91;', $this->escape( $text ) );
		return (string) preg_replace( '/^(\s*https?:)\/\/([^\s<>"]+\s*)$/m', '$1&#47;&#47;$2', $html );
	}

	/**
	 * Escapes text for HTML. Unlike `esc_html()`, entities already in the
	 * text are encoded too, so a Notion page that says `&amp;` keeps saying
	 * it.
	 *
	 * @param string $text Plain text.
	 */
	private function escape( string $text ): string {
		return htmlspecialchars( $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
}
