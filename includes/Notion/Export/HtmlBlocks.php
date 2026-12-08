<?php
/**
 * Reads the blocks of a page in a Notion HTML export.
 *
 * Gives each block in the shape Notion's API returns it, nested under
 * `children`, so the export's pages convert the way the API's do. Notion
 * writes the block's id on most elements and marks what the markup can't
 * say with `data-notion-*` attributes: a callout's icon and color, a code
 * block's language, an equation's LaTeX.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlTree;
use Cortext\Notion\BlockConverter;

final class HtmlBlocks {

	private const HEADINGS = array(
		'h1' => 'heading_1',
		'h2' => 'heading_2',
		'h3' => 'heading_3',
		'h4' => 'heading_4',
	);

	private const IMAGE_EXTENSIONS = array( 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'heic', 'bmp', 'tif', 'tiff', 'ico' );
	private const VIDEO_EXTENSIONS = array( 'mp4', 'mov', 'webm', 'm4v', 'ogv', 'avi', 'mkv' );
	private const AUDIO_EXTENSIONS = array( 'mp3', 'wav', 'm4a', 'ogg', 'oga', 'flac', 'aac' );

	/**
	 * Given a link or image address as the page writes it, the Notion file
	 * object it stands for.
	 *
	 * @var callable(string):array
	 */
	private $file;

	/**
	 * Given a Notion id, `page` or `database` when it's a page or database
	 * nested in this page, or an empty string.
	 *
	 * @var callable(string):string
	 */
	private $nested;

	/**
	 * Given a row's id and the path of the file the page links it at, the
	 * database the row belongs to, or an empty string.
	 *
	 * @var callable(string,string):string
	 */
	private $row_database;

	/**
	 * Notion id of the page, for the ids of blocks the export doesn't name.
	 *
	 * @var string
	 */
	private string $page_id;

	/**
	 * Blocks given an id so far, for the next one the export doesn't name.
	 *
	 * @var int
	 */
	private int $made_up = 0;

	/**
	 * Sets up a reader for one page.
	 *
	 * @param string   $page_id Notion id of the page.
	 * @param callable $file    Given a link or image address as the page
	 *                          writes it, returns a Notion file object.
	 * @param callable $nested  Given a Notion id, returns `page` or
	 *                          `database` when it's nested in this page, an
	 *                          empty string otherwise.
	 * @param callable $row_database Given a row's id and the path of the
	 *                               file the page links it at, returns the
	 *                               database the row belongs to, or an
	 *                               empty string.
	 */
	public function __construct( string $page_id, callable $file, callable $nested, callable $row_database ) {
		$this->page_id      = $page_id;
		$this->file         = $file;
		$this->nested       = $nested;
		$this->row_database = $row_database;
	}

	/**
	 * The blocks of a page, in page order, each with its `children`.
	 *
	 * @param array $document The page, as `HtmlTree::parse` returns it.
	 * @return array[] Notion block objects.
	 */
	public function blocks( array $document ): array {
		$body = HtmlTree::find( $document, static fn( array $node ): bool => HtmlTree::has_class( $node, 'page-body' ) );
		return null === $body ? array() : $this->block_list( $body );
	}

	/**
	 * The blocks among an element's children. Elements that only wrap
	 * blocks, like Notion's indented sections, give their blocks.
	 *
	 * @param array $node Element.
	 * @return array[]
	 */
	private function block_list( array $node ): array {
		$blocks = array();
		foreach ( HtmlTree::elements( $node ) as $child ) {
			array_push( $blocks, ...$this->read( $child ) );
		}
		return $blocks;
	}

	/**
	 * The blocks an element stands for: usually one, none for markup that
	 * isn't content, or the blocks inside a wrapper.
	 *
	 * @param array $node Element.
	 * @return array[]
	 */
	private function read( array $node ): array {
		$tag = $node['tag'];

		if ( isset( self::HEADINGS[ $tag ] ) ) {
			return array(
				$this->block(
					$node,
					self::HEADINGS[ $tag ],
					array(
						'rich_text'     => $this->rich_text( $node ),
						'is_toggleable' => false,
						'color'         => self::color( $node ),
					)
				),
			);
		}

		switch ( $tag ) {
			case 'p':
				return array(
					$this->block(
						$node,
						'paragraph',
						array(
							'rich_text' => $this->rich_text( $node ),
							'color'     => self::color( $node ),
						)
					),
				);

			case 'ul':
			case 'ol':
				return $this->list_items( $node );

			case 'details':
				return array( $this->toggle( $node ) );

			case 'blockquote':
				list( $text, $children ) = $this->text_and_blocks( $node );
				return array(
					$this->block(
						$node,
						'quote',
						array(
							'rich_text' => $text,
							'color'     => self::color( $node ),
						),
						$children
					),
				);

			case 'aside':
				return HtmlTree::has_class( $node, 'callout' ) ? array( $this->callout( $node ) ) : $this->block_list( $node );

			case 'hr':
				return array( $this->block( $node, 'divider', array() ) );

			case 'pre':
				$code = HtmlTree::find( $node, static fn( array $child ): bool => 'code' === $child['tag'] ) ?? $node;
				return array(
					$this->block(
						$node,
						'code',
						array(
							'rich_text' => self::plain( HtmlTree::text( $code ) ),
							'language'  => HtmlTree::attribute( $node, 'data-notion-code-syntax' ),
							'caption'   => array(),
						)
					),
				);

			case 'figure':
				return $this->figure( $node );

			case 'table':
				return HtmlTree::has_class( $node, 'simple-table' ) ? array( $this->table( $node ) ) : array();

			case 'nav':
				return HtmlTree::has_class( $node, 'table_of_contents' )
					? array( $this->block( $node, 'table_of_contents', array( 'color' => self::color( $node ) ) ) )
					: array();

			case 'div':
				return $this->division( $node );

			case 'script':
			case 'style':
			case 'link':
				return array();
		}

		return $this->block_list( $node );
	}

	/**
	 * A list's items. An item's text sits right in the `li`, followed by its
	 * nested blocks.
	 *
	 * @param array $node `ul` or `ol` element.
	 * @return array[]
	 */
	private function list_items( array $node ): array {
		$to_do = HtmlTree::has_class( $node, 'to-do-list' );
		$type  = 'ol' === $node['tag'] ? 'numbered_list_item' : 'bulleted_list_item';
		$items = array();
		foreach ( HtmlTree::elements( $node ) as $item ) {
			if ( 'li' !== $item['tag'] ) {
				continue;
			}
			// Notion writes each item in a list of its own and puts the
			// item's id on the list.
			$owner = array() === $items ? $node : $item;
			if ( $to_do ) {
				$box  = HtmlTree::find( $item, static fn( array $child ): bool => 'input' === $child['tag'] );
				$text = HtmlTree::find( $item, static fn( array $child ): bool => 'span' === $child['tag'] && str_starts_with( HtmlTree::attribute( $child, 'class' ), 'to-do-children-' ) );

				$nested = array();
				foreach ( HtmlTree::elements( $item ) as $child ) {
					if ( HtmlTree::has_class( $child, 'indented' ) ) {
						array_push( $nested, ...$this->block_list( $child ) );
					}
				}
				$items[] = $this->block(
					$owner,
					'to_do',
					array(
						'rich_text' => null === $text ? array() : $this->rich_text( $text ),
						'checked'   => null !== $box && isset( $box['attributes']['checked'] ),
					),
					$nested
				);
				continue;
			}

			list( $text, $children ) = $this->text_and_blocks( $item );
			$items[]                 = $this->block( $owner, $type, array( 'rich_text' => $text ), $children );
		}
		return $items;
	}

	/**
	 * A toggle, a toggle heading, or a tab of a tab block. A toggle heading
	 * is the heading inside the summary, with the heading's id.
	 *
	 * @param array $node `details` element.
	 */
	private function toggle( array $node ): array {
		$summary  = HtmlTree::find( $node, static fn( array $child ): bool => 'summary' === $child['tag'] );
		$children = array();
		foreach ( HtmlTree::elements( $node ) as $child ) {
			if ( 'summary' !== $child['tag'] ) {
				array_push( $children, ...$this->block_list( $child ) );
			}
		}

		$heading = null === $summary ? null : HtmlTree::find( $summary, static fn( array $child ): bool => isset( self::HEADINGS[ $child['tag'] ] ) );
		if ( null !== $heading ) {
			return $this->block(
				$heading,
				self::HEADINGS[ $heading['tag'] ],
				array(
					'rich_text'     => $this->rich_text( $heading ),
					'is_toggleable' => true,
					'color'         => self::color( $heading ),
				),
				$children
			);
		}

		return $this->block(
			$node,
			'toggle',
			array(
				'rich_text' => null === $summary ? array() : $this->rich_text( $summary ),
				'color'     => self::color( $node ),
			),
			$children
		);
	}

	/**
	 * A callout: an icon, then a box with the callout's text, either inline
	 * or as its first paragraph, and the blocks after it.
	 *
	 * @param array $node `aside` element.
	 */
	private function callout( array $node ): array {
		$parts = HtmlTree::elements( $node );
		$box   = end( $parts );
		$text  = array();
		$rest  = array();
		if ( false !== $box ) {
			$blocks = $this->block_list( $box );
			if ( array() === $blocks ) {
				$text = $this->rich_text( $box );
			} elseif ( 'paragraph' === $blocks[0]['type'] ) {
				$text = $blocks[0]['paragraph']['rich_text'];
				$rest = array_slice( $blocks, 1 );
			} else {
				$rest = $blocks;
			}
		}

		// The icon sits in its own box before the text. Notion's attribute
		// for it holds an emoji or a path, so the box is read instead.
		$icon     = null;
		$icon_box = count( $parts ) > 1 ? $parts[0] : null;
		$emoji    = null === $icon_box ? null : HtmlTree::find( $icon_box, static fn( array $child ): bool => HtmlTree::has_class( $child, 'icon' ) && '' !== HtmlTree::attribute( $child, 'data-emoji' ) );
		$image    = null === $icon_box ? null : HtmlTree::find( $icon_box, static fn( array $child ): bool => 'img' === $child['tag'] && HtmlTree::has_class( $child, 'icon' ) );
		if ( null !== $emoji ) {
			$icon = array(
				'type'  => 'emoji',
				'emoji' => HtmlTree::attribute( $emoji, 'data-emoji' ),
			);
		} elseif ( null !== $image ) {
			$src  = HtmlTree::attribute( $image, 'src' );
			$icon = self::native_icon( $src ) ?? ( $this->file )( $src );
		}

		$background = HtmlTree::attribute( $node, 'data-notion-callout-background' );
		return $this->block(
			$node,
			'callout',
			array(
				'rich_text' => $text,
				'icon'      => $icon,
				'color'     => '' === $background ? self::color( $node ) : $background,
			),
			$rest
		);
	}

	/**
	 * Notion's figures: images, equations, links to pages, bookmarks, and
	 * files or embeds named by their address.
	 *
	 * @param array $node `figure` element.
	 * @return array[]
	 */
	private function figure( array $node ): array {
		$caption_node = HtmlTree::find( $node, static fn( array $child ): bool => 'figcaption' === $child['tag'] );
		$caption      = null === $caption_node ? array() : $this->rich_text( $caption_node );

		if ( HtmlTree::has_class( $node, 'equation' ) ) {
			return array( $this->block( $node, 'equation', array( 'expression' => HtmlTree::attribute( $node, 'data-notion-equation' ) ) ) );
		}

		if ( HtmlTree::has_class( $node, 'link-to-page' ) ) {
			return array( $this->page_link( $node ) );
		}

		if ( HtmlTree::has_class( $node, 'image' ) ) {
			$image = HtmlTree::find( $node, static fn( array $child ): bool => 'img' === $child['tag'] );
			$src   = HtmlTree::attribute( $node, 'data-notion-image' );
			$src   = '' === $src && null !== $image ? HtmlTree::attribute( $image, 'src' ) : $src;
			return '' === $src ? array() : array( $this->block( $node, 'image', ( $this->file )( $src ) + array( 'caption' => $caption ) ) );
		}

		$bookmark = HtmlTree::find( $node, static fn( array $child ): bool => 'a' === $child['tag'] && HtmlTree::has_class( $child, 'bookmark' ) );
		if ( null !== $bookmark ) {
			return array(
				$this->block(
					$node,
					'bookmark',
					array(
						'url'     => HtmlTree::attribute( $bookmark, 'href' ),
						'caption' => $caption,
					)
				),
			);
		}

		$media = HtmlTree::find( $node, static fn( array $child ): bool => in_array( $child['tag'], array( 'video', 'audio', 'img' ), true ) );
		$link  = HtmlTree::find( $node, static fn( array $child ): bool => 'a' === $child['tag'] );
		$href  = null !== $media ? HtmlTree::attribute( $media, 'src' ) : ( null === $link ? '' : HtmlTree::attribute( $link, 'href' ) );
		if ( '' === $href ) {
			return $this->block_list( $node );
		}

		$extension = strtolower( pathinfo( (string) wp_parse_url( $href, PHP_URL_PATH ), PATHINFO_EXTENSION ) );
		$type      = 'file';
		if ( ( null !== $media && 'img' === $media['tag'] ) || in_array( $extension, self::IMAGE_EXTENSIONS, true ) ) {
			$type = 'image';
		} elseif ( in_array( $extension, self::VIDEO_EXTENSIONS, true ) ) {
			$type = 'video';
		} elseif ( in_array( $extension, self::AUDIO_EXTENSIONS, true ) ) {
			$type = 'audio';
		} elseif ( 'pdf' === $extension ) {
			$type = 'pdf';
		}

		$file = ( $this->file )( $href );
		if ( 'external' === $file['type'] && 'file' === $type ) {
			// A link to another site that isn't a file: Notion's embeds and
			// videos, which the editor previews when it knows the site.
			return array(
				$this->block(
					$node,
					'embed',
					array(
						'url'     => $href,
						'caption' => $caption,
					)
				),
			);
		}

		$data = $file + array( 'caption' => $caption );
		if ( 'file' === $type ) {
			$data['name'] = rawurldecode( wp_basename( (string) wp_parse_url( $href, PHP_URL_PATH ) ) );
		}
		return array( $this->block( $node, $type, $data ) );
	}

	/**
	 * A link to another page or database. One nested in this page is the
	 * page or database itself, the way Notion's API lists it among the
	 * page's blocks.
	 *
	 * @param array $node `figure.link-to-page` element.
	 */
	private function page_link( array $node ): array {
		$link  = HtmlTree::find( $node, static fn( array $child ): bool => 'a' === $child['tag'] );
		$id    = null === $link ? null : self::page_id( $link );
		$title = null === $link ? '' : trim( $this->plain_text( $link ) );
		$kind  = null === $id ? '' : ( $this->nested )( $id );

		if ( 'page' === $kind ) {
			return array(
				'id'           => $id,
				'type'         => 'child_page',
				'child_page'   => array( 'title' => $title ),
				'has_children' => false,
				'children'     => array(),
			);
		}
		if ( 'database' === $kind ) {
			return array(
				'id'             => $id,
				'type'           => 'child_database',
				'child_database' => array( 'title' => $title ),
				'has_children'   => false,
				'children'       => array(),
			);
		}

		return $this->block(
			$node,
			'link_to_page',
			null === $id
				? array( 'type' => 'page_id' )
				: array(
					'type'    => 'page_id',
					'page_id' => $id,
				)
		);
	}

	/**
	 * A simple table. Its head is the first row when Notion marks the
	 * table as having a column header; a row header shows as the first
	 * cell of each body row being a header cell.
	 *
	 * @param array $node `table.simple-table` element.
	 */
	private function table( array $node ): array {
		$rows       = array();
		$row_header = false;
		$col_header = false;
		$width      = 0;
		foreach ( HtmlTree::elements( $node ) as $section ) {
			$in_head    = 'thead' === $section['tag'];
			$col_header = $col_header || $in_head;
			foreach ( HtmlTree::elements( $section ) as $row ) {
				if ( 'tr' !== $row['tag'] ) {
					continue;
				}
				$cells = array();
				foreach ( HtmlTree::elements( $row ) as $index => $cell ) {
					if ( ! $in_head && 0 === $index && 'th' === $cell['tag'] ) {
						$row_header = true;
					}
					$cells[] = $this->rich_text( $cell );
				}
				$width  = max( $width, count( $cells ) );
				$rows[] = $this->block( $row, 'table_row', array( 'cells' => $cells ) );
			}
		}

		return $this->block(
			$node,
			'table',
			array(
				'table_width'       => $width,
				'has_column_header' => $col_header,
				'has_row_header'    => $row_header,
			),
			$rows
		);
	}

	/**
	 * Divisions that are blocks: column lists, tab blocks and inline
	 * databases. Any other division only wraps blocks.
	 *
	 * @param array $node `div` element.
	 * @return array[]
	 */
	private function division( array $node ): array {
		if ( HtmlTree::has_class( $node, 'column-list' ) ) {
			$columns = array();
			$ratios  = array();
			foreach ( HtmlTree::elements( $node ) as $column ) {
				if ( HtmlTree::has_class( $column, 'column' ) ) {
					$columns[] = $column;
					$ratios[]  = (float) HtmlTree::attribute( $column, 'data-notion-column-ratio' );
				}
			}
			// Notion sizes columns by their ratio to each other; the API
			// gives each one's share, and none when they're all the same.
			$total = array_sum( $ratios );
			$even  = count( array_unique( $ratios ) ) <= 1 || $total <= 0;
			$list  = array();
			foreach ( $columns as $index => $column ) {
				$list[] = $this->block( $column, 'column', $even ? array() : array( 'width_ratio' => $ratios[ $index ] / $total ), $this->block_list( $column ) );
			}
			return array( $this->block( $node, 'column_list', array(), $list ) );
		}

		if ( HtmlTree::has_class( $node, 'tab' ) ) {
			// Each tab is a paragraph, as Notion's API gives it: the tab's
			// name and icon, with what the tab shows under it.
			$tabs = array();
			foreach ( HtmlTree::elements( $node ) as $tab ) {
				if ( 'details' !== $tab['tag'] ) {
					continue;
				}
				$summary  = HtmlTree::find( $tab, static fn( array $child ): bool => 'summary' === $child['tag'] );
				$emoji    = HtmlTree::attribute( $tab, 'data-notion-tab-page' );
				$children = array();
				foreach ( HtmlTree::elements( $tab ) as $child ) {
					if ( 'summary' !== $child['tag'] ) {
						array_push( $children, ...$this->block_list( $child ) );
					}
				}
				$tabs[] = $this->block(
					$tab,
					'paragraph',
					array(
						'rich_text' => null === $summary ? array() : $this->rich_text( $summary ),
						'icon'      => '' === $emoji ? null : array(
							'type'  => 'emoji',
							'emoji' => $emoji,
						),
					),
					$children
				);
			}
			return array( $this->block( $node, 'tab', array(), $tabs ) );
		}

		$id = BlockConverter::normalize_id( HtmlTree::attribute( $node, 'id' ) );
		if ( HtmlTree::has_class( $node, 'collection-content' ) && null !== $id ) {
			$title = HtmlTree::find( $node, static fn( array $child ): bool => HtmlTree::has_class( $child, 'collection-title' ) );
			$block = array(
				'id'             => $id,
				'type'           => 'child_database',
				'child_database' => array( 'title' => null === $title ? '' : trim( HtmlTree::text( $title ) ) ),
				'has_children'   => false,
				'children'       => array(),
			);
			if ( 'database' !== ( $this->nested )( $id ) ) {
				$block['shows'] = $this->shown_database( $node );
			}
			return array( $block );
		}

		return $this->block_list( $node );
	}

	/**
	 * An element's own text, up to its first nested block, and the blocks
	 * that follow it. A list item or a quote holds both.
	 *
	 * @param array $node Element.
	 * @return array{0:array,1:array[]} Rich text, then blocks.
	 */
	private function text_and_blocks( array $node ): array {
		$inline = $node;
		$blocks = array();

		$inline['children'] = array();
		foreach ( $node['children'] as $child ) {
			if ( is_array( $child ) && self::is_block( $child ) ) {
				array_push( $blocks, ...$this->read( $child ) );
			} else {
				$inline['children'][] = $child;
			}
		}
		return array( $this->rich_text( $inline ), $blocks );
	}

	private static function is_block( array $node ): bool {
		return in_array( $node['tag'], array( 'p', 'ul', 'ol', 'pre', 'figure', 'blockquote', 'details', 'aside', 'table', 'hr', 'div', 'nav', 'h1', 'h2', 'h3', 'h4' ), true );
	}

	/**
	 * A Notion block object, with the element's id when it has a Notion one
	 * and a made-up one, stable for the page, when it doesn't.
	 *
	 * @param array   $node     Element.
	 * @param string  $type     Notion block type.
	 * @param array   $data     The type's payload.
	 * @param array[] $children Nested blocks.
	 */
	private function block( array $node, string $type, array $data, array $children = array() ): array {
		$id = BlockConverter::normalize_id( HtmlTree::attribute( $node, 'id' ) );
		if ( null === $id ) {
			$id = (string) BlockConverter::normalize_id( md5( $this->page_id . ':' . ( ++$this->made_up ) ) );
		}

		return array(
			'id'           => $id,
			'type'         => $type,
			$type          => $data,
			'has_children' => array() !== $children,
			'children'     => $children,
		);
	}

	/**
	 * Notion rich text for an element's inline content.
	 *
	 * @param array $node Element.
	 * @return array[] Rich-text fragments.
	 */
	private function rich_text( array $node ): array {
		$fragments = array();
		$this->inline( $node, self::plain_annotations(), null, $fragments );

		// Adjacent text with the same formats is one fragment, as Notion
		// sends it.
		$merged = array();
		foreach ( $fragments as $fragment ) {
			$last = count( $merged ) - 1;
			if (
				$last >= 0
				&& 'text' === $fragment['type'] && 'text' === $merged[ $last ]['type']
				&& $fragment['annotations'] === $merged[ $last ]['annotations']
				&& $fragment['href'] === $merged[ $last ]['href']
			) {
				$merged[ $last ]['plain_text']      .= $fragment['plain_text'];
				$merged[ $last ]['text']['content'] .= $fragment['plain_text'];
				continue;
			}
			$merged[] = $fragment;
		}

		// An empty block holds a line break in the export.
		if ( 1 === count( $merged ) && 'text' === $merged[0]['type'] && '' === trim( $merged[0]['plain_text'] ) ) {
			return array();
		}
		return $merged;
	}

	/**
	 * Walks inline content, adding a fragment for each run of text.
	 *
	 * @param array       $node        Element.
	 * @param array       $annotations Formats around it.
	 * @param string|null $href        Link around it.
	 * @param array[]     $fragments   Fragments so far.
	 */
	private function inline( array $node, array $annotations, ?string $href, array &$fragments ): void {
		foreach ( $node['children'] as $child ) {
			if ( ! is_array( $child ) ) {
				if ( '' !== $child ) {
					$fragments[] = self::fragment( $child, $annotations, $href );
				}
				continue;
			}

			$tag   = $child['tag'];
			$inner = $annotations;
			switch ( $tag ) {
				case 'br':
					$fragments[] = self::fragment( "\n", $annotations, $href );
					continue 2;

				case 'img':
				case 'input':
				case 'script':
				case 'style':
					continue 2;

				case 'strong':
				case 'b':
					$inner['bold'] = true;
					break;

				case 'em':
				case 'i':
					$inner['italic'] = true;
					break;

				case 'del':
				case 's':
					$inner['strikethrough'] = true;
					break;

				case 'code':
					$inner['code'] = true;
					break;

				case 'mark':
					$color          = HtmlTree::attribute( $child, 'data-notion-highlight' );
					$inner['color'] = '' === $color ? $inner['color'] : $color;
					break;

				case 'time':
					$fragments[] = array(
						'type'        => 'mention',
						'mention'     => array(
							'type' => 'date',
							'date' => array( 'start' => HtmlTree::attribute( $child, 'datetime' ) ),
						),
						'annotations' => $annotations,
						'plain_text'  => ltrim( HtmlTree::text( $child ), '@' ),
						'href'        => null,
					);
					continue 2;

				case 'a':
					$page_id = self::page_id( $child );
					if ( null !== $page_id ) {
						$fragments[] = array(
							'type'        => 'mention',
							'mention'     => array(
								'type' => 'page',
								'page' => array( 'id' => $page_id ),
							),
							'annotations' => $annotations,
							'plain_text'  => $this->plain_text( $child ),
							'href'        => 'https://www.notion.so/' . str_replace( '-', '', $page_id ),
						);
						continue 2;
					}
					$link = HtmlTree::attribute( $child, 'href' );
					$this->inline( $child, $inner, '' === $link ? $href : $link, $fragments );
					continue 2;

				case 'span':
					if ( HtmlTree::has_class( $child, 'icon' ) ) {
						continue 2;
					}
					// An exported mention of a person only has their name.
					if ( HtmlTree::has_class( $child, 'user' ) ) {
						$text        = HtmlTree::text( $child );
						$fragments[] = array(
							'type'        => 'mention',
							'mention'     => array(
								'type' => 'user',
								'user' => array(
									'object' => 'user',
									'name'   => trim( ltrim( $text, '@' ) ),
								),
							),
							'annotations' => $annotations,
							'plain_text'  => $text,
							'href'        => null,
						);
						continue 2;
					}
					$latex = HtmlTree::attribute( $child, 'data-notion-inline-equation' );
					if ( '' !== $latex ) {
						$fragments[] = array(
							'type'        => 'equation',
							'equation'    => array( 'expression' => $latex ),
							'annotations' => $annotations,
							'plain_text'  => $latex,
							'href'        => null,
						);
						continue 2;
					}
					if ( str_contains( HtmlTree::attribute( $child, 'style' ), 'border-bottom' ) ) {
						$inner['underline'] = true;
					}
					break;
			}

			$this->inline( $child, $inner, $href, $fragments );
		}
	}

	/**
	 * The text a link shows, without the icon Notion puts in front of the
	 * page's title.
	 *
	 * @param array $node Element.
	 */
	private function plain_text( array $node ): string {
		$fragments = array();
		$this->inline( $node, self::plain_annotations(), null, $fragments );
		return implode( '', array_column( $fragments, 'plain_text' ) );
	}

	/**
	 * One of Notion's own icons, in the shape the API gives it, when an
	 * address points at Notion's icon set, which the export links to rather
	 * than holds; null for any other address.
	 *
	 * @param string $src Image address as the page writes it.
	 */
	public static function native_icon( string $src ): ?array {
		if ( ! preg_match( '#^https://(?:app|www)\.notion\.(?:com|so)/icons/([a-z0-9][a-z0-9_-]*)_([a-z]+)\.svg$#iD', trim( $src ), $matches ) ) {
			return null;
		}
		return array(
			'type' => 'icon',
			'icon' => array(
				'name'  => $matches[1],
				'color' => $matches[2],
			),
		);
	}

	/**
	 * The database a linked database shows, found from the rows its table
	 * links to by title, or an empty string when none of them says. The
	 * export doesn't name it otherwise.
	 *
	 * @param array $node `div.collection-content` element.
	 */
	private function shown_database( array $node ): string {
		$database = '';
		HtmlTree::find(
			$node,
			function ( array $cell ) use ( &$database ): bool {
				if ( ! HtmlTree::has_class( $cell, 'cell-title' ) ) {
					return false;
				}
				$link     = HtmlTree::find( $cell, static fn( array $child ): bool => 'a' === $child['tag'] );
				$id       = null === $link ? null : self::page_id( $link );
				$database = null === $id ? '' : ( $this->row_database )( $id, rawurldecode( (string) strtok( HtmlTree::attribute( $link, 'href' ), '?#' ) ) );
				return '' !== $database;
			}
		);
		return $database;
	}

	/**
	 * The Notion page a link points at: Notion names it in
	 * `data-notion-page-id`, and in the file name of a page in the export.
	 *
	 * @param array $link `a` element.
	 */
	private static function page_id( array $link ): ?string {
		$id = BlockConverter::normalize_id( HtmlTree::attribute( $link, 'data-notion-page-id' ) );
		if ( null !== $id ) {
			return $id;
		}
		$href = HtmlTree::attribute( $link, 'href' );
		if ( '' === $href || preg_match( '#^[a-z][a-z0-9+.-]*:#i', $href ) ) {
			return null;
		}
		$path = rawurldecode( (string) wp_parse_url( $href, PHP_URL_PATH ) );
		return preg_match( '/([0-9a-f]{32})\.(html|md|csv)$/i', $path, $matches ) ? BlockConverter::normalize_id( $matches[1] ) : null;
	}

	/**
	 * A block's color, from Notion's `block-color-*` class.
	 *
	 * @param array $node Element.
	 */
	private static function color( array $node ): string {
		return preg_match( '/(?:^|\s)block-color-(\S+)/', HtmlTree::attribute( $node, 'class' ), $matches ) ? $matches[1] : 'default';
	}

	private static function fragment( string $text, array $annotations, ?string $href ): array {
		return array(
			'type'        => 'text',
			'text'        => array(
				'content' => $text,
				'link'    => null === $href ? null : array( 'url' => $href ),
			),
			'annotations' => $annotations,
			'plain_text'  => $text,
			'href'        => $href,
		);
	}

	/**
	 * Rich text for plain text, like a code block's.
	 *
	 * @param string $text Text.
	 * @return array[]
	 */
	private static function plain( string $text ): array {
		return '' === $text ? array() : array( self::fragment( $text, self::plain_annotations(), null ) );
	}

	private static function plain_annotations(): array {
		return array(
			'bold'          => false,
			'italic'        => false,
			'strikethrough' => false,
			'underline'     => false,
			'code'          => false,
			'color'         => 'default',
		);
	}
}
