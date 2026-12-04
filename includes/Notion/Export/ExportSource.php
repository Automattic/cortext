<?php
/**
 * Reads an uploaded Notion HTML export the way the import reads Notion's
 * API.
 *
 * Each read answers in the shape the API gives, from the export's files, so
 * the import runs the same phases on both. Pages carry the ids Notion gave
 * them, so a page imported from an export and from the API is the same
 * page to Cortext. What the export doesn't hold answers as the API answers
 * a page it can't see (404), which the import reports and steps over.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Notion\Source;
use WP_Error;

final class ExportSource implements Source {

	/**
	 * Scheme of the address given to a file in the export, which stays the
	 * same from one export to the next so the media library reuses copies.
	 */
	public const FILE_SCHEME = 'notion-export:';

	/**
	 * The export read.
	 *
	 * @var Export
	 */
	private Export $export;

	/**
	 * The export's index, once read.
	 *
	 * @var array|null
	 */
	private ?array $index = null;

	/**
	 * Each page's blocks, once read in this request, by page id.
	 *
	 * @var array<string,array[]>
	 */
	private array $pages = array();

	public function __construct( Export $export ) {
		$this->export = $export;
	}

	public function page( string $page_id ) {
		$item = $this->item( $page_id );
		if ( null === $item || '' === $item['file'] ) {
			return self::missing();
		}
		$document = $this->document( $item['file'] );
		if ( null === $document ) {
			return self::missing();
		}

		$header = HtmlTree::find( $document, static fn( array $node ): bool => 'header' === $node['tag'] ) ?? array( 'children' => array() );
		$title  = HtmlTree::find( $header, static fn( array $node ): bool => HtmlTree::has_class( $node, 'page-title' ) );
		$emoji  = HtmlTree::find( $header, static fn( array $node ): bool => HtmlTree::has_class( $node, 'icon' ) && '' !== HtmlTree::attribute( $node, 'data-emoji' ) );
		$image  = HtmlTree::find( $header, static fn( array $node ): bool => 'img' === $node['tag'] && HtmlTree::has_class( $node, 'icon' ) );
		$cover  = HtmlTree::find( $header, static fn( array $node ): bool => 'img' === $node['tag'] && HtmlTree::has_class( $node, 'page-cover-image' ) );

		$icon = null;
		if ( null !== $emoji ) {
			$icon = array(
				'type'  => 'emoji',
				'emoji' => HtmlTree::attribute( $emoji, 'data-emoji' ),
			);
		} elseif ( null !== $image ) {
			$src  = HtmlTree::attribute( $image, 'src' );
			$icon = HtmlBlocks::native_icon( $src ) ?? $this->file( $item['file'], $src );
		}

		$name = null === $title ? $item['title'] : trim( HtmlTree::text( $title ) );
		return array(
			'object'           => 'page',
			'id'               => $page_id,
			'last_edited_time' => '',
			'icon'             => $icon,
			'cover'            => null === $cover ? null : $this->file( $item['file'], HtmlTree::attribute( $cover, 'src' ) ),
			'properties'       => array(
				'title' => array(
					'id'    => 'title',
					'type'  => 'title',
					'title' => array(
						array(
							'type'       => 'text',
							'text'       => array( 'content' => $name ),
							'plain_text' => $name,
						),
					),
				),
			),
		);
	}

	public function data_source( string $data_source_id ) {
		return self::missing();
	}

	public function database( string $database_id ) {
		return self::missing();
	}

	public function query( string $data_source_id, int $page_size, ?string $cursor = null ) {
		return self::missing();
	}

	/**
	 * A page's blocks, or a block's, all at once. The import asks for a
	 * nested block's children by the block's id alone, so the page each
	 * block with children sits in is noted as the page is read.
	 *
	 * @param string      $block_id Block or page id.
	 * @param string|null $cursor   Unused: everything comes in one answer.
	 */
	public function children( string $block_id, ?string $cursor = null ) {
		$item = $this->item( $block_id );
		if ( null !== $item ) {
			$blocks = $this->blocks( $block_id );
			return null === $blocks ? self::missing() : self::listed( $blocks );
		}

		$page_id = (string) ( $this->block_pages()[ $block_id ] ?? '' );
		$blocks  = '' === $page_id ? null : $this->blocks( $page_id );
		$block   = null === $blocks ? null : self::find_block( $blocks, $block_id );
		return null === $block ? self::missing() : self::listed( $block['children'] );
	}

	public function property_items( string $page_id, string $property_id, ?string $cursor = null ) {
		return self::missing();
	}

	public function views( string $database_id, ?string $cursor = null, int $page_size = 100 ) {
		return self::missing();
	}

	public function view( string $view_id ) {
		return self::missing();
	}

	/**
	 * A page's blocks, read once per request, noting where each block with
	 * children sits.
	 *
	 * @param string $page_id Page id.
	 * @return array[]|null Blocks with their `children`, or null when the
	 *                      page can't be read.
	 */
	private function blocks( string $page_id ): ?array {
		if ( isset( $this->pages[ $page_id ] ) ) {
			return $this->pages[ $page_id ];
		}
		$item     = $this->item( $page_id );
		$document = null === $item || '' === $item['file'] ? null : $this->document( $item['file'] );
		if ( null === $document ) {
			return null;
		}

		$index  = $this->index();
		$reader = new HtmlBlocks(
			$page_id,
			fn( string $href ): array => $this->file( $item['file'], $href ),
			static function ( string $id ) use ( $index, $page_id ): string {
				$nested = $index['items'][ $id ] ?? null;
				if ( null === $nested || $nested['in'] !== $page_id ) {
					return '';
				}
				return 'database' === $nested['kind'] ? 'database' : 'page';
			}
		);
		$blocks = $reader->blocks( $document );

		$parents = $this->block_pages();
		$known   = count( $parents );
		self::note_parents( $blocks, $page_id, $parents );
		if ( count( $parents ) !== $known ) {
			$this->save_block_pages( $parents );
		}

		$this->pages[ $page_id ] = $blocks;
		return $blocks;
	}

	/**
	 * A Notion file object for an address a page writes: a file in the
	 * export, or one elsewhere. A file in the export is named with an
	 * address that leaves out where the export sits, and its full path goes
	 * along so the media library can copy it.
	 *
	 * @param string $page_file The page's file in the export.
	 * @param string $href      Address as the page writes it.
	 */
	private function file( string $page_file, string $href ): array {
		if ( preg_match( '#^[a-z][a-z0-9+.-]*:#i', $href ) ) {
			return array(
				'type'     => 'external',
				'external' => array( 'url' => $href ),
			);
		}

		$folder   = dirname( $page_file );
		$relative = ( '.' === $folder ? '' : $folder . '/' ) . rawurldecode( (string) strtok( $href, '?#' ) );
		$path     = $this->export->path( $relative );
		$file     = array( 'url' => self::FILE_SCHEME . implode( '/', array_map( 'rawurlencode', explode( '/', $relative ) ) ) );
		if ( null !== $path ) {
			$file['path'] = $path;
		}
		return array(
			'type' => 'file',
			'file' => $file,
		);
	}

	private function item( string $id ): ?array {
		$item = $this->index()['items'][ $id ] ?? null;
		return is_array( $item ) && 'database' !== $item['kind'] ? $item : null;
	}

	private function index(): array {
		$this->index ??= $this->export->index();
		return $this->index;
	}

	private function document( string $file ): ?array {
		$path = $this->export->path( $file );
		return null === $path ? null : HtmlTree::parse( (string) file_get_contents( $path ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
	}

	/**
	 * The page each block with children sits in, kept in the export's
	 * folder between requests.
	 *
	 * @return array<string,string>
	 */
	private function block_pages(): array {
		$pages = json_decode( $this->export->read( 'blocks.json' ), true );
		return is_array( $pages ) ? $pages : array();
	}

	private function save_block_pages( array $pages ): void {
		$this->export->write( 'blocks.json', (string) wp_json_encode( $pages ) );
	}

	private static function note_parents( array $blocks, string $page_id, array &$parents ): void {
		foreach ( $blocks as $block ) {
			if ( $block['has_children'] ) {
				$parents[ $block['id'] ] = $page_id;
				self::note_parents( $block['children'], $page_id, $parents );
			}
		}
	}

	private static function find_block( array $blocks, string $id ): ?array {
		foreach ( $blocks as $block ) {
			if ( $block['id'] === $id ) {
				return $block;
			}
			$found = self::find_block( $block['children'], $id );
			if ( null !== $found ) {
				return $found;
			}
		}
		return null;
	}

	/**
	 * Blocks as the API lists them: each one says whether it has children,
	 * which the import asks for next.
	 *
	 * @param array[] $blocks Blocks with their `children`.
	 */
	private static function listed( array $blocks ): array {
		return array(
			'object'      => 'list',
			'results'     => array_map(
				static function ( array $block ): array {
					unset( $block['children'] );
					return $block;
				},
				$blocks
			),
			'has_more'    => false,
			'next_cursor' => null,
		);
	}

	private static function missing(): WP_Error {
		return new WP_Error( 'object_not_found', __( 'The export doesn\'t include this.', 'cortext' ), array( 'status' => 404 ) );
	}
}
