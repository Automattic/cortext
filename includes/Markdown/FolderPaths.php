<?php
/**
 * Where each document's file sits in the folder.
 *
 * A page is a file named after its title, and its subpages sit in a folder
 * of the same name next to it (`Ideas.md`, `Ideas/Draft.md`), the way the
 * sidebar nests them. A row that isn't in the page tree sits in the
 * folder of its first collection (`Books.md`, `Books/Dune.md`). Two
 * documents that would share a name get a number (`Dune 2.md`), and a
 * document keeps its path until its title or place changes, so files
 * don't move around on their own.
 *
 * Paths are relative to the folder, with `/` between parts, and are kept
 * on each document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use WP_Post;

final class FolderPaths {

	/** On a document: the path of its file. */
	public const META = '_cortext_file';

	/**
	 * On a document whose file was renamed or moved outside Cortext: the
	 * paths it had, which other files still link to until they're written.
	 */
	public const FORMER = '_cortext_file_former';

	/** Longest file name, before `.md` and a number. */
	private const MAX_NAME = 100;

	/**
	 * The stored path of a document's file, or an empty string.
	 *
	 * @param int $document_id Document ID.
	 */
	public function stored( int $document_id ): string {
		return (string) get_post_meta( $document_id, self::META, true );
	}

	/**
	 * The document whose file is at a path, or 0. Letter case doesn't
	 * count, as on the file systems people use most.
	 *
	 * @param string $path Path in the folder.
	 * @param string $key  `FORMER` for the one whose file was there before.
	 */
	public function document( string $path, string $key = self::META ): int {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by a protected meta value, kept current by every write.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT m.post_id FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE m.meta_key = %s AND LOWER( m.meta_value ) = LOWER( %s ) AND p.post_type = %s ORDER BY m.post_id",
				$key,
				$path,
				Document::POST_TYPE
			)
		);
		return (int) ( $ids[0] ?? 0 );
	}

	/**
	 * The documents whose files are at some paths, looked up together.
	 * Letter case doesn't count.
	 *
	 * @param string[] $paths Paths in the folder.
	 * @return array<string,int> Document IDs by path, in lowercase.
	 */
	public function documents( array $paths ): array {
		global $wpdb;
		if ( array() === $paths ) {
			return array();
		}
		$marks = implode( ',', array_fill( 0, count( $paths ), '%s' ) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by a protected meta value, kept current by every write.
		$rows = $wpdb->get_results(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- As many as paths.
				"SELECT m.post_id, m.meta_value FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE m.meta_key = %s AND p.post_type = %s AND LOWER( m.meta_value ) IN ( {$marks} ) ORDER BY m.post_id DESC", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- Placeholders only.
				array_merge( array( self::META, Document::POST_TYPE ), array_map( 'strtolower', $paths ) )
			)
		);
		$out  = array();
		foreach ( $rows as $row ) {
			$out[ strtolower( (string) $row->meta_value ) ] = (int) $row->post_id;
		}
		return $out;
	}

	/**
	 * Every stored path.
	 *
	 * @param bool $by_document Give paths by document ID instead.
	 * @return array<int|string,int|string> Document IDs by path, in lowercase.
	 */
	public function all( bool $by_document = false ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s ORDER BY post_id DESC", self::META ), ARRAY_N );
		return $by_document
			? array_combine( array_map( 'intval', array_column( $rows, 0 ) ), array_column( $rows, 1 ) )
			: array_combine( array_map( 'strtolower', array_column( $rows, 1 ) ), array_map( 'intval', array_column( $rows, 0 ) ) );
	}

	/**
	 * The documents whose files have a name, in any folder. Letter case
	 * doesn't count.
	 *
	 * @param string $name File name, like `Dune.md`.
	 * @param string $key  `FORMER` for the ones whose files had it before.
	 * @return int[]
	 */
	public function named( string $name, string $key = self::META ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by a protected meta value, kept current by every write.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT DISTINCT m.post_id FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE m.meta_key = %s AND ( LOWER( m.meta_value ) = LOWER( %s ) OR LOWER( m.meta_value ) LIKE LOWER( %s ) ) AND p.post_type = %s AND p.post_status <> 'trash' ORDER BY m.post_id",
				$key,
				$name,
				'%/' . $wpdb->esc_like( $name ),
				Document::POST_TYPE
			)
		);
		return array_map( 'intval', $ids );
	}

	/**
	 * The path a document's file should have now: its stored path while
	 * its folder and title still match it, otherwise a new free one.
	 *
	 * @param WP_Post $post Document.
	 */
	public function path( WP_Post $post ): string {
		$dir    = $this->folder( $post );
		$name   = self::file_name( $post->post_title );
		$stored = $this->stored( (int) $post->ID );
		if ( '' !== $stored && self::dir( $stored ) === $dir && preg_match( '/^' . preg_quote( $name, '/' ) . '(?: \d+)?\.md$/u', basename( $stored ) ) ) {
			return $stored;
		}

		$prefix = '' === $dir ? '' : $dir . '/';
		for ( $n = 1; ; $n++ ) {
			$candidate = $prefix . $name . ( 1 === $n ? '' : ' ' . $n ) . '.md';
			if ( 0 === strcasecmp( self::stem( $candidate ), FolderImages::FOLDER ) ) {
				// What it holds would go in with the images.
				continue;
			}
			$owner = $this->document( $candidate );
			if ( (int) $post->ID === $owner ) {
				return $candidate;
			}
			// Free only when no document has it and no other file is there.
			if ( 0 === $owner && ! file_exists( Folder::absolute( $candidate ) ) ) {
				return $candidate;
			}
		}
	}

	/**
	 * The stored path of a document's file. One not written yet, as early in
	 * a first export, gets the path it will have, so that links to it and
	 * what's inside it don't depend on writing order, and another document
	 * with its title doesn't take it.
	 *
	 * @param WP_Post $post Document.
	 */
	public function reserve( WP_Post $post ): string {
		$path = $this->stored( (int) $post->ID );
		if ( '' === $path ) {
			$path = $this->path( $post );
			$this->store( (int) $post->ID, $path );
		}
		return $path;
	}

	/**
	 * Stores a document's path.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $path        Path.
	 */
	public function store( int $document_id, string $path ): void {
		update_post_meta( $document_id, self::META, $path );
	}

	/**
	 * Remembers where a document's file was, for the links to it.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $path        Path it had.
	 */
	public function remember( int $document_id, string $path ): void {
		if ( '' !== $path && ! in_array( $path, $this->former( $document_id ), true ) ) {
			add_post_meta( $document_id, self::FORMER, $path );
		}
	}

	/**
	 * The paths a document's file had, latest first, while other files may
	 * still link to them.
	 *
	 * @param int $document_id Document ID, or 0.
	 * @return string[]
	 */
	public function former( int $document_id ): array {
		return $document_id > 0 ? array_reverse( array_map( 'strval', (array) get_post_meta( $document_id, self::FORMER, false ) ) ) : array();
	}

	/**
	 * Points the paths under a folder at its new name, after the folder
	 * moved.
	 *
	 * @param string $from Old folder.
	 * @param string $to   New folder.
	 */
	public function move_folder( string $from, string $to ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One update for every file under the folder.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value LIKE %s",
				self::META,
				$wpdb->esc_like( $from . '/' ) . '%'
			)
		);
		foreach ( $rows as $row ) {
			update_post_meta( (int) $row->post_id, self::META, $to . substr( (string) $row->meta_value, strlen( $from ) ) );
		}
	}

	/**
	 * The folder a document's file belongs in: next to its parent page's
	 * file, or its first collection's for a row outside the tree. At the root
	 * when the folder's owner can't open that one: folders are named after
	 * what they stand for.
	 *
	 * @param WP_Post $post Document.
	 */
	public function folder( WP_Post $post ): string {
		$owner = 0;
		if ( DocumentPlacement::is_in_tree( (int) $post->ID ) ) {
			$owner = (int) $post->post_parent;
		} else {
			$owner = $this->home_collection( $post );
		}

		if ( $owner <= 0 || $owner === (int) $post->ID || ! Folder::can_read( $owner ) ) {
			return '';
		}
		$parent = get_post( $owner );
		if ( ! $parent instanceof WP_Post ) {
			return '';
		}
		return self::stem( $this->reserve( $parent ) );
	}

	/**
	 * The collection whose folder a row outside the tree sits in: the one
	 * whose folder holds its file now, or else its first collection.
	 *
	 * @param WP_Post $post Row.
	 */
	private function home_collection( WP_Post $post ): int {
		$collections = array_values( array_filter( ( new Documents() )->find_traits_for_document( $post ), static fn( WP_Post $collection ): bool => Folder::can_read( (int) $collection->ID ) ) );
		if ( array() === $collections ) {
			return 0;
		}
		$dir = self::dir( $this->stored( (int) $post->ID ) );
		foreach ( $collections as $collection ) {
			$stored = $this->stored( (int) $collection->ID );
			if ( '' !== $stored && self::stem( $stored ) === $dir ) {
				return (int) $collection->ID;
			}
		}
		return (int) $collections[0]->ID;
	}

	/**
	 * A path without `.md`: the folder its subpages sit in.
	 *
	 * @param string $path Path.
	 */
	public static function stem( string $path ): string {
		return (string) preg_replace( '/\.md$/', '', $path );
	}

	/**
	 * The folder part of a path, empty at the root.
	 *
	 * @param string $path Path.
	 */
	public static function dir( string $path ): string {
		$dir = dirname( $path );
		return '.' === $dir ? '' : $dir;
	}

	/**
	 * A title as a file name every system accepts.
	 *
	 * @param string $title Title.
	 */
	public static function file_name( string $title ): string {
		$name = (string) preg_replace( '/[\x00-\x1F\x7F\/\\\\:*?"<>|]+/u', '-', $title );
		$name = trim( (string) preg_replace( '/\s+/u', ' ', $name ), ' .' );
		if ( mb_strlen( $name ) > self::MAX_NAME ) {
			$name = rtrim( mb_substr( $name, 0, self::MAX_NAME ), ' .' );
		}
		return '' === $name || str_starts_with( $name, '.' ) ? __( 'Untitled', 'cortext' ) : $name;
	}
}
