<?php
/**
 * Which rows of a published collection visitors get.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use WP_Post;
use WP_Query;

/**
 * Publishing a collection shows its private rows too, but a row without a
 * title isn't ready: someone just added it, or is renaming it. Visitors don't
 * get it until it has one. A row published by itself has its own public page,
 * so it stays in the lists with or without a title.
 *
 * This only covers the title. Which statuses visitors get stays with each
 * query.
 */
final class PublicRows {

	/**
	 * Query var that keeps a WP_Query to the rows visitors get.
	 */
	public const QUERY_VAR = 'cortext_public_rows';

	public function register(): void {
		add_filter( 'posts_where', array( $this, 'filter_where' ), 10, 2 );
	}

	/**
	 * Whether a row has a title, or a public page of its own.
	 *
	 * @param WP_Post $row Row.
	 */
	public static function is_ready( WP_Post $row ): bool {
		return 'publish' === $row->post_status || '' !== trim( $row->post_title );
	}

	/**
	 * The same check in SQL.
	 *
	 * @param string $posts Posts table name or alias used by the query.
	 */
	public static function ready_where( string $posts ): string {
		return "( {$posts}.post_status = 'publish' OR TRIM( {$posts}.post_title ) <> '' )";
	}

	/**
	 * Adds the check to the queries that ask for it.
	 *
	 * @param string   $where WHERE clause.
	 * @param WP_Query $query Query being built.
	 */
	public function filter_where( string $where, WP_Query $query ): string {
		global $wpdb;

		return $query->get( self::QUERY_VAR ) ? "{$where} AND " . self::ready_where( $wpdb->posts ) : $where;
	}
}
