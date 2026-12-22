<?php
/**
 * Installs WordPress in the integration tests' database. Runs in its own
 * process, before the one that runs the tests.
 *
 * @package Cortext
 */

declare( strict_types=1 );

define( 'WP_INSTALLING', true );
require __DIR__ . '/config.php';
require ABSPATH . 'wp-settings.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';

add_filter( 'pre_wp_mail', '__return_true' );
wp_install( 'Cortext tests', 'admin', 'admin@example.org', true, '', 'password' );
echo 'installed';
