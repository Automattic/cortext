<?php
/**
 * Plugin Name: Cortext e2e reader appearance
 * Description: Turns on the readers' appearance picker for published
 * documents whose slug starts with `e2e-reader-appearance`, so specs can
 * reach it without turning it on everywhere.
 *
 * @package Cortext
 */

declare( strict_types=1 );

defined( 'ABSPATH' ) || exit;

add_filter(
	'cortext_reader_appearance_controls',
	static fn ( bool $enabled, WP_Post $post ): bool => $enabled || str_starts_with( $post->post_name, 'e2e-reader-appearance' ),
	10,
	2
);
