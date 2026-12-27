<?php
/**
 * WP-CLI commands for the text copy search reads.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\CLI;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents\SearchText as Index;

final class SearchText {

	/**
	 * Says how many documents have a current copy of their text.
	 *
	 * ## EXAMPLES
	 *
	 *     wp cortext search-text status
	 *
	 * @when after_wp_load
	 */
	public function status(): void {
		$status = Index::status();
		\WP_CLI::line( sprintf( 'Copied: %d of %d documents', $status['copied'], $status['documents'] ) );
		\WP_CLI::line( $status['finished'] ? 'Finished.' : 'Not finished: the rest are searched in their markup.' );
	}

	/**
	 * Copies the text of every document again, without waiting for the
	 * heartbeat. Search works meanwhile, and stopping it halfway is safe.
	 *
	 * ## EXAMPLES
	 *
	 *     wp cortext search-text rebuild
	 *
	 * @when after_wp_load
	 */
	public function rebuild(): void {
		Index::reset();
		( new Index( 200, INF ) )->run();
		$this->status();
	}
}
