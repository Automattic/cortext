<?php
/**
 * Plugin Name: Cortext desktop HEIC photos
 * Description: Lets the editor convert HEIC photos to JPEG before uploading them.
 *
 * @package Cortext
 */

// The desktop wp-config defines CORTEXT_DESKTOP. Anywhere else, leave WordPress
// alone.
if ( ! defined( 'CORTEXT_DESKTOP' ) || ! CORTEXT_DESKTOP ) {
	return;
}

// WordPress only turns this on for HTTPS and localhost. The app runs on
// 127.0.0.1, which browsers trust just the same.
add_filter( 'wp_client_side_media_processing_enabled', '__return_true' );
