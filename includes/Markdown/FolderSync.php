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
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Editor\RevisionThrottle;
use Cortext\Fields\UniqueIdField;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\CascadeBatch;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\PostType\TrashCascade;
use Cortext\Relations;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\MentionTaxonomy;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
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

	/**
	 * On a document: why its file is held. `git` for a merge to fix,
	 * `refused` when the folder's owner may not make the file's changes.
	 */
	public const HELD = '_cortext_file_held';

	/**
	 * On a document a file is being read into, until they agree: `made` for
	 * a new one until its content goes in, `reading` while a changed file
	 * goes in, and `read:` with the file's fingerprint once it has. Tells whoever goes on after a cut that the document and
	 * its file differ because of that, not because someone edited it; an
	 * edit in Cortext takes it away (see `edited()`).
	 */
	public const IMPORTING = '_cortext_file_importing';

	/**
	 * On a document: fingerprint of the file being written, set just before.
	 * A write cut short before the two agreed isn't an edit made outside.
	 */
	private const WRITING = '_cortext_file_writing';

	/** On a document: a name one of its properties had when its file was written. */
	public const OLD_NAME = '_cortext_file_old_name';

	/** Metas that say how a document and its file stand. */
	private const METAS = array( FolderPaths::META, FolderPaths::FORMER, self::FILE_HASH, self::DB_HASH, self::CONFLICT, self::HELD, self::FOLDER_ONLY, self::IMPORTING, self::WRITING, self::WAS, self::READ_HASH, self::TEXT_HASH, self::UNREAD, self::OLD_NAME, FolderOrder::UNPLACED, FolderTemplates::META, FolderFiles::PATH, FolderFiles::STATE, FolderFiles::FORMER, FolderFiles::WAITING );

	/**
	 * What reading files goes through, one pass over them each, so names
	 * resolve: every new document exists before any content goes in, and
	 * every property before any value, and every image before the text that
	 * shows it. See `advance()`.
	 */
	private const PHASES = array( 'claim', 'gone', 'make', 'check', 'create', 'rollups', 'settle', 'images', 'apply', 'finish' );

	/** The phases that only look at collections' files. */
	private const COLLECTION_PHASES = array( 'check', 'create', 'rollups', 'settle' );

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

	/** What the document held when its file last went in. */
	private const READ_HASH = '_cortext_file_read';

	/**
	 * Fingerprint of a file's text when it last agreed with its document,
	 * without where its links go.
	 */
	private const TEXT_HASH = '_cortext_file_text';

	/** In `FolderOrder::UNPLACED`, until it's known which lists it's in. */
	private const NEW_ONE = 'new';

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
	 * settings. Null until they're needed.
	 *
	 * @var array<string,array<int,array<string,mixed>>>|null
	 */
	private ?array $schemas = null;

	/**
	 * Rows by their number, for each ID property files have given one of.
	 *
	 * @var array<int,array<int,int>>
	 */
	private array $numbers = array();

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

	/**
	 * Images with a new look, and the documents that show them. Nothing in
	 * those changed, so an open one with unsaved edits just keeps them.
	 *
	 * @var int[]
	 */
	public array $images = array();

	/**
	 * See `$images`.
	 *
	 * @var int[]
	 */
	public array $looks = array();

	public function __construct( ?FolderPaths $paths = null ) {
		$this->paths = $paths ?? new FolderPaths();
	}

	/**
	 * Writes a document's file. A file edited outside Cortext since they
	 * last agreed isn't overwritten unless `$force`; the document is marked
	 * as in conflict instead.
	 *
	 * @param int                  $document_id Document ID.
	 * @param bool                 $force       Overwrite a file edited outside
	 *                                          Cortext.
	 * @param callable():bool|null $more        Whether there's time for more.
	 *                                          All of it when left out.
	 * @return string What happened: written, unchanged, conflict, trashed,
	 *                skipped, or `later` when its files took all the time.
	 */
	public function write( int $document_id, bool $force = false, ?callable $more = null ): string {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type || 'auto-draft' === $post->post_status ) {
			return 'skipped';
		}

		$old = $this->paths->stored( $document_id );
		if ( ! Folder::can_read( $document_id ) ) {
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

		if ( ! $force && '' !== $old && '' !== (string) get_post_meta( $document_id, self::IMPORTING, true ) ) {
			// Its file is still to be read in.
			return $this->report( $old, 'unchanged' );
		}

		$path = $this->paths->path( $post );
		if ( '' !== $old && $old !== $path ) {
			if ( ! $force && $this->edited_outside( $document_id, $old ) ) {
				return $this->leave( $post, $old );
			}
			$with_page = $this->follows_its_page( $old, $path );
			$this->move( $document_id, $old, $path, $with_page );
			if ( $with_page && ! $force && ! $this->edited_inside( $post ) ) {
				$this->paths->store( $document_id, $path );
				return $this->report( $path, 'written' );
			}
		}
		$this->paths->store( $document_id, $path );
		// Its path can be there before its file, for what's inside it or links to it.
		if ( '' === (string) get_post_meta( $document_id, self::FILE_HASH, true ) && ! FolderWork::is_reading() ) {
			Folder::mark_lists( $document_id );
		}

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
		// A file Cortext never agreed with, like one already in a folder just
		// chosen, isn't overwritten either: there's no telling which is newer.
		$known = '' !== (string) get_post_meta( $document_id, self::FILE_HASH, true ) || ( null !== $current && $this->agrees( $document_id, sha1( $current ) ) );
		if ( null !== $current ) {
			$this->respect( $post, $current );
		}
		if ( null !== $current && ! $known && ! $force ) {
			// To compare them, the file's images have to be known too.
			$this->as_owner(
				function () use ( $document_id, $path, $current ): void {
					do {
						$is_done = $this->bring_files( $document_id, $path, $current );
					} while ( ! $is_done );
				}
			);
		}
		if ( null !== $more && ! FolderFiles::put( $document_id, $more ) ) {
			return 'later';
		}
		// Laid over the file, so what Cortext doesn't own in it stays.
		FolderFiles::$failed = 0;
		$output              = $this->markdown( $post, $path, $current );
		if ( FolderFiles::$failed > 0 ) {
			// One of its images couldn't be copied: no links to what isn't there.
			return $this->report( $path, 'failed' );
		}
		if ( null !== $current && ! $force && ! $known && $this->says_the_same( $document_id, $path, $current, $output ) ) {
			// Same thing in other words: leave it as the person wrote it,
			// unless Cortext has something to add.
			$known  = true;
			$output = ( new DocumentMarkdown() )->leaves_out( $post, $current ) ? $output : $current;
		}
		if ( null !== $current && ! $force && $current !== $output && ! $known ) {
			return $this->conflict( $document_id, $path, $current );
		}
		if ( null !== $current && ! $force && $current !== $output && $this->edited_outside( $document_id, $path, $current ) ) {
			return $this->leave( $post, $path, $current );
		}

		if ( $current !== $output ) {
			update_post_meta( $document_id, self::WRITING, sha1( $output ) );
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
	 * files and trashing the documents of files that are gone, all at once.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @param bool     $force Apply files even over changes made in Cortext.
	 * @return array<string,string> What happened to each path.
	 */
	public function ingest( array $paths, bool $force = false ): array {
		if ( ! Folder::is_ready() ) {
			// An unmounted or moved folder isn't a folder of deleted files.
			$this->report( Folder::root(), 'missing' );
			return $this->log;
		}
		return Folder::locked(
			function () use ( $paths, $force ): array {
				$yes = static fn(): bool => true;
				while ( array() !== $paths ) {
					$job = $this->job( $paths );
					do {
						$is_done = $this->advance( $job, $yes, $yes, $force );
					} while ( ! $is_done );
					$paths = $job['again'];
				}
				return $this->log;
			}
		);
	}

	/**
	 * The work of reading some files, which `advance()` does a bit at a
	 * time: which phase it's in, how far, the files with their kind (`file`,
	 * `collection`, `missing` or `held`, known once claimed), the folders of
	 * pages that are held, and the files to read again after.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @return array{phase:int,at:int,files:array<int,array{0:string,1:string}>,waiting:string[],again:string[]}
	 */
	public function job( array $paths ): array {
		return array(
			'phase'   => 0,
			'at'      => 0,
			'files'   => self::creation_order( array_map( static fn( string $path ): array => array( $path, 'file' ), $this->with_unread_around( $paths ) ) ),
			'waiting' => array(),
			'again'   => array(),
		);
	}

	/**
	 * About how many files a job has left.
	 *
	 * @param array<string,mixed> $job Job.
	 */
	public static function left( array $job ): int {
		$files = count( $job['files'] );
		return max( 1, (int) ceil( $files - ( $job['phase'] * $files + $job['at'] ) / count( self::PHASES ) ) );
	}

	/**
	 * Goes on with a job, as the folder's owner. New documents are made
	 * first, collections before the rest and parents before what they hold,
	 * so relations and links between them resolve.
	 *
	 * Doing any part of it twice changes nothing, so a job cut short can go
	 * on from the last place that was saved, or start again.
	 *
	 * @param array<string,mixed>   $job   Job, brought up to date.
	 * @param callable():bool       $more  Whether there's time for more.
	 * @param callable(string):bool $begin Says which file comes next; false
	 *                                     leaves it out.
	 * @param bool                  $force Apply files even over changes made
	 *                                     in Cortext.
	 * @return bool Whether it's done.
	 */
	public function advance( array &$job, callable $more, callable $begin, bool $force = false ): bool {
		$read = function () use ( &$job, $more, $begin, $force ): bool {
			$this->schemas = null;
			$did           = false;
			while ( isset( self::PHASES[ $job['phase'] ] ) ) {
				$phase = self::PHASES[ $job['phase'] ];
				// Reading can add files along the way.
				while ( isset( $job['files'][ $job['at'] ] ) ) {
					list( $path, $kind ) = $job['files'][ $job['at'] ];
					if ( ! $this->concerns( $phase, $kind ) ) {
						++$job['at'];
						continue;
					}
					if ( $did && ! $more() ) {
						return false;
					}
					if ( $begin( $phase . ':' . $path ) ) {
						if ( ! $this->read_file( $job, $phase, $path, $force ) ) {
							return false;
						}
					} elseif ( 'images' === $phase ) {
						// Its text can do without.
						$this->report( $path . '#images', 'failed: one of its images stopped Cortext' );
					} else {
						$job['files'][ $job['at'] ][1] = 'held';
						$this->report( $path, 'failed: it stopped Cortext' );
					}
					$did = true;
					++$job['at'];
				}
				if ( 'gone' === $phase ) {
					$job['files'] = self::creation_order( $job['files'] );
				}
				if ( 'settle' === $phase ) {
					// Property meta is registered on `init`; properties made
					// above need theirs now, or their values are dropped.
					( new Document() )->register_field_meta();
				}
				++$job['phase'];
				$job['at'] = 0;
			}
			return true;
		};
		// Rows get their numbers from their files, and new ones the next, after
		// all of them.
		$numbered = static fn(): bool => UniqueIdField::waiting( $read );
		return $this->as_owner( static fn(): bool => Folder::reading( static fn(): bool => DocumentWriteGuard::allowing_archived( $numbered ) ) );
	}

	/**
	 * Whether a phase has something to do with a kind of file.
	 *
	 * @param string $phase Phase.
	 * @param string $kind  Kind (see `job()`).
	 */
	private function concerns( string $phase, string $kind ): bool {
		if ( 'claim' === $phase ) {
			return true;
		}
		if ( 'gone' === $phase ) {
			return 'missing' === $kind;
		}
		return 'collection' === $kind || ( 'file' === $kind && ! in_array( $phase, self::COLLECTION_PHASES, true ) );
	}

	/**
	 * Takes one file through one phase. See `PHASES`.
	 *
	 * @param array<string,mixed> $job   Job, brought up to date.
	 * @param string              $phase Phase.
	 * @param string              $path  Path in the folder.
	 * @param bool                $force Apply the file even over changes made
	 *                                   in Cortext.
	 * @return bool False to take it through the same phase again.
	 */
	private function read_file( array &$job, string $phase, string $path, bool $force ): bool {
		if ( 'claim' === $phase ) {
			$job['files'][ $job['at'] ][1] = $this->claim( $job['waiting'], $path );
			return true;
		}
		if ( 'gone' === $phase ) {
			// A document whose file was renamed or moved outside Cortext was
			// claimed by the file it's in now, so nothing has this path.
			$inner_files = $this->gone( $path );
			foreach ( $inner_files ?? array() as $inner ) {
				$job['files'][] = array( $inner, $this->claim( $job['waiting'], $inner ) );
			}
			return null !== $inner_files;
		}

		$contents = Folder::read( $path );
		if ( null === $contents ) {
			if ( 'apply' === $phase && ! Folder::exists( $path ) ) {
				// It went while the others were being read.
				$this->gone( $path );
			}
			return true;
		}
		$id = $this->target( $path, $contents );

		if ( 'make' === $phase ) {
			if ( $id <= 0 && $this->create( $path, $contents ) <= 0 && ! isset( $this->log[ $path ] ) ) {
				$this->report( $path, 'failed' );
			}
			return true;
		}
		if ( $id <= 0 ) {
			return true;
		}

		$state = (string) get_post_meta( $id, self::IMPORTING, true );
		if ( '' === $contents && '' === $state && ! $force ) {
			// Other apps empty a file before they write it again, so this one
			// is halfway through a save.
			return true;
		}
		if ( 'images' === $phase ) {
			return $this->is_read( $id, $contents ) || ( ! $force && '' !== (string) get_post_meta( $id, self::CONFLICT, true ) ) || $this->bring_files( $id, $path, $contents );
		}
		if ( 'check' === $phase || 'apply' === $phase ) {
			if ( $this->is_read( $id, $contents ) ) {
				return true;
			}
			$what = $this->check( $id, $path, $contents, $force );
			if ( 'apply' !== $what ) {
				return 'again' !== $what;
			}
			if ( '' === $state || str_starts_with( $state, 'read:' ) ) {
				update_post_meta( $id, self::IMPORTING, 'reading' );
			}
			if ( 'check' === $phase ) {
				return true;
			}
			// In one piece: read twice, a file renamed outside Cortext would
			// give its document the old title back.
			Folder::whole(
				function () use ( $id, $path, $contents, $state ): void {
					if ( $this->apply( $id, $path, $contents ) ) {
						update_post_meta( $id, self::IMPORTING, 'read:' . sha1( $contents ) );
					} elseif ( 'made' !== $state ) {
						// The file has changes the document can't take, so it
						// waits for someone to pick a side instead of being
						// written over.
						$this->hold_refused( $id, $contents );
					}
				}
			);
			return true;
		}

		if ( 'finish' === $phase ) {
			if ( $this->is_read( $id, $contents ) ) {
				$refused = Folder::whole( fn(): ?WP_Error => $this->apply_archived( $id, $contents ) );
				if ( null === $refused ) {
					Folder::whole( fn() => $this->number_rows( $id ) );
					Folder::whole( fn() => $this->place_new( $id ) );
					$this->settle( $id, $path, $contents );
				} else {
					$this->hold_refused( $id, $contents );
					$this->report( $path, 'failed: ' . $refused->get_error_message() );
				}
			} elseif ( str_starts_with( $state, 'read:' ) ) {
				// Changed again since it was read.
				$job['again'][] = $path;
			}
			return true;
		}

		// The phases for properties: only of collections whose file is going in.
		if ( '' !== $state ) {
			$this->schemas = $this->schemas ?? $this->read_schemas( $job['files'] );
			// In one piece: a relation with only one of its sides doesn't work.
			Folder::whole( fn() => $this->apply_schema( $id, $path, $contents, $phase ) );
		}
		return true;
	}

	/**
	 * Brings the next image a file shows into the media library. One that
	 * can't come in keeps its link.
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @return bool Whether there are no more.
	 */
	private function bring_files( int $id, string $path, string $contents ): bool {
		$links = new Links( $this->paths, $path, $this->was( $id, $path ) );
		( new DocumentMarkdown( $links ) )->from_markdown( $contents, $id );
		$wanted = array_unique( $links->wanted );
		while ( array() !== $wanted ) {
			if ( FolderFiles::import( array_shift( $wanted ), $id ) > 0 ) {
				// With it there, its caption can name another.
				return false;
			}
		}
		return true;
	}

	/**
	 * Sees to something that happened to an image in the folder, or to
	 * someone a file names who's here now.
	 *
	 * @param string $item What, from `FolderFiles::news()` or `Logins::news()`.
	 * @return string[] Files to read again.
	 */
	public function attachment_changed( string $item ): array {
		list( $what, $which ) = explode( ':', $item, 2 );
		return $this->as_owner(
			function () use ( $what, $which ): array {
				$again = array();
				if ( 'gone' === $what ) {
					FolderFiles::follow( $which );
				} elseif ( 'people' === $what ) {
					$again[] = $this->read_again( (int) $which );
				} elseif ( 'waiting' === $what ) {
					$again[] = $this->find_files( (int) $which );
				} else {
					$apart = function ( int $id ) use ( &$again ): void {
						array_push( $again, ...array_map( array( $this, 'read_again' ), FolderFiles::used_by( $id ) ) );
					};
					$image = FolderFiles::take( $which, $apart );
					if ( $image > 0 ) {
						$this->show_new_look( $image );
					}
				}
				return array_values( array_filter( $again ) );
			}
		);
	}

	/**
	 * Has the documents and templates that show an image edited outside show
	 * it as it is now. That's not an edit of theirs.
	 *
	 * @param int $image Attachment ID.
	 */
	private function show_new_look( int $image ): void {
		global $wpdb;
		FolderFiles::make_sizes( $image );
		foreach ( FolderFiles::used_by( $image ) as $id ) {
			$post    = get_post( $id );
			$content = FolderFiles::current( $post->post_content );
			Folder::whole(
				function () use ( $wpdb, $id, $post, $content ): void {
					$is_document = Document::POST_TYPE === $post->post_type;
					$is_edited   = $is_document ? $this->edited_inside( $post ) : FolderTemplates::is_edited( $post );
					$has_new     = Folder::paused( static fn(): bool => FolderFiles::refresh_texts( $id ) );
					if ( $content !== $post->post_content || $has_new ) {
						// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Not an edit: no version, date or hooks.
						$wpdb->update( $wpdb->posts, array( 'post_content' => $content ), array( 'ID' => $id ) );
						clean_post_cache( $id );
						if ( ! $is_document ) {
							FolderTemplates::settle( $id, $is_edited );
						} elseif ( ! $is_edited && '' !== (string) get_post_meta( $id, self::DB_HASH, true ) ) {
							$was   = get_post_meta( $id, self::DB_HASH, true );
							$print = ( new DocumentMarkdown() )->fingerprint( get_post( $id ) );
							update_post_meta( $id, self::DB_HASH, $print );
							update_post_meta( $id, self::READ_HASH, $print, $was );
						}
						// A block kept whole says the size of the one it has.
						Folder::mark( $is_document ? array( $id ) : array() );
					}
				}
			);
			$this->looks[] = $id;
		}
		$this->images[] = $image;
		FolderFiles::is_shown( $image );
	}

	/**
	 * Brings in the images a file was waiting for, if any is there now.
	 *
	 * @param int $id Document or template ID.
	 * @return string|null Its file, to be read again.
	 */
	private function find_files( int $id ): ?string {
		$is_document = Document::POST_TYPE === get_post_type( $id );
		$path        = $is_document ? $this->paths->stored( $id ) : FolderTemplates::file( $id );
		$waiting     = (array) get_post_meta( $id, FolderFiles::WAITING, true );
		$contents    = '' === $path ? null : Folder::read( $path );
		if ( null === $contents ) {
			return null;
		}
		$finds = fn( string $address ): bool => ( new Links( $this->paths, $path, $this->was( $id, $path ) ) )->finds_file( $address );
		if ( array() === array_filter( $waiting, $finds ) ) {
			// One too large to copy only changes the notice about it.
			$links   = new Links( $this->paths, $path, $this->was( $id, $path ) );
			$content = $is_document ? ( new DocumentMarkdown( $links ) )->from_markdown( $contents, $id )['content'] : ( new MarkdownToBlocks( $links ) )->convert( FrontMatter::split( $contents )[1] );
			return LargeFile::in( $content ) === LargeFile::in( get_post( $id )->post_content ) ? null : $this->read_again( $id );
		}
		if ( $is_document ) {
			do {
				$is_done = $this->bring_files( $id, $path, $contents );
			} while ( ! $is_done );
			$links = new Links( $this->paths, $path, $this->was( $id, $path ) );
			( new DocumentMarkdown( $links ) )->from_markdown( $contents, $id );
			if ( count( array_unique( array_merge( $links->missing, $links->wanted ) ) ) >= count( $waiting ) ) {
				// It couldn't come in.
				return null;
			}
		}
		return $this->read_again( $id );
	}

	/**
	 * Has a file read again though it's the same, because what its links
	 * find isn't. Not when its document has edits to write first.
	 *
	 * @param int $id Document or template ID.
	 * @return string|null Its path, for a document's.
	 */
	private function read_again( int $id ): ?string {
		if ( Document::POST_TYPE !== get_post_type( $id ) ) {
			FolderTemplates::read_again( $id );
			return null;
		}
		$path = $this->paths->stored( $id );
		if ( '' === $path || 'trash' === get_post_status( $id ) || '' !== (string) get_post_meta( $id, self::CONFLICT, true ) || $this->edited_inside( get_post( $id ) ) ) {
			return null;
		}
		if ( '' === (string) get_post_meta( $id, self::IMPORTING, true ) && ! $this->edited_outside( $id, $path ) ) {
			update_post_meta( $id, self::IMPORTING, 'reading' );
		}
		return $path;
	}

	/**
	 * Has a file wait for someone to pick a side, because the document
	 * can't take its changes.
	 *
	 * @param int    $id       Document ID.
	 * @param string $contents File contents.
	 */
	private function hold_refused( int $id, string $contents ): void {
		delete_post_meta( $id, self::IMPORTING );
		update_post_meta( $id, self::HELD, 'refused' );
		update_post_meta( $id, self::CONFLICT, sha1( $contents ) );
	}

	/**
	 * Whether a file went into its document as it is now, with only
	 * settling left.
	 *
	 * @param int    $id       Document ID.
	 * @param string $contents File contents.
	 */
	private function is_read( int $id, string $contents ): bool {
		$state = (string) get_post_meta( $id, self::IMPORTING, true );
		// Settling may have added the `id` to the file before it was cut short.
		return 'read:' . sha1( $contents ) === $state || ( str_starts_with( $state, 'read:' ) && get_post_meta( $id, self::WRITING, true ) === sha1( $contents ) );
	}

	/**
	 * Finds out what a path is and, when it's the file of a document that
	 * was elsewhere, follows it there.
	 *
	 * @param string[] $waiting Folders of held pages. What a new page holds
	 *                          waits for it, or it would lose its place.
	 * @param string   $path    Path in the folder.
	 * @return string Its kind (see `job()`).
	 */
	private function claim( array &$waiting, string $path ): string {
		$contents = Folder::read( $path );
		if ( null === $contents && ! Folder::exists( $path ) ) {
			return 'missing';
		}
		if ( null === $contents ) {
			// There, but out of reach: not deleted.
			$this->report( $path, 'failed: can\'t be read' );
			$waiting[] = FolderPaths::stem( $path ) . '/';
			return 'held';
		}

		$id = $this->target( $path, $contents );
		if ( $id > 0 && ! Folder::can_read( $id ) ) {
			// Someone else's, like the file of a document that stopped being
			// the owner's to read. Not a new one either.
			$this->report( $path, 'failed: its document isn\'t yours to open' );
			return 'held';
		}
		if ( GitConflicts::has_markers( $contents ) ) {
			// Half a merge isn't a document: hold it until it's fixed.
			$this->hold_merge( $id, $path, $contents );
			$waiting[] = FolderPaths::stem( $path ) . '/';
			return 'held';
		}
		if ( $id > 0 && 'trash' !== get_post_status( $id ) ) {
			$this->follow( $id, $path );
		}
		foreach ( $waiting as $dir ) {
			if ( str_starts_with( $path, $dir ) && 0 === $this->paths->document( rtrim( $dir, '/' ) . '.md' ) ) {
				$this->report( $path, 'held: waits for the page it\'s in' );
				return 'held';
			}
		}
		list( $data ) = FrontMatter::split( $contents );
		return isset( $data[ Schema::KEY ] ) ? 'collection' : 'file';
	}

	/**
	 * The property records in the collection files among some.
	 *
	 * @param array<int,array{0:string,1:string}> $files Paths, with their kind.
	 * @return array<string,array<int,array<string,mixed>>> Records by collection title, and by UUID.
	 */
	private function read_schemas( array $files ): array {
		$schemas = array();
		foreach ( $files as list( $path, $kind ) ) {
			if ( 'collection' !== $kind ) {
				continue;
			}
			list( $data )      = FrontMatter::split( (string) Folder::read( $path ) );
			$title             = is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : self::title_from_path( $path );
			$schemas[ $title ] = array_values( array_filter( (array) ( $data[ Schema::KEY ] ?? array() ), 'is_array' ) );

			$schemas[ DocumentMarkdown::uuid( $data ) ] = $schemas[ $title ];
		}
		return $schemas;
	}

	/**
	 * Notes that documents were edited in Cortext, not by their files: one
	 * with a file half read no longer waits for the rest, or it would write
	 * over the edit. Both sides changed, so it becomes a conflict.
	 *
	 * @param int[] $ids Document IDs.
	 */
	public static function edited( array $ids ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		$half = $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", self::IMPORTING ) );
		foreach ( array_intersect( array_map( 'intval', $half ), $ids ) as $id ) {
			delete_post_meta( $id, self::IMPORTING );
		}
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
		$known = null;
		$queue = array_map( static fn( $path ): string => ltrim( str_replace( '\\', '/', (string) $path ), '/' ), array_values( $paths ) );
		for ( $i = 0; isset( $queue[ $i ] ); $i++ ) {
			$path = $queue[ $i ];
			if ( isset( $all[ $path ] ) || ! str_ends_with( strtolower( $path ), '.md' ) || $this->is_hidden( $path ) ) {
				continue;
			}
			$all[ $path ] = true;
			$known        = $known ?? $this->paths->all();
			if ( isset( $known[ strtolower( $path ) ] ) || ! Folder::exists( $path ) ) {
				continue;
			}
			$dir = FolderPaths::dir( $path );
			if ( '' !== $dir && ! isset( $known[ strtolower( $dir . '.md' ) ] ) && Folder::exists( $dir . '.md' ) ) {
				$queue[] = $dir . '.md';
			}
			$stem = FolderPaths::stem( $path );
			if ( is_dir( Folder::absolute( $stem ) ) ) {
				$inner = $inner ?? Folder::files();
				foreach ( $inner as $file ) {
					if ( isset( $all[ $file ] ) || ! str_starts_with( $file, $stem . '/' ) ) {
						continue;
					}
					$id = $known[ strtolower( $file ) ] ?? 0;
					if ( 0 === $id || '' !== (string) get_post_meta( $id, self::WAS, true ) ) {
						$queue[] = $file;
					}
				}
			}
		}
		return array_keys( $all );
	}

	/**
	 * Paths with the ones of folders changed for the files in them, and the
	 * ones that were. When a folder is moved, renamed or deleted, macOS names
	 * the folder and not what's in it.
	 *
	 * @param string[] $paths Paths in the folder, of files or folders.
	 * @return string[]
	 */
	public function with_folders( array $paths ): array {
		$all = array();
		foreach ( $paths as $path ) {
			if ( str_ends_with( strtolower( $path ), '.md' ) ) {
				$all[] = $path;
			} elseif ( '' !== $path && ! $this->is_hidden( $path ) ) {
				array_push( $all, ...Folder::files( $path ), ...array_map( array( $this->paths, 'stored' ), $this->documents_under( $path ) ) );
			}
		}
		return array_values( array_unique( $all ) );
	}

	/**
	 * The files among some that aren't as Cortext last wrote or read them:
	 * new, changed, gone, or half read when something was cut short.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @return string[]
	 */
	public function changed_among( array $paths ): array {
		$documents = $this->paths->documents( $paths );
		_prime_post_caches( array_values( $documents ), false, true );
		$pending = null;
		return array_values(
			array_filter(
				$paths,
				function ( string $path ) use ( $documents, &$pending ): bool {
					$id    = $documents[ strtolower( $path ) ] ?? 0;
					$print = Folder::fingerprint( $path );
					if ( $id <= 0 || '' === $print || $this->paths->stored( $id ) !== $path ) {
						return true;
					}
					if ( get_post_meta( $id, self::CONFLICT, true ) === $print ) {
						// Waits for someone to pick a side.
						return false;
					}
					if ( ! $this->agrees( $id, $print ) || '' !== (string) get_post_meta( $id, self::IMPORTING, true ) || '' !== (string) get_post_meta( $id, self::WAS, true ) ) {
						return true;
					}
					if ( 'trash' !== get_post_status( $id ) ) {
						return false;
					}
					// Trashed in Cortext, and its file is still to follow it.
					$pending = $pending ?? array_flip( Folder::pending() );
					return ! isset( $pending[ $id ] );
				}
			)
		);
	}

	/**
	 * Has the orders and templates that changed in the folder looked at.
	 *
	 * @param string[]|null $paths Only the ones these paths are about.
	 */
	public function notice_own( ?array $paths = null ): void {
		$found = array_filter( null === $paths ? Folder::own_files() : array_map( array( Folder::class, 'own_part' ), $paths ) );
		$ours  = array();
		foreach ( $found as list( $dir, $what ) ) {
			$owner = '' === $dir ? 0 : $this->paths->document( $dir . '.md' );
			if ( '' === $dir || $owner > 0 ) {
				$ours[ $owner . $what ] = array( $owner, $what );
			}
		}
		if ( null === $paths ) {
			// And the ones that are gone.
			foreach ( array_merge( FolderOrder::known(), array_map( static fn( int $owner ): array => array( $owner, Folder::TEMPLATES ), FolderTemplates::owners() ) ) as list( $owner, $what ) ) {
				$ours[ $owner . $what ] = array( $owner, $what );
			}
		}
		foreach ( $ours as list( $owner, $what ) ) {
			$this->notice( $owner, $what );
		}
	}

	/**
	 * Has an order file or some templates looked at, if they changed.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 */
	private function notice( int $owner, string $what ): void {
		if ( $owner > 0 && '' === $this->paths->stored( $owner ) ) {
			return;
		}
		if ( ( new FolderOrder( $this->paths ) )->has_changed( $owner, $what ) || ( Folder::TEMPLATES === $what && ( new FolderTemplates( $this->paths ) )->have_changed( $owner ) ) ) {
			Folder::mark_own( $owner, $what );
		}
	}

	/**
	 * Brings an order file, or some templates and theirs, together with
	 * Cortext (see `FolderOrder` and `FolderTemplates`).
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 * @return bool False when it has to be tried again.
	 */
	public function sync_own( int $owner, string $what ): bool {
		if ( $owner > 0 && ( ! in_array( get_post_type( $owner ), array( Document::POST_TYPE ), true ) || '' === $this->paths->stored( $owner ) || 'trash' === get_post_status( $owner ) || ! Folder::can_read( $owner ) ) ) {
			return true;
		}
		return $this->as_owner(
			fn(): bool => Folder::paused(
				function () use ( $owner, $what ): bool {
					$is_whole = true;
					if ( Folder::TEMPLATES === $what ) {
						$templates = new FolderTemplates( $this->paths );
						$is_whole  = $templates->sync( $owner );
						$this->log = array_merge( $this->log, $templates->log );
					}
					$status = ( new FolderOrder( $this->paths ) )->sync( $owner, $what );
					if ( 'unchanged' !== $status ) {
						$this->report( ( 0 === $owner ? '' : FolderPaths::stem( $this->paths->stored( $owner ) ) . '/' ) . $what, $status );
					}
					if ( 'applied' === $status && $owner > 0 ) {
						$this->changed[] = $owner;
					}
					return $is_whole && 'failed' !== $status;
				}
			)
		);
	}

	/**
	 * Has a document a file just made put in its place in the lists it's in,
	 * and what its own folder says looked at.
	 *
	 * @param int $id Document ID.
	 */
	private function place_new( int $id ): void {
		if ( ! in_array( self::NEW_ONE, get_post_meta( $id, FolderOrder::UNPLACED, false ), true ) ) {
			return;
		}
		$owners = ( new Documents() )->membership_ids( $id );
		if ( DocumentPlacement::is_in_tree( $id ) ) {
			$owners[] = (int) wp_get_post_parent_id( $id );
		}
		foreach ( array_unique( $owners ) as $owner ) {
			FolderOrder::unplace( $id, $owner, Folder::ORDER );
			Folder::mark_own( $owner, Folder::ORDER );
		}
		delete_post_meta( $id, FolderOrder::UNPLACED, self::NEW_ONE );
		$this->notice( $id, Folder::ORDER );
		$this->notice( $id, Folder::TEMPLATES );
	}

	/**
	 * The paths of files that are gone, by the documents that had them.
	 *
	 * @return string[]
	 */
	public function gone_files(): array {
		return array_values(
			array_filter(
				$this->paths->all( true ),
				fn( string $path, int $id ): bool => ! Folder::exists( $path )
					&& 'trash' !== get_post_status( $id )
					&& '' !== (string) get_post_meta( $id, self::FILE_HASH, true ) . (string) get_post_meta( $id, self::IMPORTING, true ),
				ARRAY_FILTER_USE_BOTH
			)
		);
	}

	/**
	 * Documents without a file, which are to get one.
	 *
	 * @return int[]
	 */
	public function without_file(): array {
		return array_values( array_filter( array_diff( $this->documents(), array_keys( $this->paths->all( true ) ) ), array( Folder::class, 'can_read' ) ) );
	}

	/**
	 * Brings documents and files together after either side changed while
	 * they weren't watched: reads the files that changed, trashes documents
	 * whose file is gone, and writes files for documents that have none.
	 *
	 * @return array<string,string> What happened, by path or document.
	 */
	public function sync(): array {
		if ( ! Folder::is_ready() ) {
			// An unmounted or moved folder isn't a folder of deleted files.
			$this->report( Folder::root(), 'missing' );
			return $this->log;
		}
		FolderWork::begin( 'scan' );
		FolderWork::run( $this );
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
	 * @param bool  $fresh   Whether the folder or its owner changed.
	 * @param float $seconds How long it may take before leaving the rest for
	 *                       `FolderWork::run()`.
	 * @return array<string,string> What happened, by path.
	 */
	public function start( bool $fresh, float $seconds = INF ): array {
		// The folder was off when this request began, so its changes weren't
		// being queued yet.
		( new Folder() )->watch();
		FolderWork::begin( $fresh ? 'reset' : 'adopt' );
		FolderWork::run( $this, $seconds );
		return $this->log;
	}

	/** Forgets everything about the files of another folder. */
	public function forget(): void {
		Folder::forget_marks();
		FolderOrder::forget();
		foreach ( self::METAS as $key ) {
			delete_post_meta_by_key( $key );
		}
	}

	/**
	 * Remembers the path of each file whose `id` is a document the owner
	 * can read and that has no file yet. The first file with an `id` wins;
	 * later copies are left as they are.
	 *
	 * @param string[] $paths Paths in the folder.
	 */
	public function adopt( array $paths ): void {
		foreach ( $paths as $path ) {
			list( $data ) = FrontMatter::split( (string) Folder::read( $path ) );
			$uuid         = DocumentMarkdown::uuid( $data );
			$id           = '' === $uuid ? 0 : References::post( $uuid );
			if ( $id > 0 && Document::POST_TYPE === get_post_type( $id ) && '' === $this->paths->stored( $id ) && Folder::can_read( $id ) ) {
				$this->paths->store( $id, $path );
			}
		}
	}

	/**
	 * Writes every document's file. Files edited outside Cortext are left
	 * alone and their documents marked as in conflict.
	 *
	 * @return array<string,string> What happened, by path.
	 */
	public function export(): array {
		Folder::mark();
		FolderWork::run( $this );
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
		// The documents take where their files were with them.
		Folder::retry_failed();
		Folder::flush();
		FolderWork::begin( $force ? 'empty_all' : 'empty' );
		FolderWork::run( $this );
		return $this->log;
	}

	/**
	 * The documents `throw_away()` goes through, from last to first: what's
	 * inside goes before what holds it, so WordPress finds no children to
	 * move and a collection goes after its rows.
	 *
	 * @return int[]
	 */
	public function to_throw_away(): array {
		$files = array();
		foreach ( array_chunk( $this->documents(), 500 ) as $ids ) {
			_prime_post_caches( $ids, true, true );
			foreach ( $ids as $id ) {
				$files[] = array( $this->paths->stored( $id ), Document::is_collection( $id ) ? 'collection' : 'file', $id );
			}
			wp_cache_flush_runtime();
		}
		// Templates go first, while what they're for is there.
		return array_merge( array_column( self::creation_order( $files ), 2 ), ...array_map( array( FolderTemplates::class, 'of' ), FolderTemplates::owners() ) );
	}

	/**
	 * Throws away the documents the folder holds, a bit at a time, for
	 * `rebuild()`. Each one goes in whole: a collection without its
	 * properties would be written over its file.
	 *
	 * @param int[]           $ids   What `to_throw_away()` said, brought up to
	 *                               date.
	 * @param callable():bool $more  Whether there's time for more.
	 * @param bool            $force Also the ones their files don't hold. The
	 *                               others stay, with the collections they're in.
	 * @return bool Whether they're all gone.
	 */
	public function throw_away( array &$ids, callable $more, bool $force ): bool {
		return $this->as_owner(
			fn(): bool => Folder::paused(
				function () use ( &$ids, $more, $force ): bool {
					while ( array() !== $ids ) {
						$id = array_pop( $ids );
						// Gone already when this was cut short before, or not the
						// folder's to throw away.
						$is_there = ! in_array( get_post_status( $id ), array( false, 'trash' ), true ) && Folder::can_read( $id );
						if ( $is_there && ( $force || ! ( $this->is_behind( $id, true ) || ( Document::is_collection( $id ) && ( $this->has_live_members( $id ) || array() !== FolderTemplates::of( $id ) ) ) ) ) ) {
							Folder::whole( static fn() => self::throw_one_away( $id ) );
						}
						if ( ! $more() ) {
							return array() === $ids;
						}
					}
					return true;
				}
			)
		);
	}

	/**
	 * Throws away a document, with what's named after its ID, which changes
	 * when it's made again, and a collection's properties.
	 *
	 * @param int $id Document ID.
	 */
	private static function throw_one_away( int $id ): void {
		if ( Document::is_collection( $id ) ) {
			foreach ( Document::collection_field_ids( $id ) as $field_id ) {
				wp_delete_post( $field_id, true );
			}
			$term_id = TraitTaxonomy::term_id_for_trait( $id );
			if ( $term_id > 0 ) {
				wp_delete_term( $term_id, TraitTaxonomy::TAXONOMY );
			}
		}
		$mention = MentionTaxonomy::term_id_for_target( $id );
		if ( $mention > 0 ) {
			wp_delete_term( $mention, MentionTaxonomy::TAXONOMY );
		}
		FolderOrder::forget( $id );
		wp_delete_post( $id, true );
	}

	/**
	 * Whether documents out of the trash still belong to a collection.
	 *
	 * @param int $collection_id Collection ID.
	 */
	private function has_live_members( int $collection_id ): bool {
		$members = get_objects_in_term( TraitTaxonomy::term_id_for_trait( $collection_id ), TraitTaxonomy::TAXONOMY );
		return array() !== array_filter( is_array( $members ) ? $members : array(), static fn( $id ): bool => ! in_array( get_post_status( (int) $id ), array( false, 'trash' ), true ) );
	}

	/**
	 * Whether a document is in, belongs to or links to something the
	 * folder's owner can't open.
	 *
	 * @param int $id Document ID.
	 */
	private function has_hidden_links( int $id ): bool {
		$collections = ( new Documents() )->membership_ids( $id );
		$linked      = array_merge( $collections, array( (int) wp_get_post_parent_id( $id ) ) );
		foreach ( $collections as $collection_id ) {
			foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
				if ( 'relation' === get_post_meta( $field_id, 'type', true ) ) {
					$linked = array_merge( $linked, Relations::relation_values( $id, $field_id ) );
				}
			}
		}
		if ( Document::is_collection( $id ) ) {
			$linked = array_merge( $linked, TraitHierarchy::parents( $id ) );
			foreach ( Document::collection_field_ids( $id ) as $field_id ) {
				$linked[] = (int) get_post_meta( $field_id, 'related_collection_id', true );
			}
		}
		return array() !== array_filter( array_unique( $linked ), static fn( int $linked_id ): bool => $linked_id > 0 && ! Folder::can_read( $linked_id ) );
	}

	/**
	 * Whether a document holds something its file doesn't.
	 *
	 * @param int  $id       Document ID.
	 * @param bool $emptying Whether others are being thrown away, which takes
	 *                       their links and properties off this one. Then only
	 *                       a change marked to be written counts: `throw_away()`
	 *                       leaves no marks.
	 */
	private function is_behind( int $id, bool $emptying = false ): bool {
		if ( Template::POST_TYPE === get_post_type( $id ) ) {
			return FolderTemplates::is_behind( $id );
		}
		$path   = $this->paths->stored( $id );
		$edited = $emptying ? metadata_exists( 'post', $id, Folder::PENDING ) || metadata_exists( 'post', $id, Folder::OWN_PENDING ) : $this->edited_inside( get_post( $id ) );
		if ( '' !== (string) get_post_meta( $id, self::FOLDER_ONLY, true ) && is_dir( Folder::absolute( FolderPaths::stem( $path ) ) ) && ! Folder::exists( $path ) && ! $edited ) {
			// A folder's page: the folder is its file.
			return false;
		}
		if ( ! $emptying && metadata_exists( 'post', $id, self::UNREAD ) && ( new DocumentMarkdown() )->leaves_out( get_post( $id ), (string) Folder::read( $path ) ) ) {
			// Another app's entry has the name.
			return true;
		}
		return '' === $path || ! is_file( Folder::absolute( $path ) ) || '' !== (string) get_post_meta( $id, self::CONFLICT, true ) || $edited || '' === (string) get_post_meta( $id, self::DB_HASH, true );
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
		foreach ( $this->documents() as $id ) {
			if ( ! Folder::can_read( $id ) ) {
				continue;
			}
			if ( $this->is_behind( $id ) ) {
				return new WP_Error(
					'cortext_folder_behind',
					/* translators: %s: document title. */
					sprintf( __( '"%s" has changes its file doesn\'t. Sync or resolve it first, or force the rebuild.', 'cortext' ), Names::title( $id ) )
				);
			}
		}
		foreach ( array_merge( ...array_map( array( FolderTemplates::class, 'of' ), FolderTemplates::owners() ) ) as $id ) {
			if ( FolderTemplates::is_behind( $id ) ) {
				return new WP_Error(
					'cortext_folder_behind',
					/* translators: %s: template title. */
					sprintf( __( 'The template "%s" has changes its file doesn\'t. Sync first, or force the rebuild.', 'cortext' ), Names::title( $id ) )
				);
			}
		}
		if ( Folder::has_own_marks() ) {
			return new WP_Error( 'cortext_folder_behind', __( 'The order of some documents isn\'t in the folder yet. Sync first, or force the rebuild.', 'cortext' ) );
		}
		// What the owner can't open has no name in the files, so it couldn't be
		// linked again.
		foreach ( $this->documents() as $id ) {
			if ( Folder::can_read( $id ) && $this->has_hidden_links( $id ) ) {
				return new WP_Error(
					'cortext_folder_hidden',
					/* translators: %s: document title. */
					sprintf( __( '"%s" belongs or links to something the folder\'s owner can\'t open, and a rebuild would lose that. Force the rebuild to go ahead.', 'cortext' ), Names::title( $id ) )
				);
			}
		}
		// The trash stays, but it would lose the pages, collections and
		// properties a rebuild makes again.
		$again = array_fill_keys( $this->documents(), true );
		foreach ( $this->documents( array( 'trash' ) ) as $id ) {
			$linked = array_merge( ( new Documents() )->membership_ids( $id ), array( (int) wp_get_post_parent_id( $id ) ), References::ids( (string) get_post_field( 'post_content', $id ) ) );
			foreach ( $linked as $linked_id ) {
				if ( isset( $again[ $linked_id ] ) || Field::POST_TYPE === get_post_type( $linked_id ) ) {
					return new WP_Error(
						'cortext_folder_trash',
						/* translators: %s: document title. */
						sprintf( __( '"%s" is in the trash, and is in or links to something the rebuild makes again. Empty the trash or force the rebuild.', 'cortext' ), Names::title( $id ) )
					);
				}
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
			if ( ! $this->keep_file( $document_id, $path ) ) {
				return 'failed';
			}
			return $this->write( $document_id, true );
		}
		return $this->ingest( array( $path ), true )[ $path ] ?? 'failed';
	}

	/**
	 * Keeps what a file holds before its document is written over it: its
	 * title and text as a version of the document, under one with the
	 * document as it is. A version can't take the rest, so when the file has
	 * something else of its own, all of it is copied to the folder's trash.
	 *
	 * @param int    $id   Document ID.
	 * @param string $path Path in the folder, or empty.
	 * @return bool False when it couldn't be kept.
	 */
	private function keep_file( int $id, string $path ): bool {
		$contents = '' === $path ? null : Folder::read( $path );
		$post     = get_post( $id );
		if ( null === $contents || ! $post instanceof WP_Post || $this->markdown( $post, $path, $contents ) === $contents ) {
			return true;
		}
		$is_whole = ! GitConflicts::has_markers( $contents ) && current_user_can( 'edit_post', $id );
		if ( $is_whole ) {
			$parsed = ( new DocumentMarkdown( new Links( $this->paths, $path ) ) )->from_markdown( $contents, $id );
			$file   = clone $post;

			$file->post_title   = $parsed['title'] ?? $post->post_title;
			$file->post_content = $parsed['content'];
			RevisionThrottle::with_bypass(
				static function () use ( $id, $file ): void {
					_wp_put_post_revision( $file );
					RevisionThrottle::settle( $id );
				}
			);
		}
		if ( $is_whole && array() === array_diff( $this->new_entries( $post, $path, $contents ), array( 'title' ) ) ) {
			return true;
		}
		return Folder::trash_copy( $path, $contents );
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
	 * @param int    $id       Its document's ID, or 0.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function hold_merge( int $id, string $path, string $contents ): void {
		if ( $id > 0 && 'trash' !== get_post_status( $id ) ) {
			$this->follow( $id, $path );
			update_post_meta( $id, self::HELD, 'git' );
			update_post_meta( $id, self::CONFLICT, sha1( $contents ) );
		}
		$this->report( $path, 'held: it has Git conflict markers to fix' );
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
		if ( '' === $stored || $stored === $path || Folder::same_file( $stored, $path ) ) {
			return;
		}
		$there = $this->paths->document( $path );
		if ( ! in_array( $there, array( 0, $document_id ), true ) ) {
			// It took the place of another document's file, which is gone. The
			// files in the folder named after it are still there.
			$this->hand_over( $there, $document_id );
			$this->gone( $path );
		}
		add_post_meta( $document_id, self::WAS, $stored, true );
		$this->paths->store( $document_id, $path );
	}

	/**
	 * Puts the pages in one page in another, whose file took the place of the
	 * first one's. A page that only stood for the folder goes for good: it
	 * holds nothing else.
	 *
	 * @param int $from The page whose file was there.
	 * @param int $to   The page whose file is there now.
	 */
	private function hand_over( int $from, int $to ): void {
		$inside = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'post_parent' => $from,
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);
		foreach ( array_map( 'intval', $inside ) as $id ) {
			// The page itself may have come out of the folder.
			if ( $id === $to || Folder::exists( $this->paths->stored( $id ) ) ) {
				Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'parent' => $id === $to ? (int) wp_get_post_parent_id( $from ) : $to ) );
			}
		}
		if ( '' !== (string) get_post_meta( $from, self::FOLDER_ONLY, true ) && ! $this->edited_inside( get_post( $from ) ) ) {
			Folder::paused( static fn() => Abilities::dispatch( 'DELETE', '/wp/v2/crtxt_documents/' . $from, array( 'force' => true ) ) );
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
		return array_values( array_filter( $targets, static fn( string $target ): bool => '' !== trim( $target ) && ! FolderFiles::has_file_name( $target ) && 0 === $links->wiki( $target ) ) );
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
			if ( ! Folder::can_read( (int) $id ) ) {
				continue;
			}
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
	 * Takes away the file of a document the folder's owner can't read. One
	 * edited outside Cortext goes to the folder's trash instead: those edits
	 * are nowhere else.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $path        Its file's path, if it has one.
	 */
	private function write_hidden( int $document_id, string $path ): string {
		$file = '' === $path ? null : Folder::read( $path );
		if ( null !== $file && ! $this->agrees( $document_id, sha1( $file ) ) ) {
			$this->to_trash( $path );
		} elseif ( null !== $file ) {
			Folder::delete( $path );
		} elseif ( '' !== $path && Folder::exists( $path ) ) {
			return $this->report( $path, 'failed' );
		}
		FolderFiles::release( $document_id );
		$this->let_go( $document_id );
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
		return ( new DocumentMarkdown( new Links( $this->paths, $path ) ) )->to_markdown( $post, $current, null === $current ? array() : $this->still_unread( $post ), get_post_meta( $post->ID, self::OLD_NAME, false ) );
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
	 * Keeps the entries a file from before Cortext wrote colors, views and ID
	 * numbers already had under those names, as another app may have.
	 *
	 * @param WP_Post $post    Document.
	 * @param string  $current File contents.
	 */
	private function respect( WP_Post $post, string $current ): void {
		$known    = (string) get_post_meta( $post->ID, self::DB_HASH, true );
		$document = new DocumentMarkdown();
		if ( '' === $known || $document->fingerprint( $post ) === $known || $document->fingerprint( $post, 1 ) !== $known ) {
			return;
		}
		list( $data ) = FrontMatter::split( $current );
		$theirs       = array_keys( array_intersect_key( $data, $document->steady( $post ) ) );
		if ( array() !== $theirs ) {
			$this->remember_unread( $post, array_merge( $this->still_unread( $post ), $theirs ) );
		}
	}

	/**
	 * Whether two versions of a document's file read as the same document,
	 * as when only one of them spells out the author.
	 *
	 * @param int    $id     Document ID.
	 * @param string $path   Path in the folder.
	 * @param string $file   File contents.
	 * @param string $output What Cortext would write.
	 */
	private function says_the_same( int $id, string $path, string $file, string $output ): bool {
		$reader = new DocumentMarkdown( new Links( $this->paths, $path ) );
		$file   = $reader->from_markdown( $file, $id );
		$output = $reader->from_markdown( $output, $id );
		// What the file may leave out without saying anything by it. It can't
		// change a row's numbers.
		$quiet  = array_flip( array( 'title', 'author', 'created', 'color', 'views' ) );
		$said   = array_filter( array_intersect_key( $file, $quiet ), static fn( $value ): bool => null !== $value && '' !== $value ) + array( 'title' => self::title_from_path( $path ) );
		$apart  = $quiet + array_flip( array( 'id', 'content', 'schema', 'numbers' ) );
		$schema = array_map( static fn( $line, $full ) => is_array( $line ) && is_array( $full ) ? array_intersect_key( $full, $line ) : $full, $file['schema'], $output['schema'] );
		// phpcs:disable Universal.Operators.StrictComparisons.LooseEqual -- Values can come in another order.
		return array_intersect_key( $output, $said ) == $said
			&& Blocks::same( $file['content'], $output['content'] )
			&& $file['schema'] == $schema
			&& array_diff_key( $file, $apart ) == array_diff_key( $output, $apart );
		// phpcs:enable Universal.Operators.StrictComparisons.LooseEqual
	}

	/**
	 * Front matter entries of a file that say something its document
	 * doesn't, or leave out something it has. Spelling doesn't count, nor
	 * entries of other apps, nor a file that never said its author, its date,
	 * or a title that's its name.
	 *
	 * @param WP_Post $post     Document.
	 * @param string  $path     Path in the folder.
	 * @param string  $contents File contents.
	 * @return string[] Entry names.
	 */
	private function new_entries( WP_Post $post, string $path, string $contents ): array {
		list( $file ) = FrontMatter::split( $contents );
		list( $ours ) = FrontMatter::split( $this->markdown( $post, $path, $contents ) );
		$new          = array();
		foreach ( $file + $ours as $name => $value ) {
			$quiet = in_array( $name, array( 'author', 'created', 'color', 'views', 'view_defaults' ), true ) || ( 'title' === $name && self::title_from_path( $path ) === $value );
			if ( array_key_exists( $name, $file ) ? ! array_key_exists( $name, $ours ) || $file[ $name ] !== $ours[ $name ] : ! $quiet ) {
				$new[] = (string) $name;
			}
		}
		return $new;
	}

	/**
	 * Whether a file edited outside says nothing new: another app only
	 * wrote its front matter in another style, or changed how its links are
	 * written. The document has to be as it was, every word of the text too,
	 * and each link has to go to the same document.
	 *
	 * @param WP_Post $post     Document.
	 * @param string  $path     Path in the folder.
	 * @param string  $contents File contents.
	 */
	private function says_nothing_new( WP_Post $post, string $path, string $contents ): bool {
		if ( get_post_meta( $post->ID, self::TEXT_HASH, true ) !== self::text_hash( $contents ) || $this->edited_inside( $post ) || array() !== $this->new_entries( $post, $path, $contents ) ) {
			return false;
		}
		$parsed = ( new DocumentMarkdown( new Links( $this->paths, $path ) ) )->from_markdown( $contents, (int) $post->ID );
		return Blocks::same( $parsed['content'], $post->post_content ) && Blocks::typed_images( $parsed['content'] ) === Blocks::typed_images( $post->post_content );
	}

	/**
	 * Fingerprint of a file's text without where its links go. A link's
	 * `#part` and its text count.
	 *
	 * @param string $contents File contents.
	 */
	private static function text_hash( string $contents ): string {
		list( , $body ) = FrontMatter::split( $contents );
		return sha1( (string) preg_replace( array( '/\]\([^)#\s]*/', '/\[\[[^\]|#\n]*/' ), array( '](', '[[' ), $body ) );
	}

	/**
	 * Before a document is saved in the app, takes note of a file that was
	 * just edited outside with nothing new in it. Once the save goes in
	 * there's no telling, and it would be a conflict.
	 *
	 * @param int $document_id Document ID.
	 */
	public function look( int $document_id ): void {
		$path     = $this->paths->stored( $document_id );
		$contents = '' === $path ? null : Folder::read( $path );
		if ( null === $contents || ! $this->edited_outside( $document_id, $path, $contents ) ) {
			return;
		}
		foreach ( array( self::CONFLICT, self::IMPORTING, self::WAS ) as $key ) {
			if ( '' !== (string) get_post_meta( $document_id, $key, true ) ) {
				return;
			}
		}
		$this->as_owner(
			function () use ( $document_id, $path, $contents ): void {
				$post = get_post( $document_id );
				if ( $post instanceof WP_Post && 'trash' !== $post->post_status && $this->says_nothing_new( $post, $path, $contents ) ) {
					$this->agree( $post, $contents );
				}
			}
		);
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
		return null !== $contents && '' !== (string) get_post_meta( $document_id, self::FILE_HASH, true ) && ! $this->agrees( $document_id, sha1( $contents ) );
	}

	/**
	 * Whether a file is as Cortext last wrote or read it.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $fingerprint The file's fingerprint.
	 */
	private function agrees( int $document_id, string $fingerprint ): bool {
		return '' !== $fingerprint && in_array( $fingerprint, array( get_post_meta( $document_id, self::FILE_HASH, true ), get_post_meta( $document_id, self::WRITING, true ) ), true );
	}

	/**
	 * Whether a document changed in Cortext since it last agreed with its
	 * file.
	 *
	 * @param WP_Post $post Document.
	 */
	private function edited_inside( WP_Post $post ): bool {
		$known    = (string) get_post_meta( $post->ID, self::DB_HASH, true );
		$document = new DocumentMarkdown();
		// The others are from before files had some things: those going in now
		// isn't an edit.
		return '' !== $known && $document->fingerprint( $post ) !== $known && $document->fingerprint( $post, 4 ) !== $known && $document->fingerprint( $post, 1 ) !== $known;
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
		update_post_meta( $post->ID, self::TEXT_HASH, self::text_hash( $file ) );
		foreach ( array( self::CONFLICT, self::HELD, self::WRITING, self::FOLDER_ONLY, self::WAS, self::OLD_NAME, self::IMPORTING ) as $key ) {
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
	 * Leaves alone a file edited outside since it last agreed with its
	 * document. It's a conflict only when the document changed too. When
	 * just a link in it has to change, as when another app renamed a file
	 * and is still going through the links to it, the file is read next.
	 *
	 * @param WP_Post     $post     Document.
	 * @param string      $path     Path in the folder.
	 * @param string|null $contents File contents.
	 */
	private function leave( WP_Post $post, string $path, ?string $contents = null ): string {
		return $this->edited_inside( $post ) ? $this->conflict( (int) $post->ID, $path, $contents ) : $this->report( $path, 'unchanged' );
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
		$this->to_trash( $path );
		$this->let_go( $document_id );
		return $this->report( $path, 'trashed' );
	}

	/**
	 * Moves a file into the folder's trash, next to any other with its name.
	 *
	 * @param string $path Path in the folder.
	 */
	private function to_trash( string $path ): void {
		Folder::move( $path, Folder::trash_path( $path ) );
	}

	/**
	 * Forgets a document's file.
	 *
	 * @param int $document_id Document ID.
	 */
	private function let_go( int $document_id ): void {
		$path = $this->paths->stored( $document_id );
		if ( '' !== $path ) {
			Folder::put_own_away( FolderPaths::stem( $path ) );
			FolderOrder::forget( $document_id );
		}
		foreach ( array( FolderPaths::META, self::FILE_HASH, self::DB_HASH, self::CONFLICT, self::HELD, self::IMPORTING, self::WRITING ) as $key ) {
			delete_post_meta( $document_id, $key );
		}
	}

	/**
	 * Moves a document's file, and the folder of what it holds, then queues
	 * the files whose links to them changed.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $from        Old path.
	 * @param string $to          New path.
	 * @param bool   $outside     Whether it goes after a page renamed outside
	 *                            Cortext: the links to it can wait.
	 */
	private function move( int $document_id, string $from, string $to, bool $outside = false ): void {
		Folder::move( $from, $to );
		$old_dir = FolderPaths::stem( $from );
		$new_dir = FolderPaths::stem( $to );
		$moved   = $this->documents_under( $old_dir );
		if ( $outside ) {
			$this->paths->remember( $document_id, $from );
			foreach ( $moved as $id ) {
				$this->paths->remember( $id, $this->paths->stored( $id ) );
			}
		}
		// When the folder of what it holds can't move, as when another folder
		// is in the way, each of those files moves on its own next time. The one
		// with the images stays.
		if ( ! is_dir( Folder::absolute( $old_dir ) ) || ( 0 !== strcasecmp( $old_dir, FolderFiles::FOLDER ) && Folder::move( $old_dir, $new_dir ) ) ) {
			$this->paths->move_folder( $old_dir, $new_dir );
		}
		Folder::move_own( $old_dir, $new_dir );
		Folder::mark_templates();

		// Links are relative, so files that link to these, and the moved
		// files' own links, need writing again.
		if ( $outside ) {
			Folder::leave( array_merge( array( $document_id ), $moved, ...array_map( array( self::class, 'linked' ), array_merge( array( $document_id ), $moved ) ) ) );
			return;
		}
		foreach ( array_merge( array( $document_id ), $moved ) as $id ) {
			Folder::queue( $id );
			foreach ( self::linked( $id ) as $other ) {
				Folder::queue( $other );
			}
		}
	}

	/**
	 * Whether a file moves only because the page it's in was renamed or
	 * moved outside Cortext, without its folder.
	 *
	 * @param string $from Old path.
	 * @param string $to   New path.
	 */
	private function follows_its_page( string $from, string $to ): bool {
		$dir = FolderPaths::dir( $to );
		return '' !== $dir && basename( $from ) === basename( $to ) && in_array( FolderPaths::dir( $from ) . '.md', $this->paths->former( $this->paths->document( $dir . '.md' ) ), true );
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
	public static function linked( int $document_id ): array {
		$related = array();
		foreach ( array_keys( (array) get_post_meta( $document_id ) ) as $key ) {
			if ( preg_match( '/^field-(\d+)$/', (string) $key, $match ) && 'relation' === get_post_meta( (int) $match[1], 'type', true ) ) {
				// Relations have two sides, so this one's are the others'.
				$related = array_merge( $related, Relations::relation_values( $document_id, (int) $match[1] ) );
			}
		}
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
	 * @return string[]|null Files still there of documents trashed along with
	 *                       it, or null when some are left for the next time.
	 */
	private function gone( string $path ): ?array {
		$id = $this->paths->document( $path );
		if ( $id <= 0 ) {
			$this->report( $path, 'missing' );
			return array();
		}
		// Already in the trash when this was cut short right after: its path
		// still has to go, or its folder would look like it has a page.
		$is_trashed = 'trash' === get_post_status( $id );
		$half       = '' !== (string) get_post_meta( $id, self::IMPORTING, true );
		// Changed in Cortext after the file went, or not the folder owner's to
		// delete: write it back.
		$keep = ! $is_trashed && ! $half && $this->edited_inside( get_post( $id ) );
		if ( ! $is_trashed && ! $keep ) {
			$trashed = Folder::paused( static fn() => Abilities::dispatch( 'DELETE', '/wp/v2/crtxt_documents/' . $id ) );
			if ( self::is_more_to_move( $trashed ) ) {
				return null;
			}
			$keep = is_wp_error( $trashed );
		}
		$this->let_go( $id );
		if ( $keep ) {
			if ( ! Folder::exists( $path ) ) {
				$this->paths->store( $id, $path );
			}
			$this->write( $id, true );
			Folder::mark_own( $id, Folder::ORDER );
			Folder::mark_own( $id, Folder::TEMPLATES );
			$this->report( $path, 'restored' );
			return array();
		}
		update_post_meta( $id, self::WAS, $path );
		// Trashed while nothing was queued: the files that link to it still
		// name a file that isn't there.
		Folder::mark( self::linked( $id ) );
		// Open in the app, it has to say it's in the trash.
		$this->changed[] = $id;
		$this->report( $path, 'trashed' );
		Folder::mark_lists( $id );
		Folder::mark_templates();
		$inner = array_filter( $this->documents_under( FolderPaths::stem( $path ) ), static fn( int $id ): bool => 'trash' === get_post_status( $id ) );
		return array_values( array_filter( array_map( array( $this->paths, 'stored' ), $inner ), array( Folder::class, 'exists' ) ) );
	}

	/**
	 * Files ordered so what they need exists first: by depth, and
	 * collections first at each depth. Outer files go first, so a folder's
	 * own page exists before what's in it; a collection's rows are always
	 * deeper than it.
	 *
	 * @param array<int,array{0:string,1:string}> $files Paths, with their
	 *                                                   kind (see `job()`).
	 * @return array<int,array{0:string,1:string}>
	 */
	public static function creation_order( array $files ): array {
		$key = static fn( array $file ): array => array( substr_count( $file[0], '/' ), 'collection' !== $file[1], $file[0] );
		usort( $files, static fn( array $a, array $b ): int => $key( $a ) <=> $key( $b ) );
		return $files;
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

		$params = array(
			'status' => 'private',
			'title'  => $title,
		);
		if ( $owner > 0 && Document::is_collection( $owner ) && in_array( $owner, Names::collections( (array) ( $data[ Properties::TRAITS ] ?? array() ), array( $owner ) ), true ) ) {
			$params['cortext_trait'] = $owner;
		} else {
			$params['parent'] = $owner;
		}
		if ( array() !== Schema::read( $data ) || array() === ( $data[ Schema::KEY ] ?? null ) ) {
			// A collection from the start, so its rows, made next, join it.
			$params['cortext_collection'] = true;
		}

		return $this->insert(
			$path,
			$params,
			array(
				FolderPaths::META     => $path,
				self::IMPORTING       => 'made',
				FolderOrder::UNPLACED => self::NEW_ONE,
			),
			fn( int $id ) => $this->adopt_uuid( $id, DocumentMarkdown::uuid( $data ) )
		);
	}

	/**
	 * Makes a document with meta it has from the start. It's all or nothing,
	 * so a sync cut short never leaves one that doesn't say which file it's
	 * for, and the next one doesn't make it twice.
	 *
	 * @param string              $path   Path, for the log.
	 * @param array<string,mixed> $params Documents route parameters.
	 * @param array<string,mixed> $meta   Meta.
	 * @param callable(int):void  $finish What else it needs, given its ID.
	 * @return int The new document's ID, or 0.
	 */
	private function insert( string $path, array $params, array $meta, callable $finish ): int {
		$with_meta = static function ( $prepared ) use ( $meta ) {
			if ( ! is_wp_error( $prepared ) ) {
				$prepared->meta_input = $meta;
			}
			return $prepared;
		};
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, $with_meta, 100 );
		try {
			$created = Folder::whole(
				static function () use ( $params, $finish ) {
					$created = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents', $params );
					if ( ! is_wp_error( $created ) ) {
						$finish( (int) $created['id'] );
					}
					return $created;
				}
			);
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
	 * @return string `apply`, `unchanged`, `conflict`, or `again` when what
	 *                was trashed along with it is still coming back.
	 */
	private function check( int $id, string $path, string $contents, bool $force ): string {
		$stored = $this->paths->stored( $id );
		$moved  = $stored !== $path && ! Folder::same_file( $stored, $path );
		if ( $moved && '' !== $stored ) {
			// A file that went and came back under another name was renamed.
			add_post_meta( $id, self::WAS, $stored, true );
		}
		$state = (string) get_post_meta( $id, self::IMPORTING, true );
		$print = sha1( $contents );
		$same  = ! $force && ! $moved && '' === $state && '' === (string) get_post_meta( $id, self::WAS, true ) && $this->agrees( $id, $print );

		if ( 'trash' === get_post_status( $id ) && $same && in_array( $id, Folder::pending(), true ) ) {
			// Trashed in Cortext while its file was out of reach.
			return $this->write_trashed( $id, $path );
		}
		if ( 'trash' === get_post_status( $id ) ) {
			// Edited after it was trashed in Cortext: bring it back, with
			// what was trashed along with it, at this file.
			// In one piece: cut short halfway, it would come back as a draft, or
			// out of its page.
			$restored = Folder::whole( fn() => $this->restore( $id, $path ) );
			if ( self::is_more_to_move( $restored ) ) {
				return 'again';
			}
			if ( is_wp_error( $restored ) ) {
				return $this->report( $path, 'failed: ' . $restored->get_error_message() );
			}
			$this->paths->store( $id, $path );
			return 'apply';
		}

		$held = (string) get_post_meta( $id, self::HELD, true );
		if ( 'git' === $held || ( 'refused' === $held && get_post_meta( $id, self::CONFLICT, true ) !== $print ) ) {
			// The merge was fixed in the file, or the file changed again:
			// read it as any other change.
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
		if ( ! $force && ! $moved && '' === $state && '' === (string) get_post_meta( $id, self::WAS, true ) && $this->says_nothing_new( get_post( $id ), $path, $contents ) ) {
			// Not applied, so a document open with unsaved edits keeps them.
			$this->agree( get_post( $id ), $contents );
			return $this->report( $path, 'unchanged' );
		}
		$unfinished = '' !== $state && ( 'made' !== $state || $this->is_unfinished_import( $id, $path, $contents ) );
		if ( ! $force && ! $unfinished ) {
			// Changed in Cortext too, or never agreed with this file, like one
			// already in a folder just chosen: there's no telling which wins.
			$agreed = '' !== (string) get_post_meta( $id, self::DB_HASH, true );
			$post   = get_post( $id );
			if ( ! $agreed || $this->edited_inside( $post ) ) {
				$output = $this->markdown( $post, $path, $contents );
				if ( $output !== $contents && ( $agreed || ! $this->says_the_same( $id, $path, $contents, $output ) ) ) {
					return $this->conflict( $id, $path, $contents );
				}
			}
		}
		if ( $moved ) {
			$this->paths->store( $id, $path );
		}
		return 'apply';
	}

	/**
	 * Takes a document out of the trash for its file. One whose page or
	 * collection stays there can't go back into it: it goes in the page
	 * that stands for the folder its file is in.
	 *
	 * @param int    $id   Document ID.
	 * @param string $path Path in the folder.
	 * @return mixed|WP_Error
	 */
	private function restore( int $id, string $path ) {
		$before = (string) get_post_meta( $id, self::IMPORTING, true );
		update_post_meta( $id, self::IMPORTING, '' === $before ? 'reading' : $before );
		if ( null !== ( new TrashCascade() )->restore_container_error( $id ) && current_user_can( 'edit_post', $id ) ) {
			$parent = $this->owner( $path );
			DocumentPlacement::place_in_tree( $id );
			wp_update_post(
				array(
					'ID'          => $id,
					'post_parent' => $parent,
				)
			);
		}
		$restored = Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/restore' );
		if ( is_wp_error( $restored ) && '' === $before && ! self::is_more_to_move( $restored ) ) {
			delete_post_meta( $id, self::IMPORTING );
		}
		return $restored;
	}

	/**
	 * Whether a trash or a restore moved what fits in a request and has more
	 * to go.
	 *
	 * @param mixed $result What the request answered.
	 */
	private static function is_more_to_move( $result ): bool {
		return is_wp_error( $result ) && CascadeBatch::CODE === $result->get_error_code();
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
		if ( array() === $records || ! current_user_can( 'edit_post', $id ) ) {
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
				if ( UniqueIdField::TYPE === $field['settings']['type'] ) {
					UniqueIdField::skip_to( $field_id, self::last_number_in_trash( $post->ID, (string) $name ) );
				}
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
		$other = (int) ( $settings['related_collection_id'] ?? 0 );
		$uuid  = (string) get_post_meta( $other, Identity::META_KEY, true );
		foreach ( $this->schemas[ $uuid ] ?? $this->schemas[ Names::title( $other ) ] ?? array() as $record ) {
			if ( ( $record['name'] ?? '' ) === $settings['reverse_title'] && 'relation' === ( $record['type'] ?? '' ) ) {
				$settings['reverse_multiple'] = Relations::is_truthy( $record['multiple'] ?? true );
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
	 * icon, cover, parent and properties. Whether it's archived comes later
	 * (see `apply_archived()`).
	 *
	 * @param int    $id       Document ID.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @return bool Whether it all went in.
	 */
	private function apply( int $id, string $path, string $contents ): bool {
		$was = $this->was( $id, $path );
		if ( 'made' !== get_post_meta( $id, self::IMPORTING, true ) ) {
			$this->keep_version( $id );
		}
		$reader  = new DocumentMarkdown( new Links( $this->paths, $path, $was ) );
		$parsed  = $reader->from_markdown( $contents, $id );
		$refused = null;
		$ask     = static function ( string $method, string $route, array $params = array() ) use ( &$refused ): void {
			$done = Abilities::dispatch( $method, $route, $params );
			if ( is_wp_error( $done ) && in_array( $done->get_error_data()['status'] ?? 0, array( 401, 403 ), true ) ) {
				$refused = $refused ?? $done;
			}
		};

		$now = ( new Documents() )->membership_ids( $id );
		$add = array_values( array_diff( $parsed['collections'], $now ) );
		// One the folder's owner can't open isn't theirs to take off.
		$remove = array_values( array_filter( array_diff( $now, $parsed['collections'] ), array( Folder::class, 'can_read' ) ) );
		if ( array() !== $add || array() !== $remove ) {
			$ask(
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
		if ( '' !== $was && basename( $path ) !== basename( $this->paths->path( $post ) ) && $title === $post->post_title ) {
			// Renamed outside Cortext without touching the title: the file
			// name is the new title.
			$title = self::title_from_path( $path );
		}

		// A locked document takes no edits: unlock it while the file's
		// changes go in, and lock it again after if the file says so.
		$was_frozen = DocumentFreeze::is_frozen( $id );
		if ( $was_frozen ) {
			$ask( 'POST', '/cortext/v1/documents/' . $id . '/unfreeze' );
		}

		$meta = array( DocumentIdentity::META_KEY => $parsed['icon'] ) + self::changed_meta( $id, self::with_hidden_links( $id, $parsed['meta'] ), 'made' === get_post_meta( $id, self::IMPORTING, true ) );
		if ( Document::is_collection( $id ) ) {
			$meta[ Document::SINGULAR_NAME_META ] = $parsed['singular'];
			if ( null !== $parsed['color'] && Document::collection_color( $id ) !== $parsed['color'] ) {
				$meta[ Document::COLLECTION_COLOR_META ] = $parsed['color'];
			}
			if ( null !== $parsed['views'] && ViewConfig::saved( $id ) !== $parsed['views'] ) {
				if ( current_user_can( 'edit_post', $id ) ) {
					ViewConfig::save( $id, $parsed['views'] );
				} else {
					$refused = $refused ?? new WP_Error( 'cortext_folder_views', __( 'You are not allowed to change this collection\'s views.', 'cortext' ) );
				}
			}
			if ( null !== $parsed['layout'] ) {
				$meta['cortext_detail_layout'] = $parsed['layout'];
			}
			$parents = TraitHierarchy::parents( $id );
			$kind_of = array_values( array_unique( array_merge( $parsed['kind_of'], array_filter( $parents, static fn( int $kind ): bool => ! Folder::can_read( $kind ) ) ) ) );
			if ( ! in_array( 'kind_of', $parsed['unread'], true ) && $parents !== $kind_of ) {
				$ask( 'PUT', '/cortext/v1/documents/' . $id . '/kind-of', array( 'collection_ids' => $kind_of ) );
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
		if ( ! $parsed['archived'] && Documents::STATUS_ARCHIVED !== get_post_status( $id ) && DocumentMarkdown::status( get_post( $id ) ) !== $parsed['status'] ) {
			$params['status'] = $parsed['status'];
		}
		$parent = (int) get_post_field( 'post_parent', $id );
		// A page inside one the owner can't open has its file at the root, and
		// stays where it is unless the file moves.
		$is_put = $parent > 0 && ! Folder::can_read( $parent ) && FolderPaths::dir( $path ) === $this->paths->folder( get_post( $id ) );
		if ( DocumentPlacement::is_in_tree( $id ) && ! $is_put ) {
			$params['parent'] = $this->owner( $path );
			if ( $params['parent'] !== $parent && 'made' !== get_post_meta( $id, self::IMPORTING, true ) ) {
				// Its place was among others.
				FolderOrder::unplace( $id, $params['parent'], Folder::ORDER );
			}
		}
		$saved = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, $params );
		if ( is_wp_error( $saved ) ) {
			$this->report( $path, 'failed: ' . $saved->get_error_message() );
			if ( $was_frozen ) {
				Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/freeze' );
			}
			return false;
		}

		Logins::keep( $id, $parsed['people'] );
		$this->apply_author( $id, $parsed['author'] );
		$this->apply_numbers( $id, $parsed['numbers'] );
		if ( array() !== $parsed['unresolved'] ) {
			$this->report(
				$path . '#properties',
				/* translators: %s: property names. */
				sprintf( 'skipped: couldn\'t read or find what %s says, so it stayed as it was', implode( ', ', $parsed['unresolved'] ) )
			);
		}

		if ( $parsed['frozen'] ) {
			$ask( 'POST', '/cortext/v1/documents/' . $id . '/freeze' );
		}
		$this->changed[] = $id;
		self::bump_revision( $id );
		if ( null !== $refused ) {
			$this->report( $path, 'failed: ' . $refused->get_error_message() );
			return false;
		}
		$this->report( $path, 'applied' );
		return true;
	}

	/**
	 * Gives a row the ID numbers its file has. One that has a number keeps
	 * it, and a number another row has, as in a copy of its file, isn't this
	 * one's.
	 *
	 * @param int            $id      Document ID.
	 * @param array<int,int> $numbers Numbers, by field ID.
	 */
	private function apply_numbers( int $id, array $numbers ): void {
		global $wpdb;
		foreach ( $numbers as $field_id => $number ) {
			$key = Relations::meta_key( $field_id );
			if ( '' !== (string) get_post_meta( $id, $key, true ) ) {
				continue;
			}
			if ( ! isset( $this->numbers[ $field_id ] ) ) {
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every number at once.
				$taken                      = $wpdb->get_results( $wpdb->prepare( "SELECT meta_value, post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", $key ), ARRAY_N );
				$this->numbers[ $field_id ] = array_map( 'intval', array_column( $taken, 1, 0 ) );
			}
			if ( ! isset( $this->numbers[ $field_id ][ $number ] ) ) {
				UniqueIdField::restore_number( $id, $field_id, $number );
				$this->numbers[ $field_id ][ $number ] = $id;
			}
		}
	}

	/**
	 * Numbers a document that's still without a number once every file has
	 * given its own, and a collection's other rows, when it just got the
	 * property.
	 *
	 * @param int $id Document ID.
	 */
	private function number_rows( int $id ): void {
		global $wpdb;
		UniqueIdField::number_row_in( $id, ( new Documents() )->membership_ids( $id ) );
		if ( ! Document::is_collection( $id ) || array() === UniqueIdField::field_ids_in( $id ) ) {
			return;
		}
		// The ones whose file didn't go in yet may have one in it.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		$unread = array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", self::IMPORTING ) ) );
		foreach ( UniqueIdField::field_ids_in( $id ) as $field_id ) {
			UniqueIdField::number_existing_rows( $id, $field_id, $unread );
		}
	}

	/**
	 * The highest number of an ID property among the files in the folder's
	 * trash: numbers aren't used twice.
	 *
	 * @param int    $collection_id Collection ID.
	 * @param string $name          Property name.
	 */
	private static function last_number_in_trash( int $collection_id, string $name ): int {
		$last  = 0;
		$names = array( Names::title( $collection_id ), Names::with_uuid( $collection_id ) );
		foreach ( Folder::files( Folder::TRASH ) as $path ) {
			list( $data ) = FrontMatter::split( (string) Folder::read( $path ) );
			if ( array() !== array_intersect( $names, array_filter( (array) ( $data[ Properties::TRAITS ] ?? array() ), 'is_scalar' ) ) ) {
				$number = $data[ $name ] ?? $data[ $name . ' (' . $names[0] . ')' ] ?? $data[ $name . ' (' . $names[1] . ')' ] ?? 0;
				$last   = max( $last, is_int( $number ) ? $number : 0 );
			}
		}
		return $last;
	}

	/**
	 * Keeps what was written in Cortext as a version before a file replaces
	 * it. The other app may have saved over it without having seen it. What
	 * came from the file itself gets the usual versions, not one per save.
	 *
	 * @param int $id Document ID.
	 */
	private function keep_version( int $id ): void {
		if ( get_post_meta( $id, self::READ_HASH, true ) !== ( new DocumentMarkdown() )->fingerprint( get_post( $id ) ) ) {
			RevisionThrottle::with_bypass( static fn(): bool => RevisionThrottle::settle( $id ) );
		}
	}

	/**
	 * Archives or unarchives a document as its file says, once every file
	 * has gone in: what's archived takes no more pages or rows. What holds
	 * it goes first and takes it along, so it also comes back with it.
	 *
	 * @param int    $id       Document ID.
	 * @param string $contents File contents.
	 * @return WP_Error|null Why it couldn't.
	 */
	private function apply_archived( int $id, string $contents ): ?WP_Error {
		list( $data ) = FrontMatter::split( $contents );
		$archived     = true === FrontMatter::flag( $data, 'archived' );
		$is_archived  = static fn( int $id ): bool => Documents::STATUS_ARCHIVED === get_post_status( $id );
		$status       = DocumentMarkdown::status_in( $data );

		if ( $archived && ! $is_archived( $id ) ) {
			foreach ( array( (int) wp_get_post_parent_id( $id ), ...( new Documents() )->membership_ids( $id ) ) as $holder ) {
				$file = $holder > 0 && ! $is_archived( $holder ) ? Folder::read( $this->paths->stored( $holder ) ) : null;
				if ( null !== $file && $this->is_read( $holder, $file ) ) {
					$this->apply_archived( $holder, $file );
				}
			}
			if ( ! $is_archived( $id ) ) {
				$done = Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/archive' );
				if ( is_wp_error( $done ) ) {
					return $done;
				}
			}
		}
		if ( $is_archived( $id ) && DocumentMarkdown::status( get_post( $id ) ) !== $status ) {
			if ( 'draft' !== $status && ! current_user_can( get_post_type_object( Document::POST_TYPE )->cap->publish_posts ) ) {
				return new WP_Error( 'cortext_folder_status', __( 'You are not allowed to publish this document.', 'cortext' ) );
			}
			// What it goes back to when it's unarchived.
			update_post_meta( $id, ArchiveCascade::STATUS_META, $status );
		}
		if ( ! $archived && $is_archived( $id ) ) {
			$done = Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $id . '/unarchive' );
			return is_wp_error( $done ) ? $done : null;
		}
		return null;
	}

	/**
	 * Where a document's file was before it was renamed or moved outside
	 * Cortext, or empty when it wasn't.
	 *
	 * @param int    $id   Document ID.
	 * @param string $path Path in the folder.
	 */
	private function was( int $id, string $path ): string {
		$was = (string) get_post_meta( $id, self::WAS, true );
		return $was === $path || Folder::same_file( $was, $path ) ? '' : $was;
	}

	/**
	 * Relation values with the documents the file leaves out, which isn't
	 * the same as taking them away: the ones the folder's owner can't read,
	 * and the ones in the trash.
	 *
	 * @param int                 $id   Document ID.
	 * @param array<string,mixed> $meta Meta by key, from the file.
	 * @return array<string,mixed>
	 */
	private static function with_hidden_links( int $id, array $meta ): array {
		foreach ( $meta as $key => $value ) {
			if ( ! preg_match( '/^field-(\d+)$/', $key, $match ) || 'relation' !== get_post_meta( (int) $match[1], 'type', true ) ) {
				continue;
			}
			$left_out = array_diff( Relations::relation_values( $id, (int) $match[1] ), Properties::shown_targets( $id, (int) $match[1] ) );
			$hidden   = array_filter( $left_out, static fn( int $target ): bool => 'trash' !== get_post_status( $target ) );
			if ( array() !== $left_out && array() === $hidden && array() === array_filter( (array) $value ) && ! Relations::relation_is_multiple( (int) $match[1] ) ) {
				// Its only one is in the trash. A relation to several keeps
				// those by itself.
				unset( $meta[ $key ] );
			} elseif ( array() !== $hidden ) {
				$meta[ $key ] = array_values( array_unique( array_merge( array_map( 'intval', array_filter( (array) $value ) ), $hidden ) ) );
			}
		}
		return $meta;
	}

	/**
	 * Entries for a collection's settings that weren't read: all of them in
	 * a file that isn't a collection's, and `properties` when some of its
	 * lines don't read as one or couldn't be made into one.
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
		$records = Schema::read( $data );
		$made    = array_filter( array_column( ( new Schema() )->resolve( get_post( $id ), $records ), 'id' ) );
		return count( $made ) === count( (array) ( $data[ Schema::KEY ] ?? array() ) ) ? array() : array( Schema::KEY );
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
		$was    = $this->was( $id, $path );
		$links  = new Links( $this->paths, $path, $was );
		$parsed = ( new DocumentMarkdown( $links ) )->from_markdown( $contents, $id );
		// Linking rows appends to the other side of their relations; put
		// each list back in its file's order.
		$complete     = Folder::whole( fn(): bool => $this->keep_relation_order( $id, $parsed['meta'] ) );
		$post         = get_post( $id );
		list( $data ) = FrontMatter::split( $contents );
		$uuid         = (string) get_post_meta( $id, Identity::META_KEY, true );
		$with         = $contents;
		if ( DocumentMarkdown::uuid( $data ) !== $uuid ) {
			// Only the `id` line is added; what the person wrote stays.
			$with = FrontMatter::with_entry( $with, DocumentMarkdown::id_entry( $data ), $uuid );
		}
		if ( '' !== $was && is_scalar( $data['title'] ?? null ) && (string) $data['title'] !== $post->post_title ) {
			// Renamed: the file's next save would bring the old title back.
			$with = FrontMatter::with_entry( $with, 'title', $post->post_title );
		}
		if ( $with !== $contents ) {
			update_post_meta( $id, self::WRITING, sha1( $with ) );
			if ( 'written' === Folder::write( $path, $with, sha1( $contents ) ) ) {
				$contents = $with;
			}
		}
		Folder::whole(
			function () use ( $id, $post, $path, $was, $contents, $parsed, $complete, $links ): void {
				FolderFiles::wait( $id, array_merge( $links->missing, $links->wanted ) );
				$this->remember_unread( $post, array_merge( $parsed['unread'], $this->unread_settings( $id, $contents ) ) );
				$this->agree( $post, $contents );
				// The file just read already says what the document does.
				Folder::unqueue( array( $id ) );
				update_post_meta( $id, self::READ_HASH, get_post_meta( $id, self::DB_HASH, true ) );
				if ( '' !== $was ) {
					Folder::move_own( FolderPaths::stem( $was ), FolderPaths::stem( $path ) );
					$this->notice( $id, Folder::ORDER );
					Folder::mark_templates();
					$this->paths->remember( $id, $was );
					$this->mark_behind_a_move( $post, $was, $path, $contents );
				}
				if ( ( new DocumentMarkdown() )->leaves_out( $post, $contents ) ) {
					// What it doesn't say stays in Cortext, and goes back in.
					Folder::mark( array( $id ) );
				}
				if ( ! $complete ) {
					// But the document holds more: it's written again, and until
					// then a file edited outside doesn't take that away.
					update_post_meta( $id, self::DB_HASH, 'more' );
					Folder::mark( array( $id ) );
				}
			}
		);
	}

	/**
	 * Marks what's behind after a file was renamed or moved outside Cortext.
	 * The files in the folder named after it follow it now. The ones that
	 * link to it, and its own links when they don't work from where it is,
	 * wait for the next sync: Obsidian changes those links too, in the
	 * places they had when it asked whether to, and would mangle the text
	 * of a file written in between. Until then, `Links` finds what was at
	 * the old path.
	 *
	 * @param WP_Post $post     Document.
	 * @param string  $was      Path the file had.
	 * @param string  $path     Path it has.
	 * @param string  $contents File contents.
	 */
	private function mark_behind_a_move( WP_Post $post, string $was, string $path, string $contents ): void {
		$id = (int) $post->ID;
		Folder::mark( array_values( array_filter( $this->documents_under( FolderPaths::stem( $was ) ), fn( int $inner ): bool => (int) wp_get_post_parent_id( $inner ) === $id && Folder::exists( $this->paths->stored( $inner ) ) ) ) );
		$own = $this->markdown( $post, $path, $contents ) === $contents ? array() : array( $id );
		Folder::leave( array_values( array_unique( array_merge( $own, self::linked( $id ) ) ) ) );
	}

	/**
	 * Gives a document the author its file names, when that person exists
	 * and the owner may hand other people's documents around.
	 *
	 * @param int      $id     Document ID.
	 * @param int|null $author Who its file names, or 0 for nobody here.
	 */
	private function apply_author( int $id, ?int $author ): void {
		if ( empty( $author ) || (int) get_post_field( 'post_author', $id ) === $author || false === get_userdata( $author ) || ! current_user_can( 'edit_others_posts' ) ) {
			return;
		}
		wp_update_post(
			array(
				'ID'          => $id,
				'post_author' => $author,
			)
		);
	}

	/**
	 * Puts a document's relation values in its file's order, when they
	 * hold the same documents in another order.
	 *
	 * @param int                 $id   Document ID.
	 * @param array<string,mixed> $meta Meta by key, from the file.
	 * @return bool Whether they hold the same documents: another file can
	 *              link to this one, which doesn't say so yet.
	 */
	private function keep_relation_order( int $id, array $meta ): bool {
		$complete = true;
		foreach ( $meta as $key => $value ) {
			if ( ! preg_match( '/^field-(\d+)$/', $key, $match ) || 'relation' !== get_post_meta( (int) $match[1], 'type', true ) ) {
				continue;
			}
			$wanted = array_map( 'intval', array_filter( (array) $value ) );
			$stored = Properties::shown_targets( $id, (int) $match[1] );
			if ( $stored === $wanted ) {
				continue;
			}
			if ( array_diff( $stored, $wanted ) !== array() || array_diff( $wanted, $stored ) !== array() ) {
				$complete = false;
				continue;
			}
			if ( count( $stored ) !== count( Relations::relation_values( $id, (int) $match[1] ) ) ) {
				// Some aren't in the file, so it says nothing about their place.
				continue;
			}
			delete_post_meta( $id, $key );
			foreach ( $wanted as $target ) {
				add_post_meta( $id, $key, $target );
			}
			$this->changed[] = $id;
		}
		return $complete;
	}

	/**
	 * Property meta without clearing what's already empty: the route
	 * refuses to clear a value it can't read, and there's nothing to do.
	 *
	 * A new document clears nothing at all: what it has came from the other
	 * side of a relation, in a file read before its own.
	 *
	 * @param int                 $id     Document ID.
	 * @param array<string,mixed> $meta   Meta by key.
	 * @param bool                $is_new Whether its file is making it.
	 * @return array<string,mixed>
	 */
	private static function changed_meta( int $id, array $meta, bool $is_new ): array {
		return array_filter(
			$meta,
			static function ( $value, string $key ) use ( $id, $is_new ): bool {
				$empty = null === $value || '' === $value || array() === $value;
				return ! $empty || ( ! $is_new && array() !== array_filter( get_post_meta( $id, $key, false ), static fn( $stored ): bool => '' !== $stored && null !== $stored ) );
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
		return $owner > 0 && 'trash' !== get_post_status( $owner ) ? $owner : $this->folder_page( $dir );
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
		$parent = $this->owner( $dir );
		Folder::mark_own( $parent, Folder::ORDER );
		return $this->insert(
			$dir . '/',
			array(
				'status' => 'private',
				'title'  => basename( $dir ),
				'parent' => $parent,
			),
			array(
				FolderPaths::META     => $dir . '.md',
				self::FOLDER_ONLY     => '1',
				FolderOrder::UNPLACED => FolderOrder::place_name( $parent, Folder::ORDER ),
			),
			static fn( int $id ) => update_post_meta( $id, self::DB_HASH, ( new DocumentMarkdown() )->fingerprint( get_post( $id ) ) )
		);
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
			if ( str_starts_with( $part, '.' ) || Folder::is_own( $part ) ) {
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
