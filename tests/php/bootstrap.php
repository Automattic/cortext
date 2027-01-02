<?php
/**
 * PHPUnit bootstrap for Cortext.
 *
 * @package Cortext
 */

declare( strict_types=1 );

$cortext_root = dirname( __DIR__, 2 );

require_once $cortext_root . '/vendor/autoload.php';

// Constants normally defined by cortext.php (main plugin file).
define( 'CORTEXT_PATH', $cortext_root . '/' );
define( 'CORTEXT_URL', 'http://example.org/wp-content/plugins/cortext/' );
define( 'CORTEXT_VERSION', 'test' );

\WorDBless\Load::load();

// WorDBless compares a previous value given as an array with the serialized one
// it holds, so they never match. The database compares both serialized.
add_filter(
	'update_post_metadata',
	static fn( $check, $post_id, $key, $value, $previous ) => is_array( $previous )
		? update_post_meta( $post_id, $key, wp_slash( $value ), maybe_serialize( $previous ) )
		: $check,
	11,
	5
);
