<?php
/**
 * Updates the statistics SQLite's query planner reads to choose its indexes.
 *
 * The app runs this in its own short PHP process, because the server answers
 * one request at a time. SHORTINIT loads WordPress up to its database and no
 * plugins, so the SQLite integration finds and opens the file as it does for
 * the site.
 *
 * `PRAGMA optimize` would do nothing here: before SQLite 3.46 it only looks at
 * tables the same connection has already queried.
 *
 * @package Cortext
 */

if ( PHP_SAPI !== 'cli' ) {
	exit;
}

define( 'SHORTINIT', true );
require getcwd() . '/wp-load.php';

$cortext_driver = $GLOBALS['wpdb']->get_driver();

// Rows to read per index. It keeps the write lock to milliseconds at any size.
// Lower and higher limits, and no limit, all made SQLite choose worse indexes
// for some of Cortext's queries.
$cortext_driver->execute_sqlite_query( 'BEGIN IMMEDIATE' );
$cortext_driver->execute_sqlite_query( 'PRAGMA analysis_limit = 400' );
$cortext_driver->execute_sqlite_query( 'ANALYZE' );

// The first rows don't show how many terms the mentions have. Without that,
// Trash and Archived try every term against every document when the biggest
// collections aren't the oldest. This table is small enough to read whole.
$cortext_driver->execute_sqlite_query( 'PRAGMA analysis_limit = 0' );
$cortext_driver->execute_sqlite_query( "ANALYZE {$GLOBALS['wpdb']->term_taxonomy}" );
$cortext_driver->execute_sqlite_query( 'COMMIT' );
