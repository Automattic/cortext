<?php
/**
 * Reads the blocks Notion puts on the clipboard.
 *
 * Copying blocks in Notion puts its own records for them on the clipboard,
 * next to HTML that leaves out most of what they are: callouts come as
 * `<aside>` written out as text, toggles as bullets, images as file names.
 * This gives the records in the shape Notion's API returns blocks, nested
 * under `children`, so a paste converts the way an import does.
 *
 * The records are Notion's internal format (`__version__` 3), which isn't
 * documented. Anything that doesn't look like it is turned away, and the
 * editor pastes the HTML instead.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Notion\Export\HtmlBlocks;

final class ClipboardBlocks {

	/**
	 * The clipboard type Notion writes its records under.
	 */
	public const MIME_TYPE = 'text/_notion-blocks-v3-production';

	/**
	 * Notion record types that hold text, as API block types.
	 */
	private const TEXT_TYPES = array(
		'text'           => 'paragraph',
		'header'         => 'heading_1',
		'sub_header'     => 'heading_2',
		'sub_sub_header' => 'heading_3',
		'bulleted_list'  => 'bulleted_list_item',
		'numbered_list'  => 'numbered_list_item',
		'toggle'         => 'toggle',
		'quote'          => 'quote',
	);

	/**
	 * The character Notion's text holds in place of a mention.
	 */
	private const PLACEHOLDER = '‣';

	/**
	 * Record types that show a file, uploaded or linked.
	 */
	private const FILE_TYPES = array( 'image', 'video', 'audio', 'file', 'pdf' );

	/**
	 * Record types that embed a page from elsewhere.
	 */
	private const EMBED_TYPES = array( 'embed', 'figma', 'codepen', 'tweet', 'maps', 'gist', 'drive', 'typeform', 'loom' );

	/**
	 * Notion inline marks that map to API annotations.
	 */
	private const MARKS = array(
		'b' => 'bold',
		'i' => 'italic',
		's' => 'strikethrough',
		'_' => 'underline',
		'c' => 'code',
	);

	/**
	 * Records of the subtree being read, by id.
	 *
	 * @var array<string,array>
	 */
	private array $records = array();

	/**
	 * Ids of the records read so far, so records that list each other as
	 * content can't loop.
	 *
	 * @var array<string,true>
	 */
	private array $read = array();

	/**
	 * Whether a block lists content the copy has no record of.
	 *
	 * @var bool
	 */
	private bool $incomplete = false;

	/**
	 * The copied blocks, as API blocks with their children.
	 *
	 * Notion leaves some blocks out of a copy, only naming them, like a
	 * column list of links to pages or one holding a database. Its HTML has
	 * them, so a copy missing any, at the top or inside another block, is
	 * turned away for the editor to paste that instead, rather than lose
	 * them.
	 *
	 * @param string $json What Notion put on the clipboard under `MIME_TYPE`.
	 * @return array[]|null Null when it isn't Notion's records, or isn't all
	 *                      of them.
	 */
	public static function read( string $json ): ?array {
		$data = json_decode( $json, true );
		if ( ! is_array( $data ) || ! is_array( $data['blocks'] ?? null ) ) {
			return null;
		}

		$reader = new self();
		$blocks = array();
		foreach ( $data['blocks'] as $entry ) {
			$subtree = is_array( $entry ) ? ( $entry['blockSubtree'] ?? null ) : null;
			if ( ! is_array( $subtree ) || ! is_array( $subtree['block'] ?? null ) || 3 !== ( $subtree['__version__'] ?? null ) ) {
				return null;
			}
			$reader->records = $subtree['block'];
			$reader->read    = array();
			$block           = $reader->block( (string) ( $entry['blockId'] ?? '' ) );
			if ( null === $block || $reader->incomplete ) {
				return null;
			}
			$blocks[] = $block;
		}
		return $blocks;
	}

	/**
	 * A record's fields, or null when it isn't there or was deleted.
	 *
	 * @param string $id Record id.
	 */
	private function record( string $id ): ?array {
		$value = $this->records[ $id ]['value'] ?? null;
		// Newer record maps wrap the record with the reader's role.
		if ( is_array( $value ) && is_array( $value['value'] ?? null ) ) {
			$value = $value['value'];
		}
		if ( ! is_array( $value ) || false === ( $value['alive'] ?? true ) ) {
			return null;
		}
		return $value;
	}

	/**
	 * A record as an API block, with its children, or null.
	 *
	 * @param string $id Record id.
	 */
	private function block( string $id ): ?array {
		if ( isset( $this->read[ $id ] ) ) {
			return null;
		}
		$this->read[ $id ] = true;
		$record            = $this->record( $id );
		if ( null === $record ) {
			return null;
		}

		$type     = (string) ( $record['type'] ?? '' );
		$children = array();
		if ( 'table' === $type ) {
			$children = $this->table_rows( $record );
		} elseif ( 'page' !== $type ) {
			// A page's content is a page of its own, not part of the paste.
			foreach ( (array) ( $record['content'] ?? array() ) as $child_id ) {
				if ( ! is_string( $child_id ) ) {
					continue;
				}
				if ( ! isset( $this->records[ $child_id ] ) ) {
					$this->incomplete = true;
					continue;
				}
				$child = $this->block( $child_id );
				if ( null !== $child ) {
					$children[] = $child;
				}
			}
		}

		list( $api_type, $data ) = $this->payload( $record );
		return array(
			'id'       => $id,
			'type'     => $api_type,
			$api_type  => $data,
			'children' => $children,
		);
	}

	/**
	 * The API type and payload for a record.
	 *
	 * @param array $record Notion record.
	 * @return array{0:string,1:array}
	 */
	private function payload( array $record ): array {
		$type       = (string) ( $record['type'] ?? '' );
		$properties = (array) ( $record['properties'] ?? array() );
		$format     = (array) ( $record['format'] ?? array() );
		$text       = self::rich_text( (array) ( $properties['title'] ?? array() ) );
		$color      = (string) ( $format['block_color'] ?? 'default' );

		if ( isset( self::TEXT_TYPES[ $type ] ) ) {
			$data = array(
				'rich_text' => $text,
				'color'     => $color,
			);
			if ( str_starts_with( self::TEXT_TYPES[ $type ], 'heading_' ) ) {
				$data['is_toggleable'] = ! empty( $format['toggleable'] );
			}
			return array( self::TEXT_TYPES[ $type ], $data );
		}

		if ( in_array( $type, self::FILE_TYPES, true ) ) {
			return array( $type, $this->file( $record ) );
		}

		if ( in_array( $type, self::EMBED_TYPES, true ) ) {
			return array(
				'embed',
				array(
					'url'     => self::plain( (array) ( $properties['source'] ?? array() ) ),
					'caption' => self::rich_text( (array) ( $properties['caption'] ?? array() ) ),
				),
			);
		}

		switch ( $type ) {
			case 'to_do':
				return array(
					'to_do',
					array(
						'rich_text' => $text,
						'checked'   => 'Yes' === self::plain( (array) ( $properties['checked'] ?? array() ) ),
						'color'     => $color,
					),
				);

			case 'callout':
				return array(
					'callout',
					array(
						'rich_text' => $text,
						'icon'      => $this->icon( (string) ( $format['page_icon'] ?? '' ), $record ),
						// Notion draws a callout gray unless told otherwise.
						'color'     => (string) ( $format['block_color'] ?? 'gray_background' ),
					),
				);

			case 'code':
				return array(
					'code',
					array(
						'rich_text' => $text,
						'language'  => strtolower( self::plain( (array) ( $properties['language'] ?? array() ) ) ),
					),
				);

			case 'equation':
				return array( 'equation', array( 'expression' => self::plain( (array) ( $properties['title'] ?? array() ) ) ) );

			case 'column':
				return array( 'column', array( 'width_ratio' => (float) ( $format['column_ratio'] ?? 0 ) ) );

			case 'table':
				return array(
					'table',
					array(
						'has_column_header' => ! empty( $format['table_block_column_header'] ),
						'has_row_header'    => ! empty( $format['table_block_row_header'] ),
					),
				);

			case 'bookmark':
				return array(
					'bookmark',
					array(
						'url'     => self::plain( (array) ( $properties['link'] ?? array() ) ),
						'caption' => self::rich_text( (array) ( $properties['caption'] ?? array() ) ),
					),
				);

			case 'page':
				return array( 'child_page', array( 'title' => self::plain( (array) ( $properties['title'] ?? array() ) ) ) );

			case 'alias':
				return array(
					'link_to_page',
					array(
						'type'    => 'page_id',
						'page_id' => (string) ( $format['alias_pointer']['id'] ?? '' ),
					),
				);

			case 'transclusion_container':
			case 'transclusion_reference':
				return array( 'synced_block', array() );

			case 'divider':
			case 'column_list':
			case 'table_of_contents':
			case 'breadcrumb':
				return array( $type, array() );
		}

		// Anything else keeps its text, as an import does.
		return array( $type, array( 'rich_text' => $text ) );
	}

	/**
	 * A table's rows as `table_row` blocks. Notion keys a row's cells by
	 * column id, in the order the table keeps.
	 *
	 * @param array $table Notion `table` record.
	 * @return array[]
	 */
	private function table_rows( array $table ): array {
		$columns = (array) ( $table['format']['table_block_column_order'] ?? array() );
		$rows    = array();
		foreach ( (array) ( $table['content'] ?? array() ) as $row_id ) {
			if ( ! is_string( $row_id ) ) {
				continue;
			}
			if ( ! isset( $this->records[ $row_id ] ) ) {
				$this->incomplete = true;
				continue;
			}
			$row = $this->record( $row_id );
			if ( null === $row ) {
				continue;
			}
			$cells = array();
			foreach ( $columns as $column ) {
				$cells[] = self::rich_text( (array) ( $row['properties'][ $column ] ?? array() ) );
			}
			$rows[] = array(
				'id'        => $row_id,
				'type'      => 'table_row',
				'table_row' => array( 'cells' => $cells ),
				'children'  => array(),
			);
		}
		return $rows;
	}

	/**
	 * A media record's file object, with its caption and name.
	 *
	 * @param array $record Notion record of a `FILE_TYPES` type.
	 */
	private function file( array $record ): array {
		$properties = (array) ( $record['properties'] ?? array() );
		$source     = self::plain( (array) ( $properties['source'] ?? array() ) );
		$data       = array(
			'caption' => self::rich_text( (array) ( $properties['caption'] ?? array() ) ),
			'name'    => self::plain( (array) ( $properties['title'] ?? array() ) ),
		);
		return $data + $this->file_object( $source, $record );
	}

	/**
	 * A Notion file object for a record's source: a file uploaded to
	 * Notion, or one linked from elsewhere.
	 *
	 * @param string $source Record source.
	 * @param array  $record The record the file belongs to.
	 */
	private function file_object( string $source, array $record ): array {
		if ( ! self::is_upload( $source ) ) {
			return array(
				'type'     => 'external',
				'external' => array( 'url' => $source ),
			);
		}
		$route = 'image' === ( $record['type'] ?? '' ) || 'callout' === ( $record['type'] ?? '' ) ? 'image' : 'signed';
		return self::uploaded_file(
			'https://www.notion.so/' . $route . '/' . rawurlencode( $source )
				. '?table=block&id=' . rawurlencode( (string) ( $record['id'] ?? '' ) ) . '&cache=v2',
			$source
		);
	}

	/**
	 * Whether a source is a file uploaded to Notion. Those are named
	 * `attachment:<id>:<name>`, or, for older uploads, given by their
	 * address in Notion's private storage. Only Notion can read either; it
	 * serves the file of a public page at an address made from the source
	 * and the block.
	 *
	 * @param string $source Record source.
	 */
	private static function is_upload( string $source ): bool {
		return str_starts_with( $source, 'attachment:' )
			|| 1 === preg_match( '#^https://[^/]+\.amazonaws\.com/(?:secure\.notion-static\.com|prod-files-secure)/#i', $source );
	}

	/**
	 * The file object of an uploaded file.
	 *
	 * @param string $url    Where Notion serves it.
	 * @param string $source Record source.
	 */
	private static function uploaded_file( string $url, string $source ): array {
		return array(
			'type' => 'file',
			'file' => array(
				'url'  => $url,
				'name' => str_starts_with( $source, 'attachment:' )
					? (string) substr( (string) strrchr( $source, ':' ), 1 )
					: rawurldecode( wp_basename( (string) wp_parse_url( $source, PHP_URL_PATH ) ) ),
			),
		);
	}

	/**
	 * The file object for the address a pasted block shows an uploaded file
	 * at, or null for any other address.
	 *
	 * @param string $url Address in the document.
	 */
	public static function file_at( string $url ): ?array {
		if ( ! preg_match( '#^https://www\.notion\.so/(?:image|signed)/([^/?\#]+)\?table=block&id=[^&\#]+&cache=v2$#D', $url, $matches ) ) {
			return null;
		}
		$source = rawurldecode( $matches[1] );
		return self::is_upload( $source ) ? self::uploaded_file( $url, $source ) : null;
	}

	/**
	 * A callout's icon as an API icon object, or null. Notion keeps an
	 * emoji as it is, one of its own icons as a path, and an image as its
	 * address or upload.
	 *
	 * @param string $icon   The record's `page_icon`.
	 * @param array  $record The callout's record.
	 */
	private function icon( string $icon, array $record ): ?array {
		if ( '' === $icon ) {
			return null;
		}
		if ( str_starts_with( $icon, '/icons/' ) ) {
			return HtmlBlocks::native_icon( 'https://www.notion.so' . $icon );
		}
		if ( str_starts_with( $icon, 'attachment:' ) || preg_match( '#^https?://#i', $icon ) ) {
			return $this->file_object( $icon, $record );
		}
		return array(
			'type'  => 'emoji',
			'emoji' => $icon,
		);
	}

	/**
	 * Notion's text runs as API rich text. A run is `[text, marks]`, each
	 * mark `[code, value]`; mentions and inline math are runs of a
	 * placeholder character carrying a mark for what they stand for. A
	 * mention of a page links to it, a date reads as the date and a link
	 * mention as its title; mentions of people, whose names aren't in the
	 * copy, are left out.
	 *
	 * @param array $runs Notion text runs.
	 * @return array[]
	 */
	private static function rich_text( array $runs ): array {
		$fragments = array();
		foreach ( $runs as $run ) {
			if ( ! is_array( $run ) || ! is_string( $run[0] ?? null ) ) {
				continue;
			}
			$annotations = array(
				'bold'          => false,
				'italic'        => false,
				'strikethrough' => false,
				'underline'     => false,
				'code'          => false,
				'color'         => 'default',
			);
			$text        = $run[0];
			$href        = null;
			$standalone  = null;
			foreach ( (array) ( $run[1] ?? array() ) as $mark ) {
				$code = is_array( $mark ) ? (string) ( $mark[0] ?? '' ) : '';
				if ( isset( self::MARKS[ $code ] ) ) {
					$annotations[ self::MARKS[ $code ] ] = true;
				} elseif ( 'h' === $code ) {
					$annotations['color'] = (string) ( $mark[1] ?? 'default' );
				} elseif ( 'a' === $code ) {
					$href = (string) ( $mark[1] ?? '' );
				} elseif ( 'e' === $code ) {
					$standalone = array(
						'type'       => 'equation',
						'equation'   => array( 'expression' => (string) ( $mark[1] ?? '' ) ),
						'plain_text' => (string) ( $mark[1] ?? '' ),
					);
				} elseif ( 'p' === $code ) {
					// The copy doesn't hold the page's title. A page that
					// was imported shows its document's; any other keeps a
					// link to Notion.
					$page       = (string) ( $mark[1] ?? '' );
					$standalone = array(
						'type'       => 'mention',
						'mention'    => array(
							'type' => 'page',
							'page' => array( 'id' => $page ),
						),
						'plain_text' => __( 'Notion page', 'cortext' ),
						'href'       => 'https://www.notion.so/' . str_replace( '-', '', $page ),
					);
				} elseif ( 'd' === $code ) {
					$date = (array) ( $mark[1] ?? array() );
					$text = trim( (string) ( $date['start_date'] ?? '' ) . ' → ' . (string) ( $date['end_date'] ?? '' ), ' →' );
				} elseif ( 'lm' === $code ) {
					$link = (array) ( $mark[1] ?? array() );
					$href = (string) ( $link['href'] ?? '' );
					$text = (string) ( $link['title'] ?? $href );
				}
			}
			if ( null !== $standalone ) {
				$fragments[] = $standalone;
				continue;
			}
			// A placeholder left standing for a mention that can't be shown.
			if ( self::PLACEHOLDER === $text ) {
				continue;
			}
			$fragments[] = array(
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
		return $fragments;
	}

	/**
	 * The text of Notion runs, without marks.
	 *
	 * @param array $runs Notion text runs.
	 */
	private static function plain( array $runs ): string {
		$text = '';
		foreach ( $runs as $run ) {
			if ( is_array( $run ) && is_string( $run[0] ?? null ) ) {
				$text .= $run[0];
			}
		}
		return $text;
	}
}
