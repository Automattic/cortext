<?php
/**
 * Adds the ready-made sample library to a new WordPress, in place of
 * `wp cortext seed`, which takes much longer. The Playground demos run this
 * after installing Cortext. See docs/playground.md.
 *
 * @package Cortext
 */

namespace Cortext\DemoSamples;

defined( 'ABSPATH' ) || exit;

/**
 * Identifies the samples of a copy of Cortext, by the files they come from.
 * `scripts/demo-samples.mjs` calculates the same value.
 */
function fingerprint( string $plugin_dir ): string {
	$files = array( 'includes/CLI/SeedDummyCollections.php' );
	$found = new \RecursiveIteratorIterator( new \RecursiveDirectoryIterator( "$plugin_dir/seed-assets", \FilesystemIterator::SKIP_DOTS ) );
	foreach ( $found as $file ) {
		if ( ! str_starts_with( $file->getFilename(), '.' ) ) {
			$files[] = substr( $file->getPathname(), strlen( $plugin_dir ) + 1 );
		}
	}
	sort( $files, SORT_STRING );

	$lines = array_map( static fn( $file ) => $file . ':' . hash_file( 'sha256', "$plugin_dir/$file" ), $files );
	return hash( 'sha256', implode( "\n", $lines ) );
}

/**
 * Whether the library suits this site. It doesn't when it was made from
 * samples this Cortext doesn't have yet, or when its IDs are taken.
 */
function can_import( array $library ): bool {
	global $wpdb;

	$is_newer = version_compare( CORTEXT_VERSION, $library['version'], '>' );
	if ( ! $is_newer && fingerprint( untrailingslashit( CORTEXT_PATH ) ) !== $library['fingerprint'] ) {
		return false;
	}

	$first_post = min( array_column( $library['posts'], 'ID' ) );
	$first_term = min( array_column( $library['terms'], 'term_id' ) );
	return (int) $wpdb->get_var( "SELECT MAX(ID) FROM $wpdb->posts" ) < $first_post
		&& (int) $wpdb->get_var( "SELECT MAX(term_id) FROM $wpdb->terms" ) < $first_term;
}

function insert_rows( string $table, array $rows ): void {
	global $wpdb;

	foreach ( array_chunk( $rows, 100 ) as $chunk ) {
		$columns = implode( ', ', array_keys( $chunk[0] ) );
		$one     = '(' . implode( ', ', array_fill( 0, count( $chunk[0] ), '%s' ) ) . ')';
		$values  = array_merge( ...array_map( 'array_values', $chunk ) );
		// phpcs:ignore WordPress.DB
		$done = $wpdb->query( $wpdb->prepare( "INSERT INTO $table ($columns) VALUES " . implode( ', ', array_fill( 0, count( $chunk ), $one ) ), $values ) );
		if ( false === $done ) {
			throw new \RuntimeException( "Could not add the samples to $table: $wpdb->last_error" );
		}
	}
}

/** Moves a `Y-m-d H:i:s` date by a number of seconds. */
function shift_date( string $date, int $seconds ): string {
	$time = strtotime( "$date UTC" );
	return $time > 0 ? gmdate( 'Y-m-d H:i:s', $time + $seconds ) : $date;
}

/** Moves the day of a date value, or of each end of a range, by whole weeks. */
function shift_value( string $value, int $weeks ): string {
	return preg_replace_callback(
		'~(^|/)(\d{4}-\d{2}-\d{2})~',
		static fn( $match ) => $match[1] . gmdate( 'Y-m-d', strtotime( "$match[2] UTC" ) + $weeks * WEEK_IN_SECONDS ),
		$value
	);
}

/** The Monday of a moment's week, so sample dates stay in the current week. */
function monday( int $time ): int {
	$day = intdiv( $time, DAY_IN_SECONDS );
	return $day - ( $day + 3 ) % 7;
}

function import( string $dir ): void {
	global $wpdb;

	$json    = file_get_contents( "$dir/library.json" );
	$library = json_decode( str_replace( '{{home}}', trim( wp_json_encode( home_url(), JSON_UNESCAPED_SLASHES ), '"' ), $json ), true, 512, JSON_THROW_ON_ERROR );

	if ( ! can_import( $library ) ) {
		( new \Cortext\CLI\SeedDummyCollections() )->seed_sample_content();
		return;
	}

	$user    = 1; // The administrator of a new WordPress, whom the samples mention.
	$seconds = time() - $library['time'];
	$weeks   = intdiv( monday( time() ) - monday( $library['time'] ), 7 );

	foreach ( $library['posts'] as &$post ) {
		$post['post_author'] = $user;
		foreach ( array( 'post_date', 'post_date_gmt', 'post_modified', 'post_modified_gmt' ) as $column ) {
			$post[ $column ] = shift_date( $post[ $column ], $seconds );
		}
	}
	unset( $post );
	foreach ( $library['postmeta'] as &$meta ) {
		if ( in_array( $meta['meta_key'], $library['date_keys'], true ) ) {
			$meta['meta_value'] = shift_value( $meta['meta_value'], $weeks );
		} elseif ( in_array( $meta['meta_key'], array( '_cortext_archive_meta_time', '_cortext_frozen_at' ), true ) ) {
			$meta['meta_value'] = (int) $meta['meta_value'] + $seconds;
		}
	}
	unset( $meta );

	$wpdb->query( 'START TRANSACTION' );
	try {
		foreach ( array( 'posts', 'postmeta', 'terms', 'termmeta', 'term_taxonomy', 'term_relationships' ) as $table ) {
			insert_rows( $wpdb->$table, $library[ $table ] );
		}
		$wpdb->query( 'COMMIT' );
	} catch ( \RuntimeException $error ) {
		$wpdb->query( 'ROLLBACK' );
		( new \Cortext\CLI\SeedDummyCollections() )->seed_sample_content();
		return;
	}

	copy_files( "$dir/uploads", wp_upload_dir()['basedir'] );

	// These say which Cortext wrote the samples, so a newer one updates them.
	foreach ( $library['options'] as $name => $value ) {
		update_option( $name, $value );
	}
	foreach ( $library['usermeta'] as $key => $value ) {
		update_user_meta( $user, $key, $value );
	}
	wp_cache_flush();
	flush_rewrite_rules();
}

function copy_files( string $from, string $to ): void {
	wp_mkdir_p( $to );
	foreach ( array_diff( scandir( $from ), array( '.', '..' ) ) as $name ) {
		if ( is_dir( "$from/$name" ) ) {
			copy_files( "$from/$name", "$to/$name" );
		} else {
			copy( "$from/$name", "$to/$name" );
		}
	}
}

import( __DIR__ );
