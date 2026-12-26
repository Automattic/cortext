<?php
/**
 * WordPress configuration for the tests that need a real database. Shared by
 * the installer and the test run, which are separate processes.
 *
 * @package Cortext
 */

declare( strict_types=1 );

$cortext_env = static function ( string $name, string $fallback ): string {
	$value = getenv( $name );
	return false === $value ? $fallback : $value;
};

define( 'DB_HOST', $cortext_env( 'CORTEXT_TEST_DB_HOST', '127.0.0.1:3306' ) );
define( 'DB_NAME', $cortext_env( 'CORTEXT_TEST_DB_NAME', 'cortext_tests' ) );
define( 'DB_USER', $cortext_env( 'CORTEXT_TEST_DB_USER', 'root' ) );
define( 'DB_PASSWORD', $cortext_env( 'CORTEXT_TEST_DB_PASSWORD', '' ) );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );

define( 'ABSPATH', dirname( __DIR__, 2 ) . '/wordpress/' );
// The SQLite plugin's folder, to run on the database the desktop app uses.
$cortext_sqlite_plugin = $cortext_env( 'CORTEXT_TEST_SQLITE_PLUGIN', '' );
// Away from `wordpress/wp-content`, whose `db.php` is WorDBless's in-memory
// database. Core warns when there is no themes folder.
define( 'WP_CONTENT_DIR', sys_get_temp_dir() . '/cortext-database-tests' . ( '' === $cortext_sqlite_plugin ? '' : '-sqlite' ) );
if ( ! is_dir( WP_CONTENT_DIR . '/themes' ) ) {
	mkdir( WP_CONTENT_DIR . '/themes', 0755, true );
}
if ( '' !== $cortext_sqlite_plugin ) {
	define( 'DB_ENGINE', 'sqlite' );
	define( 'DB_PATH', WP_CONTENT_DIR . '/tests.sqlite' );
	// WordPress loads this file in place of its MySQL connection.
	$cortext_drop_in = realpath( $cortext_sqlite_plugin ) . '/wp-includes/sqlite/db.php';
	file_put_contents( WP_CONTENT_DIR . '/db.php', '<?php require_once ' . var_export( $cortext_drop_in, true ) . ';' );
}
define( 'WP_CONTENT_URL', 'http://example.org/wp-content' );
define( 'DISABLE_WP_CRON', true );
define( 'WP_HTTP_BLOCK_EXTERNAL', true );
define( 'WP_DEBUG', true );

// The installer drops every table with this prefix, and only those.
$GLOBALS['table_prefix'] = 'cortexttests_';

$_SERVER['HTTP_HOST']       = 'example.org';
$_SERVER['SERVER_NAME']     = 'example.org';
$_SERVER['SERVER_PROTOCOL'] = 'HTTP/1.1';
$_SERVER['REQUEST_METHOD']  = 'GET';
$_SERVER['REQUEST_URI']     = '/';
