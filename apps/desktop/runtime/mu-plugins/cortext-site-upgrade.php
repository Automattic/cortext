<?php
/**
 * Plugin Name: Cortext desktop site upgrade
 * Description: Activates app-managed plugins and desktop collaboration settings.
 *
 * @package Cortext
 */

if ( ! defined( 'CORTEXT_DESKTOP' ) || ! CORTEXT_DESKTOP ) {
	return;
}

$required_plugins = array(
	'cortext/cortext.php',
	'gutenberg/gutenberg.php',
);
$active_plugins   = get_option( 'active_plugins', array() );
$plugins_changed  = false;

foreach ( $required_plugins as $required_plugin ) {
	if (
		file_exists( WP_PLUGIN_DIR . '/' . $required_plugin ) &&
		! in_array( $required_plugin, $active_plugins, true )
	) {
		$active_plugins[] = $required_plugin;
		$plugins_changed  = true;
	}
}

if ( $plugins_changed ) {
	update_option( 'active_plugins', array_values( $active_plugins ) );
}

if ( '1' !== (string) get_option( 'wp_collaboration_enabled', '0' ) ) {
	update_option( 'wp_collaboration_enabled', 1 );
}
