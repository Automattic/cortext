<?php
/**
 * Runs when Cortext is deleted from the Plugins screen.
 *
 * Documents and everything people wrote stay, so installing Cortext again
 * brings them back. The copy of their text made for search goes, since Cortext
 * makes it again.
 *
 * @package Cortext
 */

declare( strict_types=1 );

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

if ( is_readable( __DIR__ . '/vendor/autoload.php' ) ) {
	require_once __DIR__ . '/vendor/autoload.php';
	\Cortext\Documents\SearchText::uninstall();
}
