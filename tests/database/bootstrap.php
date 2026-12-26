<?php
/**
 * PHPUnit bootstrap for the tests that need a real database.
 *
 * Installs WordPress in MySQL or MariaDB and loads the plugin as a site
 * would. CONTRIBUTING.md says how to run them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

passthru( escapeshellarg( PHP_BINARY ) . ' ' . escapeshellarg( __DIR__ . '/install.php' ), $cortext_install_status );
if ( 0 !== $cortext_install_status ) {
	echo "Couldn't install WordPress for the database tests. Is the database running, and does CORTEXT_TEST_DB_NAME exist?\n";
	exit( 1 );
}

require __DIR__ . '/config.php';

// Hooks can be added before WordPress loads, and the plugin has to load
// before `plugins_loaded`.
require_once ABSPATH . 'wp-includes/plugin.php';
add_action(
	'muplugins_loaded',
	static function (): void {
		require dirname( __DIR__, 2 ) . '/cortext.php';
	}
);

require ABSPATH . 'wp-settings.php';

require_once __DIR__ . '/DatabaseDocuments.php';
