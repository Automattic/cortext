<?php
/**
 * The site's recent imports and what each one couldn't bring across.
 *
 * Kept in one option, newest first, so the Import screen can show them
 * after the import's own pane is gone or the page reloads.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

final class ReportStore {

	public const OPTION = 'cortext_import_reports';

	/**
	 * Imports kept. Older ones drop off.
	 */
	public const MAX_IMPORTS = 10;

	/**
	 * Saves a finished import in front of the others.
	 *
	 * @param array $import {
	 *     Import that stopped.
	 *
	 *     @type string $id            Import id.
	 *     @type string $source        Where it came from, like `notion`.
	 *     @type string $kind          What was imported: `database` or `page`.
	 *     @type int    $document_id   Collection or page the import created.
	 *     @type string $status        `done` or `error`.
	 *     @type string $message       Why it stopped, when it did.
	 *     @type int    $processed     Documents imported.
	 *     @type bool   $updating      Whether it updated an earlier import.
	 *     @type int    $created       Documents it added.
	 *     @type int    $updated       Documents it changed.
	 *     @type int    $trashed       Documents it moved to Trash.
	 *     @type int    $left          Documents that left a collection and
	 *                                 live on in another.
	 *     @type array  $skipped       `Report::to_array()`.
	 * }
	 */
	public static function add( array $import ): void {
		$import['finished_at'] = gmdate( DATE_RFC3339 );

		$imports = array( $import );
		foreach ( self::all() as $stored ) {
			if ( ( $stored['id'] ?? '' ) === $import['id'] ) {
				continue;
			}
			$imports[] = $stored;
		}

		update_option( self::OPTION, array_slice( $imports, 0, self::MAX_IMPORTS ), false );
	}

	/**
	 * Saved imports, newest first.
	 *
	 * @return array[]
	 */
	public static function all(): array {
		$imports = get_option( self::OPTION, array() );
		return is_array( $imports ) ? array_values( array_filter( $imports, 'is_array' ) ) : array();
	}
}
