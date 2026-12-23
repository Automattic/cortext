<?php
/**
 * Reads an uploaded Notion HTML export the way the import reads Notion's
 * API.
 *
 * Each read answers in the shape the API gives, from the export's files, so
 * the import runs the same phases on both. Pages and rows carry the ids
 * Notion gave them, so importing an export again updates what came in
 * before. A database's id stands for its data source too: the export only
 * knows the database. What the export doesn't hold answers as the API
 * answers a page it can't see (404), which the import reports and steps
 * over.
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
	 * The export read.
	 *
	 * @var Export
	 */
	private Export $export;

	/**
	 * Finds and reads the export's files.
	 *
	 * @var ExportFiles
	 */
	private ExportFiles $files;

	/**
	 * The page each block with children, or each linked database, sits
	 * in, once read.
	 *
	 * @var array<string,string>|null
	 */
	private ?array $block_pages = null;

	/**
	 * Each page's blocks, once read in this request, by page id.
	 *
	 * @var array<string,array[]>
	 */
	private array $pages = array();

	public function __construct( Export $export ) {
		$this->export = $export;
		$this->files  = new ExportFiles( $export );
	}

	/**
	 * The documents importing a page or data source brings in, known
	 * before the import starts because the whole export is here.
	 *
	 * @param string $id Page or data source id.
	 */
	public function documents_in( string $id ): int {
		$database_id = $this->files->database_of_source( $id );
		return $this->files->documents_in( '' === $database_id ? $id : $database_id );
	}

	/**
	 * A page, or a row with its properties. A row without a page of its own
	 * is found in its database.
	 *
	 * @param string $page_id Page id.
	 */
	public function page( string $page_id ) {
		$item = $this->files->item( $page_id );
		if ( null !== $item && 'row' === $item['kind'] ) {
			return $this->files->database( $item['in'] )->row_by_id( $page_id ) ?? self::missing();
		}
		if ( null === $item || 'page' !== $item['kind'] ) {
			foreach ( $this->files->databases() as $database_id ) {
				$row = $this->files->database( $database_id )->row_by_id( $page_id );
				if ( null !== $row ) {
					return $row;
				}
			}
			return self::missing();
		}

		$identity = $this->files->identity( $item['file'] );
		$title    = $identity['title'] ?? $item['title'];
		return array(
			'object'           => 'page',
			'id'               => $page_id,
			'last_edited_time' => '',
			'icon'             => $identity['icon'],
			'cover'            => $identity['cover'],
			'properties'       => array(
				'title' => array(
					'id'    => 'title',
					'type'  => 'title',
					'title' => array( ExportFiles::text( $title ) ),
				),
			),
		);
	}

	/**
	 * A database's data source.
	 *
	 * @param string $data_source_id Data source id.
	 */
	public function data_source( string $data_source_id ) {
		$database_id = $this->files->database_of_source( $data_source_id );
		return '' === $database_id ? self::missing() : $this->files->database( $database_id )->data_source();
	}

	/**
	 * A database, or a database linked on a page: a view of one the export
	 * holds, which answers with that database's data source, as Notion's
	 * API does.
	 *
	 * @param string $database_id Database id, or the linked database's block id.
	 */
	public function database( string $database_id ) {
		if ( ! $this->is_database( $database_id ) ) {
			return $this->linked_database( $database_id );
		}
		$item     = (array) $this->files->item( $database_id );
		$identity = '' === $item['file'] ? array(
			'icon'  => null,
			'cover' => null,
		) : $this->files->identity( $item['file'] );

		return array(
			'object'       => 'database',
			'id'           => $database_id,
			'title'        => array( ExportFiles::text( $item['title'] ) ),
			// A database with no page of its own sits right in its page.
			'is_inline'    => '' === $item['file'],
			'icon'         => $identity['icon'],
			'cover'        => $identity['cover'],
			'data_sources' => array(
				array(
					'id'   => ExportFiles::data_source_id( $database_id ),
					'name' => $item['title'],
				),
			),
		);
	}

	/**
	 * One page of a data source's rows. The cursor is the next row's
	 * position.
	 *
	 * @param string      $data_source_id Data source id.
	 * @param int         $page_size      Rows at most.
	 * @param string|null $cursor         Position to start from.
	 */
	public function query( string $data_source_id, int $page_size, ?string $cursor = null ) {
		$database_id = $this->files->database_of_source( $data_source_id );
		if ( '' === $database_id ) {
			return self::missing();
		}
		$database = $this->files->database( $database_id );
		$offset   = max( 0, (int) $cursor );
		$next     = $offset + $page_size;
		$more     = $next < $database->count();
		return array(
			'object'      => 'list',
			'results'     => $database->rows( $offset, $page_size ),
			'has_more'    => $more,
			'next_cursor' => $more ? (string) $next : null,
		);
	}

	/**
	 * A page's blocks, or a block's, all at once. The import asks for a
	 * nested block's children by the block's id alone, so the page each
	 * block with children sits in is noted as the page is read. A row
	 * without a page of its own has no blocks.
	 *
	 * @param string      $block_id Block or page id.
	 * @param string|null $cursor   Unused: everything comes in one answer.
	 */
	public function children( string $block_id, ?string $cursor = null ) {
		$item = $this->files->item( $block_id );
		if ( null !== $item ) {
			$blocks = 'database' === $item['kind'] ? null : $this->blocks( $block_id );
			return null === $blocks ? self::missing() : self::listed( $blocks );
		}

		$page_id = (string) ( $this->block_pages()[ $block_id ] ?? '' );
		$blocks  = '' === $page_id ? array() : (array) $this->blocks( $page_id );
		$block   = self::find_block( $blocks, $block_id );
		return self::listed( null === $block ? array() : $block['children'] );
	}

	/**
	 * A row's relations come whole, so this is never asked for.
	 *
	 * @param string      $page_id     Page id.
	 * @param string      $property_id Property id.
	 * @param string|null $cursor      Cursor.
	 */
	public function property_items( string $page_id, string $property_id, ?string $cursor = null ) {
		return self::missing();
	}

	/**
	 * The export doesn't tell a database's templates from the rows its view
	 * hides, so they're reported together as left out.
	 *
	 * @param string      $data_source_id Data source id.
	 * @param string|null $cursor         Cursor.
	 */
	public function templates( string $data_source_id, ?string $cursor = null ) {
		return array(
			'templates'   => array(),
			'has_more'    => false,
			'next_cursor' => null,
		);
	}

	/**
	 * The export doesn't say how a database's views are set up, so it has
	 * none to bring in.
	 *
	 * @param string      $database_id Database id.
	 * @param string|null $cursor      Cursor.
	 * @param int         $page_size   Views at most.
	 */
	public function views( string $database_id, ?string $cursor = null, int $page_size = 100 ) {
		return array(
			'object'      => 'list',
			'results'     => array(),
			'has_more'    => false,
			'next_cursor' => null,
		);
	}

	public function view( string $view_id ) {
		return self::missing();
	}

	/**
	 * A database linked on a page, when the database it shows is in the
	 * export. It's inline: it sits right in its page.
	 *
	 * @param string $block_id The linked database's block id.
	 */
	private function linked_database( string $block_id ) {
		$page_id = (string) ( $this->block_pages()[ $block_id ] ?? '' );
		$block   = '' === $page_id ? null : self::find_block( (array) $this->blocks( $page_id ), $block_id );
		$shows   = (string) ( $block['shows'] ?? '' );
		if ( '' === $shows || ! $this->is_database( $shows ) ) {
			return self::missing();
		}

		return array(
			'object'       => 'database',
			'id'           => $block_id,
			'title'        => array( ExportFiles::text( $block['child_database']['title'] ) ),
			'is_inline'    => true,
			'icon'         => null,
			'cover'        => null,
			'data_sources' => array(
				array(
					'id'   => ExportFiles::data_source_id( $shows ),
					'name' => $block['child_database']['title'],
				),
			),
		);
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
		$item     = $this->files->item( $page_id );
		$document = null === $item ? null : $this->files->document( $item['file'] );
		if ( null === $document ) {
			return null;
		}

		$files  = $this->files;
		$reader = new HtmlBlocks(
			$page_id,
			fn( string $href ): array => $this->files->file( $item['file'], $href ),
			static function ( string $id ) use ( $files, $page_id ): string {
				$nested = $files->item( $id );
				if ( null === $nested || $nested['in'] !== $page_id ) {
					return '';
				}
				return 'database' === $nested['kind'] ? 'database' : 'page';
			},
			fn( string $id, string $path ): string => $this->files->database_of( $item['file'], $path, $id )
		);
		$blocks = $reader->blocks( $document );

		$parents = $this->block_pages();
		$known   = count( $parents );
		self::note_parents( $blocks, $page_id, $parents );
		if ( count( $parents ) !== $known ) {
			$this->block_pages = $parents;
			$this->export->write( 'blocks.json', (string) wp_json_encode( $parents ) );
		}

		$this->pages[ $page_id ] = $blocks;
		return $blocks;
	}

	private function is_database( string $id ): bool {
		return 'database' === ( $this->files->item( $id )['kind'] ?? '' );
	}

	/**
	 * The page each block with children, or each linked database, sits in,
	 * kept in the export's folder between requests.
	 *
	 * @return array<string,string>
	 */
	private function block_pages(): array {
		if ( null === $this->block_pages ) {
			$pages             = json_decode( $this->export->read( 'blocks.json' ), true );
			$this->block_pages = is_array( $pages ) ? $pages : array();
		}
		return $this->block_pages;
	}

	private static function note_parents( array $blocks, string $page_id, array &$parents ): void {
		foreach ( $blocks as $block ) {
			// A linked database is looked up by its block id later on.
			if ( isset( $block['shows'] ) ) {
				$parents[ $block['id'] ] = $page_id;
			}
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
					unset( $block['children'], $block['shows'] );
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
