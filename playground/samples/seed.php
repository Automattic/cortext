<?php
/**
 * Adds the samples to a new WordPress, for `export.php`.
 *
 * @package Cortext
 */

defined( 'ABSPATH' ) || exit;

global $wpdb;

// Leave room below for whatever a new WordPress comes with.
$first = 100; // As in export.php.
$wpdb->insert( $wpdb->posts, array( 'ID' => $first - 1 ) );
$wpdb->delete( $wpdb->posts, array( 'ID' => $first - 1 ) );
$wpdb->insert( $wpdb->terms, array( 'term_id' => $first - 1 ) );
$wpdb->delete( $wpdb->terms, array( 'term_id' => $first - 1 ) );
$wpdb->insert( $wpdb->term_taxonomy, array( 'term_taxonomy_id' => $first - 1 ) );
$wpdb->delete( $wpdb->term_taxonomy, array( 'term_taxonomy_id' => $first - 1 ) );

( new \Cortext\CLI\SeedDummyCollections() )->seed_sample_content();
