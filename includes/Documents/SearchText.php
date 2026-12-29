<?php
/**
 * A copy of each document's text without its block markup, for search.
 *
 * Searching `post_content` also matches block names, attributes and classes
 * nobody sees. The copy holds what the document says, plus the addresses it
 * links to and the alternative text of its images. It lives in a table of its
 * own, so loading a post doesn't get heavier. Only
 * `Documents::list()` reads it, inside the same query that decides which
 * documents the user can open. Names in mentions and values in property
 * references stay as they were saved, which is what search always read.
 *
 * Saving a document writes its copy. Documents saved before the table existed,
 * or by a version of Cortext without it, get theirs in small batches on the
 * heartbeat, which nobody waits for and which also runs on desktop, where
 * there is no WP-Cron. Each copy records when its document was modified. When
 * a document has no copy, or was modified without updating it, search reads its
 * markup, so results are never out of date.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Lock;
use Cortext\PostType\Document;
use WP_HTML_Tag_Processor;
use WP_Post;

final class SearchText {

	/**
	 * Autoloaded, since every search and save reads it:
	 *   - `schema`  (int)    Version of the table, 0 without one.
	 *   - `checked` (string) Cortext version that last went through every
	 *                        document. Each version does it once, since a site
	 *                        can go back to one without this class and save
	 *                        documents there.
	 */
	public const STATE_OPTION = 'cortext_search_text';

	/** Last document handled while going through all of them. Gone at the end. */
	public const CURSOR_OPTION = 'cortext_search_text_cursor';

	public const LOCK_OPTION = 'cortext_search_text_lock';

	/** Raise it when the columns or the text taken from a document change. */
	private const SCHEMA_VERSION = 2;

	private const BATCH_SIZE = 50;

	/** Seconds a heartbeat may spend: desktop on Windows answers one request at a time. */
	private const TIME_BUDGET = 0.5;

	private const LOCK_TTL = 5 * MINUTE_IN_SECONDS;

	/** Bookmarks and social icons, with their attributes. */
	private const CARD_PATTERN = '#<!--\s+wp:(?:cortext/bookmark|social-link)\s+(\{.*?\})\s+/?-->#s';

	/** Bytes of text per INSERT, well under MySQL's smallest packet limit. */
	private const INSERT_BYTES = 500000;

	/**
	 * Tables this request already looked for and found.
	 *
	 * @var array<string,true>
	 */
	private static array $found = array();

	private int $batch_size;
	private float $time_budget;

	/**
	 * Takes the batch size and time budget as arguments so tests can stop
	 * halfway and WP-CLI can run to the end.
	 *
	 * @param int   $batch_size  Documents per batch.
	 * @param float $time_budget Seconds a run may take.
	 */
	public function __construct( int $batch_size = self::BATCH_SIZE, float $time_budget = self::TIME_BUDGET ) {
		$this->batch_size  = $batch_size;
		$this->time_budget = $time_budget;
	}

	public function register(): void {
		// First, so search is up to date for anything else that runs on save.
		add_action( 'save_post_' . Document::POST_TYPE, array( $this, 'sync' ), 1, 2 );
		add_action( 'deleted_post', array( $this, 'forget' ), 10, 2 );
		add_action( 'heartbeat_tick', array( $this, 'run' ), 10, 0 );
		add_filter( 'wpmu_drop_tables', array( $this, 'drop_with_site' ), 10, 2 );
	}

	/**
	 * What a document says, on one line, followed by its link addresses and
	 * alternative texts. Null when it can't be read, as with broken UTF-8.
	 *
	 * @param string $content Block markup.
	 */
	public static function from_content( string $content ): ?string {
		$text = self::visible_text( $content, array( 'title', 'description', 'url' ) );
		// At the end, since a link can sit in the middle of a word.
		return null === $text ? null : self::one_line( implode( ' ', array( $text, ...self::link_addresses( $content ), ...self::alternative_texts( $content ) ) ) );
	}

	/**
	 * The text people read in block markup, on one line. Null when it can't be
	 * read, as with broken UTF-8.
	 *
	 * @param string   $content    Block markup.
	 * @param string[] $card_parts What to take from bookmarks and social icons,
	 *                             which keep their text in the block's attributes.
	 */
	public static function visible_text( string $content, array $card_parts = array( 'title', 'description' ) ): ?string {
		$text = preg_replace_callback(
			self::CARD_PATTERN,
			static fn( array $matches ): string => '<p>' . esc_html( implode( ' ', self::card( $matches[1], $card_parts ) ) ) . '</p>',
			$content
		);
		$text = null === $text ? null : preg_replace( '#<!--.*?-->|<(script|style)\b.*?</\1>#is', '', $text );
		// Inline tags can split a word; every other one ends it.
		$text = null === $text ? null : preg_replace( '#</?(?!(?:a|abbr|b|bdo|code|em|i|kbd|mark|s|span|strong|sub|sup|u)\b)[a-z][^>]*>#i', ' ', $text );
		return null === $text ? null : self::one_line( html_entity_decode( wp_strip_all_tags( $text ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
	}

	/**
	 * Addresses of the links someone wrote, each one once.
	 *
	 * @param string $content    Block markup.
	 * @param bool   $with_cards Whether to add those of bookmarks and social
	 *                           icons.
	 * @return string[]
	 */
	public static function link_addresses( string $content, bool $with_cards = false ): array {
		// The link of a file block is the address of its file.
		$content = preg_replace( '#<!--\s+wp:file\s.*?<!--\s+/wp:file\s+-->#s', '', $content ) ?? $content;
		$found   = array();
		$tags    = new WP_HTML_Tag_Processor( $content );
		while ( $tags->next_tag( 'A' ) ) {
			$address = $tags->get_attribute( 'href' );
			if ( is_string( $address ) && null === $tags->get_attribute( 'data-crtxt-mention' ) && ! self::is_own_address( $address ) ) {
				$found[] = $address;
			}
		}
		if ( $with_cards && preg_match_all( self::CARD_PATTERN, $content, $matches ) ) {
			foreach ( $matches[1] as $attributes ) {
				$found = array_merge( $found, array_values( self::card( $attributes, array( 'url' ) ) ) );
			}
		}
		return array_values( array_unique( $found ) );
	}

	/**
	 * Alternative texts of images, each one once.
	 *
	 * @param string $content Block markup.
	 * @return string[]
	 */
	public static function alternative_texts( string $content ): array {
		$found = array();
		$tags  = new WP_HTML_Tag_Processor( $content );
		while ( $tags->next_tag() ) {
			if ( 'IMG' === $tags->get_tag() ) {
				$found[] = $tags->get_attribute( 'alt' );
			} elseif ( 'A' !== $tags->get_tag() && 'img' === $tags->get_attribute( 'role' ) ) {
				// A cover with a fixed or repeated background.
				$found[] = $tags->get_attribute( 'aria-label' );
			}
		}
		return array_values( array_unique( array_filter( $found, 'is_string' ) ) );
	}

	/**
	 * What a bookmark or social icon says, without addresses on this site.
	 *
	 * @param string   $attributes The block's attributes, as JSON.
	 * @param string[] $parts      Attributes to take.
	 * @return array<string,string>
	 */
	private static function card( string $attributes, array $parts ): array {
		$card = array_intersect_key( (array) json_decode( $attributes, true ), array_flip( $parts ) );
		$card = array_filter( $card, 'is_string' );
		if ( isset( $card['url'] ) && self::is_own_address( $card['url'] ) ) {
			unset( $card['url'] );
		}
		return $card;
	}

	private static function one_line( string $text ): ?string {
		$text = preg_replace( '/\s+/u', ' ', $text );
		return null === $text ? null : trim( $text );
	}

	/**
	 * Whether an address leads to this site: its documents, its uploads or a
	 * place in the same page. Searching for the site's domain or "wp-content"
	 * would find nearly every document. The port doesn't count, since the
	 * desktop app can change it.
	 *
	 * @param string $address Address as saved.
	 */
	private static function is_own_address( string $address ): bool {
		$host = wp_parse_url( $address, PHP_URL_HOST );
		if ( ! is_string( $host ) ) {
			return 1 === preg_match( '~^\s*(?:[/?\#]|$)~', $address );
		}
		foreach ( array( home_url(), site_url(), wp_get_upload_dir()['baseurl'] ) as $own ) {
			if ( 0 === strcasecmp( $host, (string) wp_parse_url( $own, PHP_URL_HOST ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The JOIN a search needs before it uses `matches()`.
	 */
	public function join(): string {
		global $wpdb;

		if ( ! self::has_table() ) {
			return '';
		}
		$table = self::table_name();
		return " LEFT JOIN {$table} AS cortext_text ON cortext_text.document_id = {$wpdb->posts}.ID AND cortext_text.modified_gmt = {$wpdb->posts}.post_modified_gmt";
	}

	/**
	 * SQL for documents whose text matches `$like`.
	 *
	 * @param string $like Escaped LIKE pattern.
	 */
	public function matches( string $like ): string {
		global $wpdb;

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$in_markup = $wpdb->prepare( "{$wpdb->posts}.post_content LIKE %s", $like );
		// phpcs:enable
		if ( ! self::has_table() ) {
			return $in_markup;
		}

		$in_text = $wpdb->prepare( 'cortext_text.content LIKE %s', $like );
		return "({$in_text} OR (cortext_text.document_id IS NULL AND {$in_markup}))";
	}

	/**
	 * Copies the text of a document that was just saved.
	 *
	 * @param int     $document_id Document id.
	 * @param WP_Post $document    Document as saved.
	 */
	public function sync( int $document_id, WP_Post $document ): void {
		if ( ! self::has_table() ) {
			return;
		}

		$text = self::from_content( $document->post_content );
		if ( null === $text || ! self::write( 'REPLACE', array( array( $document_id, $document->post_modified_gmt, $text ) ) ) ) {
			// Search reads the markup of a document without a copy.
			self::delete( array( $document_id ) );
		}
		// A search cached between the save and this write missed the new text.
		wp_cache_set_posts_last_changed();
	}

	/**
	 * Removes the copy of a deleted document.
	 *
	 * @param int     $post_id Deleted post id.
	 * @param WP_Post $post    Deleted post.
	 */
	public function forget( int $post_id, WP_Post $post ): void {
		if ( Document::POST_TYPE === $post->post_type && self::has_table() ) {
			self::delete( array( $post_id ) );
		}
	}

	/**
	 * Copies documents until none is left or the time is up. The next run
	 * carries on from there.
	 */
	public function run(): void {
		if ( CORTEXT_VERSION === self::state()['checked'] || ! Lock::take( self::LOCK_OPTION, self::LOCK_TTL ) ) {
			return;
		}

		try {
			if ( ! self::has_table() && ! self::create_table() ) {
				// Search keeps reading the markup. The next Cortext version
				// tries again.
				self::update_state( array( 'checked' => CORTEXT_VERSION ) );
				return;
			}
			$this->copy_documents( microtime( true ) + $this->time_budget );
			wp_cache_set_posts_last_changed();
		} finally {
			Lock::release( self::LOCK_OPTION );
		}
	}

	/**
	 * Starts over: search reads the markup until every document is copied again.
	 */
	public static function reset(): void {
		global $wpdb;

		if ( self::has_table() ) {
			$table = self::table_name();
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
			$wpdb->query( "DELETE FROM {$table}" );
		}
		delete_option( self::CURSOR_OPTION );
		self::update_state( array( 'checked' => '' ) );
	}

	/**
	 * Removes everything this class stores, on every site of a network.
	 */
	public static function uninstall(): void {
		global $wpdb;

		$site_ids = is_multisite()
			? get_sites(
				array(
					'fields' => 'ids',
					'number' => 0,
				)
			)
			: array( get_current_blog_id() );

		foreach ( $site_ids as $site_id ) {
			if ( is_multisite() ) {
				switch_to_blog( (int) $site_id );
			}
			$table = self::table_name();
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
			$wpdb->query( "DROP TABLE IF EXISTS {$table}" );
			unset( self::$found[ $table ] );
			foreach ( array( self::STATE_OPTION, self::CURSOR_OPTION, self::LOCK_OPTION ) as $option ) {
				delete_option( $option );
			}
			if ( is_multisite() ) {
				restore_current_blog();
			}
		}
	}

	/**
	 * Drops the table along with its site when a network deletes one.
	 *
	 * @param string[] $tables  Tables to drop.
	 * @param int      $site_id Site being deleted.
	 * @return string[]
	 */
	public function drop_with_site( array $tables, int $site_id ): array {
		global $wpdb;
		$tables[] = $wpdb->get_blog_prefix( $site_id ) . 'cortext_search_text';
		return $tables;
	}

	public static function table_name(): string {
		global $wpdb;
		return $wpdb->prefix . 'cortext_search_text';
	}

	/**
	 * How many documents have a current copy, for WP-CLI.
	 *
	 * @return array{documents:int,copied:int,finished:bool}
	 */
	public static function status(): array {
		global $wpdb;

		$table = self::table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
		$documents = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type = %s", Document::POST_TYPE ) );
		$copied    = self::has_table()
			? (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table} AS copies INNER JOIN {$wpdb->posts} AS posts ON posts.ID = copies.document_id AND posts.post_modified_gmt = copies.modified_gmt" )
			: 0;
		// phpcs:enable
		return array(
			'documents' => $documents,
			'copied'    => $copied,
			'finished'  => self::has_table() && CORTEXT_VERSION === self::state()['checked'],
		);
	}

	/**
	 * Whether the table is there. A site restored from a backup can keep the
	 * option and lose the table, and then every search would fail, so the
	 * first search or save of a request looks for it.
	 */
	public static function has_table(): bool {
		if ( self::SCHEMA_VERSION !== self::state()['schema'] ) {
			return false;
		}
		$table = self::table_name();
		if ( ! isset( self::$found[ $table ] ) ) {
			if ( ! self::table_exists() ) {
				// The heartbeat makes it again.
				delete_option( self::STATE_OPTION );
				return false;
			}
			self::$found[ $table ] = true;
		}
		return true;
	}

	private static function table_exists(): bool {
		global $wpdb;

		$table = self::table_name();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		return $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );
	}

	private function copy_documents( float $deadline ): void {
		$cursor = (int) get_option( self::CURSOR_OPTION, 0 );

		do {
			$ids = $this->next_documents( $cursor );
			if ( array() === $ids ) {
				self::delete_orphans();
				delete_option( self::CURSOR_OPTION );
				self::update_state( array( 'checked' => CORTEXT_VERSION ) );
				return;
			}
			$cursor = end( $ids );
			// Saved before the work: if a document kills the request, the next
			// run goes on after this batch instead of dying on it again.
			update_option( self::CURSOR_OPTION, $cursor, false );
			self::copy( $ids );
		} while ( microtime( true ) < $deadline );
	}

	/**
	 * The next documents without a current copy, by id.
	 *
	 * @param int $after Last document id already handled.
	 * @return int[]
	 */
	private function next_documents( int $after ): array {
		global $wpdb;

		$table = self::table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT posts.ID FROM {$wpdb->posts} AS posts
				LEFT JOIN {$table} AS copies ON copies.document_id = posts.ID AND copies.modified_gmt = posts.post_modified_gmt
				WHERE posts.ID > %d AND posts.post_type = %s AND copies.document_id IS NULL
				ORDER BY posts.ID LIMIT %d",
				$after,
				Document::POST_TYPE,
				$this->batch_size
			)
		);
		// phpcs:enable
		return array_map( 'intval', $ids );
	}

	/**
	 * Copies documents that have no current copy. One saved meanwhile keeps
	 * the copy its save wrote. One that can't be read or written stays without
	 * a copy.
	 *
	 * @param int[] $ids Document ids.
	 */
	private static function copy( array $ids ): void {
		global $wpdb;

		$table        = self::table_name();
		$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders, WordPress.DB.DirectDatabaseQuery
		$old = $wpdb->get_results( $wpdb->prepare( "SELECT document_id, modified_gmt FROM {$table} WHERE document_id IN ({$placeholders})", $ids ) );
		// Read after the old copies, so a save in between can only leave a
		// copy newer than the ones deleted below.
		$documents = $wpdb->get_results( $wpdb->prepare( "SELECT ID, post_content, post_modified_gmt FROM {$wpdb->posts} WHERE ID IN ({$placeholders})", $ids ) );
		foreach ( $old as $copy ) {
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE document_id = %d AND modified_gmt = %s", $copy->document_id, $copy->modified_gmt ) );
		}
		// phpcs:enable

		$rows  = array();
		$bytes = 0;
		foreach ( $documents as $document ) {
			$text = self::from_content( $document->post_content );
			if ( null === $text ) {
				continue;
			}
			if ( array() !== $rows && $bytes + strlen( $text ) > self::INSERT_BYTES ) {
				self::write( 'INSERT IGNORE', $rows );
				$rows  = array();
				$bytes = 0;
			}
			$rows[] = array( (int) $document->ID, $document->post_modified_gmt, $text );
			$bytes += strlen( $text );
		}
		if ( array() !== $rows ) {
			self::write( 'INSERT IGNORE', $rows );
		}
	}

	/**
	 * Writes copies in one query.
	 *
	 * @param string                                $verb `REPLACE` or `INSERT IGNORE`.
	 * @param array<array{0:int,1:string,2:string}> $rows Document id, modified date and text.
	 */
	private static function write( string $verb, array $rows ): bool {
		global $wpdb;

		$table  = self::table_name();
		$values = implode(
			', ',
			array_map(
				static fn( array $row ): string => $wpdb->prepare( '(%d, %s, %s)', $row[0], $row[1], $row[2] ),
				$rows
			)
		);
		// phpcs:ignore WordPress.DB.PreparedSQL, WordPress.DB.DirectDatabaseQuery, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Each row is prepared above.
		return false !== $wpdb->query( "{$verb} INTO {$table} (document_id, modified_gmt, content) VALUES {$values}" );
	}

	/**
	 * Removes copies whose document was deleted without this class running.
	 */
	private static function delete_orphans(): void {
		global $wpdb;

		$table = self::table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
		$ids = $wpdb->get_col( "SELECT copies.document_id FROM {$table} AS copies LEFT JOIN {$wpdb->posts} AS posts ON posts.ID = copies.document_id WHERE posts.ID IS NULL" );
		// phpcs:enable
		foreach ( array_chunk( array_map( 'intval', $ids ), 500 ) as $chunk ) {
			self::delete( $chunk );
		}
	}

	/**
	 * Deletes the copies of these documents.
	 *
	 * @param int[] $ids Document ids.
	 */
	private static function delete( array $ids ): void {
		global $wpdb;

		$table        = self::table_name();
		$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders, WordPress.DB.DirectDatabaseQuery
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE document_id IN ({$placeholders})", $ids ) );
	}

	private static function create_table(): bool {
		global $wpdb;

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$table           = self::table_name();
		$charset_collate = $wpdb->get_charset_collate();
		// Also drops the copies of an earlier schema, and the place where an
		// unfinished run left them.
		delete_option( self::CURSOR_OPTION );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
		$wpdb->query( "DROP TABLE IF EXISTS {$table}" );
		dbDelta(
			"CREATE TABLE {$table} (
			document_id bigint(20) unsigned NOT NULL,
			modified_gmt datetime NOT NULL,
			content longtext NOT NULL,
			PRIMARY KEY  (document_id)
		) {$charset_collate};"
		);

		if ( ! self::table_exists() ) {
			return false;
		}
		self::update_state( array( 'schema' => self::SCHEMA_VERSION ) );
		return true;
	}

	/**
	 * The stored state over its defaults. The state of an earlier schema
	 * doesn't count, so its documents are copied again.
	 *
	 * @return array{schema:int,checked:string}
	 */
	private static function state(): array {
		$defaults = array(
			'schema'  => 0,
			'checked' => '',
		);
		$state    = array_merge( $defaults, (array) get_option( self::STATE_OPTION, array() ) );
		return in_array( $state['schema'], array( 0, self::SCHEMA_VERSION ), true ) ? $state : $defaults;
	}

	private static function update_state( array $changes ): void {
		update_option( self::STATE_OPTION, array_merge( self::state(), $changes ), true );
	}
}
