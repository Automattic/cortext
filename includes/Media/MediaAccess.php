<?php
/**
 * Who finds which Cortext files in the media library, in Cortext and in
 * wp-admin.
 *
 * A file uploaded from Cortext is listed to whoever uploaded it, to people who
 * can read the document it was uploaded to, and to people who can read a post
 * or document that uses it (see `MediaUses`). When its document is deleted,
 * the first and the last remain. Files uploaded anywhere else are always
 * listed, even when a document uses them.
 *
 * This is about finding files. A file's own address is served by the web
 * server, so it opens for whoever has it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Media;

defined( 'ABSPATH' ) || exit;

use Cortext\Migrations;
use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use Cortext\PostType\Template;
use WP_Error;
use WP_Post;
use WP_Query;
use WP_REST_Attachments_Controller;
use WP_REST_Request;

final class MediaAccess {

	/** Post types a file is uploaded to from Cortext. */
	private const PARENT_TYPES = array( Document::POST_TYPE, Template::POST_TYPE );

	public function register(): void {
		add_filter( 'posts_where', array( $this, 'leave_out_hidden_files' ), 10, 2 );
		add_filter( 'rest_request_before_callbacks', array( $this, 'refuse_rest_read' ), 10, 3 );
		add_filter( 'redirect_canonical', array( $this, 'stop_redirect' ) );
		add_filter( 'xmlrpc_prepare_media_item', array( $this, 'empty_xmlrpc_item' ), 10, 2 );
		// Before core's own handlers, which run at 1.
		add_action( 'wp_ajax_get-attachment', array( $this, 'refuse_ajax_read' ), 0 );
		add_action( 'wp_ajax_send-attachment-to-editor', array( $this, 'refuse_ajax_read' ), 0 );
		add_action( 'before_delete_post', array( $this, 'detach_files' ), 10, 2 );
	}

	/**
	 * Covers the media window, both views of wp-admin's library, REST lists
	 * and attachment pages, which all go through `WP_Query`. Queries that code
	 * runs without a user, as in WP-Cron, still get every file.
	 *
	 * @param string   $where SQL conditions of the query.
	 * @param WP_Query $query The query.
	 */
	public function leave_out_hidden_files( string $where, WP_Query $query ): string {
		global $wpdb;

		if ( ! $query->is_attachment && ! in_array( 'attachment', (array) $query->get( 'post_type' ), true ) ) {
			return $where;
		}
		$user_id = get_current_user_id();
		if ( ( 0 === $user_id && ! $query->is_main_query() ) || ! self::applies_to( $user_id ) ) {
			return $where;
		}
		return $where . " AND {$wpdb->posts}.ID NOT IN ( " . self::hidden_files_sql( $user_id ) . ' )';
	}

	/**
	 * Answers a REST read of a hidden file as if it didn't exist. People who
	 * can't edit posts have stricter rules in `CortextMedia`.
	 *
	 * @param mixed               $response Result so far; an error stops the request.
	 * @param array<string,mixed> $handler  Route handler.
	 * @param WP_REST_Request     $request  The REST request.
	 */
	public function refuse_rest_read( mixed $response, array $handler, WP_REST_Request $request ): mixed {
		$callback = $handler['callback'] ?? null;
		if (
			is_wp_error( $response )
			|| ! is_array( $callback )
			|| ! $callback[0] instanceof WP_REST_Attachments_Controller
			|| 'get_item' !== $callback[1]
			|| ! current_user_can( 'edit_posts' )
			|| ! self::is_hidden( (int) $request['id'] )
		) {
			return $response;
		}
		return new WP_Error( 'rest_post_invalid_id', __( 'Invalid post ID.', 'cortext' ), array( 'status' => 404 ) );
	}

	/**
	 * Stops the media window from loading a hidden file by its ID.
	 */
	public function refuse_ajax_read(): void {
		// phpcs:disable WordPress.Security.NonceVerification.Missing, WordPress.Security.NonceVerification.Recommended -- Only refuses; core's handler checks the nonce.
		$file_id = absint( $_REQUEST['id'] ?? $_REQUEST['attachment']['id'] ?? 0 );
		// phpcs:enable
		if ( self::is_hidden( $file_id ) ) {
			wp_send_json_error();
		}
	}

	/**
	 * Core sends requests by ID to the file's address, which has the name of
	 * the file and of its document.
	 *
	 * @param string|false $url Address to redirect to.
	 */
	public function stop_redirect( string|false $url ): string|false {
		$post_id = max( array_map( static fn( string $key ): int => (int) get_query_var( $key ), array( 'p', 'page_id', 'attachment_id' ) ) );
		return self::is_hidden( $post_id ) ? false : $url;
	}

	/**
	 * XML-RPC lists files with filters off, so they are emptied one by one.
	 *
	 * @param array<string,mixed> $item File data to return.
	 * @param WP_Post             $file The file.
	 * @return array<string,mixed>
	 */
	public function empty_xmlrpc_item( array $item, WP_Post $file ): array {
		return self::is_hidden( (int) $file->ID ) ? array() : $item;
	}

	/**
	 * Detaches the files of a document about to be deleted. Core would hand
	 * them to the page above, which more people may be able to read.
	 *
	 * @param int     $post_id Post about to be deleted.
	 * @param WP_Post $post    The post.
	 */
	public function detach_files( int $post_id, WP_Post $post ): void {
		global $wpdb;

		if ( ! in_array( $post->post_type, self::PARENT_TYPES, true ) ) {
			return;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$file_ids = array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = 'attachment' AND post_parent = %d", $post_id ) ) );
		foreach ( $file_ids as $file_id ) {
			// Tagged first: without a parent, the tag is what says it came from Cortext.
			( new CortextMedia() )->tag( $file_id );
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$wpdb->update( $wpdb->posts, array( 'post_parent' => 0 ), array( 'ID' => $file_id ) );
			clean_post_cache( $file_id );
		}
	}

	private static function is_hidden( int $file_id ): bool {
		return $file_id > 0 && array() !== self::hidden_files( array( $file_id ), get_current_user_id() );
	}

	/**
	 * Which of these files a user doesn't get.
	 *
	 * @param int[] $file_ids Attachment IDs.
	 * @param int   $user_id  User, or 0 for visitors.
	 * @return int[]
	 */
	public static function hidden_files( array $file_ids, int $user_id ): array {
		if ( array() === $file_ids || ! self::applies_to( $user_id ) ) {
			return array();
		}
		return self::ids( self::hidden_files_sql( $user_id ) . self::among( $file_ids ) );
	}

	/**
	 * Which of these IDs are files uploaded from Cortext.
	 *
	 * @param int[] $file_ids Post IDs.
	 * @return int[]
	 */
	public static function cortext_files( array $file_ids ): array {
		return array() === $file_ids ? array() : self::ids( self::cortext_files_sql() . self::among( $file_ids ) );
	}

	/**
	 * Whether files can be hidden from a user. Nothing is hidden until the
	 * uses in older content are recorded, or files in use would go missing.
	 *
	 * @param int $user_id User, or 0 for visitors.
	 */
	private static function applies_to( int $user_id ): bool {
		return ! ( user_can( $user_id, 'read_private_posts' ) && user_can( $user_id, 'edit_others_posts' ) )
			&& (int) get_option( Migrations::VERSION_OPTION ) >= Migrations::MEDIA_USES_VERSION;
	}

	/**
	 * Files uploaded from Cortext, as `file`, with their `parent`.
	 */
	private static function cortext_files_sql(): string {
		global $wpdb;

		$types = "'" . implode( "', '", self::PARENT_TYPES ) . "'";
		return "SELECT file.ID FROM {$wpdb->posts} AS file
			LEFT JOIN {$wpdb->posts} AS parent ON parent.ID = file.post_parent
			WHERE file.post_type = 'attachment'
			AND ( parent.post_type IN ( {$types} ) OR EXISTS (
				SELECT 1 FROM {$wpdb->term_relationships} AS relationship
				INNER JOIN {$wpdb->term_taxonomy} AS term ON term.term_taxonomy_id = relationship.term_taxonomy_id
				WHERE relationship.object_id = file.ID AND term.taxonomy = '" . CortextMedia::TAXONOMY . "'
			) )";
	}

	private static function hidden_files_sql( int $user_id ): string {
		global $wpdb;

		return self::cortext_files_sql()
			. ( $user_id > 0 ? " AND file.post_author <> {$user_id}" : '' )
			. ' AND ( parent.ID IS NULL OR NOT ' . self::readable_sql( 'parent', $user_id ) . ' )'
			. " AND file.ID NOT IN (
				SELECT CAST( media_use.meta_value AS UNSIGNED ) FROM {$wpdb->postmeta} AS media_use
				INNER JOIN {$wpdb->posts} AS used_in ON used_in.ID = media_use.post_id
				WHERE media_use.meta_key = '" . MediaUses::META_KEY . "' AND " . self::readable_sql( 'used_in', $user_id ) . '
			)';
	}

	/**
	 * Whether a user can read a post, as `read_post` says, except that what
	 * has a password only counts for its author.
	 *
	 * @param string $table   Alias of the posts table.
	 * @param int    $user_id User, or 0 for visitors.
	 */
	private static function readable_sql( string $table, int $user_id ): string {
		$public = "{$table}.post_status = 'publish' AND {$table}.post_password = ''";
		if ( ! user_can( $user_id, Document::CAPABILITY ) ) {
			$public .= PublishedOnPages::not_only_on_pages_sql( $table );
		}
		$readable = array( "( {$public} )" );
		if ( $user_id > 0 ) {
			$readable[] = "{$table}.post_author = {$user_id}";
		}
		if ( user_can( $user_id, 'read_private_posts' ) ) {
			$readable[] = "{$table}.post_status = 'private'";
		}
		if ( user_can( $user_id, 'edit_others_posts' ) ) {
			$readable[] = "{$table}.post_status <> 'private'";
		}
		return '( ' . implode( ' OR ', $readable ) . ' )';
	}

	/**
	 * Condition that limits either query above to some files.
	 *
	 * @param int[] $file_ids Attachment IDs.
	 */
	private static function among( array $file_ids ): string {
		return ' AND file.ID IN ( ' . implode( ', ', array_map( 'intval', $file_ids ) ) . ' )';
	}

	/**
	 * IDs a query built here finds.
	 *
	 * @param string $sql Query without user input: names, constants and integers.
	 * @return int[]
	 */
	private static function ids( string $sql ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared
		return array_map( 'intval', $wpdb->get_col( $sql ) );
	}
}
