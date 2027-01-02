<?php
/**
 * A Notion export file someone uploaded to import.
 *
 * `Upload` takes the file in and unpacks it.
 *
 * Notion names each page's file after its title and id (`Title <id>.html`)
 * and puts what's in a page in a folder named after the page. A database
 * also comes as a CSV file of its rows. The index made after unpacking
 * reads those names, so the import can find any page by its id.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Upload;
use Cortext\Notion\BlockConverter;
use WP_Error;
use ZipArchive;

final class Export extends Upload {

	/**
	 * Option holding an export's state, followed by its id.
	 */
	protected const OPTION_PREFIX = 'cortext_notion_export_';

	/**
	 * No limit on entries: Notion has workspaces that big, and the size
	 * limit still counts.
	 */
	protected const MAX_ENTRIES = PHP_INT_MAX;

	/**
	 * What a file of a page or database is named: its title, its id, and
	 * an extension. A database's CSV may end in `_all` too, for the file
	 * with every row rather than its view's.
	 */
	private const ITEM_FILE = '/^(.*) ([0-9a-f]{32})(_all)?\.(html|md|csv)$/i';

	/**
	 * Hook that deletes an export nobody used for a day.
	 */
	public const EXPIRE_HOOK = 'cortext_notion_export_expire';

	/**
	 * The biggest export the site takes, in bytes.
	 */
	public static function max_bytes(): int {
		/**
		 * Filters the biggest Notion export file the site takes, in bytes.
		 * Unpacked, an export may take three times as much.
		 *
		 * @param int $bytes Size limit.
		 */
		return (int) apply_filters( 'cortext_notion_export_max_bytes', self::MAX_BYTES );
	}

	protected static function not_a_zip(): string {
		return __( 'This file isn\'t a ZIP file. Export from Notion again and upload the file it gives you.', 'cortext' );
	}

	protected static function too_big_unpacked(): string {
		return __( 'This export is too big for the site once unpacked. Export fewer pages at a time.', 'cortext' );
	}

	/**
	 * The pages, databases and rows in the export, by id, each with its
	 * title, file, kind and the page or database it's in.
	 *
	 * @return array{items:array}
	 */
	public function index(): array {
		$index = json_decode( $this->read( 'index.json' ), true );
		return is_array( $index ) ? $index : array( 'items' => array() );
	}

	/**
	 * Reads the unpacked files' paths into `index.json`: each page and
	 * database by id, with its title, file, kind and the page it's in.
	 *
	 * @return true|WP_Error
	 */
	protected function unpacked() {
		$files = array_values( array_unique( array_filter( explode( "\n", $this->read( 'entries.txt' ) ) ) ) );
		sort( $files );

		$html     = array();
		$markdown = array();
		$csv      = array();
		foreach ( $files as $file ) {
			if ( ! preg_match( self::ITEM_FILE, wp_basename( $file ), $matches ) ) {
				continue;
			}
			$id = (string) BlockConverter::normalize_id( $matches[2] );
			switch ( strtolower( $matches[4] ) ) {
				case 'html':
					$html[ $id ] = array( $file, $matches[1] );
					break;
				case 'md':
					$markdown[ $id ] = array( $file, $matches[1] );
					break;
				default:
					// The file with every row wins over its view's.
					if ( '' !== $matches[3] || ! isset( $csv[ $id ] ) ) {
						$csv[ $id ] = array( $file, $matches[1] );
					}
			}
		}

		if ( array() === $html && array() === $markdown ) {
			return new WP_Error( 'cortext_notion_export_empty', __( 'No Notion pages were found in this file. Export from Notion again and upload the file it gives you.', 'cortext' ) );
		}
		if ( array() === $html ) {
			return new WP_Error( 'cortext_notion_export_markdown', __( 'This is a Markdown export. Export from Notion again and pick HTML as the format.', 'cortext' ) );
		}

		// A page's folder holds what's in it, so each folder leads back to
		// the page or database it belongs to.
		$items   = array();
		$folders = array();
		foreach ( $html + $csv as $id => list( $file, $title ) ) {
			$database                                    = isset( $csv[ $id ] );
			$items[ $id ]                                = array(
				'title' => $title,
				'file'  => $html[ $id ][0] ?? '',
				'csv'   => $database ? $csv[ $id ][0] : '',
				'kind'  => $database ? 'database' : 'page',
				'in'    => '',
			);
			$folders[ self::folder_of( $file, $title ) ] = $id;
		}
		foreach ( $items as &$item ) {
			$parent     = $folders[ dirname( '' === $item['file'] ? $item['csv'] : $item['file'] ) ] ?? '';
			$item['in'] = $parent;
			if ( '' !== $parent && 'database' === $items[ $parent ]['kind'] ) {
				$item['kind'] = 'row';
			}
		}
		unset( $item );

		$index = array( 'items' => $items );
		if ( ! $this->write( 'index.json', (string) wp_json_encode( $index ) ) ) {
			return new WP_Error( 'cortext_notion_export_unwritable', __( 'Couldn\'t save the export.', 'cortext' ) );
		}
		return true;
	}

	/**
	 * The folder that holds what's in a page: next to its file, named after
	 * its title.
	 *
	 * @param string $file  The page's file.
	 * @param string $title Title in its file name.
	 */
	private static function folder_of( string $file, string $title ): string {
		$dir = dirname( $file );
		return '.' === $dir ? $title : $dir . '/' . $title;
	}

	/**
	 * Whether a file holds nothing but other ZIP files at its top: the
	 * parts Notion splits a big export into.
	 *
	 * @param ZipArchive $zip Open archive.
	 */
	protected static function holds_parts( ZipArchive $zip ): bool {
		$entries = $zip->count();
		for ( $i = 0; $i < $entries; $i++ ) {
			$name = (string) $zip->getNameIndex( $i );
			if ( str_contains( $name, '/' ) || ! str_ends_with( strtolower( $name ), '.zip' ) ) {
				return false;
			}
		}
		return $entries > 0;
	}
}
