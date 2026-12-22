<?php
/**
 * Moves changes between documents and their files in the folder.
 *
 * Each document remembers two fingerprints from the last time it and its
 * file agreed: the file's (`FILE_HASH`) and that of what the document
 * itself holds (`DB_HASH`). A file whose fingerprint changed was edited outside
 * Cortext; a document whose own changed was edited in Cortext. When
 * only one side changed, the change goes to the other one. When both did,
 * nothing is overwritten: the document is marked as in conflict until
 * someone picks a side with `resolve()`.
 *
 * Changes from files go through the same REST routes the app uses, so
 * relations, formulas, the field index and the trash all behave as they
 * do for an edit in the app.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\MentionTaxonomy;
use Cortext\Taxonomy\TraitHierarchy;
use WP_Error;
use WP_Post;

final class FolderSync {

	/** On a document: fingerprint of its file when they last agreed. */
	public const FILE_HASH = '_cortext_file_hash';

	/** On a document: fingerprint of what it held when they last agreed. */
	public const DB_HASH = '_cortext_file_db_hash';

	/**
	 * On a document: how many times a file changed it. The app sends the
	 * revision it saw with each save, and a save made before the latest
	 * change is refused (see `FolderController::check_revision()`).
	 */
	public const REVISION = '_cortext_file_revision';

	/** On a document: why its file is held, like `git` for a merge to fix. */
	public const HELD = '_cortext_file_held';

	/**
	 * On a document a new file is being read into, until they agree:
	 * `making` while it's made, `made` until its content is in. Tells the
	 * next sync to finish one that was cut short.
	 */
	public const IMPORTING = '_cortext_file_importing';

	/**
	 * On a document: the front matter entries its file has that Cortext
	 * couldn't read, with the fingerprint of the document's own value for
	 * each. They keep their lines until that value changes in Cortext.
	 */
	private const UNREAD = '_cortext_file_unread';

	/**
	 * On a document whose file moved before it could be read in, or went
	 * and sent it to the trash: where the file was.
	 */
	private const WAS = '_cortext_file_was';

	/** On a page that stands for a folder and has no file of its own. */
	public const FOLDER_ONLY = '_cortext_file_folder';

	/** On a document: fingerprint of the file that conflicts with it. */
	public const CONFLICT = '_cortext_file_conflict';

	/** Field settings saved through the field's own REST record. */
	private const RECORD_SETTINGS = array( 'description', 'number_format', 'date_format', 'default_value' );

	private FolderPaths $paths;

	/**
	 * Property records of the collection files being read, by collection
	 * title, so a relation made from one side takes the other side's
	 * settings.
	 *
	 * @var array<string,array<int,array<string,mixed>>>
	 */
	private array $schemas = array();

	/**
	 * Documents whose file was renamed or moved outside Cortext in this run,
	 * with where the file was.
	 *
	 * @var array<int,string>
	 */
	private array $renamed = array();

	/**
	 * Front matter entries Cortext couldn't read in the files of this run,
	 * by document.
	 *
	 * @var array<int,string[]>
	 */
	private array $unread = array();

	/**
	 * What happened to each document or file, for reports.
	 *
	 * @var array<string,string>
	 */
	public array $log = array();

	/**
	 * Documents whose content a file changed, so an open editor can load
	 * it again.
	 *
	 * @var int[]
	 */
	public array $changed = array();

	public function __construct( ?FolderPaths $paths = null ) {
		$this->paths = $paths ?? new FolderPaths();
	}

	/**
	 * Writes a document's file. A file edited outside Cortext since they
	 * last agreed isn't overwritten unless `$force`; the document is marked
	 * as in conflict instead.
	 *
	 * @param int  $document_id Document ID.
	 * @param bool $force       Overwrite a file edited outside Cortext.
	 * @return string What happened: written, unchanged, conflict, trashed or skipped.
	 */
	public function write( int $document_id, bool $force = false ): string {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type || 'auto-draft' === $post->post_status ) {
			return 'skipped';
		}

		$old   = $this->paths->stored( $document_id );
		$owner = Folder::owner();
		if ( $owner > 0 && ! user_can( $owner, 'read_post', $document_id ) ) {
			// Not the folder owner's to read, or no longer: no file for it.
			return $this->write_hidden( $document_id, $old );
		}
		if ( 'trash' === $post->post_status ) {
			return $this->write_trashed( $document_id, $old );
		}

		if ( ! $force && '' !== $old && '' !== (string) get_post_meta( $document_id, self::CONFLICT, true ) ) {
			// The file waits until someone picks a side.
			return $this->report( $old, 'conflict' );
		}

		if ( ! $force && '' !== $old && '' !== (string) get_post_meta( $document_id, self::WAS, true ) ) {
			// Moved outside, and still to be read in.
			return $this->report( $old, 'unchanged' );
		}

		$path = $this->paths->path( $post );
		if ( '' !== $old && $old !== $path ) {
			if ( ! $force && $this->edited_outside( $document_id, $old ) ) {
				return $this->conflict( $document_id, $old );
			}
			$this->move( $document_id, $old, $path );
		}
		$this->paths->store( $document_id, $path );

		$current = Folder::read( $path );
		if ( null === $current && '' !== (string) get_post_meta( $document_id, self::FOLDER_ONLY, true ) ) {
			if ( ! $this->edited_inside( $post ) ) {
				// Still only a folder: no file to add.
				return $this->report( $path, 'unchanged' );
			}
		}
		if ( null === $current && Folder::exists( $path ) ) {
			// There, but out of reach: don't write over what can't be seen.
			return $this->report( $path, 'failed' );
		}
		if ( null !== $current && ! $force && $this->is_unfinished_import( $document_id, $path, $current ) ) {
			// Its file is still to be read in.
			return $this->report( $path, 'unchanged' );
		}
		// A file Cortext never agreed with, like one already in a folder just
		// chosen, isn't overwritten either: there's no telling which is newer.
		$known = '' !== (string) get_post_meta( $document_id, self::FILE_HASH, true );
		// Laid over the file, so what Cortext doesn't own in it stays.
		$output = $this->markdown( $post, $path, $current );
		if ( null !== $current && ! $force && $current !== $output && ( ! $known || $this->edited_outside( $document_id, $path, $current ) ) ) {
			return $this->conflict( $document_id, $path, $current );
		}

		if ( $current !== $output ) {
			$written = Folder::write( $path, $output, null === $current ? '' : sha1( $current ) );
			if ( 'changed' === $written ) {
				// Edited outside while this was being written: read it next.
				return $this->conflict( $document_id, $path );
			}
			if ( 'written' !== $written ) {
				return $this->report( $path, 'failed' );
			}
		}
		$this->agree( $post, $output );
		$this->remember_unread( $post, $this->still_unread( $post ) );
		return $this->report( $path, $current === $output ? 'unchanged' : 'written' );
	}

	/**
	 * Reads changed files into their documents, making documents for new
	 * files and trashing the documents of files that are gone. New files
	 * are made first, collections before the rest and parents before what
	 * they hold, so relations and links between them resolve.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @param bool     $force Apply files even over changes made in Cortext.
	 * @return array<string,string> What happened to each path.
	 */
	public function ingest( array $paths, bool $force = false ): array {
		return $this->as_owner( fn(): array => $this->read_files( $paths, $force ) );
	}

	/**
	 * Does what `ingest()` says, as whoever is running it.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @param bool     $force Apply files even over changes made in Cortext.
	 * @return array<string,string> What happened to each path.
	 */
	private function read_files( array $paths, bool $force ): array {
		if ( ! Folder::is_there() ) {
			// An unmounted or moved folder isn't a folder of deleted files.
			$this->report( Folder::root(), 'missing' );
			return $this->log;
		}
		$files   = array();
		$missing = array();
		$held    = array();
		$waiting = array();
		foreach ( $this->with_unread_around( $paths ) as $path ) {
			$contents = Folder::read( $path );
			if ( null === $contents && Folder::exists( $path ) ) {
				// There, but out of reach: not deleted.
				$this->report( $path, 'failed: can\'t be read' );
				$waiting[] = FolderPaths::stem( $path ) . '/';
				continue;
			}
			if ( null === $contents ) {
				$missing[] = $path;
				continue;
			}
			if ( GitConflicts::has_markers( $contents ) ) {
				// Half a merge isn't a document: hold it until it's fixed.
				$held[ $path ] = $this->hold_merge( $path, $contents );
				$waiting[]     = FolderPaths::stem( $path ) . '/';
				continue;
			}
			$files[ $path ] = $contents;
		}
		// What a new page holds waits for it, or it would lose its place.
		foreach ( $waiting as $dir ) {
			if ( $this->paths->document( rtrim( $dir, '/' ) . '.md' ) > 0 ) {
				continue;
			}
			foreach ( array_keys( $files ) as $path ) {
				if ( ! str_starts_with( $path, $dir ) ) {
					continue;
				}
				$id = $this->target( $path, $files[ $path ] );
				if ( $id > 0 && 'trash' !== get_post_status( $id ) ) {
					$this->follow( $id, $path );
				}
				$held[ $path ] = $id;
				$this->report( $path, 'held: waits for the page it\'s in' );
				unset( $files[ $path ] );
			}
		}

		// Documents for new files first, then collections' properties, then
		// everything else, so names resolve.
		$targets = array();
		foreach ( self::creation_order( $files ) as $path ) {
			$targets[ $path ] = $this->target( $path, $files[ $path ] );
		}
		// A path that's gone while another file in the batch is its document
		// was renamed or moved outside Cortext, not deleted.
		$claimed = array_flip( array_filter( array_merge( array_values( $targets ), array_values( $held ) ) ) );
		foreach ( $missing as $path ) {
			$id = $this->paths->document( $path );
			if ( $id > 0 && isset( $claimed[ $id ] ) ) {
				$this->report( $path, 'moved' );
				continue;
			}
			$this->gone( $path );
		}

		foreach ( $targets as $path => $id ) {
			if ( $id > 0 && 'making' === get_post_meta( $id, self::IMPORTING, true ) && $this->is_unfinished_import( $id, $path, $files[ $path ] ) ) {
				// Cut short while it was made, before anything pointed at it:
				// make it again.
				Folder::paused( static fn() => wp_delete_post( $id, true ) );
				$id = 0;
			}
			if ( $id <= 0 ) {
				$targets[ $path ] = $this->create( $path, $files[ $path ] );
			}
		}

		$this->schemas = array();
		foreach ( $files as $path => $contents ) {
			list( $data ) = FrontMatter::split( $contents );
			if ( isset( $data[ Schema::KEY ] ) ) {
				$title                   = is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : self::title_from_path( $path );
				$this->schemas[ $title ] = array_values( array_filter( (array) $data[ Schema::KEY ], 'is_array' ) );
			}
		}

		$changed = array();
		foreach ( $targets as $path => $id ) {
			if ( $id <= 0 ) {
				$this->report( $path, 'failed' );
				continue;
			}
			if ( 'apply' === $this->check( $id, $path, $files[ $path ], $force ) ) {
				$changed[ $path ] = $id;
			}
		}

		// Properties in three passes over every collection: new ones, then
		// new rollups, which may count through a relation another
		// collection's file makes, then changes, deletions and order.
		foreach ( array( 'create', 'rollups', 'settle' ) as $pass ) {
			foreach ( $changed as $path => $id ) {
				$this->apply_schema( $id, $path, $files[ $path ], $pass );
			}
		}
		// Property meta is registered on `init`; properties made above need
		// theirs now, or the values below are dropped.
		( new Document() )->register_field_meta();
		foreach ( $changed as $path => $id ) {
			$this->apply( $id, $path, $files[ $path ] );
		}
		// Linking rows appends to the other side of their relations; put
		// each list back in its file's order.
		foreach ( $changed as $path => $id ) {
			$this->keep_relation_order( $id, $path, $files[ $path ] );
		}
		foreach ( $changed as $path => $id ) {
			$this->settle( $id, $path, $files[ $path ] );
		}

		// Documents a file changed in passing, like the other side of a
		// relation, get their files written when the request ends. The
		// files just read already say what their documents do.
		Folder::unqueue( array_values( $targets ) );
		return $this->log;
	}

	/**
	 * The Markdown files among some paths, with the ones around them that
	 * were never read: the pages they're in, which must come first, and what
	 * a new page holds, which may have waited for it.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @return string[]
	 */
	private function with_unread_around( array $paths ): array {
		$all   = array();
		$inner = null;
		$queue = array_map( static fn( $path ): string => ltrim( str_replace( '\\', '/', (string) $path ), '/' ), $paths );
		while ( array() !== $queue ) {
			$path = array_shift( $queue );
			if ( isset( $all[ $path ] ) || ! str_ends_with( strtolower( $path ), '.md' ) || $this->is_hidden( $path ) ) {
				continue;
			}
			$all[ $path ] = true;
			if ( ! Folder::exists( $path ) || $this->paths->document( $path ) > 0 ) {
				continue;
			}
			$dir = FolderPaths::dir( $path );
			if ( '' !== $dir && Folder::exists( $dir . '.md' ) && 0 === $this->paths->document( $dir . '.md' ) ) {
				$queue[] = $dir . '.md';
			}
			$stem = FolderPaths::stem( $path );
			if ( is_dir( Folder::absolute( $stem ) ) ) {
				$inner = $inner ?? Folder::files();
				foreach ( $inner as $file ) {
					$id = str_starts_with( $file, $stem . '/' ) ? $this->paths->document( $file ) : -1;
					if ( 0 === $id || ( $id > 0 && '' !== (string) get_post_meta( $id, self::WAS, true ) ) ) {
						$queue[] = $file;
					}
				}
			}
		}
		return array_keys( $all );
	}

	/**
	 * Brings documents and files together after either side changed while
	 * they weren't watched: reads every file, trashes documents whose file
	 * is gone, and writes files for documents that have none.
	 *
	 * @return array<string,string> What happened, by path or document.
	 */
	public function sync(): array {
		return $this->as_owner( fn(): array => $this->catch_up() );
	}

	/**
	 * Does what `sync()` says, as whoever is running it.
	 *
	 * @return array<string,string> What happened, by path or document.
	 */
	private function catch_up(): array {
		if ( ! Folder::is_there() ) {
			// An unmounted or moved folder isn't a folder of deleted files.
			$this->report( Folder::root(), 'missing' );
			return $this->log;
		}
		$files = Folder::files();
		$this->ingest( $files );

		foreach ( $this->documents() as $id ) {
			$path = $this->paths->stored( $id );
			if ( '' !== $path && ! Folder::exists( $path ) && '' !== (string) get_post_meta( $id, self::FILE_HASH, true ) ) {
				$this->gone( $path );
				continue;
			}
			if ( '' === $path ) {
				$this->write( $id );
			}
		}
		// Documents whose files couldn't be written before.
		array_map( array( Folder::class, 'queue' ), Folder::pending() );
		Folder::flush();
		return $this->log;
	}

	/**
	 * Starts keeping documents in the chosen folder. A different folder, or
	 * one that changed hands, starts from scratch: what was remembered about
	 * the last one says nothing about this one. Files already in it are
	 * matched to their documents by `id`, then every document's file is
	 * written; one that differs from what's there becomes a conflict instead.
	 * Files left over become new documents.
	 *
	 * @param bool $fresh Whether the folder or its owner changed.
	 * @return array<string,string> What happened, by path.
	 */
	public function start( bool $fresh ): array {
		// The folder was off when this request began, so its changes weren't
		// being queued yet.
		( new Folder() )->watch();
		if ( $fresh ) {
			foreach ( array( FolderPaths::META, self::FILE_HASH, self::DB_HASH, self::CONFLICT, self::HELD, self::FOLDER_ONLY, self::IMPORTING, self::WAS, self::UNREAD ) as $key ) {
				delete_post_meta_by_key( $key );
			}
		}
		$this->adopt();
		$this->export();
		// Files no document claimed, like those of a folder from elsewhere,
		// become documents.
		$this->ingest( array_values( array_filter( Folder::files(), fn( string $path ): bool => 0 === $this->paths->document( $path ) ) ) );
		return $this->log;
	}

	/**
	 * Remembers the path of each file in the folder whose `id` is a
	 * document the owner can read and that has no file yet. The first file
	 * with an `id` wins; later copies are left as they are.
	 */
	private function adopt(): void {
		$owner = Folder::owner();
		foreach ( Folder::files() as $path ) {
			list( $data ) = FrontMatter::split( (string) Folder::read( $path ) );
			$uuid         = DocumentMarkdown::uuid( $data );
			$id           = '' === $uuid ? 0 : References::post( $uuid );
			if ( $id <= 0 || Document::POST_TYPE !== get_post_type( $id ) || '' !== $this->paths->stored( $id ) ) {
				continue;
			}
			if ( $owner > 0 && ! user_can( $owner, 'read_post', $id ) ) {
				continue;
			}
			$this->paths->store( $id, $path );
		}
	}

	/**
	 * Writes every document's file. Files edited outside Cortext are left
	 * alone and their documents marked as in conflict.
	 *
	 * @return array<string,string> What happened, by path.
	 */
	public function export(): array {
		foreach ( $this->documents() as $id ) {
			$this->write( $id );
		}
		Folder::flush();
		return $this->log;
	}

	/**
	 * Throws away the documents the folder holds, those its owner can read,
	 * with their collections' properties, and reads them all back from the
	 * files. The proof that the files hold everything. Other people's
	 * documents stay, and so does the trash, whose files aren't read back.
	 *
	 * Refuses when the folder isn't there, and unless forced, when a
	 * document holds something its file doesn't: a conflict, a change not
	 * written yet, or no file at all.
	 *
	 * @param bool $force Rebuild even over what the files don't hold.
	 *
	 * @return array<string,string> What happened, by path.
	 */
	public function rebuild( bool $force = false ): array|WP_Error {
		$unsafe = $this->as_owner( fn(): ?WP_Error => $this->rebuild_blocker( $force ) );
		if ( null !== $unsafe ) {
			return $unsafe;
		}
		$this->as_owner(
			fn() => Folder::paused(
				function (): void {
					$owner = Folder::owner();
					$ids   = array_values(
						array_filter(
							$this->documents(),
							static fn( int $id ): bool => $owner <= 0 || user_can( $owner, 'read_post', $id )
						)
					);
					foreach ( $ids as $id ) {
						// Collection and mention terms are named after document
						// IDs, which change; properties belong to collections.
						if ( Document::is_collection( $id ) ) {
							foreach ( Document::collection_field_ids( $id ) as $field_id ) {
								wp_delete_post( $field_id, true );
							}
							$term_id = \Cortext\Taxonomy\TraitTaxonomy::term_id_for_trait( $id );
							if ( $term_id > 0 ) {
								wp_delete_term( $term_id, \Cortext\Taxonomy\TraitTaxonomy::TAXONOMY );
							}
						}
						$mention = MentionTaxonomy::term_id_for_target( $id );
						if ( $mention > 0 ) {
							wp_delete_term( $mention, MentionTaxonomy::TAXONOMY );
						}
					}
					foreach ( $ids as $id ) {
						wp_delete_post( $id, true );
					}
				}
			)
		);
		return $this->ingest( Folder::files() );
	}

	/**
	 * Why rebuilding now would lose something, or null when it wouldn't.
	 *
	 * @param bool $force Ignore what the files don't hold.
	 */
	private function rebuild_blocker( bool $force ): ?WP_Error {
		if ( ! Folder::is_there() ) {
			return new WP_Error( 'cortext_folder_missing', __( 'The folder isn\'t there, so there\'s nothing to rebuild from.', 'cortext' ) );
		}
		if ( $force ) {
			return null;
		}
		$owner = Folder::owner();
		foreach ( $this->documents() as $id ) {
			if ( $owner > 0 && ! user_can( $owner, 'read_post', $id ) ) {
				continue;
			}
			$path = $this->paths->stored( $id );
			if ( '' !== (string) get_post_meta( $id, self::FOLDER_ONLY, true ) && is_dir( Folder::absolute( FolderPaths::stem( $path ) ) ) && ! Folder::exists( $path ) && ! $this->edited_inside( get_post( $id ) ) ) {
				// A folder's page: the folder is its file.
				continue;
			}
			if ( '' === $path || ! is_file( Folder::absolute( $path ) ) || '' !== (string) get_post_meta( $id, self::CONFLICT, true ) || $this->edited_inside( get_post( $id ) ) || '' === (string) get_post_meta( $id, self::DB_HASH, true ) ) {
				return new WP_Error(
					'cortext_folder_behind',
					/* translators: %s: document title. */
					sprintf( __( '"%s" has changes its file doesn\'t. Sync or resolve it first, or force the rebuild.', 'cortext' ), Names::title( $id ) )
				);
			}
		}
		// The trash stays, but its rows would lose the collections and
		// properties a rebuild makes again.
		$collections = array_filter( $this->documents(), array( Document::class, 'is_collection' ) );
		foreach ( $this->documents( array( 'trash' ) ) as $id ) {
			if ( array() !== array_intersect( ( new Documents() )->membership_ids( $id ), $collections ) ) {
				return new WP_Error(
					'cortext_folder_trash',
					/* translators: %s: document title. */
					sprintf( __( '"%s" is in the trash and belongs to a collection the rebuild makes again. Empty the trash or force the rebuild.', 'cortext' ), Names::title( $id ) )
				);
			}
		}
		return null;
	}

	/**
	 * Ends a conflict by keeping one side: the file, read into the
	 * document, or the document, written over the file.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $keep        `file` or `cortext`.
	 * @return string What happened.
	 */
	public function resolve( int $document_id, string $keep ): string {
		return $this->as_owner( fn(): string => $this->keep_side( $document_id, $keep ) );
	}

	/**
	 * Does what `resolve()` says, as whoever is running it.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $keep        `file` or `cortext`.
	 * @return string What happened.
	 */
	private function keep_side( int $document_id, string $keep ): string {
		$path = $this->paths->stored( $document_id );
		if ( 'cortext' === $keep || '' === $path || null === Folder::read( $path ) ) {
			return $this->write( $document_id, true );
		}
		return $this->ingest( array( $path ), true )[ $path ] ?? 'failed';
	}

	/**
	 * A document's file revision.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function revision( int $document_id ): int {
		return (int) get_post_meta( $document_id, self::REVISION, true );
	}

	/**
	 * Counts one more change a file made to a document.
	 *
	 * @param int $document_id Document ID.
	 */
	private static function bump_revision( int $document_id ): void {
		update_post_meta( $document_id, self::REVISION, self::revision( $document_id ) + 1 );
	}

	/**
	 * Holds a file Git left with conflict markers: its document, if it has
	 * one, goes into conflict and its file isn't written over, and a new
	 * file isn't made into a document. Fixing the merge in the file lets it
	 * in again.
	 *
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @return int Its document's ID, or 0.
	 */
	private function hold_merge( string $path, string $contents ): int {
		$id = $this->target( $path, $contents );
		if ( $id > 0 && 'trash' !== get_post_status( $id ) ) {
			$this->follow( $id, $path );
			update_post_meta( $id, self::HELD, 'git' );
			update_post_meta( $id, self::CONFLICT, sha1( $contents ) );
		}
		$this->report( $path, 'held: it has Git conflict markers to fix' );
		return $id;
	}

	/**
	 * Follows a document's file to where it moved outside Cortext before it
	 * can be read in. Once it can, it's read as moved.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $path        Path in the folder.
	 */
	private function follow( int $document_id, string $path ): void {
		$stored = $this->paths->stored( $document_id );
		if ( '' !== $stored && $stored !== $path ) {
			add_post_meta( $document_id, self::WAS, $stored, true );
			$this->paths->store( $document_id, $path );
		}
	}

	/**
	 * Holds a document's file while someone has unsaved edits to it that
	 * the file's latest change doesn't have: the document is in conflict,
	 * so saving the edits doesn't touch the file, until someone picks a
	 * side with `resolve()`.
	 *
	 * @param int $document_id Document ID.
	 * @return string What happened.
	 */
	public function hold( int $document_id ): string {
		$path = $this->paths->stored( $document_id );
		if ( '' === $path ) {
			return 'skipped';
		}
		return $this->conflict( $document_id, $path, (string) Folder::read( $path ) );
	}

	/**
	 * The wiki link targets in a document that find no document.
	 *
	 * @param int      $document_id Document the links are in.
	 * @param string[] $targets     Targets as typed, without `#part` or `|text`.
	 * @return string[]
	 */
	public function missing( int $document_id, array $targets ): array {
		$path = $this->paths->stored( $document_id );
		if ( '' === $path || ! Folder::is_there() ) {
			return array();
		}
		$links = new Links( $this->paths, $path );
		return array_values( array_filter( $targets, static fn( string $target ): bool => '' !== trim( $target ) && 0 === $links->wiki( $target ) ) );
	}

	/**
	 * Makes the document a wiki link names, with its file, or gives the one
	 * it finds. A name alone goes next to the document the link is in, or at
	 * the root when that's a row, since a file in a collection's folder is
	 * one of its rows. A path goes in the folder it names, which is made,
	 * with a page for it, when it isn't there.
	 *
	 * Runs as whoever asks, not as the folder's owner.
	 *
	 * @param int    $document_id Document the link is in.
	 * @param string $target      Target as typed.
	 * @return int|WP_Error The document's ID.
	 */
	public function make_linked( int $document_id, string $target ): int|WP_Error {
		$from = $this->paths->stored( $document_id );
		$name = trim( (string) preg_replace( '/\.md$/i', '', trim( $target ) ), " /\t\n" );
		if ( '' === $name || '' === $from || ! Folder::is_there() ) {
			return new WP_Error( 'cortext_folder_missing', __( 'Couldn\'t create the document: its folder isn\'t there right now.', 'cortext' ), array( 'status' => 409 ) );
		}
		$links = new Links( $this->paths, $from );
		$found = $links->wiki( $name );
		if ( $found > 0 ) {
			return $found;
		}

		$path = Links::file_path( $name ) . '.md';
		if ( ! str_contains( $name, '/' ) ) {
			$dir  = FolderPaths::dir( $from );
			$near = '' === $dir ? 0 : $this->paths->document( $dir . '.md' );
			$path = '' === $dir || ( $near > 0 && Document::is_collection( $near ) ) ? $path : $dir . '/' . $path;
		}
		if ( Folder::exists( $path ) ) {
			// Its file is there, only not read yet.
			$this->ingest( array( $path ) );
			$found = $this->paths->document( $path );
			if ( $found > 0 ) {
				return $found;
			}
		}

		$owner   = $this->owner( $path );
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'status' => 'private',
				'title'  => trim( basename( $name ) ),
			) + ( $owner > 0 && Document::is_collection( $owner ) ? array( 'cortext_trait' => $owner ) : array( 'parent' => $owner ) )
		);
		if ( is_wp_error( $created ) ) {
			return $created;
		}
		Folder::flush();
		return (int) $created['id'];
	}

	/**
	 * Documents in conflict with their files.
	 *
	 * @return array<int,array{id:int,title:string,path:string,reason:string}>
	 */
	public function conflicts(): array {
		$out = array();
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
				'meta_key'    => self::CONFLICT, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
			)
		) as $id ) {
			$out[] = array(
				'id'     => (int) $id,
				'title'  => Names::title( (int) $id ),
				'path'   => $this->paths->stored( (int) $id ),
				'reason' => (string) get_post_meta( (int) $id, self::HELD, true ),
			);
		}
		return $out;
	}

	/**
	 * Runs a callback as the folder's owner, and without the right to save
	 * unfiltered HTML: files can come from anywhere, so what they hold goes
	 * through the same filtering as an author's post. The REST routes the
	 * changes go through then allow only what the owner may do in the app.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	private function as_owner( callable $callback ) {
		$previous = get_current_user_id();
		$owner    = Folder::owner();
		$deny     = static function ( array $allcaps ): array {
			$allcaps['unfiltered_html'] = false;
			return $allcaps;
		};
		add_filter( 'user_has_cap', $deny );
		wp_set_current_user( $owner > 0 ? $owner : $previous );
		// Installs the HTML filters for a user without `unfiltered_html`;
		// setting the same user again doesn't.
		kses_init();
		try {
			return $callback();
		} finally {
			remove_filter( 'user_has_cap', $deny );
			wp_set_current_user( $previous );
			kses_init();
		}
	}

	/**
	 * Takes away the file of a document the folder's owner can't read.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $path        Its file's path, if it has one.
	 */
	private function write_hidden( int $document_id, string $path ): string {
		if ( '' !== $path ) {
			Folder::delete( $path );
		}
		delete_post_meta( $document_id, FolderPaths::META );
		delete_post_meta( $document_id, self::FILE_HASH );
		delete_post_meta( $document_id, self::DB_HASH );
		delete_post_meta( $document_id, self::CONFLICT );
		return '' === $path ? 'skipped' : $this->report( $path, 'hidden' );
	}

	/**
	 * The file Cortext would write for a document at a path, laid over
	 * the file there when given, so what Cortext doesn't own in it, or
	 * couldn't read, stays.
	 *
	 * @param WP_Post     $post    Document.
	 * @param string      $path    Path in the folder.
	 * @param string|null $current The file as it is, if any.
	 */
	public function markdown( WP_Post $post, string $path, ?string $current = null ): string {
		return ( new DocumentMarkdown( new Links( $this->paths, $path ) ) )->to_markdown( $post, $current, null === $current ? array() : $this->still_unread( $post ) );
	}

	/**
	 * The front matter entries of a document's file that Cortext couldn't
	 * read and whose value hasn't changed in Cortext since.
	 *
	 * @param WP_Post $post Document.
	 * @return string[]
	 */
	private function still_unread( WP_Post $post ): array {
		$marks = array_filter( (array) get_post_meta( $post->ID, self::UNREAD, true ) );
		return array() === $marks ? array() : array_keys( array_intersect_assoc( $marks, ( new DocumentMarkdown() )->value_fingerprints( $post, array_keys( $marks ) ) ) );
	}

	/**
	 * Remembers the front matter entries of a document's file that Cortext
	 * couldn't read.
	 *
	 * @param WP_Post  $post  Document.
	 * @param string[] $names Entry names.
	 */
	private function remember_unread( WP_Post $post, array $names ): void {
		if ( array() === $names ) {
			delete_post_meta( $post->ID, self::UNREAD );
			return;
		}
		update_post_meta( $post->ID, self::UNREAD, wp_slash( ( new DocumentMarkdown() )->value_fingerprints( $post, $names ) ) );
	}

	/**
	 * Whether a file changed since it last agreed with its document.
	 *
	 * @param int         $document_id Document ID.
	 * @param string      $path        Path in the folder.
	 * @param string|null $contents    File contents, read when not given.
	 */
	private function edited_outside( int $document_id, string $path, ?string $contents = null ): bool {
		$contents = $contents ?? Folder::read( $path );
		$known    = (string) get_post_meta( $document_id, self::FILE_HASH, true );
		return null !== $contents && '' !== $known && sha1( $contents ) !== $known;
	}

	/**
	 * Whether a document changed in Cortext since it last agreed with its
	 * file.
	 *
	 * @param WP_Post $post Document.
	 */
	private function edited_inside( WP_Post $post ): bool {
		$known = (string) get_post_meta( $post->ID, self::DB_HASH, true );
		return '' !== $known && ( new DocumentMarkdown() )->fingerprint( $post ) !== $known;
	}

	/**
	 * Remembers that a document and its file agree.
	 *
	 * @param WP_Post $post Document.
	 * @param string  $file File contents.
	 */
	private function agree( WP_Post $post, string $file ): void {
		update_post_meta( $post->ID, self::FILE_HASH, sha1( $file ) );
		update_post_meta( $post->ID, self::DB_HASH, ( new DocumentMarkdown() )->fingerprint( $post ) );
		foreach ( array( self::CONFLICT, self::HELD, self::IMPORTING, self::FOLDER_ONLY, self::WAS ) as $key ) {
			delete_post_meta( $post->ID, $key );
		}
	}

	/**
	 * Marks a document as in conflict with its file.
	 *
	 * @param int         $document_id Document ID.
	 * @param string      $path        Path in the folder.
	 * @param string|null $contents    File contents.
	 */
	private function conflict( int $document_id, string $path, ?string $contents = null ): string {
		$contents = $contents ?? (string) Folder::read( $path );
		update_post_meta( $document_id, self::CONFLICT, sha1( $contents ) );
		return $this->report( $path, 'conflict' );
	}

	/**
	 * Moves a trashed document's file into the folder's trash.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $path        Its file's path, if it has one.
	 */
	private function write_trashed( int $document_id, string $path ): string {
		if ( '' === $path ) {
			return 'skipped';
		}
		Folder::move( $path, Folder::TRASH . '/' . $path );
		delete_post_meta( $document_id, FolderPaths::META );
		delete_post_meta( $document_id, self::FILE_HASH );
		delete_post_meta( $document_id, self::DB_HASH );
		delete_post_meta( $document_id, self::CONFLICT );
		return $this->report( $path, 'trashed' );
	}

	/**
	 * Moves a document's file, and the folder of what it holds, then queues
	 * the files whose links to them changed.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $from        Old path.
	 * @param string $to          New path.
	 */
	private function move( int $document_id, string $from, string $to ): void {
		Folder::move( $from, $to );
		$old_dir = FolderPaths::stem( $from );
		$new_dir = FolderPaths::stem( $to );
		$moved   = $this->documents_under( $old_dir );
		// When the folder of what it holds can't move, as when another folder
		// is in the way, each of those files moves on its own next time.
		if ( ! is_dir( Folder::absolute( $old_dir ) ) || Folder::move( $old_dir, $new_dir ) ) {
			$this->paths->move_folder( $old_dir, $new_dir );
		}

		// Links are relative, so files that link to these, and the moved
		// files' own links, need writing again.
		foreach ( array_merge( array( $document_id ), $moved ) as $id ) {
			Folder::queue( $id );
			foreach ( $this->linked( $id ) as $other ) {
				Folder::queue( $other );
			}
		}
	}

	/**
	 * Documents whose files sit under a folder.
	 *
	 * @param string $dir Folder.
	 * @return int[]
	 */
	private function documents_under( string $dir ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Prefix lookup on a protected meta value.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value LIKE %s", FolderPaths::META, $wpdb->esc_like( $dir . '/' ) . '%' ) ) );
	}

	/**
	 * Documents whose files name this one: by a mention, or by a relation.
	 *
	 * @param int $document_id Document ID.
	 * @return int[]
	 */
	private function linked( int $document_id ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Relation values point at this document by ID.
		$related   = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key LIKE %s AND meta_value = %s", 'field-%', (string) $document_id ) );
		$mentioned = array();
		$term_id   = MentionTaxonomy::term_id_for_target( $document_id );
		if ( $term_id > 0 ) {
			$mentioned = get_objects_in_term( $term_id, MentionTaxonomy::TAXONOMY );
		}
		return array_values( array_unique( array_map( 'intval', array_merge( $related, is_array( $mentioned ) ? $mentioned : array() ) ) ) );
	}

	/**
	 * Trashes the document of a file that's gone.
	 *
	 * @param string $path Path in the folder.
	 */
	private function gone( string $path ): void {
		$id = $this->paths->document( $path );
		if ( $id <= 0 || 'trash' === get_post_status( $id ) ) {
			$this->report( $path, 'missing' );
			return;
		}
		if ( $this->edited_inside( get_post( $id ) ) ) {
			// Changed in Cortext after the file went: write it back.
			delete_post_meta( $id, self::FILE_HASH );
			$this->write( $id, true );
			$this->report( $path, 'restored' );
			return;
		}
		$trashed = Folder::paused( static fn() => Abilities::dispatch( 'DELETE', '/wp/v2/crtxt_documents/' . $id ) );
		if ( is_wp_error( $trashed ) ) {
			$this->report( $path, 'failed: ' . $trashed->get_error_message() );
			return;
		}
		update_post_meta( $id, self::WAS, $path );
		delete_post_meta( $id, FolderPaths::META );
		delete_post_meta( $id, self::FILE_HASH );
		delete_post_meta( $id, self::DB_HASH );
		$this->report( $path, 'trashed' );
	}

	/**
	 * New files ordered so what they need exists first: by depth, and
	 * collections first at each depth.
	 *
	 * @param array<string,string> $files Contents by path.
	 * @return string[]
	 */
	public static function creation_order( array $files ): array {
		$paths = array_keys( $files );
		usort(
			$paths,
			static function ( string $a, string $b ) use ( $files ): int {
				$a_collection = str_contains( $files[ $a ], "\n" . Schema::KEY . ':' );
				$b_collection = str_contains( $files[ $b ], "\n" . Schema::KEY . ':' );
				// Outer files first, so a folder's own page exists before what's
				// in it; a collection's rows are always deeper than it.
				return array( substr_count( $a, '/' ), ! $a_collection, $a ) <=> array( substr_count( $b, '/' ), ! $b_collection, $b );
			}
		);
		return $paths;
	}

	/**
	 * The document a file belongs to: by the `id` in it, or by its path.
	 * A file renamed outside Cortext keeps its document through its `id`.
	 *
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function target( string $path, string $contents ): int {
		list( $data ) = FrontMatter::split( $contents );
		$uuid         = DocumentMarkdown::uuid( $data );
		if ( '' !== $uuid ) {
			$ids = get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => array( 'any', 'trash' ),
					'numberposts' => 1,
					'fields'      => 'ids',
					'meta_key'    => Identity::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
					'meta_value'  => $uuid, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				)
			);
			if ( array() !== $ids ) {
				$id     = (int) $ids[0];
				$stored = $this->paths->stored( $id );
				// A copy of a file keeps its `id`; only one of them is the
				// document's.
				if ( '' === $stored || $stored === $path || ! Folder::exists( $stored ) || Folder::same_file( $stored, $path ) ) {
					return $id;
				}
			}
		}
		return $this->paths->document( $path );
	}

	/**
	 * Makes the document for a new file: a row of the collection whose
	 * folder it's in when it names that collection, otherwise a page under
	 * the page whose folder it's in.
	 *
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @return int The new document's ID, or 0.
	 */
	private function create( string $path, string $contents ): int {
		list( $data ) = FrontMatter::split( $contents );
		$title        = is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : self::title_from_path( $path );
		$owner        = $this->owner( $path );
		$traits       = array_map( 'strval', (array) ( $data[ Properties::TRAITS ] ?? array() ) );

		$params = array(
			'status' => 'private',
			'title'  => $title,
		);
		if ( $owner > 0 && Document::is_collection( $owner ) && in_array( Names::title( $owner ), $traits, true ) ) {
			$params['cortext_trait'] = $owner;
		} else {
			$params['parent'] = $owner;
		}
		if ( array() !== Schema::read( $data ) ) {
			// A collection from the start, so its rows, made next, join it.
			$params['cortext_collection'] = true;
		}

		$id = $this->insert(
			$path,
			$params,
			array(
				FolderPaths::META => $path,
				self::IMPORTING   => 'making',
			)
		);
		if ( $id <= 0 ) {
			return 0;
		}
		$this->adopt_uuid( $id, DocumentMarkdown::uuid( $data ) );
		update_post_meta( $id, self::IMPORTING, 'made' );
		return $id;
	}

	/**
	 * Makes a document with meta it has from the start, so a sync cut short
	 * right after knows which file it's for.
	 *
	 * @param string              $path   Path, for the log.
	 * @param array<string,mixed> $params Documents route parameters.
	 * @param array<string,mixed> $meta   Meta.
	 * @return int The new document's ID, or 0.
	 */
	private function insert( string $path, array $params, array $meta ): int {
		$with_meta = static function ( $prepared ) use ( $meta ) {
			if ( ! is_wp_error( $prepared ) ) {
				$prepared->meta_input = $meta;
			}
			return $prepared;
		};
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, $with_meta, 100 );
		try {
			$created = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents', $params );
		} finally {
			remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, $with_meta, 100 );
		}
		if ( is_wp_error( $created ) ) {
			$this->report( $path, 'failed: ' . $created->get_error_message() );
			return 0;
		}
		$this->report( $path, 'created' );
		return (int) $created['id'];
	}

	/**
	 * Whether a document is one a file was being read into, and nobody has
	 * written in it since: it's still empty, or already holds what the file
	 * does.
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function is_unfinished_import( int $id, string $path, string $contents ): bool {
		if ( '' === (string) get_post_meta( $id, self::IMPORTING, true ) ) {
			return false;
		}
		$content = (string) get_post_field( 'post_content', $id );
		$own     = array_filter(
			Blocks::parse( $content ),
			static fn( array $block ): bool => 'core/post-title' !== $block['blockName'] && ! str_starts_with( (string) $block['blockName'], 'cortext/document-' ) && ! ( 'cortext/data-view' === $block['blockName'] && (int) ( $block['attrs']['collectionId'] ?? 0 ) === $id )
		);
		if ( array() === $own ) {
			return true;
		}
		$parsed = ( new DocumentMarkdown( new Links( $this->paths, $path ) ) )->from_markdown( $contents, $id );
		return Blocks::same( $content, $parsed['content'] );
	}

	/**
	 * Decides what to do with a file: apply it, leave it because nothing
	 * changed, or mark a conflict because both sides did.
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @param bool   $force    Apply over changes made in Cortext, as for a
	 *                         file that just made its document.
	 * @return string `apply`, `unchanged` or `conflict`.
	 */
	private function check( int $id, string $path, string $contents, bool $force ): string {
		$stored = $this->paths->stored( $id );
		$moved  = $stored !== $path && ! Folder::same_file( $stored, $path );
		$was    = (string) get_post_meta( $id, self::WAS, true );
		$same   = ! $force && ! $moved && '' === $was && sha1( $contents ) === (string) get_post_meta( $id, self::FILE_HASH, true );
		// A file that went and came back under another name was renamed.
		$was = '' === $was ? $stored : $was;
		delete_post_meta( $id, self::WAS );
		if ( '' !== $was && $was !== $path && ! Folder::same_file( $was, $path ) ) {
			$this->renamed[ $id ] = $was;
		}

		if ( 'trash' === get_post_status( $id ) && $same && in_array( $id, Folder::pending(), true ) ) {
			// Trashed in Cortext while its file was out of reach.
			return $this->write_trashed( $id, $path );
		}
		if ( 'trash' === get_post_status( $id ) ) {
			// Edited after it was trashed in Cortext: bring it back, with
			// what was trashed along with it, at this file.
			$restored = Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/restore' );
			if ( is_wp_error( $restored ) ) {
				return $this->report( $path, 'failed: ' . $restored->get_error_message() );
			}
			$this->paths->store( $id, $path );
			return 'apply';
		}

		if ( 'git' === get_post_meta( $id, self::HELD, true ) ) {
			// The merge was fixed in the file: read it as any other change.
			delete_post_meta( $id, self::HELD );
			delete_post_meta( $id, self::CONFLICT );
		}
		if ( ! $force && '' !== (string) get_post_meta( $id, self::CONFLICT, true ) ) {
			// Waits for someone to pick a side.
			return $this->conflict( $id, $path, $contents );
		}
		if ( $same ) {
			return $this->report( $path, 'unchanged' );
		}
		if ( ! $force && ! $this->is_unfinished_import( $id, $path, $contents ) ) {
			// Changed in Cortext too, or never agreed with this file, like one
			// already in a folder just chosen: there's no telling which wins.
			$agreed = '' !== (string) get_post_meta( $id, self::DB_HASH, true );
			$post   = get_post( $id );
			if ( ( ! $agreed || $this->edited_inside( $post ) ) && $this->markdown( $post, $path, $contents ) !== $contents ) {
				return $this->conflict( $id, $path, $contents );
			}
		}
		if ( $moved ) {
			$this->paths->store( $id, $path );
		}
		return 'apply';
	}



	/**
	 * Applies one pass of a collection file's properties: `create` makes
	 * the new ones but rollups, `rollups` makes the new rollups, and
	 * `settle` updates changed ones, deletes the ones the file no longer
	 * lists and keeps its order.
	 *
	 * @param int    $id       Collection ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @param string $pass     `create`, `rollups` or `settle`.
	 */
	private function apply_schema( int $id, string $path, string $contents, string $pass ): void {
		list( $data ) = FrontMatter::split( $contents );
		$lines        = (array) ( $data[ Schema::KEY ] ?? array() );
		$records      = Schema::read( $data );
		if ( array() === $records ) {
			return;
		}
		// A line that doesn't read as a property, like one with a typo, says
		// nothing about which properties to keep.
		$complete = count( $records ) === count( $lines );

		$schema = new Schema();
		$post   = get_post( $id );

		if ( 'settle' !== $pass ) {
			foreach ( $schema->resolve( $post, $records ) as $name => $field ) {
				if ( $field['id'] > 0 || ( 'rollup' === $field['settings']['type'] ) !== ( 'rollups' === $pass ) ) {
					continue;
				}
				$created = Abilities::dispatch( 'POST', '/cortext/v1/collections/' . $id . '/fields', $this->with_reverse( $field['settings'] ) );
				if ( is_wp_error( $created ) ) {
					$this->report( $path, 'failed: ' . $name . ': ' . $created->get_error_message() );
					continue;
				}
				$field_id = (int) ( $created['id'] ?? 0 );
				$this->adopt_uuid( $field_id, $field['uuid'] );
				$this->save_record_settings( $field_id, $field['settings'] );
			}
			return;
		}

		$current = array();
		foreach ( $schema->records( $post ) as $record ) {
			$current[ (string) ( $record['id'] ?? '' ) ] = $record;
		}
		$resolved = $schema->resolve( $post, $records );
		foreach ( $resolved as $field ) {
			if ( $field['id'] <= 0 ) {
				continue;
			}
			$this->adopt_uuid( $field['id'], $field['uuid'] );
			$before = $current[ (string) get_post_meta( $field['id'], Identity::META_KEY, true ) ] ?? null;
			if ( null !== $before ) {
				$this->update_field( $field['id'], $field['settings'], $before );
			}
		}

		// Properties the file no longer lists.
		$kept = array_values( array_filter( array_column( $resolved, 'id' ) ) );
		if ( ! $complete ) {
			// Noted apart, so the rest of the file still applies.
			$this->report( $path . '#properties', 'skipped: a property line couldn\'t be read, so no property was deleted' );
		}
		foreach ( Document::collection_field_ids( $id ) as $field_id ) {
			if ( $complete && ! in_array( $field_id, $kept, true ) ) {
				Abilities::dispatch( 'DELETE', '/wp/v2/crtxt_fields/' . $field_id, array( 'force' => true ) );
			}
		}

		// The file's order.
		$all = Document::collection_field_ids( $id );
		if ( array_values( array_intersect( $all, $kept ) ) !== $kept || count( $all ) !== count( $kept ) ) {
			delete_post_meta( $id, 'cortext_fields' );
			foreach ( array_merge( $kept, array_values( array_diff( $all, $kept ) ) ) as $field_id ) {
				add_post_meta( $id, 'cortext_fields', $field_id );
			}
		}
	}

	/**
	 * A new relation's settings with its other side's, from the other
	 * collection's file, so both sides come back as they were.
	 *
	 * @param array<string,mixed> $settings Relation settings.
	 * @return array<string,mixed>
	 */
	private function with_reverse( array $settings ): array {
		if ( 'relation' !== $settings['type'] || '' === ( $settings['reverse_title'] ?? '' ) ) {
			return $settings;
		}
		$other = Names::title( (int) ( $settings['related_collection_id'] ?? 0 ) );
		foreach ( $this->schemas[ $other ] ?? array() as $record ) {
			if ( ( $record['name'] ?? '' ) === $settings['reverse_title'] && 'relation' === ( $record['type'] ?? '' ) ) {
				$settings['reverse_multiple'] = \Cortext\Relations::is_truthy( $record['multiple'] ?? true );
				if ( isset( $record['description'] ) ) {
					$settings['reverse_description'] = (string) $record['description'];
				}
			}
		}
		return $settings;
	}

	/**
	 * Saves the settings of an existing property that differ from what it
	 * has.
	 *
	 * @param int                 $field_id Field ID.
	 * @param array<string,mixed> $settings Settings from the file.
	 * @param array<string,mixed> $before   The property's record now.
	 */
	private function update_field( int $field_id, array $settings, array $before ): void {
		$base = '/cortext/v1/fields/' . $field_id;
		if ( ( $before['name'] ?? '' ) !== $settings['title'] ) {
			Abilities::dispatch( 'POST', '/wp/v2/crtxt_fields/' . $field_id, array( 'title' => $settings['title'] ) );
		}
		if ( ( $before['type'] ?? '' ) !== $settings['type'] ) {
			Abilities::dispatch( 'POST', $base . '/convert', array( 'type' => $settings['type'] ) );
		}
		if ( isset( $settings['options'] ) && ( $before['options'] ?? null ) !== $settings['options'] ) {
			Abilities::dispatch( 'POST', $base . '/options', array( 'options' => $settings['options'] ) );
		}
		if ( isset( $settings['expression'] ) && ( $before['formula'] ?? null ) !== $settings['expression'] ) {
			Abilities::dispatch( 'POST', $base . '/formula', array( 'expression' => $settings['expression'] ) );
		}
		if ( 'rollup' === $settings['type'] ) {
			$rollup = array_intersect_key( $settings, array_flip( array( 'rollup_relation_field_id', 'rollup_target_field_id', 'rollup_aggregator' ) ) );
			$now    = array(
				'rollup_relation_field_id' => (int) get_post_meta( $field_id, 'rollup_relation_field_id', true ),
				'rollup_target_field_id'   => (int) get_post_meta( $field_id, 'rollup_target_field_id', true ),
				'rollup_aggregator'        => (string) get_post_meta( $field_id, 'rollup_aggregator', true ),
			);
			if ( array_diff_assoc( $rollup, $now ) !== array() ) {
				Abilities::dispatch( 'POST', $base . '/rollup', $rollup );
			}
		}
		$this->save_record_settings( $field_id, $settings );
	}

	/**
	 * Saves the settings that live on the field's REST record.
	 *
	 * @param int                 $field_id Field ID.
	 * @param array<string,mixed> $settings Settings.
	 */
	private function save_record_settings( int $field_id, array $settings ): void {
		$meta = array();
		foreach ( self::RECORD_SETTINGS as $key ) {
			$value = $settings[ $key ] ?? '';
			$value = is_array( $value ) ? (string) wp_json_encode( $value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) : (string) $value;
			if ( (string) get_post_meta( $field_id, $key, true ) !== $value ) {
				$meta[ $key ] = $value;
			}
		}
		if ( array() !== $meta ) {
			Abilities::dispatch( 'POST', '/wp/v2/crtxt_fields/' . $field_id, array( 'meta' => $meta ) );
		}
	}

	/**
	 * Applies a file to its document: collections, then title, content,
	 * icon, cover, parent and properties, then whether it's archived.
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function apply( int $id, string $path, string $contents ): void {
		$reader = new DocumentMarkdown( new Links( $this->paths, $path, $this->renamed[ $id ] ?? '' ) );
		$parsed = $reader->from_markdown( $contents, $id );

		$now    = ( new Documents() )->membership_ids( $id );
		$add    = array_values( array_diff( $parsed['collections'], $now ) );
		$remove = array_values( array_diff( $now, $parsed['collections'] ) );
		if ( array() !== $add || array() !== $remove ) {
			Abilities::dispatch(
				'PATCH',
				'/cortext/v1/documents/' . $id . '/traits',
				array(
					'add'    => $add,
					'remove' => $remove,
				)
			);
			// Properties of collections just joined resolve only now.
			$parsed = $reader->from_markdown( $contents, $id );
		}

		$post  = get_post( $id );
		$title = $parsed['title'] ?? self::title_from_path( $path );
		if ( isset( $this->renamed[ $id ] ) && basename( $path ) !== basename( $this->paths->path( $post ) ) && $title === $post->post_title ) {
			// Renamed outside Cortext without touching the title: the file
			// name is the new title.
			$title = self::title_from_path( $path );
		}

		// A locked document takes no edits: unlock it while the file's
		// changes go in, and lock it again after if the file says so.
		if ( DocumentFreeze::is_frozen( $id ) ) {
			Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/unfreeze' );
		}

		$meta = array( DocumentIdentity::META_KEY => $parsed['icon'] ) + self::changed_meta( $id, $parsed['meta'] );
		if ( Document::is_collection( $id ) ) {
			$meta[ Document::SINGULAR_NAME_META ] = $parsed['singular'];
			if ( null !== $parsed['layout'] ) {
				$meta['cortext_detail_layout'] = $parsed['layout'];
			}
			if ( ! in_array( 'kind_of', $parsed['unread'], true ) && TraitHierarchy::parents( $id ) !== $parsed['kind_of'] ) {
				Abilities::dispatch( 'PUT', '/cortext/v1/documents/' . $id . '/kind-of', array( 'collection_ids' => $parsed['kind_of'] ) );
			}
		}
		$params = array(
			'title'          => $title,
			'content'        => $parsed['content'],
			'featured_media' => $parsed['cover'],
			'meta'           => $meta,
		);
		if ( '' !== $parsed['created'] ) {
			$params['date_gmt'] = $parsed['created'];
		}
		$status = (string) get_post_status( $id );
		if ( ! $parsed['archived'] && Documents::STATUS_ARCHIVED !== $status && $parsed['status'] !== $status ) {
			$params['status'] = $parsed['status'];
		}
		if ( DocumentPlacement::is_in_tree( $id ) ) {
			$params['parent'] = $this->owner( $path );
		}
		$saved = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, $params );
		if ( is_wp_error( $saved ) ) {
			$this->report( $path, 'failed: ' . $saved->get_error_message() );
			if ( $parsed['frozen'] ) {
				Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/freeze' );
			}
			return;
		}

		$this->apply_author( $id, $parsed['author'] );
		if ( array() !== $parsed['unresolved'] ) {
			$this->report(
				$path . '#properties',
				/* translators: %s: property names. */
				sprintf( 'skipped: couldn\'t read or find what %s says, so it stayed as it was', implode( ', ', $parsed['unresolved'] ) )
			);
		}

		$archived = Documents::STATUS_ARCHIVED === get_post_status( $id );
		if ( $parsed['archived'] !== $archived ) {
			Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . ( $parsed['archived'] ? '/archive' : '/unarchive' ) );
		}
		if ( $parsed['frozen'] ) {
			Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/freeze' );
		}
		$this->unread[ $id ] = array_merge( $parsed['unread'], $this->unread_settings( $id, $contents ) );
		$this->changed[]     = $id;
		self::bump_revision( $id );
		$this->report( $path, 'applied' );
	}

	/**
	 * Entries for a collection's settings that weren't read: all of them in
	 * a file that isn't a collection's, and `properties` when some of its
	 * lines don't read as one.
	 *
	 * @param int    $id       Document ID.
	 * @param string $contents File contents.
	 * @return string[]
	 */
	private function unread_settings( int $id, string $contents ): array {
		list( $data ) = FrontMatter::split( $contents );
		if ( ! Document::is_collection( $id ) ) {
			return array_values( array_filter( array( 'singular', 'kind_of', 'layout', Schema::KEY ), static fn( string $name ): bool => isset( $data[ $name ] ) ) );
		}
		return count( Schema::read( $data ) ) === count( (array) ( $data[ Schema::KEY ] ?? array() ) ) ? array() : array( Schema::KEY );
	}

	/**
	 * Remembers that a document and its file agree after applying the
	 * file. One without its document's `id` gets it; the rest stays as the
	 * person wrote it.
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function settle( int $id, string $path, string $contents ): void {
		if ( str_starts_with( $this->log[ $path ] ?? '', 'failed' ) ) {
			return;
		}
		$post         = get_post( $id );
		list( $data ) = FrontMatter::split( $contents );
		$uuid         = (string) get_post_meta( $id, Identity::META_KEY, true );
		if ( DocumentMarkdown::uuid( $data ) !== $uuid ) {
			// Only the `id` line is added; what the person wrote stays.
			$with_id = FrontMatter::with_entry( $contents, DocumentMarkdown::id_entry( $data ), $uuid );
			if ( 'written' === Folder::write( $path, $with_id, sha1( $contents ) ) ) {
				$contents = $with_id;
			}
		}
		$this->agree( $post, $contents );
		$this->remember_unread( $post, $this->unread[ $id ] ?? array() );
	}

	/**
	 * Gives a document the author its file names, when that person exists
	 * and the owner may hand other people's documents around.
	 *
	 * @param int    $id    Document ID.
	 * @param string $login Author's login from the file.
	 */
	private function apply_author( int $id, string $login ): void {
		$author = '' === $login ? false : get_user_by( 'login', $login );
		if ( ! $author || (int) get_post_field( 'post_author', $id ) === (int) $author->ID || ! current_user_can( 'edit_others_posts' ) ) {
			return;
		}
		wp_update_post(
			array(
				'ID'          => $id,
				'post_author' => (int) $author->ID,
			)
		);
	}

	/**
	 * Puts a document's relation values in its file's order, when they
	 * hold the same documents in another order.
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function keep_relation_order( int $id, string $path, string $contents ): void {
		$parsed = ( new DocumentMarkdown( new Links( $this->paths, $path ) ) )->from_markdown( $contents, $id );
		foreach ( $parsed['meta'] as $key => $value ) {
			if ( ! is_array( $value ) || ! preg_match( '/^field-(\d+)$/', $key, $match ) || 'relation' !== get_post_meta( (int) $match[1], 'type', true ) ) {
				continue;
			}
			$wanted = array_map( 'intval', $value );
			$stored = \Cortext\Relations::relation_values( $id, (int) $match[1] );
			if ( $stored === $wanted || array_diff( $stored, $wanted ) !== array() || array_diff( $wanted, $stored ) !== array() ) {
				continue;
			}
			delete_post_meta( $id, $key );
			foreach ( $wanted as $target ) {
				add_post_meta( $id, $key, $target );
			}
		}
	}

	/**
	 * Property meta without clearing what's already empty: the route
	 * refuses to clear a value it can't read, and there's nothing to do.
	 *
	 * @param int                 $id   Document ID.
	 * @param array<string,mixed> $meta Meta by key.
	 * @return array<string,mixed>
	 */
	private static function changed_meta( int $id, array $meta ): array {
		return array_filter(
			$meta,
			static function ( $value, string $key ) use ( $id ): bool {
				$empty = null === $value || '' === $value || array() === $value;
				return ! $empty || array() !== array_filter( get_post_meta( $id, $key, false ), static fn( $stored ): bool => '' !== $stored && null !== $stored );
			},
			ARRAY_FILTER_USE_BOTH
		);
	}

	/**
	 * Gives a field the UUID its file record has, when no other post has
	 * it, so the record keeps pointing at it.
	 *
	 * @param int    $field_id Field ID.
	 * @param string $uuid     UUID from the file.
	 */
	private function adopt_uuid( int $field_id, string $uuid ): void {
		if ( $field_id <= 0 || '' === $uuid || (string) get_post_meta( $field_id, Identity::META_KEY, true ) === $uuid || $this->uuid_taken( $uuid, $field_id ) ) {
			return;
		}
		delete_post_meta( $field_id, Identity::META_KEY );
		add_post_meta( $field_id, Identity::META_KEY, $uuid, true );
	}

	/**
	 * Whether another post already has a UUID.
	 *
	 * @param string $uuid    UUID.
	 * @param int    $post_id Post that may have it.
	 */
	private function uuid_taken( string $uuid, int $post_id ): bool {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Uniqueness check across post types.
		return (bool) $wpdb->get_var( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value = %s AND post_id <> %d LIMIT 1", Identity::META_KEY, $uuid, $post_id ) );
	}

	/**
	 * The document whose folder a file sits in, or 0 at the root.
	 *
	 * @param string $path Path in the folder.
	 */
	private function owner( string $path ): int {
		$dir = FolderPaths::dir( $path );
		if ( '' === $dir ) {
			return 0;
		}
		$owner = $this->paths->document( $dir . '.md' );
		return $owner > 0 ? $owner : $this->folder_page( $dir );
	}

	/**
	 * The page standing for a folder that has no file of its own, as in a
	 * folder from elsewhere (`Projects/Ideas.md` without
	 * `Projects.md`). It's made, with the folders around it, so its files
	 * keep their place, and it gets a file only once it holds something
	 * besides its title: the folder stays as the person had it.
	 *
	 * @param string $dir Folder, relative to the root.
	 * @return int Page ID, or 0.
	 */
	private function folder_page( string $dir ): int {
		if ( Folder::exists( $dir . '.md' ) ) {
			// Its file is there but not read yet; it becomes the page.
			return 0;
		}
		$id = $this->insert(
			$dir . '/',
			array(
				'status' => 'private',
				'title'  => basename( $dir ),
				'parent' => $this->owner( $dir ),
			),
			array(
				FolderPaths::META => $dir . '.md',
				self::FOLDER_ONLY => '1',
			)
		);
		if ( $id > 0 ) {
			update_post_meta( $id, self::DB_HASH, ( new DocumentMarkdown() )->fingerprint( get_post( $id ) ) );
		}
		return $id;
	}

	/**
	 * Every document, by ID.
	 *
	 * @param string[] $statuses Statuses.
	 * @return int[]
	 */
	private function documents( array $statuses = array( 'any' ) ): array {
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => $statuses,
					'numberposts' => -1,
					'fields'      => 'ids',
					'orderby'     => 'ID',
					'order'       => 'ASC',
				)
			)
		);
	}

	/**
	 * Whether a path is inside a hidden folder, like the trash.
	 *
	 * @param string $path Path in the folder.
	 */
	private function is_hidden( string $path ): bool {
		foreach ( explode( '/', $path ) as $part ) {
			if ( str_starts_with( $part, '.' ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * A title from a file name.
	 *
	 * @param string $path Path in the folder.
	 */
	private static function title_from_path( string $path ): string {
		return (string) preg_replace( '/\.md$/i', '', basename( $path ) );
	}

	/**
	 * Logs what happened to a path and returns it.
	 *
	 * @param string $path   Path.
	 * @param string $status What happened.
	 */
	private function report( string $path, string $status ): string {
		$this->log[ $path ] = $status;
		return $status;
	}
}
