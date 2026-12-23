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
 * Mentions and links to other Notion pages point at the documents those
 * pages were imported as, when there are any.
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

use Cortext\Block\Callout;
use Cortext\Import\Report;
use Cortext\Mention\Mention;

final class BlockConverter {

	/**
	 * A parsed block that serializes to nothing.
	 */
	private const NO_BLOCK = array(
		'blockName'    => null,
		'attrs'        => array(),
		'innerBlocks'  => array(),
		'innerHTML'    => '',
		'innerContent' => array(),
	);

	/**
	 * Notion annotations that map to inline formats, outermost first. The
	 * editor keeps formats in the order it parsed them, so a fixed order
	 * gives markup that survives a round trip.
	 */
	private const ANNOTATION_TAGS = array(
		'bold'          => '<strong>',
		'italic'        => '<em>',
		'strikethrough' => '<s>',
		'underline'     => '<span style="text-decoration: underline;">',
		'code'          => '<code>',
	);

	/**
	 * Notion's numbered list formats, as `core/list` types. Plain numbers
	 * are the list's default.
	 */
	private const LIST_TYPES = array(
		'letters' => 'lower-alpha',
		'roman'   => 'lower-roman',
	);

	/**
	 * What didn't come across, counted by `Report` reason, then Notion
	 * block type.
	 *
	 * @var array<string,array<string,int>>
	 */
	private array $skipped = array();

	/**
	 * Links to Notion pages that weren't imported: how each links, and the
	 * page id.
	 *
	 * @var array<array{0:string,1:string}>
	 */
	private array $links = array();

	/**
	 * Finds the document a Notion page or database was imported as.
	 *
	 * @var callable(string):int
	 */
	private $find_document;

	/**
	 * Turns a Notion view into the view of a collection view block.
	 *
	 * @var callable(int,array,array):array{view:array,notes:array[]}
	 */
	private $view_for;

	/**
	 * What didn't come across from the views of databases linked on the
	 * page, as import notes.
	 *
	 * @var array[]
	 */
	private array $notes = array();

	/**
	 * Finds the site user a Notion user mention points to.
	 *
	 * @var callable(array):int
	 */
	private $find_person;

	/**
	 * Sets up a converter for one page.
	 *
	 * @param callable|null $find_document Given a Notion page or database id
	 *                                     (dashed, lowercase) or a data
	 *                                     source id as the import stored
	 *                                     it, returns the id of the
	 *                                     document it was imported as, or 0.
	 * @param callable|null $view_for      Given a collection, a Notion view
	 *                                     of it and the properties of the
	 *                                     view's data source, returns the
	 *                                     view a collection view block
	 *                                     shows and the import notes, as
	 *                                     `Importer::block_view()`. Without
	 *                                     one, blocks show their default.
	 * @param callable|null $find_person   Given a Notion user object,
	 *                                     returns the id of the site user
	 *                                     mentions of them point to, or 0.
	 */
	public function __construct( ?callable $find_document = null, ?callable $view_for = null, ?callable $find_person = null ) {
		$this->find_document = $find_document ?? static fn(): int => 0;
		$this->view_for      = $view_for;
		$this->find_person   = $find_person ?? static fn(): int => 0;
	}

	/**
	 * Serializes a list of Notion blocks (with their `children`) as block
	 * markup.
	 *
	 * @param array $blocks Notion block objects, in page order.
	 */
	public function to_markup( array $blocks ): string {
		return $this->markups( $blocks )[0];
	}

	/**
	 * The markup of a list of Notion blocks, and the same markup with each
	 * collection view's settings as Notion has them instead of the
	 * translated ones. The second tells what changed in Notion: the
	 * translation also follows the collection's fields in Cortext.
	 *
	 * The third is both as they were before code captions and merged cells
	 * were kept, or null when the page has neither. It tells a body that
	 * lost them from one that changed in Notion.
	 *
	 * @param array $blocks Notion block objects, in page order.
	 * @return array{0:string,1:string,2:array{0:string,1:string}|null}
	 */
	public function markups( array $blocks ): array {
		$converted = $this->convert_list( $blocks );
		$earlier   = self::with_earlier_blocks( $converted );
		$both      = static fn( array $blocks ): array => array( serialize_blocks( $blocks ), serialize_blocks( self::with_source_views( $blocks ) ) );
		return array( ...$both( $converted ), $earlier === $converted ? null : $both( $earlier ) );
	}

	/**
	 * Converted blocks with the ones that lost something before as they were.
	 *
	 * @param array[] $blocks Parsed-block arrays.
	 * @return array[]
	 */
	private static function with_earlier_blocks( array $blocks ): array {
		foreach ( $blocks as &$block ) {
			$block                = $block['earlier'] ?? $block;
			$block['innerBlocks'] = self::with_earlier_blocks( $block['innerBlocks'] );
		}
		return $blocks;
	}

	/**
	 * What didn't come across from the views of databases linked on the
	 * page, as import notes with the collection they show.
	 *
	 * @return array[]
	 */
	public function notes(): array {
		return $this->notes;
	}

	/**
	 * What didn't come across since this converter was created, counted by
	 * `Report` reason, then Notion block type. Links are in `links()`.
	 *
	 * @return array<string,array<string,int>>
	 */
	public function skipped(): array {
		return $this->skipped;
	}

	/**
	 * Links to Notion pages that weren't imported, which still point to
	 * Notion, in the order they came.
	 *
	 * @return array<array{0:string,1:string}> How each links, and the page id.
	 */
	public function links(): array {
		return $this->links;
	}

	/**
	 * Converted blocks with each collection view's `view` swapped for the
	 * Notion view it came from, and each bookmark card for the link it was
	 * before Cortext had cards, so having them doesn't count as a change.
	 *
	 * @param array[] $blocks Parsed-block arrays.
	 * @return array[]
	 */
	private static function with_source_views( array $blocks ): array {
		foreach ( $blocks as &$block ) {
			$block = $block['source'] ?? $block;
			if ( isset( $block['sourceView'] ) ) {
				$block['attrs']['view'] = $block['sourceView'];
			}
			$block['innerBlocks'] = self::with_source_views( $block['innerBlocks'] );
		}
		return $blocks;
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

			if ( self::is_list_item( $type ) ) {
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
		$text     = fn(): string => $this->rich_text_html( (array) ( $data['rich_text'] ?? array() ) );

		switch ( $type ) {
			case 'paragraph':
				return $this->with_children( $this->paragraph( $text(), $this->color_attributes( $data ) ), $children );

			case 'heading_1':
			case 'heading_2':
			case 'heading_3':
			case 'heading_4':
				if ( ! empty( $data['is_toggleable'] ) ) {
					return array( $this->details( $text(), $children, $this->color_attributes( $data ) ) );
				}
				// The document title is the page's only h1, so Notion's
				// headings shift down one level.
				$level = (int) substr( $type, -1 ) + 1;
				return $this->with_children( $this->heading( $text(), $level, $this->color_attributes( $data ) ), $children );

			case 'toggle':
				return array( $this->details( $text(), $children, $this->color_attributes( $data ) ) );

			case 'tab':
				return $this->tabs( $children );

			case 'meeting_notes':
				return $this->meeting_notes( $data, $children );

			case 'table_of_contents':
			case 'breadcrumb':
				// Notion builds these from the page; they hold nothing.
				return array();

			case 'quote':
				$attrs = $this->color_attributes( $data );
				$inner = array_merge( array( $this->paragraph( $text() ) ), $this->convert_list( $children ) );
				return array(
					$this->block( 'core/quote', $attrs, '<blockquote' . $this->tag_attributes( 'wp-block-quote', $attrs ) . '>', '</blockquote>', $inner ),
				);

			case 'callout':
				$body  = $text();
				$inner = array_merge( '' === $body ? array() : array( $this->paragraph( $body ) ), $this->convert_list( $children ) );
				return array( $this->block( 'cortext/callout', $this->callout_attributes( $data ), '', '', $inner ) );

			case 'divider':
				return array(
					$this->block( 'core/separator', array(), '<hr class="wp-block-separator has-alpha-channel-opacity"/>' ),
				);

			case 'code':
				$code = $this->block(
					'core/code',
					array(),
					'<pre class="wp-block-code"><code>' . $this->code_html( (array) ( $data['rich_text'] ?? array() ) ) . '</code></pre>'
				);
				// A code block has no caption in WordPress, so it goes below.
				$caption = $this->rich_text_html( (array) ( $data['caption'] ?? array() ) );
				return '' === $caption ? array( $code ) : array( $code, array( 'earlier' => self::NO_BLOCK ) + $this->paragraph( $caption ) );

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

			case 'column_list':
				return array( $this->columns( $children ) );

			case 'column':
			case 'synced_block':
				// A column outside a column list, or a synced block, whose
				// children are the synced content: only the content matters.
				return $this->convert_list( $children );

			case 'table':
				return $this->table( $data, $children );

			case 'image':
				return $this->media(
					$data,
					static fn( string $url, string $caption, int $id ): array => 0 === $id
						? array(
							'core/image',
							array(),
							'<figure class="wp-block-image"><img src="' . esc_url( $url ) . '" alt=""/>' . $caption . '</figure>',
						)
						: array(
							'core/image',
							array(
								'id'       => $id,
								'sizeSlug' => 'full',
							),
							'<figure class="wp-block-image size-full"><img src="' . esc_url( $url ) . '" alt="" class="wp-image-' . $id . '"/>' . $caption . '</figure>',
						)
				);

			case 'video':
				if ( 'external' === ( $data['type'] ?? '' ) ) {
					// External videos are links to YouTube, Vimeo and the like.
					return $this->embed( $this->file_url( $data ), $data );
				}
				return $this->media(
					$data,
					static fn( string $url, string $caption, int $id ): array => array(
						'core/video',
						0 === $id ? array() : array( 'id' => $id ),
						'<figure class="wp-block-video"><video controls src="' . esc_url( $url ) . '"></video>' . $caption . '</figure>',
					)
				);

			case 'audio':
				return $this->media(
					$data,
					static fn( string $url, string $caption, int $id ): array => array(
						'core/audio',
						0 === $id ? array() : array( 'id' => $id ),
						'<figure class="wp-block-audio"><audio controls src="' . esc_url( $url ) . '"></audio>' . $caption . '</figure>',
					)
				);

			case 'file':
			case 'pdf':
				return $this->file( $data );

			case 'embed':
				return $this->embed( (string) ( $data['url'] ?? '' ), $data );

			case 'bookmark':
			case 'link_preview':
				$url = (string) ( $data['url'] ?? '' );
				if ( '' === esc_url( $url ) ) {
					return array();
				}
				// Only the link: the editor loads the page's title, image
				// and description the first time it shows the card. The card
				// has no caption, so it goes below.
				$card           = $this->block( 'cortext/bookmark', array( 'url' => $url ) );
				$caption        = $this->rich_text_html( (array) ( $data['caption'] ?? array() ) );
				$card['source'] = $this->paragraph( '<a href="' . esc_url( $url ) . '">' . ( '' === $caption ? $this->escape( $url ) : $caption ) . '</a>' );
				return '' === $caption ? array( $card ) : array( $card, array( 'source' => self::NO_BLOCK ) + $this->paragraph( $caption ) );

			case 'link_to_page':
				$target = (string) ( $data[ (string) ( $data['type'] ?? '' ) ] ?? '' );
				$anchor = $this->mention_anchor( $target );
				if ( null === $anchor ) {
					$this->skip_link( 'link_to_page', $target );
					return array();
				}
				return array( $this->paragraph( $anchor ) );

			case 'child_page':
				$document_id = (int) ( $data['cortext_document'] ?? 0 );
				if ( 0 === $document_id ) {
					$document_id = $this->find( (string) ( $block['id'] ?? '' ) );
				}
				if ( 0 === $document_id ) {
					break;
				}
				return array( $this->paragraph( $this->document_mention( $document_id ) ) );

			case 'child_database':
				return $this->child_database( $block, $data, $children );

			case 'table_row':
				// Only reached outside a table, where it has nowhere to go.
				return array();
		}

		return $this->unmapped( $type, $text(), $data, $children );
	}

	/**
	 * The callout's icon and color. An emoji comes across as it is, an
	 * image or custom emoji as the media library copy the import made of
	 * it, and one of Notion's own icons as the drawing the import fetched.
	 * An icon the import couldn't bring in is left out and counted. The color maps to the callout palette: `red` to the `red`
	 * text color, `red_background` to the `red-tint` background.
	 *
	 * @param array $data The callout's Notion payload.
	 */
	private function callout_attributes( array $data ): array {
		$icon  = is_array( $data['icon'] ?? null ) ? $data['icon'] : array();
		$attrs = array( 'icon' => null );
		if ( 'emoji' === ( $icon['type'] ?? '' ) && '' !== (string) ( $icon['emoji'] ?? '' ) ) {
			$attrs['icon'] = array(
				'type'  => 'emoji',
				'value' => (string) $icon['emoji'],
			);
		} elseif ( (int) ( $icon['cortext_attachment'] ?? 0 ) > 0 ) {
			$attrs['icon'] = array(
				'type' => 'image',
				'id'   => (int) $icon['cortext_attachment'],
			);
		} elseif ( is_array( $icon['cortext_svg'] ?? null ) ) {
			$attrs['icon'] = $icon['cortext_svg'];
		} elseif ( array() !== $icon ) {
			$this->count_skipped( Report::FILE_NOT_COPIED, 'icon' );
		}

		// The callout has its own palette, named after Notion's colors.
		$color = $this->notion_color( $data );
		if ( null !== $color ) {
			$attrs += $color[1]
				? array( 'backgroundColor' => $color[0] . '-tint' )
				: array( 'textColor' => $color[0] );
		}
		return $attrs;
	}

	/**
	 * Notion gives a block, or a run of text, one color: either for its
	 * text (`red`) or its background (`red_background`). This returns the
	 * color's name in `Callout::COLORS` and whether it's the background,
	 * or null for `default` and anything unknown.
	 *
	 * @param array $data Payload with a `color`.
	 * @return array{0:string,1:bool}|null
	 */
	private function notion_color( array $data ): ?array {
		$color = (string) ( $data['color'] ?? 'default' );
		$base  = (string) preg_replace( '/_background$/', '', $color );
		return isset( Callout::COLORS[ $base ] ) ? array( $base, $base !== $color ) : null;
	}

	/**
	 * A block's Notion color as a custom color, the callout's value
	 * written out. Core blocks don't get the callout palette: core prints
	 * a block's presets on every block of its type across the site, and
	 * they would crowd the color picker everywhere.
	 *
	 * @param array $data The block's Notion payload.
	 */
	private function color_attributes( array $data ): array {
		$color = $this->notion_color( $data );
		if ( null === $color ) {
			return array();
		}
		list( $base, $is_background ) = $color;
		list( $text, $background )    = Callout::COLORS[ $base ];
		return array( 'style' => array( 'color' => $is_background ? array( 'background' => $background ) : array( 'text' => $text ) ) );
	}

	/**
	 * A tag's class and style attributes: the given classes, plus the
	 * class and style core's color support saves for a custom color.
	 *
	 * @param string $classes Classes the block always has, or ''.
	 * @param array  $attrs   Block attributes with any color.
	 */
	private function tag_attributes( string $classes, array $attrs ): string {
		$all   = '' === $classes ? array() : array( $classes );
		$color = (array) ( $attrs['style']['color'] ?? array() );
		$style = '';
		if ( isset( $color['text'] ) ) {
			$all[] = 'has-text-color';
			$style = 'color:' . $color['text'];
		} elseif ( isset( $color['background'] ) ) {
			$all[] = 'has-background';
			$style = 'background-color:' . $color['background'];
		}
		return ( array() === $all ? '' : ' class="' . implode( ' ', $all ) . '"' )
			. ( '' === $style ? '' : ' style="' . $style . '"' );
	}

	/**
	 * Notion tabs as one toggle each. The `tab` block's children are
	 * paragraphs: the text is the tab's label, the icon (an emoji, when it
	 * comes across) goes before it, and the paragraph's own children are
	 * the tab's content.
	 *
	 * @param array $tabs The `tab` block's children.
	 * @return array[]
	 */
	private function tabs( array $tabs ): array {
		$out = array();
		foreach ( $tabs as $tab ) {
			if ( ! is_array( $tab ) || 'paragraph' !== ( $tab['type'] ?? '' ) ) {
				continue;
			}
			$data  = is_array( $tab['paragraph'] ?? null ) ? $tab['paragraph'] : array();
			$label = $this->rich_text_html( (array) ( $data['rich_text'] ?? array() ) );
			$icon  = is_array( $data['icon'] ?? null ) ? $data['icon'] : array();
			if ( 'emoji' === ( $icon['type'] ?? '' ) && '' !== (string) ( $icon['emoji'] ?? '' ) ) {
				$label = $this->escape( (string) $icon['emoji'] ) . ( '' === $label ? '' : ' ' . $label );
			} elseif ( array() !== $icon ) {
				$this->count_skipped( Report::FILE_NOT_COPIED, 'icon' );
			}
			$out[] = $this->details( $label, is_array( $tab['children'] ?? null ) ? $tab['children'] : array() );
		}
		return $out;
	}

	/**
	 * A Notion meeting note: its title as a heading, when the meeting was
	 * on the calendar its start under it, then a toggle for each section
	 * with content. The import fetches the sections and nests them under
	 * the block as `meeting_notes_section` blocks.
	 *
	 * @param array $data     The block's `meeting_notes` payload.
	 * @param array $sections Its fetched sections.
	 * @return array[]
	 */
	private function meeting_notes( array $data, array $sections ): array {
		$out   = array();
		$title = $this->rich_text_html( (array) ( $data['title'] ?? array() ) );
		if ( '' !== $title ) {
			$out[] = $this->heading( $title, 2 );
		}

		$start = strtotime( (string) ( $data['calendar_event']['start_time'] ?? '' ) );
		if ( false !== $start ) {
			$out[] = $this->paragraph( $this->escape( (string) wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), $start ) ) );
		}

		$labels = array(
			'summary'    => __( 'Summary', 'cortext' ),
			'notes'      => __( 'Notes', 'cortext' ),
			'transcript' => __( 'Transcript', 'cortext' ),
		);
		foreach ( $sections as $section ) {
			$name    = (string) ( $section['meeting_notes_section']['section'] ?? '' );
			$content = is_array( $section['children'] ?? null ) ? $section['children'] : array();
			if ( isset( $labels[ $name ] ) && array() !== $content ) {
				$out[] = $this->details( $this->escape( $labels[ $name ] ), $content );
			}
		}
		return $out;
	}

	/**
	 * Keeps what it can of a block with no Cortext counterpart and counts
	 * it as skipped.
	 *
	 * @param string $type     Notion block type.
	 * @param string $text     The block's rich text as HTML.
	 * @param array  $data     The block's type-specific payload.
	 * @param array  $children Fetched children.
	 * @return array[]
	 */
	private function unmapped( string $type, string $text, array $data, array $children ): array {
		$this->count_skipped( Report::UNSUPPORTED_BLOCK, '' === $type ? 'unsupported' : $type );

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
		$first      = (array) ( $items[0][ (string) ( $items[0]['type'] ?? '' ) ] ?? array() );
		// Notion sets where the numbering starts and its format on the
		// first item only.
		$start  = max( 1, (int) ( $first['list_start_index'] ?? 1 ) );
		$number = $start;
		$format = self::LIST_TYPES[ (string) ( $first['list_format'] ?? '' ) ] ?? '';
		$to_do  = 'to_do' === ( $items[0]['type'] ?? '' );

		foreach ( $items as $item ) {
			$type     = (string) ( $item['type'] ?? '' );
			$data     = is_array( $item[ $type ] ?? null ) ? $item[ $type ] : array();
			$children = is_array( $item['children'] ?? null ) ? $item['children'] : array();

			list( $nested, $lifted ) = $this->list_item_children( $children );

			$attrs        = ( 'to_do' === $type ? array( 'checked' => (bool) ( $data['checked'] ?? false ) ) : array() )
				+ $this->color_attributes( $data );
			$list_items[] = $this->block(
				'core/list-item',
				$attrs,
				'<li' . $this->tag_attributes( '', $attrs ) . '>' . $this->rich_text_html( (array) ( $data['rich_text'] ?? array() ) ),
				'</li>',
				$nested
			);
			++$number;

			if ( array() !== $lifted ) {
				$out[]      = $this->list( $list_items, $ordered, $start, $format, $to_do );
				$list_items = array();
				$start      = $number;
				array_push( $out, ...$lifted );
			}
		}

		if ( array() !== $list_items ) {
			$out[] = $this->list( $list_items, $ordered, $start, $format, $to_do );
		}
		return $out;
	}

	/**
	 * A `core/list` holding the given list items.
	 *
	 * @param array[] $list_items `core/list-item` blocks.
	 * @param bool    $ordered    Whether the list is numbered.
	 * @param int     $start      Number of the first item.
	 * @param string  $type       List style type, like `lower-alpha`, or ''
	 *                            for numbers.
	 * @param bool    $to_do      Whether it's a to-do list.
	 */
	private function list( array $list_items, bool $ordered, int $start, string $type, bool $to_do ): array {
		if ( ! $ordered ) {
			return $this->block( 'core/list', $to_do ? array( 'toDo' => true ) : array(), '<ul class="wp-block-list">', '</ul>', $list_items );
		}

		$attrs = array( 'ordered' => true );
		$open  = '<ol';
		if ( '' !== $type ) {
			$attrs['type'] = $type;
		}
		if ( $start > 1 ) {
			$attrs['start'] = $start;
			$open          .= ' start="' . $start . '"';
		}
		if ( '' !== $type ) {
			$open .= ' style="list-style-type:' . $type . '"';
		}
		return $this->block( 'core/list', $attrs, $open . ' class="wp-block-list">', '</ol>', $list_items );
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
			if ( self::is_list_item( $type ) ) {
				$items[] = $child;
			} elseif ( 'paragraph' === $type ) {
				// Indented text reads best as a nested item.
				$items[] = array(
					'type'               => 'bulleted_list_item',
					'bulleted_list_item' => array(
						'rich_text' => (array) ( $child['paragraph']['rich_text'] ?? array() ),
						'color'     => $child['paragraph']['color'] ?? 'default',
					),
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
	 * Whether a Notion block type becomes a list item. To-dos are list items
	 * with a `checked` attribute.
	 *
	 * @param string $type Notion block type.
	 */
	private static function is_list_item( string $type ): bool {
		return in_array( $type, array( 'bulleted_list_item', 'numbered_list_item', 'to_do' ), true );
	}

	/**
	 * Builds a `core/columns` block. Notion's `width_ratio` becomes the
	 * column's width; columns without one share the space evenly.
	 *
	 * @param array $columns Notion `column` blocks.
	 */
	private function columns( array $columns ): array {
		$inner = array();
		foreach ( $columns as $column ) {
			if ( ! is_array( $column ) ) {
				continue;
			}
			$ratio    = (float) ( $column['column']['width_ratio'] ?? 0 );
			$children = is_array( $column['children'] ?? null ) ? $column['children'] : array();
			if ( $ratio > 0 ) {
				$width   = rtrim( rtrim( number_format( $ratio * 100, 2, '.', '' ), '0' ), '.' ) . '%';
				$inner[] = $this->block( 'core/column', array( 'width' => $width ), '<div class="wp-block-column" style="flex-basis:' . $width . '">', '</div>', $this->convert_list( $children ) );
			} else {
				$inner[] = $this->block( 'core/column', array(), '<div class="wp-block-column">', '</div>', $this->convert_list( $children ) );
			}
		}

		return $this->block( 'core/columns', array(), '<div class="wp-block-columns">', '</div>', $inner );
	}

	/**
	 * Builds a `core/table` from a Notion table and its rows. A column
	 * header becomes the table head; a row header makes each row's first
	 * cell a header cell. Merged cells stay merged, except from the head
	 * into the body, which HTML doesn't allow.
	 *
	 * @param array $data Notion `table` payload.
	 * @param array $rows Notion `table_row` blocks.
	 * @return array[]
	 */
	private function table( array $data, array $rows ): array {
		$cells = array();
		foreach ( $rows as $row ) {
			if ( is_array( $row ) && 'table_row' === ( $row['type'] ?? '' ) ) {
				$cells[] = array_map( fn( $cell ): string => $this->rich_text_html( (array) $cell ), array_values( (array) ( $row['table_row']['cells'] ?? array() ) ) );
			}
		}
		if ( array() === $cells ) {
			return array();
		}

		$column_head = ! empty( $data['has_column_header'] );
		$row_header  = ! empty( $data['has_row_header'] );

		// The spans of the cells that start a merge, and the ones they cover.
		$spans   = array();
		$covered = array();
		foreach ( (array) ( $data['merged_cells'] ?? array() ) as $merge ) {
			$top    = (int) ( $merge['row_index'] ?? 0 );
			$left   = (int) ( $merge['column_index'] ?? 0 );
			$height = $column_head && 0 === $top ? 1 : (int) ( $merge['row_span'] ?? 1 );
			$width  = (int) ( $merge['column_span'] ?? 1 );
			for ( $y = $top; $y < $top + $height; $y++ ) {
				for ( $x = $left; $x < $left + $width; $x++ ) {
					$covered[ $y ][ $x ] = true;
				}
			}
			unset( $covered[ $top ][ $left ] );
			$spans[ $top ][ $left ] = ( $width > 1 ? ' colspan="' . $width . '"' : '' ) . ( $height > 1 ? ' rowspan="' . $height . '"' : '' );
		}

		$table = $this->table_block( $cells, $column_head, $row_header, $spans, $covered );
		if ( array() !== $spans ) {
			$table['earlier'] = $this->table_block( $cells, $column_head, $row_header, array(), array() );
		}
		return array( $table );
	}

	/**
	 * A `core/table` with the given cells.
	 *
	 * @param array<int,string[]>          $cells       HTML of each row's cells.
	 * @param bool                         $column_head Whether the first row is the head.
	 * @param bool                         $row_header  Whether each row's first cell is a header.
	 * @param array<int,array<int,string>> $spans       Span attributes, by row and column.
	 * @param array<int,array<int,true>>   $covered     Cells a merge covers, by row and column.
	 */
	private function table_block( array $cells, bool $column_head, bool $row_header, array $spans, array $covered ): array {
		$head = '';
		$body = '';
		foreach ( $cells as $y => $row ) {
			$in_head = $column_head && 0 === $y;
			$html    = '';
			foreach ( $row as $x => $cell ) {
				if ( isset( $covered[ $y ][ $x ] ) ) {
					continue;
				}
				$tag   = $in_head || ( $row_header && 0 === $x ) ? 'th' : 'td';
				$html .= "<{$tag}" . ( $spans[ $y ][ $x ] ?? '' ) . ">{$cell}</{$tag}>";
			}
			if ( $in_head ) {
				$head = "<tr>{$html}</tr>";
			} else {
				$body .= "<tr>{$html}</tr>";
			}
		}

		return $this->block(
			'core/table',
			array(),
			'<figure class="wp-block-table"><table class="has-fixed-layout">'
				. ( '' === $head ? '' : '<thead>' . $head . '</thead>' )
				. ( '' === $body ? '' : '<tbody>' . $body . '</tbody>' )
				. '</table></figure>'
		);
	}

	/**
	 * Builds an image, video or audio block from a Notion file object.
	 *
	 * @param array    $data  Notion file object with its caption.
	 * @param callable $build Given the URL, the caption markup and the
	 *                        attachment id (0 for a file that isn't in the
	 *                        media library), returns the block name,
	 *                        attributes and HTML.
	 * @return array[]
	 */
	private function media( array $data, callable $build ): array {
		list( $url, $id ) = $this->file_source( $data );
		if ( '' === $url ) {
			return array();
		}

		list( $name, $attrs, $html ) = $build( $url, $this->caption( $data ), $id );
		return array( $this->block( $name, $attrs, $html ) );
	}

	/**
	 * A `core/file` link named after the file, without the download
	 * button.
	 *
	 * @param array $data Notion file object.
	 * @return array[]
	 */
	private function file( array $data ): array {
		list( $url, $id ) = $this->file_source( $data );
		if ( '' === $url ) {
			return array();
		}

		$name = $this->rich_text_html( (array) ( $data['caption'] ?? array() ) );
		if ( '' === $name ) {
			$name = (string) ( $data['name'] ?? '' );
			$name = $this->escape( '' === $name ? rawurldecode( wp_basename( (string) wp_parse_url( $url, PHP_URL_PATH ) ) ) : $name );
		}

		return array(
			$this->block(
				'core/file',
				( 0 === $id ? array() : array( 'id' => $id ) ) + array(
					'href'               => esc_url_raw( $url ),
					'showDownloadButton' => false,
				),
				'<div class="wp-block-file"><a href="' . esc_url( $url ) . '">' . $name . '</a></div>'
			),
		);
	}

	/**
	 * A `core/embed` for a link the editor turns into a preview when it
	 * knows the site.
	 *
	 * @param string $url  Embedded URL.
	 * @param array  $data Notion payload, for its caption.
	 * @return array[]
	 */
	private function embed( string $url, array $data ): array {
		$url = esc_url_raw( $url );
		if ( '' === $url ) {
			return array();
		}

		return array(
			$this->block(
				'core/embed',
				array( 'url' => $url ),
				'<figure class="wp-block-embed"><div class="wp-block-embed__wrapper">' . "\n" . $this->escape( $url ) . "\n" . '</div>' . $this->caption( $data ) . '</figure>'
			),
		);
	}

	/**
	 * Where a block's file lives: the media library copy when the import
	 * made one and marked the block with it (`cortext_attachment`), the
	 * address Notion gave otherwise.
	 *
	 * @param array $data Notion file object.
	 * @return array{0:string,1:int} The URL, and the attachment id or 0.
	 */
	private function file_source( array $data ): array {
		$id = (int) ( $data['cortext_attachment'] ?? 0 );
		if ( $id > 0 ) {
			$url = wp_get_attachment_url( $id );
			if ( false !== $url ) {
				return array( $url, $id );
			}
		}

		return array( $this->file_url( $data ), 0 );
	}

	/**
	 * The address of a Notion file object, hosted by Notion or external.
	 *
	 * @param array $data Notion file object.
	 */
	private function file_url( array $data ): string {
		$type = (string) ( $data['type'] ?? '' );
		return (string) ( $data[ $type ]['url'] ?? '' );
	}

	/**
	 * Figure caption markup for a Notion caption, or nothing.
	 *
	 * @param array $data Notion payload with a `caption`.
	 */
	private function caption( array $data ): string {
		$caption = $this->rich_text_html( (array) ( $data['caption'] ?? array() ) );
		return '' === $caption ? '' : '<figcaption class="wp-element-caption">' . $caption . '</figcaption>';
	}

	/**
	 * Where a Notion database sat on a page. An inline one shows its
	 * collections right there, as collection views; one that opened as its
	 * own page leaves a mention of each. A database that wasn't imported
	 * keeps its title and is counted.
	 *
	 * The import marks the block with the collections it created
	 * (`cortext_collections`) and whether the database was inline
	 * (`cortext_inline`). A database linked on the page, a view of one kept
	 * elsewhere, is marked with the data source it shows
	 * (`cortext_data_source`) and shows that data source's collection, when
	 * it was imported. Without those marks, a database imported earlier is
	 * mentioned.
	 *
	 * A linked database also carries its first Notion view (`cortext_view`)
	 * with its data source's properties (`cortext_properties`), which its
	 * collection view shows. A database of its own comes in bare and shows
	 * its collection's view (see `Importer::import_content()`).
	 *
	 * @param array $block    Notion block.
	 * @param array $data     The block's `child_database` payload.
	 * @param array $children Fetched children.
	 * @return array[]
	 */
	private function child_database( array $block, array $data, array $children ): array {
		$linked      = (string) ( $data['cortext_data_source'] ?? '' );
		$collections = array_map( 'intval', (array) ( $data['cortext_collections'] ?? array() ) );
		if ( '' !== $linked ) {
			// A data source id comes from the import, in the form it was
			// stored; an export's isn't a Notion id.
			$found       = (int) ( $this->find_document )( $linked );
			$collections = 0 === $found ? array() : array( $found );
		} elseif ( array() === $collections ) {
			$found       = $this->find( (string) ( $block['id'] ?? '' ) );
			$collections = 0 === $found ? array() : array( $found );
		}
		if ( array() === $collections ) {
			return $this->unmapped( 'child_database', '', $data, $children );
		}

		$view = is_array( $data['cortext_view'] ?? null ) ? $data['cortext_view'] : null;
		$out  = array();
		foreach ( $collections as $collection_id ) {
			if ( empty( $data['cortext_inline'] ) ) {
				$out[] = $this->paragraph( $this->document_mention( $collection_id ) );
				continue;
			}
			$attrs = array( 'collectionId' => $collection_id );
			if ( null === $view || null === $this->view_for ) {
				$out[] = $this->block( 'cortext/data-view', $attrs );
				continue;
			}
			$translated              = ( $this->view_for )( $collection_id, $view, (array) ( $data['cortext_properties'] ?? array() ) );
			$attrs['view']           = $translated['view'];
			$converted               = $this->block( 'cortext/data-view', $attrs );
			$converted['sourceView'] = $view;
			$out[]                   = $converted;
			foreach ( $translated['notes'] as $note ) {
				$this->notes[] = array( 'collection_id' => $collection_id ) + $note;
			}
		}
		return $out;
	}

	/**
	 * A mention of the document a Notion page or database was imported as,
	 * in the markup the editor's mentions use, or null when it wasn't
	 * imported.
	 *
	 * @param string $notion_id Notion page or database id, any form.
	 */
	private function mention_anchor( string $notion_id ): ?string {
		$document_id = $this->find( $notion_id );
		return 0 === $document_id ? null : $this->document_mention( $document_id );
	}

	/**
	 * A mention of a document, in the markup the editor's mentions use.
	 *
	 * @param int $document_id Document ID.
	 */
	private function document_mention( int $document_id ): string {
		$title = (string) get_post_field( 'post_title', $document_id );
		return sprintf(
			'<a class="cortext-mention" data-crtxt-mention="%d" href="%s">%s</a>',
			$document_id,
			esc_url( (string) get_permalink( $document_id ) ),
			// Titles are stored with their entities encoded already.
			'' === $title ? esc_html__( '(untitled)', 'cortext' ) : esc_html( $title )
		);
	}

	/**
	 * The document imported from a Notion id, or 0.
	 *
	 * @param string $notion_id Notion id with or without dashes.
	 */
	private function find( string $notion_id ): int {
		$id = self::normalize_id( $notion_id );
		return null === $id ? 0 : (int) ( $this->find_document )( $id );
	}

	/**
	 * Turns a Notion id, dashed or not, into the dashed lowercase form the
	 * API returns. Null when it isn't one.
	 *
	 * @param string $notion_id Notion id.
	 */
	public static function normalize_id( string $notion_id ): ?string {
		$hex = strtolower( str_replace( '-', '', $notion_id ) );
		if ( ! preg_match( '/^[0-9a-f]{32}$/', $hex ) ) {
			return null;
		}
		return substr( $hex, 0, 8 ) . '-' . substr( $hex, 8, 4 ) . '-' . substr( $hex, 12, 4 ) . '-' . substr( $hex, 16, 4 ) . '-' . substr( $hex, 20 );
	}

	/**
	 * The Notion page id a link points at, or null for other links. Notion
	 * writes links to its own pages as `/<id>` paths or full addresses
	 * ending in the id, such as `https://app.notion.com/p/<id>`.
	 *
	 * @param string $href Link address.
	 */
	private static function linked_page_id( string $href ): ?string {
		$is_notion = str_starts_with( $href, '/' )
			|| (bool) preg_match( '#^https?://([a-z0-9-]+\.)?notion\.(so|site|com)/#i', $href );
		if ( ! $is_notion ) {
			return null;
		}
		$path = (string) wp_parse_url( $href, PHP_URL_PATH );
		if ( ! preg_match( '/([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i', $path, $matches ) ) {
			return null;
		}
		return self::normalize_id( $matches[1] );
	}

	private function count_skipped( string $reason, string $kind ): void {
		$this->skipped[ $reason ][ $kind ] = ( $this->skipped[ $reason ][ $kind ] ?? 0 ) + 1;
	}

	/**
	 * Notes a link to a Notion page that wasn't imported.
	 *
	 * @param string $kind    How it links: `link`, `mention` or `link_to_page`.
	 * @param string $page_id Linked page or database id.
	 */
	private function skip_link( string $kind, string $page_id ): void {
		$this->links[] = array( $kind, self::normalize_id( $page_id ) ?? $page_id );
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

	private function paragraph( string $html, array $attrs = array() ): array {
		return $this->block( 'core/paragraph', $attrs, '<p' . $this->tag_attributes( '', $attrs ) . '>' . $html . '</p>' );
	}

	private function heading( string $html, int $level, array $attrs = array() ): array {
		return $this->block(
			'core/heading',
			( 2 === $level ? array() : array( 'level' => $level ) ) + $attrs,
			"<h{$level}" . $this->tag_attributes( 'wp-block-heading', $attrs ) . ">{$html}</h{$level}>"
		);
	}

	/**
	 * A `core/details` block. The editor saves "Details" as the summary when
	 * it's empty, so an empty Notion toggle gets the same.
	 *
	 * @param string $summary  Summary HTML.
	 * @param array  $children Notion children shown when open.
	 * @param array  $attrs    Color attributes.
	 */
	private function details( string $summary, array $children, array $attrs = array() ): array {
		$summary = '' === $summary ? 'Details' : $summary;
		return $this->block(
			'core/details',
			$attrs,
			'<details' . $this->tag_attributes( 'wp-block-details', $attrs ) . '><summary>' . $summary . '</summary>',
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
			// A block with no markup of its own, like a callout, is only
			// its inner blocks.
			'innerContent' => '' === $open && '' === $close ? array_fill( 0, count( $inner ), null ) : $content,
		);
	}

	/**
	 * Serializes Notion rich text the way the editor serializes its own: a
	 * format stays open across fragments that share it, so bold text with
	 * an italic word inside comes out as one `<strong>` holding an `<em>`.
	 * Formats are nested link first, then color, bold, italic,
	 * strikethrough, underline and code. Inline equations become the
	 * editor's inline math.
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
			// Mentions and inline math stand on their own, outside any
			// format. Mentions carry the document's own title, so they show
			// even when Notion sent no text for them.
			$standalone = 'equation' === ( $fragment['type'] ?? '' )
				? $this->inline_math( (string) ( $fragment['equation']['expression'] ?? $fragment['plain_text'] ?? '' ) )
				: $this->fragment_mention( $fragment );
			if ( null !== $standalone ) {
				for ( $i = count( $open ) - 1; $i >= 0; $i-- ) {
					$html .= $this->closing_tag( $open[ $i ] );
				}
				$open  = array();
				$html .= $standalone;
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
	 * The editor's inline math for a LaTeX expression, or null when it's
	 * empty. The MathML is only the LaTeX as text: PHP can't render it, and
	 * the editor drops inline math with nothing inside. Editing the
	 * expression in the editor renders it.
	 *
	 * @param string $latex LaTeX expression.
	 */
	private function inline_math( string $latex ): ?string {
		if ( '' === $latex ) {
			return null;
		}
		return '<math data-latex="' . $this->escape( $latex ) . '"><mtext>' . $this->escape( $latex ) . '</mtext></math>';
	}

	/**
	 * Mention markup for a fragment that mentions an imported page or
	 * database, or null for any other fragment. Mentions of pages that
	 * weren't imported stay as links to Notion and are counted, and so are
	 * dates and people that stay as text.
	 *
	 * @param array $fragment Notion rich-text fragment.
	 */
	private function fragment_mention( array $fragment ): ?string {
		if ( 'mention' !== ( $fragment['type'] ?? '' ) ) {
			return null;
		}
		$mention = (array) ( $fragment['mention'] ?? array() );
		$type    = (string) ( $mention['type'] ?? '' );
		if ( 'user' === $type ) {
			$person = $this->person_mention( (array) ( $mention['user'] ?? array() ) );
			if ( null === $person ) {
				$this->count_skipped( Report::MENTION_AS_TEXT, 'user' );
			}
			return $person;
		}
		if ( 'date' === $type ) {
			$this->count_skipped( Report::MENTION_AS_TEXT, 'date' );
			return null;
		}
		if ( 'page' !== $type && 'database' !== $type ) {
			return null;
		}

		$target = (string) ( $mention[ $type ]['id'] ?? '' );
		$anchor = $this->mention_anchor( $target );
		if ( null === $anchor ) {
			$this->skip_link( 'mention', $target );
		}
		return $anchor;
	}

	/**
	 * A person mention of the site user a Notion user mention matches, or
	 * null to keep the mention's text.
	 *
	 * @param array $user Notion user object.
	 */
	private function person_mention( array $user ): ?string {
		$user_id = (int) ( $this->find_person )( $user );
		$person  = $user_id > 0 ? get_userdata( $user_id ) : false;
		if ( ! $person instanceof \WP_User ) {
			return null;
		}
		return sprintf(
			'<span class="%1$s" %2$s="%3$d">%4$s</span>',
			Mention::PERSON_CLASS,
			Mention::PERSON_ATTRIBUTE,
			$user_id,
			// Display names can come with entities already; this doesn't
			// encode them twice.
			esc_html( (string) $person->display_name )
		);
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
			// Links to imported Notion pages point at their documents;
			// links to other Notion pages need Notion's full address and
			// are counted, unless they're mentions, counted already.
			$page_id     = self::linked_page_id( $href );
			$document_id = null === $page_id ? 0 : $this->find( $page_id );
			if ( $document_id > 0 ) {
				$href = (string) get_permalink( $document_id );
			} else {
				if ( null !== $page_id && 'mention' !== ( $fragment['type'] ?? '' ) ) {
					$this->skip_link( 'link', $page_id );
				}
				if ( str_starts_with( $href, '/' ) ) {
					$href = 'https://www.notion.so' . $href;
				}
			}
			$url = esc_url( $href );
			if ( '' !== $url ) {
				$formats[] = '<a href="' . $url . '">';
			}
		}

		$annotations = (array) ( $fragment['annotations'] ?? array() );
		$color       = $this->inline_color( (string) ( $annotations['color'] ?? 'default' ) );
		if ( '' !== $color ) {
			$formats[] = $color;
		}
		foreach ( self::ANNOTATION_TAGS as $annotation => $tag ) {
			if ( ! empty( $annotations[ $annotation ] ) ) {
				$formats[] = $tag;
			}
		}

		return $formats;
	}

	/**
	 * The text color format for a Notion text color, or '' for `default`.
	 * The color is written out, as the editor does for colors outside the
	 * palette: palette classes only reach the block itself, not text in
	 * it. A text color keeps the mark's background transparent, like the
	 * editor's.
	 *
	 * @param string $color Notion color, like `red` or `red_background`.
	 */
	private function inline_color( string $color ): string {
		$notion = $this->notion_color( array( 'color' => $color ) );
		if ( null === $notion ) {
			return '';
		}
		list( $text, $background ) = Callout::COLORS[ $notion[0] ];
		$style                     = $notion[1]
			? 'background-color:' . $background
			: 'background-color:rgba(0, 0, 0, 0);color:' . $text;
		return '<mark style="' . $style . '" class="has-inline-color">';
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
