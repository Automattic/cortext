<?php
/**
 * WordPress configuration for the integration tests: the core Composer
 * installs, on a throwaway SQLite database, which is what the desktop app
 * runs on.
 *
 * @package Cortext
 */

declare( strict_types=1 );

$cortext_root    = dirname( __DIR__, 2 );
$cortext_content = (string) getenv( 'CORTEXT_INTEGRATION_CONTENT' );

define( 'ABSPATH', $cortext_root . '/wordpress/' );
define( 'WP_CONTENT_DIR', $cortext_content );
define( 'WP_CONTENT_URL', 'http://example.org/wp-content' );
define( 'DB_DIR', $cortext_content . '/database/' );
define( 'DB_FILE', 'test.sqlite' );
define( 'DB_NAME', 'cortext' );
define( 'DB_USER', '' );
define( 'DB_PASSWORD', '' );
define( 'DB_HOST', '' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
define( 'WP_HOME', 'http://example.org' );
define( 'WP_SITEURL', 'http://example.org' );
define( 'WP_DEBUG', false );
define( 'DISABLE_WP_CRON', true );
define( 'WP_HTTP_BLOCK_EXTERNAL', true );
define( 'CORTEXT_MARKDOWN_FOLDER', true );

foreach ( array( 'AUTH_KEY', 'SECURE_AUTH_KEY', 'LOGGED_IN_KEY', 'NONCE_KEY', 'AUTH_SALT', 'SECURE_AUTH_SALT', 'LOGGED_IN_SALT', 'NONCE_SALT' ) as $cortext_key ) {
	define( $cortext_key, 'integration tests' );
}

$_SERVER['HTTP_HOST']       = 'example.org';
$_SERVER['REQUEST_METHOD']  = 'GET';
$_SERVER['SERVER_PROTOCOL'] = 'HTTP/1.1';
$_SERVER['REQUEST_URI']     = '/';

// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- This is the configuration file.
$GLOBALS['table_prefix'] = 'wp_';
