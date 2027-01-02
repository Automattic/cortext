<?php
/**
 * Answers an AI tool's message with the desktop site's MCP server.
 *
 * Usage: php message.php /path/to/site all|document IDs < messages
 *
 * relay.php runs it once per message. It opens WordPress as the local admin,
 * like the app, and offers the MCP server that WordPress's MCP Adapter sets
 * up for the whole site.
 *
 * @package Cortext
 */

if ( 'cli' !== PHP_SAPI ) {
	exit;
}

// Standard output carries the answer, so anything WordPress prints goes to the
// AI tool's log instead.
ob_start(
	static function ( string $output ): string {
		fwrite( STDERR, $output );
		return '';
	}
);

$cortext_mcp_site = $argv[1] ?? '';
if ( ! is_dir( $cortext_mcp_site ) ) {
	fwrite( STDERR, "There is no Cortext site at {$cortext_mcp_site}.\n" );
	exit( 1 );
}

// Waits while the app replaces the site's files (see hold.php), and makes the
// app wait until this message is done. Held until the process ends.
$cortext_mcp_lock = fopen( "{$cortext_mcp_site}/.cortext-mcp.lock", 'c' );
flock( $cortext_mcp_lock, LOCK_SH );

// The app looks for the same file to tell whether the site is complete.
if ( ! is_file( "{$cortext_mcp_site}/wordpress/index.php" ) ) {
	fwrite( STDERR, "The Cortext site at {$cortext_mcp_site} is not ready.\n" );
	exit( 1 );
}

define( 'CORTEXT_DESKTOP_MCP', true );
// The documents the person chose for this tool, or null for all of them.
define( 'CORTEXT_DESKTOP_MCP_ROOTS', 'all' === ( $argv[2] ?? '' ) ? null : array_values( array_filter( array_map( 'intval', explode( ',', $argv[2] ?? '' ) ) ) ) );
// The site needs an address to load. Nothing listens here, so relay.php takes
// it out of the answer.
putenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN=http://127.0.0.1:1' );
// Where Cortext looks up whether the person lets AI apps read.
putenv( 'CORTEXT_DESKTOP_MCP_LEDGER=' . __DIR__ . '/ledger.php' );
require "{$cortext_mcp_site}/wordpress/wp-load.php";

// The adapter creates its servers along with the REST API.
rest_get_server();
$cortext_mcp_server = class_exists( \WP\MCP\Core\McpAdapter::class )
	? \WP\MCP\Core\McpAdapter::instance()->get_server( 'mcp-adapter-default-server' )
	: null;
if ( ! $cortext_mcp_server ) {
	fwrite( STDERR, "This Cortext site has no MCP server.\n" );
	exit( 1 );
}
( new \WP\MCP\Cli\StdioServerBridge( $cortext_mcp_server ) )->serve();
