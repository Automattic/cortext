<?php
/**
 * Writes the samples `seed.php` added to a folder, in its own request because
 * Cortext finishes saving them when a request ends. Only
 * `scripts/demo-samples.mjs` runs this.
 *
 * It writes the rows the seeder adds and nothing else of the site, so the
 * library has no users, keys or addresses.
 *
 * @package Cortext
 */

defined( 'ABSPATH' ) || exit;

global $wpdb;

$out = getenv( 'SAMPLES_OUT' );

$first = 100;

$library = array(
	'version'     => CORTEXT_VERSION,
	'fingerprint' => getenv( 'SAMPLES_FINGERPRINT' ),
	'time'        => time(),
	'date_keys'   => array(),
	'options'     => array(),
	'usermeta'    => array(),
);

$library['posts'] = $wpdb->get_results( "SELECT * FROM $wpdb->posts WHERE ID >= $first AND post_status <> 'auto-draft' ORDER BY ID", ARRAY_A );
foreach ( $library['posts'] as &$sample ) {
	unset( $sample['post_author'], $sample['post_password'] );
}
unset( $sample );

$library['postmeta']           = $wpdb->get_results( "SELECT post_id, meta_key, meta_value FROM $wpdb->postmeta WHERE post_id >= $first AND meta_key <> '_edit_lock' ORDER BY meta_id", ARRAY_A );
$library['terms']              = $wpdb->get_results( "SELECT * FROM $wpdb->terms WHERE term_id >= $first ORDER BY term_id", ARRAY_A );
$library['termmeta']           = $wpdb->get_results( "SELECT term_id, meta_key, meta_value FROM $wpdb->termmeta WHERE term_id >= $first ORDER BY meta_id", ARRAY_A );
$library['term_taxonomy']      = $wpdb->get_results( "SELECT * FROM $wpdb->term_taxonomy WHERE term_id >= $first ORDER BY term_taxonomy_id", ARRAY_A );
$library['term_relationships'] = $wpdb->get_results( "SELECT * FROM $wpdb->term_relationships WHERE object_id >= $first ORDER BY object_id, term_taxonomy_id", ARRAY_A );

foreach ( $library['postmeta'] as $meta ) {
	if ( 'type' === $meta['meta_key'] && in_array( $meta['meta_value'], array( 'date', 'datetime' ), true ) ) {
		$library['date_keys'][] = "field-{$meta['post_id']}";
	}
}
foreach ( array( 'cortext_data_version', 'cortext_top_level_checked', 'cortext_next_collection_color' ) as $name ) {
	if ( false !== get_option( $name ) ) {
		$library['options'][ $name ] = get_option( $name );
	}
}
foreach ( array( 'cortext_workspace_home', 'cortext_favorites' ) as $key ) {
	$library['usermeta'][ $key ] = get_user_meta( 1, $key, true );
}

$json = wp_json_encode( $library, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR );
file_put_contents( "$out/library.json", str_replace( home_url(), '{{home}}', $json ) );

$uploads = wp_upload_dir()['basedir'];
$files   = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $uploads, FilesystemIterator::SKIP_DOTS ) );
foreach ( $files as $file ) {
	$target = "$out/uploads" . substr( $file->getPathname(), strlen( $uploads ) );
	wp_mkdir_p( dirname( $target ) );
	copy( $file->getPathname(), $target );
}
