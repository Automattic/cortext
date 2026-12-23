<?php
/**
 * Finds and reads the files of an unpacked Notion HTML export: pages by id,
 * their headers, databases' tables and CSV files, and the files pages link
 * to. Each page is parsed once per request.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlTree;

final class ExportFiles {

	/**
	 * Scheme of the address given to a file in the export, which stays the
	 * same from one export to the next so the media library reuses copies.
	 */
	public const FILE_SCHEME = 'notion-export:';

	/**
	 * How a database's data source id starts. The export only knows the
	 * database, and Notion's API gives its data source an id of its own,
	 * so this one is the database's id after this prefix.
	 */
	private const DATA_SOURCE_PREFIX = 'export-ds-';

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
	 * Parsed pages, by file.
	 *
	 * @var array<string,array|null>
	 */
	private array $documents = array();

	/**
	 * Databases read so far, by id.
	 *
	 * @var array<string,ExportDatabase>
	 */
	private array $databases = array();

	/**
	 * Every database's id, once gathered.
	 *
	 * @var string[]|null
	 */
	private ?array $databases_list = null;

	/**
	 * The database each database folder belongs to, once gathered.
	 *
	 * @var array<string,string>|null
	 */
	private ?array $folders = null;

	/**
	 * CSV files read so far, by file.
	 *
	 * @var array<string,string[][]>
	 */
	private array $csvs = array();

	/**
	 * Ids links from other rows give to rows without a page, by database,
	 * then title, once gathered.
	 *
	 * @var array|null
	 */
	private ?array $linked = null;

	/**
	 * What's in each page, database or row, by its id and then by kind
	 * (`page`, `database`, `row`), once gathered.
	 *
	 * @var array<string,array<string,string[]>>|null
	 */
	private ?array $contents = null;

	public function __construct( Export $export ) {
		$this->export = $export;
	}

	/**
	 * A page, database or row in the index, or null.
	 *
	 * @param string $id Notion id.
	 * @return array{title:string,file:string,csv:string,kind:string,in:string}|null
	 */
	public function item( string $id ): ?array {
		$item = $this->index()['items'][ $id ] ?? null;
		return is_array( $item ) ? $item : null;
	}

	/**
	 * The documents importing a page or database brings in at most: a page
	 * with the pages and databases in it, a database with its rows, and
	 * a row with the pages and databases in it. An import that leaves some
	 * alone, like ones in Trash or a save that fails, brings in fewer.
	 *
	 * @param string $id Page or database id.
	 */
	public function documents_in( string $id ): int {
		$item = $this->item( $id );
		if ( null === $item ) {
			return 0;
		}
		if ( 'database' !== $item['kind'] ) {
			return 1 + $this->contents_in( $id );
		}
		$total = 1 + $this->database( $id )->count();
		foreach ( $this->contents( $id, 'row' ) as $row_id ) {
			$total += $this->contents_in( $row_id );
		}
		return $total;
	}

	/**
	 * The documents the pages and databases in a page or row bring in.
	 *
	 * @param string $id Page or row id.
	 */
	private function contents_in( string $id ): int {
		$total = 0;
		foreach ( array_merge( $this->contents( $id, 'page' ), $this->contents( $id, 'database' ) ) as $child_id ) {
			$total += $this->documents_in( $child_id );
		}
		return $total;
	}

	/**
	 * The ids of what's of a kind in a page, database or row, from one
	 * pass over the index.
	 *
	 * @param string $id   Page, database or row id.
	 * @param string $kind `page`, `database` or `row`.
	 * @return string[]
	 */
	private function contents( string $id, string $kind ): array {
		if ( null === $this->contents ) {
			$this->contents = array();
			foreach ( $this->index()['items'] as $child_id => $child ) {
				$this->contents[ $child['in'] ][ $child['kind'] ][] = (string) $child_id;
			}
		}
		return $this->contents[ $id ][ $kind ] ?? array();
	}

	/**
	 * The id a database's data source goes by.
	 *
	 * @param string $database_id Database id.
	 */
	public static function data_source_id( string $database_id ): string {
		return self::DATA_SOURCE_PREFIX . $database_id;
	}

	/**
	 * The database a data source id names, or an empty string when it
	 * names none in the export.
	 *
	 * @param string $data_source_id Data source id.
	 */
	public function database_of_source( string $data_source_id ): string {
		if ( ! str_starts_with( $data_source_id, self::DATA_SOURCE_PREFIX ) ) {
			return '';
		}
		$id = substr( $data_source_id, strlen( self::DATA_SOURCE_PREFIX ) );
		return 'database' === ( $this->item( $id )['kind'] ?? '' ) ? $id : '';
	}

	/**
	 * A database of the export, read once per request.
	 *
	 * @param string $id Database id.
	 */
	public function database( string $id ): ExportDatabase {
		$this->databases[ $id ] ??= new ExportDatabase( $this, $id );
		return $this->databases[ $id ];
	}

	/**
	 * Every database in the export, by id.
	 *
	 * @return string[]
	 */
	public function databases(): array {
		$this->databases_list ??= array_map( 'strval', array_keys( array_filter( $this->index()['items'], static fn( array $item ): bool => 'database' === $item['kind'] ) ) );
		return $this->databases_list;
	}

	/**
	 * A page's parsed HTML, or null when it can't be read.
	 *
	 * @param string $file The page's file in the export.
	 */
	public function document( string $file ): ?array {
		if ( ! array_key_exists( $file, $this->documents ) ) {
			$path                     = '' === $file ? null : $this->export->path( $file );
			$this->documents[ $file ] = null === $path ? null : HtmlTree::parse( (string) file_get_contents( $path ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		}
		return $this->documents[ $file ];
	}

	/**
	 * The lines of a CSV file in the export.
	 *
	 * @param string $file The file in the export.
	 * @return string[][]
	 */
	public function csv( string $file ): array {
		if ( ! isset( $this->csvs[ $file ] ) ) {
			$path                = $this->export->path( $file );
			$this->csvs[ $file ] = null === $path ? array() : CsvValues::read( $path );
		}
		return $this->csvs[ $file ];
	}

	/**
	 * A page's title, icon and cover, from its header.
	 *
	 * @param string $file The page's file.
	 * @return array{title:string|null,icon:array|null,cover:array|null}
	 */
	public function identity( string $file ): array {
		$document = $this->document( $file );
		$header   = null === $document ? null : HtmlTree::find( $document, static fn( array $node ): bool => 'header' === $node['tag'] );
		if ( null === $header ) {
			return array(
				'title' => null,
				'icon'  => null,
				'cover' => null,
			);
		}

		$title = HtmlTree::find( $header, static fn( array $node ): bool => HtmlTree::has_class( $node, 'page-title' ) );
		// A row's header lists its properties too, with icons of their own.
		$holder = HtmlTree::find( $header, static fn( array $node ): bool => HtmlTree::has_class( $node, 'page-header-icon' ) );
		$emoji  = null === $holder ? null : HtmlTree::find( $holder, static fn( array $node ): bool => HtmlTree::has_class( $node, 'icon' ) && '' !== HtmlTree::attribute( $node, 'data-emoji' ) );
		$image  = null === $holder ? null : HtmlTree::find( $holder, static fn( array $node ): bool => 'img' === $node['tag'] && HtmlTree::has_class( $node, 'icon' ) );
		$cover  = HtmlTree::find( $header, static fn( array $node ): bool => 'img' === $node['tag'] && HtmlTree::has_class( $node, 'page-cover-image' ) );

		$icon = null;
		if ( null !== $emoji ) {
			$icon = array(
				'type'  => 'emoji',
				'emoji' => HtmlTree::attribute( $emoji, 'data-emoji' ),
			);
		} elseif ( null !== $image ) {
			$src  = HtmlTree::attribute( $image, 'src' );
			$icon = HtmlBlocks::native_icon( $src ) ?? $this->file( $file, $src );
		}

		return array(
			'title' => null === $title ? null : trim( HtmlTree::text( $title ) ),
			'icon'  => $icon,
			'cover' => null === $cover ? null : $this->file( $file, HtmlTree::attribute( $cover, 'src' ) ),
		);
	}

	/**
	 * The properties a row's page lists in its header: each one's type as
	 * the export names it, the colors of the options it shows and its value
	 * as text. Empty properties aren't listed.
	 *
	 * @param string $file The row's page.
	 * @return array<string,array{type:string,options:array<string,string>,text:string}>
	 */
	public function row_properties( string $file ): array {
		$document = $this->document( $file );
		$table    = null === $document ? null : HtmlTree::find( $document, static fn( array $node ): bool => 'table' === $node['tag'] && HtmlTree::has_class( $node, 'properties' ) );
		if ( null === $table ) {
			return array();
		}

		$properties = array();
		foreach ( self::all( $table, static fn( array $node ): bool => 'tr' === $node['tag'] ) as $row ) {
			if ( ! preg_match( '/(?:^|\s)property-row-(\S+)/', HtmlTree::attribute( $row, 'class' ), $matches ) ) {
				continue;
			}
			$name = HtmlTree::find( $row, static fn( array $node ): bool => 'th' === $node['tag'] );
			$cell = HtmlTree::find( $row, static fn( array $node ): bool => 'td' === $node['tag'] );
			if ( null === $name ) {
				continue;
			}
			$properties[ trim( HtmlTree::text( $name ) ) ] = array(
				'type'    => $matches[1],
				'options' => null === $cell ? array() : self::option_colors( $cell ),
				'text'    => null === $cell ? '' : trim( (string) preg_replace( '/\s+/', ' ', HtmlTree::text( $cell ) ) ),
			);
		}
		return $properties;
	}

	/**
	 * The table Notion draws for a database, on its own page or on the page
	 * it sits in: each column's icon, the property id its cells are marked
	 * with, and the colors of the options it shows.
	 *
	 * @param string $id Database id.
	 * @return array{columns:array<string,array{icon:string,id:string,options:array<string,string>}>}
	 */
	public function database_table( string $id ): array {
		$item  = $this->item( $id );
		$table = null;
		if ( null !== $item && '' !== $item['file'] ) {
			$document = $this->document( $item['file'] );
			$table    = null === $document ? null : HtmlTree::find( $document, static fn( array $node ): bool => 'table' === $node['tag'] && HtmlTree::has_class( $node, 'collection-content' ) );
		} elseif ( null !== $item && '' !== $item['in'] ) {
			$page     = $this->item( $item['in'] );
			$document = null === $page ? null : $this->document( $page['file'] );
			$inline   = null === $document ? null : HtmlTree::find( $document, static fn( array $node ): bool => 'div' === $node['tag'] && HtmlTree::has_class( $node, 'collection-content' ) && str_replace( '-', '', HtmlTree::attribute( $node, 'id' ) ) === str_replace( '-', '', $id ) );
			$table    = null === $inline ? null : HtmlTree::find( $inline, static fn( array $node ): bool => 'table' === $node['tag'] );
		}
		if ( null === $table ) {
			return array( 'columns' => array() );
		}

		$names = array();
		foreach ( self::all( $table, static fn( array $node ): bool => 'th' === $node['tag'] ) as $header ) {
			$icon    = HtmlTree::find( $header, static fn( array $node ): bool => 'img' === $node['tag'] );
			$names[] = array(
				trim( HtmlTree::text( $header ) ),
				null === $icon ? '' : (string) preg_replace( '/(_[a-z]+)?\.svg$/', '', wp_basename( HtmlTree::attribute( $icon, 'src' ) ) ),
			);
		}

		$columns = array();
		foreach ( $names as list( $name, $icon ) ) {
			$columns[ $name ] = array(
				'icon'    => $icon,
				'id'      => '',
				'options' => array(),
			);
		}
		foreach ( self::all( $table, static fn( array $node ): bool => 'tr' === $node['tag'] && '' !== HtmlTree::attribute( $node, 'id' ) ) as $row ) {
			foreach ( HtmlTree::elements( $row ) as $index => $cell ) {
				$name = $names[ $index ][0] ?? null;
				if ( null === $name || ! preg_match( '/(?:^|\s)cell-(\S+)/', HtmlTree::attribute( $cell, 'class' ), $matches ) ) {
					continue;
				}
				if ( 'title' !== $matches[1] ) {
					$columns[ $name ]['id'] = $matches[1];
				}
				$columns[ $name ]['options'] += self::option_colors( $cell );
			}
		}
		return array( 'columns' => $columns );
	}

	/**
	 * The rows of a database that have a page, by id, with the title in
	 * their file name.
	 *
	 * @param string $database_id Database id.
	 * @return array<string,string>
	 */
	public function rows_of( string $database_id ): array {
		$rows = array();
		foreach ( $this->index()['items'] as $id => $item ) {
			if ( 'row' === $item['kind'] && $item['in'] === $database_id ) {
				$rows[ (string) $id ] = $item['title'];
			}
		}
		return $rows;
	}

	/**
	 * Ids that links from other rows give to a database's rows without a
	 * page, by title key, in the order they were found.
	 *
	 * @param string $database_id Database id.
	 * @return array<string,string[]>
	 */
	public function linked_rows( string $database_id ): array {
		if ( null === $this->linked ) {
			$this->linked = array();
			foreach ( $this->databases() as $id ) {
				$csv = (string) $this->item( $id )['csv'];
				foreach ( array_slice( $this->csv( $csv ), 1 ) as $line ) {
					foreach ( $line as $cell ) {
						foreach ( str_contains( $cell, '(' ) ? CsvValues::links( $cell ) : array() as $link ) {
							if ( null !== $this->item( $link['id'] ) ) {
								continue;
							}
							$target = $this->database_of( $csv, $link['path'], $link['id'] );
							$key    = ExportDatabase::key( $link['title'] );
							if ( '' !== $target && ! in_array( $link['id'], $this->linked[ $target ][ $key ] ?? array(), true ) ) {
								$this->linked[ $target ][ $key ][] = $link['id'];
							}
						}
					}
				}
			}
		}
		return $this->linked[ $database_id ] ?? array();
	}

	/**
	 * The database a linked row belongs to: the one it's listed under, or
	 * the one whose folder holds the file the link names.
	 *
	 * @param string $from File the link is in.
	 * @param string $path Linked file, as the link writes it.
	 * @param string $id   Linked row id.
	 */
	public function database_of( string $from, string $path, string $id ): string {
		$item = $this->item( $id );
		if ( null !== $item && 'row' === $item['kind'] ) {
			return $item['in'];
		}

		return $this->folders()[ self::join( dirname( $from ), dirname( $path ) ) ] ?? '';
	}

	/**
	 * Each database by the folder that holds its rows' pages: next to its
	 * file, named after it.
	 *
	 * @return array<string,string>
	 */
	private function folders(): array {
		if ( null === $this->folders ) {
			$this->folders = array();
			foreach ( $this->index()['items'] as $id => $item ) {
				if ( 'database' === $item['kind'] ) {
					$dir = dirname( '' === $item['file'] ? $item['csv'] : $item['file'] );
					$this->folders[ ( '.' === $dir ? '' : $dir . '/' ) . $item['title'] ] = (string) $id;
				}
			}
		}
		return $this->folders;
	}

	/**
	 * A Notion file object for an address a page writes: a file in the
	 * export, or one elsewhere. A file in the export is named with an
	 * address made of a hash of what it holds and its path, which leaves
	 * out where the export sits: the media library reuses the copy of the
	 * same file from an earlier export, and copies it again when it
	 * changed. Its full path goes along so the media library can copy it.
	 *
	 * @param string $from The file the address is written in.
	 * @param string $href Address as the page writes it.
	 */
	public function file( string $from, string $href ): array {
		$href = trim( $href );
		if ( preg_match( '#^[a-z][a-z0-9+.-]*:#i', $href ) ) {
			return array(
				'type'     => 'external',
				'external' => array( 'url' => $href ),
			);
		}

		$relative = self::join( dirname( $from ), rawurldecode( (string) strtok( $href, '?#' ) ) );
		$path     = $this->export->path( $relative );
		$address  = implode( '/', array_map( 'rawurlencode', explode( '/', $relative ) ) );
		$file     = array( 'url' => self::FILE_SCHEME . ( null === $path ? '' : md5_file( $path ) . '/' ) . $address );
		if ( null !== $path ) {
			$file['path'] = $path;
		}
		return array(
			'type' => 'file',
			'file' => $file,
		);
	}

	/**
	 * Rich text for plain text.
	 *
	 * @param string $text Text.
	 */
	public static function text( string $text ): array {
		return array(
			'type'       => 'text',
			'text'       => array( 'content' => $text ),
			'plain_text' => $text,
		);
	}

	private function index(): array {
		$this->index ??= $this->export->index();
		return $this->index;
	}

	/**
	 * Every element below `$node` that `$accepts` accepts, in order.
	 *
	 * @param array    $node    Element.
	 * @param callable $accepts Given an element, whether to keep it.
	 * @return array[]
	 */
	private static function all( array $node, callable $accepts ): array {
		$found = array();
		foreach ( HtmlTree::elements( $node ) as $child ) {
			if ( $accepts( $child ) ) {
				$found[] = $child;
			}
			array_push( $found, ...self::all( $child, $accepts ) );
		}
		return $found;
	}

	/**
	 * The options a cell shows, with their colors.
	 *
	 * @param array $cell Table cell.
	 * @return array<string,string>
	 */
	private static function option_colors( array $cell ): array {
		$options = array();
		foreach ( self::all( $cell, static fn( array $node ): bool => 'span' === $node['tag'] && (bool) preg_match( '/(?:^|\s)(selected|status)-value(?:\s|$)/', HtmlTree::attribute( $node, 'class' ) ) ) as $span ) {
			$color                                      = preg_match( '/select-value-color-(\S+)/', HtmlTree::attribute( $span, 'class' ), $matches ) ? $matches[1] : 'default';
			$options[ trim( HtmlTree::text( $span ) ) ] = $color;
		}
		return $options;
	}

	/**
	 * A path relative to a folder, with `..` resolved.
	 *
	 * @param string $folder Folder, `.` for the export's top.
	 * @param string $path   Path from it.
	 */
	private static function join( string $folder, string $path ): string {
		$parts = '.' === $folder || '' === $folder ? array() : explode( '/', $folder );
		foreach ( explode( '/', $path ) as $part ) {
			if ( '..' === $part ) {
				array_pop( $parts );
			} elseif ( '' !== $part && '.' !== $part ) {
				$parts[] = $part;
			}
		}
		return implode( '/', $parts );
	}
}
