<?php
/**
 * Keeps AI tools out of the desktop site while the app replaces its files.
 *
 * Usage: php hold.php /path/to/site
 *
 * Waits for the messages in progress, prints a line once the site is held, and
 * lets go when its input closes. The system also releases the lock if this
 * process or the app stops halfway, so it can't be left behind.
 *
 * @package Cortext
 */

if ( 'cli' !== PHP_SAPI ) {
	exit;
}

// Standard output only says when the site is held.
ini_set( 'display_errors', 'stderr' );

$cortext_mcp_lock = fopen( "{$argv[1]}/.cortext-mcp.lock", 'c' );
if ( ! $cortext_mcp_lock || ! flock( $cortext_mcp_lock, LOCK_EX ) ) {
	exit( 1 );
}
fwrite( STDOUT, "held\n" );
fflush( STDOUT );
fgets( STDIN );
