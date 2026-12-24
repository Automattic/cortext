<?php
/**
 * Installs a fresh WordPress for the database tests, over whatever the last
 * run left. The bootstrap runs it in a process of its own, since a site can't
 * be installed and then used in the same one.
 *
 * @package Cortext
 */

declare( strict_types=1 );

define( 'WP_INSTALLING', true );
require __DIR__ . '/config.php';

if ( ! defined( 'DB_ENGINE' ) ) {
	// WordPress exits with 0 when it can't connect, which would pass for a run
	// without failures. A server that has just started gets 30 seconds.
	mysqli_report( MYSQLI_REPORT_OFF );
	[ $host, $port ] = explode( ':', DB_HOST . ':3306' );
	for ( $attempt = 1; ! @mysqli_connect( $host, DB_USER, DB_PASSWORD, DB_NAME, (int) $port ); $attempt++ ) {
		if ( 30 === $attempt || ! in_array( mysqli_connect_errno(), array( 2002, 2006, 2013 ), true ) ) {
			echo mysqli_connect_error(), "\n";
			exit( 1 );
		}
		sleep( 1 );
	}
}

/**
 * Keeps the installer from emailing the new site's details.
 */
function wp_mail(): bool {
	return true;
}

require ABSPATH . 'wp-settings.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';

global $wpdb, $table_prefix;

$tables = $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table_prefix ) . '%' ) );
foreach ( $tables as $table ) {
	$wpdb->query( $wpdb->prepare( 'DROP TABLE %i', $table ) );
}

wp_install( 'Cortext database tests', 'admin', 'admin@example.org', false, '', 'password' );
