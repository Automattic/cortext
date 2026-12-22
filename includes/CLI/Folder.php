<?php
/**
 * `wp cortext folder`: keep documents as Markdown files in a folder.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\CLI;

defined( 'ABSPATH' ) || exit;

use Cortext\Markdown\Folder as MarkdownFolder;
use Cortext\Markdown\FolderSync;
use Cortext\Runtime\Experiments;
use WP_CLI;
use WP_CLI_Command;

final class Folder extends WP_CLI_Command {

	/**
	 * Chooses the folder for the current user (`--user`, or the first
	 * administrator), turns the experiment on and writes the file of every
	 * document they can read.
	 *
	 * ## OPTIONS
	 *
	 * <path>
	 * : Absolute path of the folder. It's made if it doesn't exist.
	 *
	 * @param array $args Positional arguments.
	 */
	public function use( array $args ): void {
		$this->require_available();
		$path = untrailingslashit( (string) $args[0] );
		if ( ! path_is_absolute( $path ) ) {
			WP_CLI::error( 'Give the folder as an absolute path.' );
		}
		if ( ! wp_mkdir_p( $path ) ) {
			WP_CLI::error( sprintf( 'Couldn\'t make the folder %s.', $path ) );
		}
		$fresh = MarkdownFolder::root() !== $path || MarkdownFolder::owner() !== get_current_user_id();
		if ( ! MarkdownFolder::choose( $path, get_current_user_id() ) ) {
			WP_CLI::error( sprintf( 'Couldn\'t write in the folder %s.', $path ) );
		}
		( new Experiments() )->update( array( MarkdownFolder::EXPERIMENT => true ) );

		$log = ( new FolderSync() )->start( $fresh );
		$this->report( $log );
		WP_CLI::success( sprintf( 'Documents are kept in %s.', $path ) );
	}

	/**
	 * Writes every document's file. Files edited outside Cortext are left
	 * as they are and their documents marked as in conflict.
	 */
	public function export(): void {
		$this->require_enabled();
		$this->report( ( new FolderSync() )->export() );
	}

	/**
	 * Reads changed files into their documents.
	 *
	 * ## OPTIONS
	 *
	 * [<path>...]
	 * : Paths in the folder. Every file when left out, and then documents
	 * whose file is gone go to the trash.
	 *
	 * [--force]
	 * : Apply files even over changes made in Cortext.
	 *
	 * @param array $args       Positional arguments.
	 * @param array $assoc_args Flags.
	 */
	public function sync( array $args, array $assoc_args ): void {
		$this->require_enabled();
		$sync = new FolderSync();
		$log  = array() === $args ? $sync->sync() : $sync->ingest( $args, (bool) ( $assoc_args['force'] ?? false ) );
		$this->report( $log );
	}

	/**
	 * Deletes the documents in the folder, with their collections'
	 * properties, and reads them all back from the files.
	 *
	 * ## OPTIONS
	 *
	 * [--yes]
	 * : Don't ask first.
	 *
	 * [--force]
	 * : Rebuild even when a document holds something its file doesn't, like
	 * a conflict. That gets lost.
	 *
	 * @param array $args       Positional arguments.
	 * @param array $assoc_args Flags.
	 */
	public function rebuild( array $args, array $assoc_args ): void {
		unset( $args );
		$this->require_enabled();
		WP_CLI::confirm( 'Delete every document and property in the folder, then read them back from it?', $assoc_args );
		$log = ( new FolderSync() )->rebuild( (bool) ( $assoc_args['force'] ?? false ) );
		if ( is_wp_error( $log ) ) {
			WP_CLI::error( $log->get_error_message() );
		}
		$this->report( $log );
	}

	/**
	 * Lists documents in conflict with their files.
	 */
	public function conflicts(): void {
		$this->require_enabled();
		$conflicts = ( new FolderSync() )->conflicts();
		if ( array() === $conflicts ) {
			WP_CLI::success( 'No conflicts.' );
			return;
		}
		WP_CLI\Utils\format_items( 'table', $conflicts, array( 'id', 'title', 'path', 'reason' ) );
	}

	/**
	 * Ends a conflict by keeping the file or the document.
	 *
	 * ## OPTIONS
	 *
	 * <id>
	 * : Document ID.
	 *
	 * --keep=<side>
	 * : Which side to keep.
	 * ---
	 * options:
	 *   - file
	 *   - cortext
	 * ---
	 *
	 * @param array $args       Positional arguments.
	 * @param array $assoc_args Flags.
	 */
	public function resolve( array $args, array $assoc_args ): void {
		$this->require_enabled();
		WP_CLI::log( ( new FolderSync() )->resolve( (int) $args[0], (string) $assoc_args['keep'] ) );
	}

	/**
	 * Prints what happened, and how often.
	 *
	 * @param array<string,string> $log What happened, by path.
	 */
	private function report( array $log ): void {
		$counts = array();
		foreach ( $log as $path => $status ) {
			$counts[ $status ] = ( $counts[ $status ] ?? 0 ) + 1;
			if ( ! in_array( $status, array( 'unchanged', 'written', 'applied', 'created' ), true ) ) {
				WP_CLI::log( "{$status}: {$path}" );
			}
		}
		ksort( $counts );
		foreach ( $counts as $status => $count ) {
			WP_CLI::log( "{$status}: {$count}" );
		}
	}

	private function require_available(): void {
		// Changes go through REST routes, which check what the user may do:
		// the folder's owner, or else the first administrator.
		if ( 0 === get_current_user_id() && MarkdownFolder::owner() > 0 && get_userdata( MarkdownFolder::owner() ) ) {
			wp_set_current_user( MarkdownFolder::owner() );
		}
		if ( 0 === get_current_user_id() ) {
			$admins = get_users(
				array(
					'role'   => 'administrator',
					'number' => 1,
					'fields' => 'ID',
				)
			);
			if ( array() === $admins ) {
				WP_CLI::error( 'Run this as an administrator, with --user.' );
			}
			wp_set_current_user( (int) $admins[0] );
		}
		if ( ! MarkdownFolder::available() ) {
			WP_CLI::error( 'Folders are available in the desktop app, or with CORTEXT_MARKDOWN_FOLDER defined.' );
		}
	}

	private function require_enabled(): void {
		$this->require_available();
		if ( ! MarkdownFolder::enabled() ) {
			WP_CLI::error( 'No folder yet. Choose one with `wp cortext folder use <path>`.' );
		}
	}
}
