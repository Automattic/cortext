<?php
/**
 * PHPUnit bootstrap for the integration tests, which need a real database.
 *
 * They run on WordPress with SQLite, like the desktop app, so they need no
 * server. Point `CORTEXT_SQLITE_PLUGIN` at a copy of the
 * `sqlite-database-integration` plugin:
 *
 *     CORTEXT_SQLITE_PLUGIN=/path/to/sqlite-database-integration \
 *         vendor/bin/phpunit -c phpunit.integration.xml.dist
 *
 * @package Cortext
 */

declare( strict_types=1 );

// phpcs:disable WordPress.WP.AlternativeFunctions, WordPress.PHP.DiscouragedPHPFunctions, WordPress.PHP.DevelopmentFunctions -- Runs before WordPress, on a temporary folder.

$cortext_sqlite = (string) getenv( 'CORTEXT_SQLITE_PLUGIN' );
if ( ! is_file( $cortext_sqlite . '/db.copy' ) ) {
	fwrite( STDERR, "Set CORTEXT_SQLITE_PLUGIN to a copy of the sqlite-database-integration plugin.\n" );
	exit( 1 );
}

$cortext_content = sys_get_temp_dir() . '/cortext-integration-' . getmypid();
mkdir( $cortext_content . '/mu-plugins', 0700, true );
file_put_contents(
	$cortext_content . '/db.php',
	str_replace( '{SQLITE_IMPLEMENTATION_FOLDER_PATH}', (string) realpath( $cortext_sqlite ), (string) file_get_contents( $cortext_sqlite . '/db.copy' ) )
);
putenv( 'CORTEXT_INTEGRATION_CONTENT=' . $cortext_content );
register_shutdown_function(
	static function () use ( $cortext_content ): void {
		$files = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $cortext_content, FilesystemIterator::SKIP_DOTS ), RecursiveIteratorIterator::CHILD_FIRST );
		foreach ( $files as $file ) {
			$file->isDir() ? rmdir( $file->getPathname() ) : unlink( $file->getPathname() );
		}
		rmdir( $cortext_content );
	}
);

exec( escapeshellarg( PHP_BINARY ) . ' ' . escapeshellarg( __DIR__ . '/install.php' ) . ' 2>&1', $cortext_output, $cortext_status );
if ( 0 !== $cortext_status || ! str_ends_with( implode( "\n", $cortext_output ), 'installed' ) ) {
	fwrite( STDERR, implode( "\n", $cortext_output ) . "\nCouldn't install WordPress.\n" );
	exit( 1 );
}

file_put_contents( $cortext_content . '/mu-plugins/cortext.php', '<?php require ' . var_export( dirname( __DIR__, 2 ) . '/cortext.php', true ) . ';' );

// `wp-settings.php` expects to run in the global scope, and PHPUnit loads
// this file inside a function.
global $wpdb, $table_prefix, $wp, $wp_query, $wp_rewrite, $wp_the_query, $shortcode_tags, $wp_theme_directories;
require __DIR__ . '/config.php';
require ABSPATH . 'wp-settings.php';

( new Cortext\FieldValues\FieldValueIndex() )->activate();

require __DIR__ . '/folder-test-case.php';
require __DIR__ . '/folder-move-test-case.php';
