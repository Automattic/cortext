<?php
/**
 * Does the folder's long work a bit at a time.
 *
 * Writing or reading a large folder takes minutes, and a request may take
 * seconds: the desktop app's server cuts longer ones, and answers nothing
 * else meanwhile. So each request does some of the work and leaves the
 * rest, and the desktop app asks again until nothing is `left()`.
 *
 * What's left is in the database, so work cut short goes on where it was:
 *
 * - Files to write are marked on their documents (`Folder::PENDING`).
 * - Files to read, and how far the reading got, are in `OPTION`. Doing a
 *   part twice changes nothing: a document being read into says so
 *   (`FolderSync::IMPORTING`).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

final class FolderWork {

	/**
	 * Option holding the work: its `step` with where it is (`at`), the `ids`
	 * of the documents still to be thrown away, paths in the `queue` to be
	 * read, the `job` reading some of them, what's to be seen to about
	 * `images` (see `FolderFiles::news()`; an empty one is to look), and
	 * the items that `died`, with how many times.
	 */
	public const OPTION = 'cortext_markdown_folder_work';

	/** Option holding the item being worked on: whoever finds it knows it died. */
	private const NOW_OPTION = 'cortext_markdown_folder_now';

	/** Option holding what the folder's owner may do, as of the last sync. */
	private const ACCESS_OPTION = 'cortext_markdown_folder_access';

	/** Times an item may take the request down before it's left out. */
	private const LIVES = 2;

	/** Files looked at together. */
	private const CHUNK = 100;

	private const NOTHING = array(
		'step'   => '',
		'at'     => '',
		'ids'    => null,
		'queue'  => array(),
		'job'    => null,
		'images' => array(),
		'died'   => array(),
	);

	/**
	 * Starts a step:
	 *
	 * - `reset` forgets what was known about another folder, then goes on to
	 *   `adopt`.
	 * - `adopt` matches the files in the folder to documents by `id`, then
	 *   has every file written, then goes on to `scan`.
	 * - `scan` finds what changed on either side, and has it read or written.
	 * - `empty` and `empty_all` throw the documents away to have the files
	 *   read back (see `FolderSync::rebuild()`), then go on to `scan`.
	 *
	 * A scan doesn't interrupt the others, which end with one.
	 *
	 * @param string $step Step.
	 */
	public static function begin( string $step ): void {
		$work = self::work();
		if ( 'scan' === $step && '' !== $work['step'] ) {
			return;
		}
		$work = 'reset' === $step ? self::NOTHING : $work;
		self::save(
			array_merge(
				$work,
				array(
					'step'   => $step,
					'at'     => '',
					'ids'    => null,
					'images' => 'scan' === $step ? array( '' ) : $work['images'],
				)
			)
		);
	}

	/** Has what happened to the folder's images looked at. */
	public static function look_at_files(): void {
		$work = self::work();
		if ( ! in_array( '', $work['images'], true ) ) {
			$work['images'][] = '';
			self::save( $work );
		}
	}

	/**
	 * Has files read.
	 *
	 * @param string[] $paths Paths in the folder.
	 */
	public static function read( array $paths ): void {
		if ( array() === $paths ) {
			return;
		}
		$work          = self::work();
		$work['queue'] = array_values( array_unique( array_merge( $work['queue'], $paths ) ) );
		self::save( $work );
	}

	/** Forgets the work, when the folder is no longer used. */
	public static function forget(): void {
		foreach ( array( self::OPTION, self::NOW_OPTION, self::ACCESS_OPTION ) as $option ) {
			delete_option( $option );
		}
	}

	/**
	 * Whether files must wait to be written: they're still being matched to
	 * documents, or the documents are being thrown away to be read back.
	 */
	public static function is_starting(): bool {
		return in_array( self::work()['step'], array( 'reset', 'adopt', 'empty', 'empty_all' ), true );
	}

	/** Whether files are being read, or are about to: what's in Cortext isn't all. */
	public static function is_reading(): bool {
		$work = self::work();
		return '' !== $work['step'] || null !== $work['job'] || array() !== $work['queue'];
	}

	/**
	 * About how many documents and files are left, or 0 when there's
	 * nothing to do now.
	 */
	public static function left(): int {
		if ( ! Folder::is_ready() ) {
			return 0;
		}
		$work = self::work();
		return Folder::waiting() + count( $work['queue'] ) + count( $work['images'] ) + ( '' === $work['step'] ? 0 : 1 ) + ( null === $work['job'] ? 0 : FolderSync::left( $work['job'] ) );
	}

	/** Whether what's left is mostly `writing` files or `reading` them. */
	public static function doing(): string {
		$work = self::work();
		return 'write' === $work['step'] || ( '' === $work['step'] && null === $work['job'] && array() === $work['queue'] && array() === $work['images'] ) ? 'writing' : 'reading';
	}

	/**
	 * Does some of the work.
	 *
	 * @param FolderSync $sync    Sync, which logs what happens.
	 * @param float      $seconds How long it may take. All of it when left out.
	 */
	public static function run( FolderSync $sync, float $seconds = INF ): void {
		$until = microtime( true ) + $seconds;
		do {
			// Even with all the time there is, save how far it got now and
			// then, and let other requests in.
			$slice = min( $until, microtime( true ) + 2 * Folder::SLICE );
			$going = Folder::is_ready() && Folder::locked( static fn(): bool => self::slice( $sync, $slice ) );
			if ( INF === $seconds ) {
				wp_cache_flush_runtime();
			}
		} while ( $going && microtime( true ) < $until );
	}

	/**
	 * Works until a time.
	 *
	 * @param FolderSync $sync  Sync.
	 * @param float      $until When to stop.
	 * @return bool Whether something is left.
	 */
	private static function slice( FolderSync $sync, float $until ): bool {
		$work = self::work();
		$dead = (string) get_option( self::NOW_OPTION, '' );
		if ( '' !== $dead ) {
			$work['died'][ $dead ] = ( $work['died'][ $dead ] ?? 0 ) + 1;
			self::save( $work );
			update_option( self::NOW_OPTION, '', false );
		}

		$fit  = self::memory_limit();
		$more = static fn(): bool => microtime( true ) < $until && memory_get_usage() < $fit;
		do {
			// Read from the database again: writing leaves it alone, but
			// reading a file may have others read.
			$before = $work;
			$going  = self::step( $sync, $work, $more );
			if ( $work !== $before ) {
				self::save( $work );
			}
		} while ( $going && $more() );
		update_option( self::NOW_OPTION, '', false );
		if ( array() !== $work['died'] && 0 === self::left() ) {
			// No more requests will come to forget them.
			self::save( array_merge( $work, array( 'died' => array() ) ) );
		}
		return $going;
	}

	/**
	 * Does the next part of the work.
	 *
	 * @param FolderSync          $sync Sync.
	 * @param array<string,mixed> $work Work, brought up to date.
	 * @param callable():bool     $more Whether there's time for more.
	 * @return bool Whether something is left.
	 */
	private static function step( FolderSync $sync, array &$work, callable $more ): bool {
		if ( array() !== $work['images'] && null === $work['job'] && in_array( $work['step'], array( '', 'scan' ), true ) ) {
			// Before the files: a link in one may have an image's new name.
			$item = array_shift( $work['images'] );
			if ( '' === $item ) {
				$work['images'] = array_values( array_unique( array_merge( $work['images'], FolderFiles::news(), Logins::news() ) ) );
			} elseif ( self::try( 'image:' . $item, $work['died'] ) ) {
				$work['queue'] = array_values( array_unique( array_merge( $work['queue'], $sync->attachment_changed( $item ) ) ) );
			}
			return true;
		}

		switch ( $work['step'] ) {
			case 'reset':
				$sync->forget();
				$work['step'] = 'adopt';
				return true;

			case 'adopt':
				if ( self::each_file( $work, $more, static fn( array $paths ) => $sync->adopt( $paths ) ) ) {
					Folder::mark();
					$work['step'] = 'write';
				}
				return true;

			case 'empty':
			case 'empty_all':
				if ( null === $work['ids'] ) {
					FolderPeople::remember();
					$work['ids'] = $sync->to_throw_away();
				} elseif ( $sync->throw_away( $work['ids'], $more, 'empty_all' === $work['step'] ) ) {
					$work['step']   = 'scan';
					$work['ids']    = null;
					$work['images'] = array( '' );
				}
				return true;

			case 'scan':
				if ( '' === $work['at'] ) {
					Folder::retry_failed();
					Folder::upgrade();
					Logins::check();
					self::check_access();
				}
				$look = static function ( array $paths ) use ( $sync, &$work ): void {
					$work['queue'] = array_merge( $work['queue'], $sync->changed_among( $paths ) );
				};
				if ( self::each_file( $work, $more, $look ) ) {
					$work['queue'] = array_values( array_unique( array_merge( $work['queue'], $sync->gone_files() ) ) );
					FolderFiles::clean();
					FolderFiles::bring_back();
					Folder::mark( $sync->without_file() );
					$sync->notice_own();
					$work['step'] = '';
				}
				return true;
		}

		if ( null === $work['job'] && array() !== $work['queue'] ) {
			$work['job']   = $sync->job( $work['queue'] );
			$work['queue'] = array();
			return true;
		}
		if ( null !== $work['job'] ) {
			$died = $work['died'];
			$try  = static function ( string $item ) use ( $died ): bool {
				return self::try( $item, $died );
			};
			if ( $sync->advance( $work['job'], $more, $try ) ) {
				$work['queue'] = array_values( array_unique( array_merge( $work['queue'], $work['job']['again'] ) ) );
				$work['job']   = null;
				$work['died']  = array();
			}
			return true;
		}

		Folder::mark_repeated();
		if ( self::write( $sync, $more, $work['died'] ) ) {
			return true;
		}
		if ( 'write' === $work['step'] ) {
			// Everything has its file. What's left in the folder is news.
			$work['step']   = 'scan';
			$work['at']     = '';
			$work['images'] = array( '' );
			return true;
		}
		if ( self::write_own( $sync, $more, $work['died'] ) ) {
			return true;
		}
		FolderPeople::bring_back();
		$work['died'] = array();
		return false;
	}

	/**
	 * Writes the files of marked documents.
	 *
	 * @param FolderSync        $sync Sync.
	 * @param callable():bool   $more Whether there's time for more.
	 * @param array<string,int> $died Items that died.
	 * @return bool Whether there was something to write.
	 */
	public static function write( FolderSync $sync, callable $more, array $died = array() ): bool {
		$ids = Folder::next( self::CHUNK );
		foreach ( $ids as $id ) {
			if ( self::try( 'write:' . $id, $died ) ) {
				Folder::write_marked( $sync, $id, $more );
			} else {
				Folder::fail( $id );
				$sync->log[ '#' . $id ] = 'failed: it stopped Cortext';
			}
			if ( ! $more() ) {
				break;
			}
		}
		if ( array() !== $ids ) {
			update_option( self::NOW_OPTION, '', false );
		}
		return array() !== $ids;
	}

	/**
	 * Brings marked orders and templates and their files together, once
	 * every document is there.
	 *
	 * @param FolderSync        $sync Sync.
	 * @param callable():bool   $more Whether there's time for more.
	 * @param array<string,int> $died Items that died.
	 * @return bool Whether there was something to do.
	 */
	public static function write_own( FolderSync $sync, callable $more, array $died = array() ): bool {
		$did = false;
		$try = static fn( int $owner, string $what ): bool => self::try( 'own:' . $owner . $what, $died );
		while ( Folder::sync_next_own( $sync, $try ) ) {
			$did = true;
			if ( ! $more() ) {
				break;
			}
		}
		if ( $did ) {
			update_option( self::NOW_OPTION, '', false );
		}
		return $did;
	}

	/**
	 * Notes an item before working on it, so that if it takes the request
	 * down, by running out of memory for one, it's known which it was.
	 *
	 * @param string            $item Item.
	 * @param array<string,int> $died Items that died.
	 * @return bool Whether to work on it.
	 */
	private static function try( string $item, array $died ): bool {
		if ( ( $died[ $item ] ?? 0 ) >= self::LIVES ) {
			return false;
		}
		update_option( self::NOW_OPTION, $item, false );
		return true;
	}

	/**
	 * Gives the folder's files after `at` to a callback, some at a time.
	 *
	 * @param array<string,mixed>     $work     Work, brought up to date.
	 * @param callable():bool         $more     Whether there's time for more.
	 * @param callable(string[]):void $callback Callback.
	 * @return bool Whether they're all done.
	 */
	private static function each_file( array &$work, callable $more, callable $callback ): bool {
		$at    = $work['at'];
		$files = array_filter( Folder::files(), static fn( string $path ): bool => strcmp( $path, $at ) > 0 );
		foreach ( array_chunk( $files, self::CHUNK ) as $chunk ) {
			$callback( $chunk );
			$work['at'] = end( $chunk );
			if ( ! $more() ) {
				return false;
			}
		}
		$work['at'] = '';
		return true;
	}

	/**
	 * When what the folder's owner may do has changed, every file is looked
	 * at again: some may no longer be theirs to have, and others may be now.
	 */
	private static function check_access(): void {
		$owner = get_userdata( Folder::owner() );
		$now   = $owner ? md5( (string) wp_json_encode( array_filter( $owner->allcaps ) ) ) : '';
		$known = (string) get_option( self::ACCESS_OPTION, '' );
		if ( $known === $now ) {
			return;
		}
		if ( '' !== $known ) {
			Folder::mark();
		}
		update_option( self::ACCESS_OPTION, $now, false );
	}

	/** Bytes a request may use before leaving the rest for the next one. */
	private static function memory_limit(): float {
		$limit = wp_convert_hr_to_bytes( (string) ini_get( 'memory_limit' ) );
		return $limit > 0 ? 0.6 * $limit : INF;
	}

	/**
	 * The work as saved.
	 *
	 * @return array<string,mixed>
	 */
	private static function work(): array {
		return array_merge( self::NOTHING, (array) get_option( self::OPTION, array() ) );
	}

	/**
	 * Saves the work.
	 *
	 * @param array<string,mixed> $work Work.
	 */
	private static function save( array $work ): void {
		if ( self::NOTHING === $work ) {
			delete_option( self::OPTION );
			return;
		}
		update_option( self::OPTION, $work, false );
	}
}
