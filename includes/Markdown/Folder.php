<?php
/**
 * Keeps the workspace's documents as Markdown files in a folder.
 *
 * Behind the "Keep documents in a folder" experiment, and only on the
 * desktop app, where the folder is on the person's own disk. Once a folder
 * is chosen, every change made in Cortext is written to its file when the
 * request ends, and changes made to the files are read back by
 * `FolderSync`, which the desktop app calls when it sees them.
 *
 * The folder belongs to whoever chose it: it holds the documents they can
 * read, and changes made in it are applied as them (see `FolderSync`).
 *
 * Reads and writes the files themselves: paths are relative to the folder,
 * and writes go through a temporary file so a crash never leaves half a
 * file.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\UniqueIdField;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Runtime\Experiments;
use Cortext\Runtime\Features;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;

final class Folder {

	/** Experiment that turns folders on. */
	public const EXPERIMENT = 'markdown-folder';

	/** Option holding the folder's absolute path. */
	public const OPTION = 'cortext_markdown_folder';

	/**
	 * Option holding who chose the folder. The folder is theirs: it holds
	 * the documents they can read, and changes in it are theirs.
	 */
	public const OWNER_OPTION = 'cortext_markdown_folder_user';

	/**
	 * On a document: its file is still to be written. The mark goes in with
	 * the change and stays until the file is written, so nothing is lost
	 * when a request is cut short or the folder isn't there. `failed` when
	 * the file was out of reach: the next sync tries again.
	 */
	public const PENDING = '_cortext_file_pending';

	/**
	 * Seconds a request spends on files before leaving the rest for the
	 * next one. The desktop app's server answers one request at a time, so
	 * whoever is using Cortext waits for this.
	 */
	public const SLICE = 0.5;

	/**
	 * Hidden file that tells the chosen folder from another one in its
	 * place, like the empty mount point an unmounted disk leaves behind.
	 */
	public const ID_FILE = '.cortext';

	/** Option holding the ID in that file. */
	public const ID_OPTION = 'cortext_markdown_folder_id';

	/** Where trashed documents' files go, inside the folder. */
	public const TRASH = '.trash';

	/**
	 * Name of the file with the order of what's in a folder, and of the
	 * folder with a collection's templates, or the ones for pages. This is
	 * the only place that has them, the desktop app included, so showing
	 * them takes no more than other names.
	 */
	public const ORDER     = '.order';
	public const TEMPLATES = '.templates';

	/**
	 * On a page or collection (or on post 0, for the folder's root): its
	 * `ORDER` file or its `TEMPLATES` are still to be looked at. With
	 * `failed` before when they were out of reach.
	 */
	public const OWN_PENDING = '_cortext_file_own_pending';

	/**
	 * Option with the version of what files hold. Folders from before
	 * `FORMAT` get what they lack.
	 */
	private const FORMAT_OPTION = 'cortext_markdown_folder_format';
	private const FORMAT        = 5;

	/** Option with the UUIDs of the collections that shared their title when files were last looked at. */
	private const REPEATED_OPTION = 'cortext_markdown_folder_repeated';

	/** Meta changes that say nothing about a document's file. */
	private const QUIET_META = '/^(?:_cortext_file|_edit_|_wp_|_cortext_archive_meta_|_crdt|cortext_uuid$)/';

	/**
	 * Documents marked during this request, written when it ends.
	 *
	 * @var array<int,true>
	 */
	private static array $queue = array();

	/**
	 * Orders and templates marked during this request and not looked at yet.
	 *
	 * @var array<string,true>
	 */
	private static array $own = array();

	/**
	 * Whether the folder's owner could open the documents being updated,
	 * before the update.
	 *
	 * @var array<int,bool>
	 */
	private static array $could_read = array();

	/**
	 * While true, changes don't queue writes: the folder is the source.
	 *
	 * @var bool
	 */
	private static bool $paused = false;

	/**
	 * While true, the changes being made come from files.
	 *
	 * @var bool
	 */
	private static bool $reading = false;

	/**
	 * Whether this request has the folder's lock.
	 *
	 * @var bool
	 */
	private static bool $locked = false;

	/**
	 * Whether changes are being made that go in whole or not at all.
	 *
	 * @var bool
	 */
	private static bool $whole = false;

	public function register(): void {
		add_filter( 'cortext_experiments', array( self::class, 'add_experiment' ) );
		// The experiment's label is translated, so it's read once `init` runs.
		add_action( 'init', array( $this, 'watch' ) );
	}

	/**
	 * Marks files to write for every change, when a folder is chosen. With
	 * the experiment off they're only marked, so turning it back on doesn't
	 * miss what changed in between.
	 */
	public function watch(): void {
		if ( ! self::available() ) {
			return;
		}
		// Without a folder too: one can be chosen while a page is open.
		KeptFiles::register();
		if ( '' === self::root() ) {
			return;
		}

		add_action( 'save_post_' . Document::POST_TYPE, array( self::class, 'queue' ) );
		add_action( 'save_post_' . Document::POST_TYPE, array( self::class, 'queue_access' ) );
		// Before the change where there's a way to: a request cut short right
		// after it would leave no mark.
		add_action( 'pre_post_update', array( self::class, 'queue_update' ), 10, 2 );
		add_action( 'add_post_meta', static fn( $id, $key ) => self::queue_meta( null, $id, $key ), 10, 2 );
		add_action( 'update_post_meta', array( self::class, 'queue_meta' ), 10, 3 );
		add_action( 'delete_post_meta', array( self::class, 'queue_meta' ), 10, 3 );
		add_action( 'set_object_terms', array( self::class, 'queue' ) );
		add_action( 'cortext_relation_rows_changed', array( self::class, 'queue_many' ) );
		add_action( 'trashed_post', array( self::class, 'queue_linked' ) );
		add_action( 'untrashed_post', array( self::class, 'queue_linked' ) );
		add_action( 'save_post_' . Field::POST_TYPE, array( self::class, 'queue_field' ) );
		add_action( 'before_delete_post', array( self::class, 'forget' ) );
		// First, while its collections still list it.
		add_action( 'before_delete_post', array( self::class, 'forget_field' ), 1 );
		add_action( 'post_updated', array( self::class, 'queue_place' ), 10, 3 );
		add_action( 'set_object_terms', array( self::class, 'queue_membership' ), 30, 6 );
		add_action( 'cortext_rows_reordered', static fn( $id ) => self::mark_own( (int) $id, self::ORDER ) );
		add_action( 'save_post_' . Template::POST_TYPE, array( self::class, 'queue_template' ) );
		add_action( 'trashed_post', array( self::class, 'queue_template' ) );
		add_action( 'before_delete_post', array( self::class, 'forget_template' ) );
		add_action( 'cortext_templates_reordered', static fn( $ids ) => array_map( array( self::class, 'queue_template' ), (array) $ids ) );
		add_action( 'delete_attachment', array( FolderFiles::class, 'forget' ) );
		add_action( 'delete_user', array( Logins::class, 'forget' ) );
		add_filter( 'pre_delete_attachment', array( FolderFiles::class, 'keep_used' ), 10, 2 );
		add_filter( 'wp_insert_post_data', array( FolderFiles::class, 'keep_current' ) );
		add_action( 'shutdown', array( self::class, 'finish_request' ) );
	}

	/**
	 * Adds the experiment, on the desktop app only.
	 *
	 * @param array $experiments Registered experiments.
	 */
	public static function add_experiment( $experiments ): array {
		$experiments = is_array( $experiments ) ? $experiments : array();
		if ( ! self::available() ) {
			return $experiments;
		}
		$experiments[] = array(
			'id'          => self::EXPERIMENT,
			'label'       => __( 'Keep documents in a folder', 'cortext' ),
			'description' => __( 'Every document is also a Markdown file you can open, edit or back up anywhere. Changes go both ways.', 'cortext' ),
			'group'       => __( 'Documents', 'cortext' ),
		);
		return $experiments;
	}

	/**
	 * Whether folders can be used here: on the desktop app, where the
	 * folder is on the person's disk, or on a site that defines
	 * `CORTEXT_MARKDOWN_FOLDER` to try it.
	 */
	public static function available(): bool {
		return ( new Features() )->is_desktop() || ( defined( 'CORTEXT_MARKDOWN_FOLDER' ) && CORTEXT_MARKDOWN_FOLDER );
	}

	/** Whether a folder is chosen and the experiment is on. */
	public static function enabled(): bool {
		return self::available() && '' !== self::root() && ( new Experiments() )->is_enabled( self::EXPERIMENT );
	}

	/**
	 * Chooses the folder for a person, and leaves the file in it that
	 * recognizes it from then on.
	 *
	 * @param string $path    Absolute path of a folder that exists.
	 * @param int    $user_id Who the folder belongs to.
	 * @return bool Whether Cortext can write in it.
	 */
	public static function choose( string $path, int $user_id ): bool {
		$path = untrailingslashit( $path );
		$id   = self::id_in( $path );
		if ( '' === $id ) {
			$id = wp_generate_uuid4();
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Local file in the person's folder.
			if ( false === file_put_contents( $path . '/' . self::ID_FILE, $id . "\n# Cortext recognizes this folder by this file. Keep it.\n" ) ) {
				return false;
			}
		}
		update_option( self::OPTION, $path, false );
		update_option( self::OWNER_OPTION, $user_id, false );
		update_option( self::ID_OPTION, $id, false );
		return true;
	}

	/** Stops keeping documents in the folder. Its files stay. */
	public static function stop(): void {
		foreach ( array( self::OPTION, self::OWNER_OPTION, self::ID_OPTION, self::FORMAT_OPTION, self::REPEATED_OPTION ) as $option ) {
			delete_option( $option );
		}
		FolderWork::forget();
		FolderPeople::bring_back();
		self::forget_marks();
	}

	/**
	 * Whether the chosen folder is there. Another folder in its place, even
	 * an empty one, isn't it: its files aren't deleted, only out of reach.
	 */
	public static function is_there(): bool {
		$id = (string) get_option( self::ID_OPTION, '' );
		return '' !== self::root() && '' !== $id && self::id_in( self::root() ) === $id;
	}

	/**
	 * The ID in a folder's `ID_FILE`, or empty.
	 *
	 * @param string $path Absolute path.
	 */
	private static function id_in( string $path ): string {
		$file = $path . '/' . self::ID_FILE;
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file in the person's folder.
		return is_readable( $file ) ? trim( (string) strtok( (string) file_get_contents( $file ), "\n" ) ) : '';
	}

	/**
	 * Whether files can be read and written now: a folder is on, it's there
	 * and its owner can use Cortext.
	 */
	public static function is_ready(): bool {
		$owner = self::owner();
		return self::enabled() && self::is_there() && ( $owner <= 0 || user_can( $owner, Document::CAPABILITY ) );
	}

	/**
	 * Whether the folder's owner can open a document in Cortext. The folder
	 * holds nothing else, and files change nothing else.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function can_read( int $document_id ): bool {
		$owner = self::owner();
		return $owner <= 0 || ( user_can( $owner, Document::CAPABILITY ) && user_can( $owner, 'read_post', $document_id ) );
	}

	/**
	 * Runs a callback while no other request reads or writes the folder.
	 * The lock goes with the process, so one that's cut short leaves none.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	public static function locked( callable $callback ) {
		if ( self::$locked ) {
			return $callback();
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- A lock needs the handle.
		$lock = fopen( get_temp_dir() . 'cortext-folder-' . md5( self::root() ) . '.lock', 'c' );
		if ( false !== $lock ) {
			flock( $lock, LOCK_EX );
		}
		self::$locked = true;
		FolderFiles::look_again();
		try {
			return $callback();
		} finally {
			self::$locked = false;
			if ( false !== $lock ) {
				// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- Lets the lock go.
				fclose( $lock );
			}
		}
	}

	/**
	 * Runs a callback whose changes to the database go in whole, or not at
	 * all when it's cut short.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	public static function whole( callable $callback ) {
		if ( self::$whole ) {
			return $callback();
		}
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No other way.
		$wpdb->query( 'START TRANSACTION' );
		self::$whole = true;
		try {
			$result = $callback();
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No other way.
			$wpdb->query( 'COMMIT' );
			self::$whole = false;
			return $result;
		} finally {
			self::undo();
		}
	}

	/**
	 * Undoes changes cut short halfway, along with what memory holds of
	 * them: a document that never was mustn't get a file.
	 */
	private static function undo(): void {
		if ( ! self::$whole ) {
			return;
		}
		global $wpdb;
		self::$whole = false;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No other way.
		$wpdb->query( 'ROLLBACK' );
		wp_cache_flush_runtime();
		self::$queue = array();
		self::$own   = array();
	}

	/**
	 * Documents whose files are still to be written.
	 *
	 * @return int[]
	 */
	public static function pending(): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", self::PENDING ) ) );
	}

	/** How many files can be written now, without the failed ones. */
	public static function waiting(): int {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT( DISTINCT post_id ) FROM {$wpdb->postmeta} WHERE meta_key IN ( %s, %s ) AND meta_value NOT LIKE %s", self::PENDING, self::OWN_PENDING, 'failed%' ) );
	}

	/** Whether an order or some templates are still to be looked at. */
	public static function has_own_marks(): bool {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		return null !== $wpdb->get_var( $wpdb->prepare( "SELECT 1 FROM {$wpdb->postmeta} WHERE meta_key = %s LIMIT 1", self::OWN_PENDING ) );
	}

	/** Forgets which files were still to be written. */
	public static function forget_marks(): void {
		global $wpdb;
		// The root's marks have no post, which WordPress wouldn't find.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Marks aren't read through the meta cache.
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE meta_key IN ( %s, %s )", self::PENDING, self::OWN_PENDING ) );
		self::$own = array();
	}

	/**
	 * Marks an order file or some templates to be looked at: Cortext or the
	 * folder may have changed.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `ORDER` or `TEMPLATES`.
	 */
	public static function mark_own( int $owner, string $what ): void {
		global $wpdb;
		if ( self::$paused || isset( self::$own[ $owner . $what ] ) ) {
			return;
		}
		self::$own[ $owner . $what ] = true;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- WordPress adds no meta to post 0.
		$wpdb->query( $wpdb->prepare( "INSERT INTO {$wpdb->postmeta} ( post_id, meta_key, meta_value ) VALUES ( %d, %s, %s )", $owner, self::OWN_PENDING, $what ) );
	}

	/** Marks every order file and every template. */
	public static function mark_all_own(): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every page with others inside.
		$owners = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_parent FROM {$wpdb->posts} WHERE post_type = %s", Document::POST_TYPE ) );
		foreach ( array_unique( array( 0, ...array_map( 'intval', $owners ), ...self::collections() ) ) as $owner ) {
			self::mark_own( $owner, self::ORDER );
		}
		self::mark_templates();
	}

	/** Marks every template: where what they link to is may have changed. */
	public static function mark_templates(): void {
		if ( self::$paused || isset( self::$own['all'] ) ) {
			return;
		}
		self::$own['all'] = true;
		foreach ( FolderTemplates::owners() as $owner ) {
			self::mark_own( $owner, self::TEMPLATES );
		}
	}

	/**
	 * Every collection.
	 *
	 * @return int[]
	 */
	private static function collections(): array {
		$slugs = get_terms(
			array(
				'taxonomy'   => TraitTaxonomy::TAXONOMY,
				'hide_empty' => false,
				'fields'     => 'slugs',
			)
		);
		return array_values( array_filter( array_map( array( TraitTaxonomy::class, 'trait_id_from_slug' ), is_array( $slugs ) ? $slugs : array() ) ) );
	}

	/**
	 * Marks the order of the lists a document is in, where it has to be
	 * written for its place not to be lost: in a collection, when it isn't
	 * the newest.
	 *
	 * @param int $id Document ID.
	 */
	public static function mark_lists( int $id ): void {
		if ( DocumentPlacement::is_in_tree( $id ) ) {
			self::mark_own( (int) wp_get_post_parent_id( $id ), self::ORDER );
		}
		foreach ( ( new \Cortext\Documents() )->membership_ids( $id ) as $collection_id ) {
			if ( ! self::is_newest_in( $id, $collection_id ) ) {
				self::mark_own( $collection_id, self::ORDER );
			}
		}
	}

	/**
	 * Whether a row was created after every other one of a collection.
	 *
	 * @param int $id            Document ID.
	 * @param int $collection_id Collection ID.
	 */
	private static function is_newest_in( int $id, int $collection_id ): bool {
		global $wpdb;
		$created = (string) get_post_field( 'post_date_gmt', $id );
		if ( str_starts_with( $created, '0000' ) ) {
			return false;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One row is enough to tell.
		return null === $wpdb->get_var( $wpdb->prepare( "SELECT 1 FROM {$wpdb->term_relationships} r INNER JOIN {$wpdb->posts} p ON p.ID = r.object_id WHERE r.term_taxonomy_id = %d AND p.ID <> %d AND ( p.post_date_gmt >= %s OR p.post_date_gmt = '0000-00-00 00:00:00' ) LIMIT 1", TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id ), $id, $created ) );
	}

	/**
	 * Marks the order of the lists a document leaves, joins or moves in.
	 *
	 * @param int      $post_id Post ID.
	 * @param \WP_Post $after   Post now.
	 * @param \WP_Post $before  Post before.
	 */
	public static function queue_place( $post_id, $after, $before ): void {
		if ( self::$paused || Document::POST_TYPE !== $after->post_type ) {
			return;
		}
		if ( $after->post_parent !== $before->post_parent ) {
			self::mark_own( (int) $before->post_parent, self::ORDER );
		}
		if ( $after->post_parent !== $before->post_parent || $after->menu_order !== $before->menu_order || $after->post_date_gmt !== $before->post_date_gmt || ( 'trash' === $after->post_status ) !== ( 'trash' === $before->post_status ) ) {
			self::mark_lists( (int) $post_id );
		}
	}

	/**
	 * Marks the order of the collections a document joins or leaves.
	 *
	 * @param int    $post_id  Post ID.
	 * @param mixed  $terms    Terms.
	 * @param int[]  $now      Term taxonomy IDs.
	 * @param string $taxonomy Taxonomy.
	 * @param bool   $append   Whether they were added to the others.
	 * @param int[]  $before   Term taxonomy IDs it had.
	 */
	public static function queue_membership( $post_id, $terms, $now, $taxonomy, $append, $before ): void {
		unset( $terms );
		if ( self::$paused || TraitTaxonomy::TAXONOMY !== $taxonomy || '' === ( new FolderPaths() )->stored( (int) $post_id ) ) {
			// One with no file yet is looked at when it gets it.
			return;
		}
		$gone = $append ? array() : array_diff( $before, $now );
		foreach ( array_merge( array_diff( $now, $before ), $gone ) as $tt_id ) {
			$term          = get_term_by( 'term_taxonomy_id', (int) $tt_id, TraitTaxonomy::TAXONOMY );
			$collection_id = $term instanceof \WP_Term ? (int) TraitTaxonomy::trait_id_for_term( (int) $term->term_id ) : 0;
			if ( $collection_id > 0 && ( in_array( $tt_id, $gone, true ) || ! self::is_newest_in( (int) $post_id, $collection_id ) ) ) {
				self::mark_own( $collection_id, self::ORDER );
			}
		}
	}

	/**
	 * Marks the templates a template is with.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function queue_template( $post_id ): void {
		if ( ! self::$paused && Template::POST_TYPE === get_post_type( (int) $post_id ) ) {
			self::mark_own( FolderTemplates::owner( (int) $post_id ), self::TEMPLATES );
		}
	}

	/**
	 * Removes the file of a template deleted for good.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function forget_template( $post_id ): void {
		if ( ! self::$paused && Template::POST_TYPE === get_post_type( (int) $post_id ) ) {
			FolderTemplates::forget( (int) $post_id );
			self::queue_template( $post_id );
		}
	}

	/**
	 * Has files of a folder from before some things were in them written
	 * again, only those that lack something: collections, rows with an ID
	 * number, orders and templates, and since the fourth version documents
	 * with images or other files.
	 */
	public static function upgrade(): void {
		$from = (int) get_option( self::FORMAT_OPTION, 0 );
		if ( self::FORMAT === $from ) {
			return;
		}
		self::whole(
			static function () use ( $from ): void {
				self::mark( array_unique( array_merge( FolderFiles::documents(), Logins::documents() ) ) );
				foreach ( $from < 2 ? self::collections() : array() as $id ) {
					self::mark( array( $id, ...( array() === UniqueIdField::field_ids_in( $id ) ? array() : self::rows( $id ) ) ) );
				}
				self::mark_all_own();
				self::is_upgraded();
			}
		);
	}

	/** Notes that every file is marked, so none lacks anything. */
	private static function is_upgraded(): void {
		update_option( self::FORMAT_OPTION, self::FORMAT, false );
	}

	/**
	 * Marks documents' files to be written. Straight to the database, in one
	 * go: renaming a property marks every row of its collections. A second
	 * mark on a document does no harm.
	 *
	 * @param int[]|null $ids Document IDs, or null for every document.
	 */
	public static function mark( ?array $ids = null ): void {
		self::add_to_all( $ids, self::PENDING, '1' );
		if ( null === $ids ) {
			self::mark_all_own();
			self::is_upgraded();
		}
	}

	/**
	 * Leaves documents' files for the next sync, or for when something else
	 * has them written: another app may be about to change them.
	 *
	 * @param int[] $ids Document IDs.
	 */
	public static function leave( array $ids ): void {
		self::add_to_all( $ids, self::PENDING, 'failed' );
	}

	/**
	 * Adds a meta to many documents, in one go.
	 *
	 * @param int[]|null $ids   Document IDs, or null for every document.
	 * @param string     $key   Meta key.
	 * @param string     $value Meta value.
	 */
	private static function add_to_all( ?array $ids, string $key, string $value ): void {
		global $wpdb;
		$statuses = array_values( get_post_stati( array( 'exclude_from_search' => false ) ) );
		foreach ( null === $ids ? array( null ) : array_chunk( array_map( 'intval', $ids ), 500 ) as $chunk ) {
			$where = null === $chunk
				? $wpdb->prepare( 'post_status IN (' . implode( ',', array_fill( 0, count( $statuses ), '%s' ) ) . ')', $statuses ) // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Placeholders only.
				: 'ID IN (' . implode( ',', $chunk ) . ')';
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- `$where` is prepared, or integers.
			$wpdb->query( $wpdb->prepare( "INSERT INTO {$wpdb->postmeta} ( post_id, meta_key, meta_value ) SELECT ID, %s, %s FROM {$wpdb->posts} WHERE post_type = %s AND {$where}", $key, $value, Document::POST_TYPE ) );
			wp_cache_delete_multiple( $chunk ?? array(), 'post_meta' );
		}
	}

	/**
	 * Has the files that were out of reach, or left for later, tried again.
	 * When there are none, no file has a link to where another one was.
	 */
	public static function retry_failed(): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Marks aren't read through the meta cache.
		if ( null === $wpdb->get_var( $wpdb->prepare( "SELECT 1 FROM {$wpdb->postmeta} WHERE meta_key = %s LIMIT 1", self::PENDING ) ) ) {
			delete_post_meta_by_key( FolderPaths::FORMER );
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every mark at once.
		$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value = '1' WHERE meta_key = %s AND meta_value = 'failed'", self::PENDING ) );
		foreach ( array( self::ORDER, self::TEMPLATES ) as $what ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every mark at once.
			$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value = %s WHERE meta_key = %s AND meta_value = %s", $what, self::OWN_PENDING, 'failed' . $what ) );
		}
	}

	/** Who the folder belongs to, or 0. */
	public static function owner(): int {
		return (int) get_option( self::OWNER_OPTION, 0 );
	}

	/** The folder's absolute path, without a trailing slash, or empty. */
	public static function root(): string {
		return untrailingslashit( (string) get_option( self::OPTION, '' ) );
	}

	/**
	 * Runs a callback without queuing writes for what it changes.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	public static function paused( callable $callback ) {
		$was          = self::$paused;
		self::$paused = true;
		try {
			return $callback();
		} finally {
			self::$paused = $was;
		}
	}

	/**
	 * Runs a callback whose changes come from files, not from someone
	 * editing in Cortext.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	public static function reading( callable $callback ) {
		$was           = self::$reading;
		self::$reading = true;
		try {
			return $callback();
		} finally {
			self::$reading = $was;
		}
	}

	/**
	 * Queues a document's file to be written when the request ends.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function queue( $post_id ): void {
		if ( ! self::$paused && Document::POST_TYPE === get_post_type( (int) $post_id ) ) {
			self::queue_many( array( (int) $post_id ) );
		}
	}

	/**
	 * Queues several documents' files.
	 *
	 * @param int[] $ids Document IDs.
	 */
	public static function queue_many( $ids ): void {
		$new = array_diff( array_map( 'intval', (array) $ids ), array_keys( self::$queue ), array( 0 ) );
		if ( self::$paused || array() === $new ) {
			return;
		}
		self::mark( $new );
		self::$queue += array_fill_keys( $new, true );
		if ( ! self::$reading ) {
			FolderSync::edited( $new );
		}
	}

	/**
	 * Queues the file of a document whose meta changed, or of the
	 * collections whose property changed.
	 *
	 * @param mixed  $meta_id   Meta ID, or IDs.
	 * @param int    $object_id Post ID.
	 * @param string $meta_key  Meta key.
	 */
	public static function queue_meta( $meta_id, $object_id, $meta_key ): void {
		unset( $meta_id );
		if ( preg_match( self::QUIET_META, (string) $meta_key ) ) {
			return;
		}
		if ( Field::POST_TYPE === get_post_type( (int) $object_id ) ) {
			self::queue_field( (int) $object_id );
			return;
		}
		self::queue_template( (int) $object_id );
		self::queue( (int) $object_id );
	}

	/**
	 * Queues the files of the collections a property belongs to, and of
	 * their rows, whose front matter names it.
	 *
	 * @param int $field_id Field ID.
	 */
	public static function queue_field( $field_id ): void {
		if ( self::$paused ) {
			return;
		}
		foreach ( self::collections_with_field( (int) $field_id ) as $collection_id ) {
			self::queue_many( array( $collection_id, ...self::rows( $collection_id ) ) );
			self::mark_own( $collection_id, self::TEMPLATES );
		}
	}

	/**
	 * Has a property's name taken out of the files that have it, because
	 * it's getting another or going. Without this, its line would stay in
	 * them like any other text Cortext doesn't know.
	 *
	 * @param \WP_Post $field Field.
	 */
	private static function drop_name( \WP_Post $field ): void {
		foreach ( self::collections_with_field( $field->ID ) as $collection_id ) {
			self::add_to_all( self::rows( $collection_id ), FolderSync::OLD_NAME, $field->post_title );
		}
	}

	/**
	 * Queues the files a post being updated changes: its own, and those that
	 * name it when it's a property, or a collection whose title changes. A
	 * collection is named by its rows, wherever their files are, the
	 * collections that are a kind of it and the ones with a relation to it.
	 *
	 * @param int                 $post_id Post ID.
	 * @param array<string,mixed> $data    Its new columns, unslashed.
	 */
	public static function queue_update( $post_id, $data ): void {
		$post = get_post( (int) $post_id );
		if ( self::$paused || ! $post instanceof \WP_Post ) {
			return;
		}
		if ( Field::POST_TYPE === $post->post_type ) {
			if ( isset( $data['post_title'] ) && $data['post_title'] !== $post->post_title ) {
				self::drop_name( $post );
			}
			self::queue_field( $post->ID );
			return;
		}
		self::queue( $post->ID );
		if ( Document::POST_TYPE === $post->post_type ) {
			self::$could_read[ $post->ID ] = self::can_read( $post->ID );
		}
		if ( isset( $data['post_title'] ) && $data['post_title'] !== $post->post_title && Document::is_collection_post( $post ) ) {
			self::queue_named_by( $post->ID );
		}
	}

	/**
	 * Queues the files that name a document, or sit in its folder, once the
	 * folder's owner can open it or no longer can, as when it's unpublished.
	 *
	 * @param int $post_id Document ID.
	 */
	public static function queue_access( $post_id ): void {
		$id     = (int) $post_id;
		$before = self::$could_read[ $id ] ?? null;
		unset( self::$could_read[ $id ] );
		if ( self::$paused || null === $before || self::can_read( $id ) === $before ) {
			return;
		}
		self::queue_many( FolderSync::linked( $id ) );
		self::queue_many(
			get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'any',
					'post_parent' => $id,
					'numberposts' => -1,
					'fields'      => 'ids',
				)
			)
		);
		if ( Document::is_collection( $id ) ) {
			self::queue_named_by( $id );
		}
	}

	/**
	 * Queues the files that link to a document that went to the trash or
	 * came back, along with its own.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function queue_linked( $post_id ): void {
		if ( ! self::$paused && Document::POST_TYPE === get_post_type( (int) $post_id ) ) {
			self::queue_many( FolderSync::linked( (int) $post_id ) );
			self::mark_templates();
		}
	}

	/**
	 * Queues the files that name a collection.
	 *
	 * @param int $collection_id Collection ID.
	 */
	private static function queue_named_by( int $collection_id ): void {
		self::queue_many( self::named_by( $collection_id ) );
	}

	/**
	 * The documents whose files name a collection.
	 *
	 * @param int $collection_id Collection ID.
	 * @return int[]
	 */
	private static function named_by( int $collection_id ): array {
		global $wpdb;
		$ids = self::rows( $collection_id );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Reverse lookup of links to this collection.
		$linked = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key IN ( %s, 'related_collection_id' ) AND meta_value = %s", TraitHierarchy::META_KEY, (string) $collection_id ) );
		foreach ( array_map( 'intval', $linked ) as $id ) {
			array_push( $ids, $id, ...self::collections_with_field( $id ) );
		}
		return array_values( array_unique( $ids ) );
	}

	/**
	 * Marks the files that name a collection whose title another one now has
	 * too, or no longer does: its name in them has its UUID or not. However
	 * that came about, since it compares with the last time.
	 */
	public static function mark_repeated(): void {
		$now    = Names::repeated();
		$before = (array) get_option( self::REPEATED_OPTION, array() );
		if ( $now === $before ) {
			return;
		}
		self::whole(
			static function () use ( $now, $before ): void {
				foreach ( array_merge( array_diff( $now, $before ), array_diff( $before, $now ) ) as $uuid ) {
					$id = References::post( $uuid );
					if ( $id > 0 ) {
						self::mark( self::named_by( $id ) );
						self::mark_own( $id, self::TEMPLATES );
					}
				}
				update_option( self::REPEATED_OPTION, $now, false );
			}
		);
	}

	/**
	 * Takes documents off the queue: their files were just read, so they
	 * already say what the documents do. One left for the next sync may
	 * still link to where another file was.
	 *
	 * @param int[] $ids Document IDs.
	 */
	public static function unqueue( array $ids ): void {
		foreach ( $ids as $id ) {
			unset( self::$queue[ (int) $id ] );
			self::unmark( (int) $id, PHP_INT_MAX, '1' );
		}
	}

	/**
	 * Takes away a document's marks up to one of them: a change made since
	 * then left another.
	 *
	 * @param int    $id    Document ID.
	 * @param int    $last  Meta ID of the last mark to take away.
	 * @param string $value Only the marks with this value; `%` for all.
	 */
	private static function unmark( int $id, int $last, string $value = '%' ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Marks aren't read through the meta cache.
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s AND meta_id <= %d AND meta_value LIKE %s", $id, self::PENDING, $last, $value ) );
	}

	/**
	 * Writes the files this request changed, for as long as a request may
	 * take. What's left waits for the desktop app, which hears about it
	 * from the folder itself.
	 */
	public static function finish_request(): void {
		// A request that runs out of time gets here with the change half made.
		self::undo();
		if ( ( array() === self::$queue && array() === self::$own ) || ! self::is_ready() ) {
			return;
		}
		self::flush( self::SLICE );
		if ( FolderWork::left() > 0 ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_touch -- Local file in the person's folder.
			touch( self::absolute( self::ID_FILE ) );
		}
	}

	/**
	 * Writes the files still to be written, this request's first.
	 *
	 * @param float $seconds How long it may take.
	 */
	public static function flush( float $seconds = INF ): void {
		// Moved or unmounted: never make the folder again from here, or the
		// next sync would read every other file as deleted. A folder just
		// chosen isn't written until its files are matched to documents.
		if ( ! self::is_ready() || FolderWork::is_starting() ) {
			self::$queue = array();
			return;
		}
		self::locked(
			static function () use ( $seconds ): void {
				$until = microtime( true ) + $seconds;
				$sync  = new FolderSync();
				if ( ! FolderWork::is_reading() ) {
					self::mark_repeated();
				}
				// Writing can queue more: documents that link to one that moved.
				$more = static fn(): bool => microtime( true ) < $until;
				while ( array() !== self::$queue ) {
					self::write_marked( $sync, (int) array_key_first( self::$queue ), $more );
					if ( ! $more() ) {
						self::$queue = array();
						return;
					}
				}
				do {
					$going = FolderWork::write( $sync, $more );
				} while ( $going && $more() );
				if ( ! $going && ! FolderWork::is_reading() ) {
					FolderWork::write_own( $sync, $more );
				}
			}
		);
	}

	/**
	 * The next documents whose files are to be written, oldest mark first.
	 *
	 * @param int $limit How many.
	 * @return int[]
	 */
	public static function next( int $limit ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value = '1' GROUP BY post_id ORDER BY MIN( meta_id ) LIMIT %d", self::PENDING, $limit ) ) );
	}

	/**
	 * Looks at the order file or templates marked first, if any, and takes
	 * the mark away.
	 *
	 * @param FolderSync                $sync Sync.
	 * @param callable(int,string):bool $may  Whether to look at some, given
	 *                                        whose and which.
	 * @return bool Whether there was one.
	 */
	public static function sync_next_own( FolderSync $sync, callable $may ): bool {
		global $wpdb;
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Marks aren't read through the meta cache.
		$mark = $wpdb->get_row( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value NOT LIKE %s ORDER BY meta_id LIMIT 1", self::OWN_PENDING, 'failed%' ) );
		if ( null === $mark ) {
			return false;
		}
		$owner = (int) $mark->post_id;
		$what  = (string) $mark->meta_value;
		$last  = (int) $wpdb->get_var( $wpdb->prepare( "SELECT MAX( meta_id ) FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s AND meta_value = %s", $owner, self::OWN_PENDING, $what ) );
		unset( self::$own[ $owner . $what ], self::$own['all'] );
		if ( $may( $owner, $what ) && $sync->sync_own( $owner, $what ) ) {
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s AND meta_value IN ( %s, %s ) AND meta_id <= %d", $owner, self::OWN_PENDING, $what, 'failed' . $what, $last ) );
		} else {
			$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value = %s WHERE post_id = %d AND meta_key = %s AND meta_value = %s", 'failed' . $what, $owner, self::OWN_PENDING, $what ) );
		}
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		return true;
	}

	/**
	 * Writes a document's file and takes its mark away.
	 *
	 * @param FolderSync      $sync Sync.
	 * @param int             $id   Document ID.
	 * @param callable():bool $more Whether there's time for more.
	 */
	public static function write_marked( FolderSync $sync, int $id, callable $more ): void {
		global $wpdb;
		unset( self::$queue[ $id ] );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Marks aren't read through the meta cache.
		$last   = (int) $wpdb->get_var( $wpdb->prepare( "SELECT MAX( meta_id ) FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s", $id, self::PENDING ) );
		$status = $sync->write( $id, false, $more );
		if ( 'failed' === $status ) {
			self::fail( $id );
		}
		if ( in_array( $status, array( 'failed', 'later' ), true ) ) {
			return;
		}
		self::unmark( $id, $last );
	}

	/**
	 * Leaves a document's file for the next sync.
	 *
	 * @param int $id Document ID.
	 */
	public static function fail( int $id ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Marks aren't read through the meta cache.
		$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value = 'failed' WHERE post_id = %d AND meta_key = %s", $id, self::PENDING ) );
	}

	/**
	 * Removes the file of a document deleted for good.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function forget( $post_id ): void {
		// While paused the folder is the source: a rebuild deletes documents
		// to read them back from these very files.
		if ( self::$paused || Document::POST_TYPE !== get_post_type( (int) $post_id ) ) {
			return;
		}
		$path = ( new FolderPaths() )->stored( (int) $post_id );
		if ( 'trash' !== get_post_status( (int) $post_id ) ) {
			self::mark_lists( (int) $post_id );
			self::mark_templates();
		}
		if ( '' !== $path ) {
			self::delete( $path );
			self::put_own_away( FolderPaths::stem( $path ) );
		}
		FolderOrder::forget( (int) $post_id );
		unset( self::$queue[ (int) $post_id ] );
	}

	/**
	 * Has a property deleted for good taken out of the files that have it.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function forget_field( $post_id ): void {
		$post = get_post( (int) $post_id );
		if ( ! self::$paused && $post instanceof \WP_Post && Field::POST_TYPE === $post->post_type ) {
			self::drop_name( $post );
			self::queue_field( $post->ID );
		}
	}

	/**
	 * The collections that have a property.
	 *
	 * @param int $field_id Field ID.
	 * @return int[]
	 */
	public static function collections_with_field( int $field_id ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Reverse lookup of the multi-row `cortext_fields` meta.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = 'cortext_fields' AND meta_value = %s", (string) $field_id ) ) );
	}

	/**
	 * A collection's rows, in any status but trash.
	 *
	 * @param int $collection_id Collection ID.
	 * @return int[]
	 */
	public static function rows( int $collection_id ): array {
		$term_id = \Cortext\Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id <= 0 ) {
			return array();
		}
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'any',
					'numberposts' => -1,
					'fields'      => 'ids',
					'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => \Cortext\Taxonomy\TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => $term_id,
						),
					),
				)
			)
		);
	}

	/**
	 * The absolute path of a file in the folder.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function absolute( string $path ): string {
		return self::root() . '/' . ltrim( $path, '/' );
	}

	/**
	 * Whether there's a file at a path, readable or not.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function exists( string $path ): bool {
		return is_file( self::absolute( $path ) );
	}

	/**
	 * Whether two paths are one file under names that only differ in their
	 * Unicode form (`é` as one character or two), which some disks and sync services
	 * change on their own.
	 *
	 * @param string $a Path in the folder.
	 * @param string $b Path in the folder.
	 */
	public static function same_file( string $a, string $b ): bool {
		if ( mb_strtolower( $a ) === mb_strtolower( $b ) || ! self::exists( $a ) || ! self::exists( $b ) ) {
			return false;
		}
		$one   = stat( self::absolute( $a ) );
		$other = stat( self::absolute( $b ) );
		return 0 !== $one['ino'] && $one['ino'] === $other['ino'] && $one['dev'] === $other['dev'];
	}

	/**
	 * A file's contents, or null when there's no file or it can't be read
	 * (see `exists()`).
	 *
	 * @param string $path Path in the folder.
	 */
	public static function read( string $path ): ?string {
		$file = self::absolute( $path );
		if ( ! is_file( $file ) || ! is_readable( $file ) ) {
			return null;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file in the person's folder.
		$contents = file_get_contents( $file );
		return false === $contents ? null : $contents;
	}

	/**
	 * Writes a file safely: the contents go to a temporary file next to it,
	 * flushed to disk, which then takes the file's place in one step, so a
	 * crash never leaves half a file. The file keeps its permissions.
	 *
	 * With `$expected`, the file must still be what the caller read (its
	 * fingerprint, or empty for no file) right before it's replaced; if it
	 * changed in the meantime, nothing is written.
	 *
	 * @param string      $path     Path in the folder.
	 * @param string      $contents Contents.
	 * @param string|null $expected Fingerprint of the file as read, empty
	 *                              when there was none, null not to check.
	 * @return string `written`, `changed` or `failed`.
	 */
	public static function write( string $path, string $contents, ?string $expected = null ): string {
		if ( ! self::is_there() ) {
			return 'failed';
		}
		$file = self::absolute( $path );
		if ( ! wp_mkdir_p( dirname( $file ) ) ) {
			return 'failed';
		}
		$temp = dirname( $file ) . '/.' . basename( $file ) . '.' . wp_generate_password( 8, false ) . '.tmp';
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- Local file in the person's folder.
		$handle = fopen( $temp, 'xb' );
		if ( false === $handle ) {
			return 'failed';
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- Local file in the person's folder.
		$ok = strlen( $contents ) === fwrite( $handle, $contents ) && fflush( $handle ) && fsync( $handle );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- Local file in the person's folder.
		fclose( $handle );
		if ( $ok && is_file( $file ) ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_chmod -- Keep the person's permissions.
			$ok = chmod( $temp, fileperms( $file ) & 0777 );
		}
		if ( $ok && null !== $expected && self::fingerprint( $path ) !== $expected ) {
			// Changed since the caller read it: theirs to look at first.
			wp_delete_file( $temp );
			return 'changed';
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename -- Atomic replace.
		if ( ! $ok || ! rename( $temp, $file ) ) {
			wp_delete_file( $temp );
			return 'failed';
		}
		return 'written';
	}

	/**
	 * A file's fingerprint, or empty when there's no file.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function fingerprint( string $path ): string {
		$contents = self::read( $path );
		return null === $contents ? '' : sha1( $contents );
	}

	/**
	 * Moves a file, or a folder, making the folders it goes into.
	 *
	 * @param string $from Path in the folder.
	 * @param string $to   Path in the folder.
	 */
	public static function move( string $from, string $to ): bool {
		$source = self::absolute( $from );
		if ( ! self::is_there() ) {
			return false;
		}
		if ( ! file_exists( $source ) ) {
			return false;
		}
		$target = self::absolute( $to );
		if ( ! wp_mkdir_p( dirname( $target ) ) ) {
			return false;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename -- Local file in the person's folder.
		$moved = rename( $source, $target );
		if ( $moved ) {
			self::remove_empty_dirs( dirname( $from ) );
		}
		return $moved;
	}

	/**
	 * Deletes a file, and the folders it leaves empty.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function delete( string $path ): void {
		$file = self::absolute( $path );
		if ( self::is_there() && is_file( $file ) ) {
			wp_delete_file( $file );
		}
		self::remove_empty_dirs( dirname( $path ) );
	}

	/**
	 * Every Markdown file in the folder, outside hidden folders, as paths
	 * in the folder.
	 *
	 * @param string $dir Only the ones in this folder of it.
	 * @return string[]
	 */
	public static function files( string $dir = '' ): array {
		$root = self::root();
		$from = '' === $dir ? $root : self::absolute( $dir );
		if ( ! self::is_there() || ! is_dir( $from ) ) {
			return array();
		}
		$files    = array();
		$iterator = new \RecursiveIteratorIterator(
			new \RecursiveCallbackFilterIterator(
				new \RecursiveDirectoryIterator( $from, \FilesystemIterator::SKIP_DOTS ),
				static function ( \SplFileInfo $file ): bool {
					if ( ! str_starts_with( $file->getFilename(), '.' ) && ! self::is_own( $file->getFilename() ) ) {
						return true;
					}
					// A write cut short leaves its temporary file behind.
					if ( preg_match( '/(?:\.md|' . preg_quote( self::ORDER, '/' ) . ')\.[A-Za-z0-9]{8}\.tmp$/', $file->getFilename() ) && $file->isFile() && $file->getMTime() < time() - MINUTE_IN_SECONDS ) {
						wp_delete_file( $file->getPathname() );
					}
					return false;
				}
			)
		);
		foreach ( $iterator as $file ) {
			if ( $file->isFile() && 'md' === strtolower( $file->getExtension() ) ) {
				$files[] = str_replace( '\\', '/', substr( $file->getPathname(), strlen( $root ) + 1 ) );
			}
		}
		sort( $files );
		return $files;
	}

	/**
	 * Whether a file or folder's name is one of the order or templates'.
	 *
	 * @param string $name Name.
	 */
	public static function is_own( string $name ): bool {
		return self::ORDER === $name || self::TEMPLATES === $name;
	}

	/**
	 * The folder whose order or templates a path is about, and which of the
	 * two, or null when it's about neither.
	 *
	 * @param string $path Path in the folder.
	 * @return array{0:string,1:string}|null
	 */
	public static function own_part( string $path ): ?array {
		$dir = array();
		foreach ( explode( '/', $path ) as $part ) {
			if ( self::is_own( $part ) ) {
				return array( implode( '/', $dir ), $part );
			}
			if ( str_starts_with( $part, '.' ) ) {
				return null;
			}
			$dir[] = $part;
		}
		return null;
	}

	/**
	 * Every order file and folder of templates, as `own_part()` says them.
	 *
	 * @return array<int,array{0:string,1:string}>
	 */
	public static function own_files(): array {
		$found = array();
		$dirs  = array( '' );
		while ( self::is_there() && array() !== $dirs ) {
			$dir     = array_pop( $dirs );
			$entries = is_readable( self::absolute( $dir ) ) ? scandir( self::absolute( $dir ) ) : false;
			foreach ( false === $entries ? array() : $entries as $name ) {
				if ( self::is_own( $name ) ) {
					$found[] = array( $dir, $name );
				} elseif ( ! str_starts_with( $name, '.' ) && ! str_ends_with( strtolower( $name ), '.md' ) && is_dir( self::absolute( ( '' === $dir ? '' : $dir . '/' ) . $name ) ) ) {
					$dirs[] = ( '' === $dir ? '' : $dir . '/' ) . $name;
				}
			}
		}
		return $found;
	}

	/**
	 * The Markdown files right inside a folder, hidden or not.
	 *
	 * @param string $dir Folder.
	 * @return string[]
	 */
	public static function inside( string $dir ): array {
		$entries = is_dir( self::absolute( $dir ) ) ? scandir( self::absolute( $dir ) ) : false;
		$files   = array_filter( false === $entries ? array() : $entries, static fn( string $name ): bool => ! str_starts_with( $name, '.' ) && str_ends_with( strtolower( $name ), '.md' ) );
		return array_values( array_map( static fn( string $name ): string => $dir . '/' . $name, $files ) );
	}

	/**
	 * Moves a folder's order and templates to another, unless it has its own.
	 *
	 * @param string $from Folder.
	 * @param string $to   Folder.
	 */
	public static function move_own( string $from, string $to ): void {
		foreach ( array( self::ORDER, self::TEMPLATES ) as $name ) {
			if ( file_exists( self::absolute( $from . '/' . $name ) ) && ! file_exists( self::absolute( $to . '/' . $name ) ) ) {
				self::move( $from . '/' . $name, $to . '/' . $name );
			}
		}
	}

	/**
	 * Moves a folder's order and templates to the folder's trash, when what
	 * they're for has no file anymore.
	 *
	 * @param string $dir Folder.
	 */
	public static function put_own_away( string $dir ): void {
		foreach ( array( self::ORDER, self::TEMPLATES ) as $name ) {
			if ( file_exists( self::absolute( $dir . '/' . $name ) ) ) {
				self::move( $dir . '/' . $name, self::trash_path( $dir . '/' . $name ) );
			}
		}
	}

	/**
	 * Leaves a copy of a file in the folder's trash.
	 *
	 * @param string $path     Path the file has.
	 * @param string $contents Contents.
	 */
	public static function trash_copy( string $path, string $contents ): bool {
		$to = self::trash_path( $path, $contents );
		return self::read( $to ) === $contents || 'written' === self::write( $to, $contents );
	}

	/**
	 * A free path in the folder's trash for a file, or a folder.
	 *
	 * @param string      $path     Path in the folder.
	 * @param string|null $contents A copy already there with these contents,
	 *                              as when this was cut short, will do.
	 */
	public static function trash_path( string $path, ?string $contents = null ): string {
		$to = self::TRASH . '/' . $path;
		$n  = 2;
		while ( file_exists( self::absolute( $to ) ) && ( null === $contents || self::read( $to ) !== $contents ) ) {
			$to = self::TRASH . '/' . FolderPaths::stem( $path ) . ' ' . $n . ( str_ends_with( $path, '.md' ) ? '.md' : '' );
			++$n;
		}
		return $to;
	}

	/**
	 * Removes empty folders from a path up to the root.
	 *
	 * @param string $dir Folder, relative to the root.
	 */
	private static function remove_empty_dirs( string $dir ): void {
		while ( '' !== $dir && '.' !== $dir ) {
			$absolute = self::absolute( $dir );
			$entries  = is_dir( $absolute ) ? scandir( $absolute ) : false;
			if ( false === $entries || array() !== array_diff( $entries, array( '.', '..' ) ) ) {
				return;
			}
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir -- Empty folder in the person's folder.
			rmdir( $absolute );
			$dir = dirname( $dir );
		}
	}
}
