<?php
/**
 * Keeps templates in the folder, in a hidden folder (`Folder::TEMPLATES`)
 * next to what they make: a collection's with its rows
 * (`Books/.templates/Novel.md`), and the ones for pages at the root.
 *
 * Each is a Markdown file like a document's: its text, `default` when New
 * starts from it, and the values it gives, by property name.
 *
 * Only a file someone deleted sends its template to the trash, and only when
 * that's what happened for sure: the folder is there with other templates
 * still in it. When all of them are gone, or the folder is, as after a
 * sync service that leaves hidden files out, Cortext writes them again. When
 * a template and its file both changed, Cortext's stays and the file's goes
 * to the folder's trash: nothing in the app asks about templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Template;
use Cortext\Sync\Identity;
use Cortext\Templates;
use WP_Post;

final class FolderTemplates {

	/**
	 * On a template: its file's `path`, fingerprints of the file and of the
	 * template when they last agreed (`file`, `db`), and the `names` of the
	 * values Cortext wrote.
	 */
	public const META = '_cortext_file_template';

	/** Front matter entries that aren't values. */
	private const RESERVED = array( 'id', 'title', 'created', 'default' );

	/**
	 * With where files are, and a report of what happens to each.
	 *
	 * @param FolderPaths          $paths Paths.
	 * @param array<string,string> $log   What happened, by path.
	 */
	public function __construct( private FolderPaths $paths, public array $log = array() ) {}

	/**
	 * Prepared SQL that finds, in posts as `p`, the templates of a collection
	 * or the ones for pages.
	 *
	 * @param int $owner Collection ID, or 0.
	 */
	public static function where( int $owner ): string {
		global $wpdb;
		$rows = $wpdb->prepare( "EXISTS ( SELECT 1 FROM {$wpdb->postmeta} k WHERE k.post_id = p.ID AND k.meta_key = %s AND k.meta_value = %s )", Template::META_KIND, Templates::KIND_ROW );
		return $owner > 0
			? $rows . $wpdb->prepare( " AND EXISTS ( SELECT 1 FROM {$wpdb->postmeta} c WHERE c.post_id = p.ID AND c.meta_key = %s AND c.meta_value = %s )", Template::META_COLLECTION_ID, (string) $owner )
			: 'NOT ' . $rows;
	}

	/**
	 * Templates the folder's owner can open.
	 *
	 * @param int $owner Collection ID, or 0 for the ones for pages.
	 * @return int[]
	 */
	public static function of( int $owner ): array {
		return array_values( array_filter( self::find( $owner, "p.post_status NOT IN ( 'trash', 'auto-draft' )" ), array( Folder::class, 'can_read' ) ) );
	}

	/**
	 * Templates of a collection, or the ones for pages.
	 *
	 * @param int    $owner Collection ID, or 0.
	 * @param string $which SQL condition on posts as `p`.
	 * @return int[]
	 */
	private static function find( int $owner, string $which ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared -- `where()` is prepared.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT p.ID FROM {$wpdb->posts} p WHERE p.post_type = %s AND ", Template::POST_TYPE ) . $which . ' AND ' . self::where( $owner ) . ' ORDER BY p.ID' ) );
	}

	/**
	 * The collection a template is for, or 0.
	 *
	 * @param int $template_id Template ID.
	 */
	public static function owner( int $template_id ): int {
		return Templates::KIND_ROW === get_post_meta( $template_id, Template::META_KIND, true ) ? (int) get_post_meta( $template_id, Template::META_COLLECTION_ID, true ) : 0;
	}

	/**
	 * The collections with templates, and 0 for the ones for pages.
	 *
	 * @return int[]
	 */
	public static function owners(): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by key.
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s", Template::META_COLLECTION_ID ) );
		return array_values( array_filter( array_unique( array( 0, ...array_map( 'intval', $ids ) ) ), static fn( int $id ): bool => 0 === $id || Document::is_collection( $id ) ) );
	}

	/**
	 * The folder with some templates.
	 *
	 * @param int $owner Collection ID, or 0.
	 */
	private function dir( int $owner ): string {
		return ( 0 === $owner ? '' : FolderPaths::stem( $this->paths->stored( $owner ) ) . '/' ) . Folder::TEMPLATES;
	}

	/**
	 * What's known about a template's file.
	 *
	 * @param int $id Template ID.
	 * @return array{path:string,file:string,db:string,names:string[]}
	 */
	private static function known( int $id ): array {
		return array_filter( (array) get_post_meta( $id, self::META, true ) ) + array(
			'path'  => '',
			'file'  => '',
			'db'    => '',
			'names' => array(),
		);
	}

	/**
	 * Whether the files of some templates aren't as Cortext left them.
	 *
	 * @param int $owner Collection ID, or 0.
	 */
	public function have_changed( int $owner ): bool {
		$known = array();
		foreach ( self::of( $owner ) as $id ) {
			$is                   = self::known( $id );
			$known[ $is['path'] ] = $is['file'];
		}
		$files = Folder::inside( $this->dir( $owner ) );
		ksort( $known );
		return array_keys( $known ) !== $files || array_values( $known ) !== array_map( array( Folder::class, 'fingerprint' ), $files );
	}

	/**
	 * The path of a template's file, or empty.
	 *
	 * @param int $id Template ID.
	 */
	public static function file( int $id ): string {
		return self::known( $id )['path'];
	}

	/**
	 * Whether a template changed in Cortext since it last agreed with its
	 * file.
	 *
	 * @param WP_Post $template Template.
	 */
	public static function is_edited( WP_Post $template ): bool {
		return self::fingerprint( $template ) !== self::known( $template->ID )['db'];
	}

	/**
	 * Notes a change to a template that isn't an edit.
	 *
	 * @param int  $id        Template ID.
	 * @param bool $is_edited Whether it had edits before.
	 */
	public static function settle( int $id, bool $is_edited ): void {
		$known = self::known( $id );
		if ( ! $is_edited && '' !== $known['db'] ) {
			update_post_meta( $id, self::META, wp_slash( array( 'db' => self::fingerprint( get_post( $id ) ) ) + $known ) );
		}
		Folder::queue_template( $id );
	}

	/**
	 * Has a template's file read again though it's the same, unless the
	 * template has edits to write first.
	 *
	 * @param int $id Template ID.
	 */
	public static function read_again( int $id ): void {
		$known = self::known( $id );
		if ( '' !== $known['path'] && ! self::is_edited( get_post( $id ) ) ) {
			update_post_meta( $id, self::META, wp_slash( array( 'file' => '' ) + $known ) );
			Folder::queue_template( $id );
		}
	}

	/**
	 * Whether a template holds something its file doesn't.
	 *
	 * @param int $id Template ID.
	 */
	public static function is_behind( int $id ): bool {
		$known = self::known( $id );
		$post  = get_post( $id );
		return '' === $known['file'] || Folder::fingerprint( $known['path'] ) !== $known['file'] || ! $post instanceof WP_Post || self::fingerprint( $post ) !== $known['db'];
	}

	/**
	 * Brings some templates and their files together. What comes from the
	 * files goes in as whoever is running this.
	 *
	 * @param int $owner Collection ID, or 0 for the templates for pages.
	 * @return bool False when a file couldn't be read or written.
	 */
	public function sync( int $owner ): bool {
		$this->take_away( $owner );
		$dir      = $this->dir( $owner );
		$is_whole = true;
		$busy     = array();
		$files    = Folder::inside( $dir );
		$ours     = array_fill_keys( self::of( $owner ), true );
		$is_there = false;
		$is_sure  = true;

		foreach ( $files as $path ) {
			$contents = Folder::read( $path );
			if ( null === $contents ) {
				$is_whole      = false;
				$is_sure       = false;
				$busy[ $path ] = true;
				continue;
			}
			if ( GitConflicts::has_markers( $contents ) ) {
				// Half a merge: it waits until it's fixed.
				$is_sure            = false;
				$busy[ $path ]      = true;
				$this->log[ $path ] = 'held: it has Git conflict markers to fix';
				continue;
			}
			$id = $this->target( $path, $contents );
			if ( $id > 0 && isset( $busy[ $id ] ) ) {
				$id = 0;
			}
			if ( $id > 0 && '' === trim( $contents ) ) {
				// Emptied, or a copy cut short: it says nothing.
				$busy[ $id ] = true;
				continue;
			}
			if ( $id <= 0 ) {
				$id = $this->create( $owner, $path, $contents );
				if ( $id <= 0 ) {
					$is_whole = false;
					continue;
				}
			} elseif ( ! $this->read( $id, $owner, $path, $contents ) ) {
				$is_whole = false;
			}
			$is_there    = true;
			$ours[ $id ] = true;
			$busy[ $id ] = true;
		}

		foreach ( array_keys( $ours ) as $id ) {
			$known = self::known( $id );
			if ( isset( $busy[ $known['path'] ] ) ) {
				continue;
			}
			$is_gone = ! isset( $busy[ $id ] ) && '' !== $known['file'] && FolderPaths::dir( $known['path'] ) === $dir && ! Folder::exists( $known['path'] );
			if ( $is_gone && ! $is_sure ) {
				// It may be one of those that couldn't be read, renamed.
				continue;
			}
			if ( $is_gone && $is_there && self::fingerprint( get_post( $id ) ) === $known['db'] ) {
				$this->trash( $id, $known['path'] );
				continue;
			}
			$is_whole = $this->write( $id, $dir ) && $is_whole;
		}
		return $is_whole;
	}

	/**
	 * Takes away the files of templates that went to Cortext's trash since
	 * they were last looked at. One that changed goes to the folder's.
	 *
	 * @param int $owner Collection ID, or 0.
	 */
	private function take_away( int $owner ): void {
		foreach ( self::find( $owner, "p.post_status = 'trash'" ) as $id ) {
			$known = self::known( $id );
			if ( '' === $known['path'] ) {
				continue;
			}
			$contents = (string) Folder::read( $known['path'] );
			if ( Folder::exists( $known['path'] ) && ( sha1( $contents ) === $known['file'] || Folder::trash_copy( $known['path'], $contents ) ) ) {
				Folder::delete( $known['path'] );
			}
			delete_post_meta( $id, self::META );
		}
	}

	/**
	 * The template a file belongs to: by its `id`, unless it's a copy, or by
	 * its path.
	 *
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 */
	private function target( string $path, string $contents ): int {
		global $wpdb;
		list( $data ) = FrontMatter::split( $contents );
		$uuid         = DocumentMarkdown::uuid( $data );
		$id           = '' === $uuid ? 0 : References::post( $uuid );
		if ( $id > 0 && Template::POST_TYPE === get_post_type( $id ) && Folder::can_read( $id ) ) {
			$stored = self::known( $id )['path'];
			return '' === $stored || $stored === $path || ! Folder::exists( $stored ) || Folder::same_file( $stored, $path ) ? $id : 0;
		}
		if ( '' !== $uuid ) {
			return 0;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- There are few templates.
		foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", self::META ) ) as $id ) {
			if ( self::known( (int) $id )['path'] === $path ) {
				return (int) $id;
			}
		}
		return 0;
	}

	/**
	 * Makes a template from a file.
	 *
	 * @param int    $owner    Collection ID, or 0.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @return int Template ID, or 0.
	 */
	private function create( int $owner, string $path, string $contents ): int {
		$parsed = $this->parse( 0, $owner, $path, $contents, array() );
		$made   = Folder::whole(
			function () use ( $owner, $path, $contents, $parsed ) {
				$made = ( new Templates() )->create(
					array(
						'kind'          => $owner > 0 ? Templates::KIND_ROW : Templates::KIND_PAGE,
						'collection_id' => $owner,
						'title'         => $parsed['title'],
						'content'       => $parsed['content'],
						'field_values'  => $parsed['values'],
					)
				);
				if ( is_wp_error( $made ) ) {
					return $made;
				}
				$id = (int) $made['id'];
				if ( '' !== $parsed['created'] ) {
					wp_update_post(
						array(
							'ID'            => $id,
							'post_date_gmt' => $parsed['created'],
							'post_date'     => get_date_from_gmt( $parsed['created'] ),
						)
					);
				}
				if ( '' !== $parsed['id'] && 0 === References::post( $parsed['id'] ) ) {
					delete_post_meta( $id, Identity::META_KEY );
					add_post_meta( $id, Identity::META_KEY, $parsed['id'], true );
				}
				if ( $parsed['default'] ) {
					( new Templates() )->update( $id, array( 'is_default' => true ) );
				}
				FolderOrder::unplace( $id, $owner, Folder::TEMPLATES );
				Logins::keep( $id, $parsed['people'] );
				$this->agree( $id, $path, $contents, $parsed['names'], $parsed['waiting'] );
				return $made;
			}
		);
		if ( is_wp_error( $made ) ) {
			$this->log[ $path ] = 'failed: ' . $made->get_error_message();
			return 0;
		}
		$this->log[ $path ] = 'created';
		return (int) $made['id'];
	}

	/**
	 * Reads a template's file, if it changed.
	 *
	 * @param int    $id       Template ID.
	 * @param int    $owner    Collection ID, or 0.
	 * @param string $path     Path in the folder.
	 * @param string $contents File contents.
	 * @return bool False when it couldn't be done.
	 */
	private function read( int $id, int $owner, string $path, string $contents ): bool {
		$known     = self::known( $id );
		$is_away   = 'trash' === get_post_status( $id );
		$has_moved = self::owner( $id ) !== $owner;
		if ( ! $is_away && ! $has_moved && sha1( $contents ) === $known['file'] ) {
			if ( $path !== $known['path'] ) {
				update_post_meta( $id, self::META, wp_slash( array( 'path' => $path ) + $known ) );
			}
			return true;
		}
		$parsed = $this->parse( $id, $owner, $path, $contents, (array) get_post_meta( $id, Template::META_FIELD_VALUES, true ), '1' === (string) get_post_meta( $id, Template::META_IS_DEFAULT, true ) );
		// The same file, whose links find something else: see `read_again()`.
		$is_again = '' === $known['file'] && '' !== $known['db'];
		if ( ! $is_away && ! $has_moved ) {
			$post   = get_post( $id );
			$output = $this->parse( $id, $owner, $path, $this->markdown( $post, $path, $contents ), (array) get_post_meta( $id, Template::META_FIELD_VALUES, true ) );
			// phpcs:ignore Universal.Operators.StrictComparisons.LooseEqual -- Values can come in another order.
			if ( ! $is_again && $parsed['title'] === $output['title'] && $parsed['default'] === $output['default'] && $parsed['values'] == $output['values'] && $parsed['people'] == $output['people'] && Blocks::same( $parsed['content'], $output['content'] ) ) {
				// Nothing new in it.
				$this->agree( $id, $path, $contents, $parsed['names'], $parsed['waiting'] );
				return true;
			}
			if ( '' === $known['db'] || self::fingerprint( $post ) !== $known['db'] ) {
				// Both changed, or there's no telling which is newer.
				if ( ! Folder::trash_copy( $path, $contents ) ) {
					return false;
				}
				$this->agree( $id, $path, $contents, $parsed['names'], $parsed['waiting'] );
				$this->log[ $path ] = 'kept: the file\'s version is in the folder\'s trash';
				return true;
			}
		}
		$saved              = Folder::whole(
			function () use ( $id, $owner, $path, $contents, $parsed, $is_away, $has_moved ) {
				if ( ! current_user_can( 'edit_post', $id ) ) {
					return new \WP_Error( 'cortext_folder_template', __( 'You are not allowed to change this template.', 'cortext' ) );
				}
				if ( $is_away ) {
					wp_untrash_post( $id );
					wp_update_post(
						array(
							'ID'          => $id,
							'post_status' => 'private',
						)
					);
				}
				if ( $has_moved ) {
					update_post_meta( $id, Template::META_KIND, $owner > 0 ? Templates::KIND_ROW : Templates::KIND_PAGE );
					update_post_meta( $id, Template::META_COLLECTION_ID, $owner );
				}
				$change = array(
					'title'        => $parsed['title'],
					'content'      => $parsed['content'],
					'field_values' => $parsed['values'],
				);
				if ( (string) get_post_meta( $id, Template::META_IS_DEFAULT, true ) !== ( $parsed['default'] ? '1' : '' ) ) {
					$change['is_default'] = $parsed['default'];
				}
				$saved = ( new Templates() )->update( $id, $change );
				if ( ! is_wp_error( $saved ) ) {
					Logins::keep( $id, $parsed['people'] );
					$this->agree( $id, $path, $contents, $parsed['names'], $parsed['waiting'] );
				}
				return $saved;
			}
		);
		$this->log[ $path ] = is_wp_error( $saved ) ? 'failed: ' . $saved->get_error_message() : 'applied';
		return ! is_wp_error( $saved );
	}

	/**
	 * Writes a template's file, when it isn't as it should.
	 *
	 * @param int    $id  Template ID.
	 * @param string $dir Folder it goes in.
	 * @return bool Whether it's as it should.
	 */
	private function write( int $id, string $dir ): bool {
		$post  = get_post( $id );
		$known = self::known( $id );
		$path  = self::path( $post, $dir, $known['path'] );
		if ( '' !== $known['path'] && $path !== $known['path'] && Folder::exists( $known['path'] ) ) {
			Folder::move( $known['path'], $path );
		}
		$current = Folder::read( $path );

		FolderFiles::$failed = 0;
		$output              = $this->markdown( $post, $path, $current, $known['names'] );
		if ( FolderFiles::$failed > 0 ) {
			// One of its images couldn't be copied: no links to what isn't there.
			return false;
		}
		if ( $current !== $output ) {
			// Noted first: cut short right after, the file isn't an edit.
			$this->agree( $id, $path, $output, $this->names( self::owner( $id ) ) );
			if ( 'written' !== Folder::write( $path, $output, null === $current ? '' : sha1( $current ) ) ) {
				update_post_meta( $id, self::META, wp_slash( $known ) );
				return false;
			}
			$this->log[ $path ] = 'written';
		} elseif ( sha1( $output ) !== $known['file'] || $path !== $known['path'] || self::fingerprint( $post ) !== $known['db'] ) {
			$this->agree( $id, $path, $output, $this->names( self::owner( $id ) ) );
		}
		return true;
	}

	/**
	 * Where a template's file goes: it stays where it is while that's its
	 * name.
	 *
	 * @param WP_Post $post   Template.
	 * @param string  $dir    Folder it goes in.
	 * @param string  $stored Where it is, or empty.
	 */
	private static function path( WP_Post $post, string $dir, string $stored ): string {
		$name = FolderPaths::file_name( $post->post_title );
		if ( FolderPaths::dir( $stored ) === $dir && preg_match( '/^' . preg_quote( $name, '/' ) . '(?: \d+)?\.md$/u', basename( $stored ) ) ) {
			return $stored;
		}
		$n = 1;
		do {
			$path = $dir . '/' . $name . ( 1 === $n ? '' : ' ' . $n ) . '.md';
			++$n;
		} while ( Folder::exists( $path ) && ! Folder::same_file( $stored, $path ) );
		return $path;
	}

	/**
	 * Sends the template of a deleted file to the trash, and leaves a copy
	 * of its file in the folder's.
	 *
	 * @param int    $id   Template ID.
	 * @param string $path Path the file had.
	 */
	private function trash( int $id, string $path ): void {
		if ( ! current_user_can( 'delete_post', $id ) || ! Folder::trash_copy( $path, $this->markdown( get_post( $id ), $path ) ) ) {
			$this->write( $id, FolderPaths::dir( $path ) );
			return;
		}
		wp_trash_post( $id );
		delete_post_meta( $id, self::META );
		$this->log[ $path ] = 'trashed';
	}

	/**
	 * Deletes the file of a template deleted in Cortext.
	 *
	 * @param int $id Template ID.
	 */
	public static function forget( int $id ): void {
		$path = self::known( $id )['path'];
		if ( '' !== $path ) {
			Folder::delete( $path );
		}
	}

	/**
	 * Remembers that a template and its file agree.
	 *
	 * @param int           $id      Template ID.
	 * @param string        $path    Path in the folder.
	 * @param string        $file    File contents.
	 * @param string[]      $names   Names of the values Cortext knows.
	 * @param string[]|null $waiting Images its links don't find yet, or null
	 *                               to leave what's known.
	 */
	private function agree( int $id, string $path, string $file, array $names, ?array $waiting = null ): void {
		if ( null !== $waiting ) {
			FolderFiles::wait( $id, $waiting );
		}
		update_post_meta(
			$id,
			self::META,
			wp_slash(
				array(
					'path'  => $path,
					'file'  => sha1( $file ),
					'db'    => self::fingerprint( get_post( $id ) ),
					'names' => $names,
				)
			)
		);
	}

	/**
	 * Fingerprint of what a template holds.
	 *
	 * @param WP_Post $post Template.
	 */
	private static function fingerprint( WP_Post $post ): string {
		return sha1( (string) wp_json_encode( array( $post->post_title, get_post_meta( $post->ID, Template::META_FIELD_VALUES, true ), get_post_meta( $post->ID, Template::META_IS_DEFAULT, true ), self::owner( $post->ID ) ) ) . "\n" . Blocks::comparable( $post->post_content ) );
	}

	/**
	 * Names of the values a collection's templates can have.
	 *
	 * @param int $owner Collection ID, or 0.
	 * @return string[]
	 */
	private function names( int $owner ): array {
		return ( new Properties() )->template_names( $owner, self::RESERVED );
	}

	/**
	 * A template's file. Given the file as it is, what Cortext doesn't own
	 * in it stays, and so does a value it can't read.
	 *
	 * @param WP_Post     $post    Template.
	 * @param string      $path    Path in the folder.
	 * @param string|null $current The file as it is, if any.
	 * @param string[]    $drop    Names Cortext wrote that may be gone.
	 */
	private function markdown( WP_Post $post, string $path, ?string $current = null, array $drop = array() ): string {
		$links = new Links( $this->paths, $path );
		$owner = self::owner( $post->ID );
		$data  = array(
			'id'    => (string) ( new Identity() )->ensure_post_uuid( $post->ID ),
			'title' => $post->post_title,
		);
		if ( '0000-00-00 00:00:00' !== $post->post_date_gmt ) {
			$data['created'] = mysql2date( 'Y-m-d\TH:i:s\Z', $post->post_date_gmt, false );
		}
		if ( '1' === (string) get_post_meta( $post->ID, Template::META_IS_DEFAULT, true ) ) {
			$data['default'] = true;
		}
		$properties = new Properties( $links );
		$values     = (array) get_post_meta( $post->ID, Template::META_FIELD_VALUES, true );
		$left       = Logins::left( $post->ID );
		$data      += $properties->template_entries( $owner, $values, self::RESERVED, $left );
		Logins::about( $post->ID );
		$body = ( new BlocksToMarkdown( $links ) )->convert( $post->post_content );
		if ( null === $current ) {
			return FrontMatter::compose( $data, $body );
		}
		list( $existing ) = FrontMatter::split( $current );
		$data             = $properties->with_typed_people( $owner, self::RESERVED, $data, $existing, $values, $left );
		$properties->template_values( $owner, $existing, self::RESERVED, array() );
		$keep = array_diff( $properties->unresolved, array_keys( $data ) );
		return FrontMatter::merge( $current, $data, array_diff( array_merge( self::RESERVED, $this->names( $owner ), $drop ), $keep ), $body );
	}

	/**
	 * What a template's file holds.
	 *
	 * @param int                 $id       Template ID, or 0 for a new one.
	 * @param int                 $owner    Collection ID, or 0.
	 * @param string              $path     Path in the folder.
	 * @param string              $contents File contents.
	 * @param array<string,mixed> $values   Values the template has: what the
	 *                                      file names but can't be read
	 *                                      stays.
	 * @param bool                $is_default Whether New starts from it, when
	 *                                      the file doesn't say.
	 * @return array{id:string,title:string,created:string,default:bool,content:string,values:array<string,mixed>,people:array<string,string[]>,names:string[],waiting:string[]}
	 */
	private function parse( int $id, int $owner, string $path, string $contents, array $values, bool $is_default = false ): array {
		list( $data, $body ) = FrontMatter::split( $contents );
		$links               = new Links( $this->paths, $path );
		$created             = is_string( $data['created'] ?? null ) ? strtotime( $data['created'] ) : false;
		Logins::about( $id );
		$content    = ( new MarkdownToBlocks( $links ) )->convert( $body );
		$properties = new Properties( $links );
		$left       = Logins::left( $id );
		$found      = $properties->template_values( $owner, $data, self::RESERVED, $values, $left );
		while ( array() !== $links->wanted ) {
			// Files of the folder the media library doesn't have yet. With one
			// there, its caption can name another.
			$new = array_filter( array_map( static fn( string $file ): int => FolderFiles::import( $file, 0 ), array_unique( $links->wanted ) ) );
			if ( array() === $new ) {
				break;
			}
			$links      = new Links( $this->paths, $path );
			$properties = new Properties( $links );
			$content    = ( new MarkdownToBlocks( $links ) )->convert( $body );
			$found      = $properties->template_values( $owner, $data, self::RESERVED, $values, $left );
		}
		return array(
			'id'      => DocumentMarkdown::uuid( $data ),
			'title'   => is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : FolderPaths::stem( basename( $path ) ),
			'created' => false === $created ? '' : gmdate( 'Y-m-d H:i:s', $created ),
			'default' => FrontMatter::flag( $data, 'default' ) ?? $is_default,
			'content' => Blocks::normalize( $content ),
			'values'  => $found,
			'people'  => $properties->people,
			'names'   => $this->names( $owner ),
			'waiting' => array_merge( $links->missing, $links->wanted ),
		);
	}
}
