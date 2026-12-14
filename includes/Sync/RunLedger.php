<?php
/**
 * Bookkeeping for keeping a collection's rows in step with a source.
 *
 * A sync is a run: it's made the collection's current run when it starts,
 * stamps every row it sees, and once it has gone through everything the
 * source has, takes out the rows it didn't see. Rows are tied to the source
 * by an id kept in a meta key of the source's choosing, so rows added in
 * Cortext, which have none, are never touched.
 *
 * Nothing here is particular to a source, so the keys aren't either: the
 * Notion import and synced collections keep the same records.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\FieldValues\DateTimeValue;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;

final class RunLedger {

	/** Run the collection or imported page was last started with. */
	public const META_CURRENT_RUN = '_cortext_sync_current_run';

	/** Run that last saw the row, page or collection in its source. */
	public const META_SEEN_RUN = '_cortext_sync_run';

	/**
	 * What brought the document in: the collection for a row, and the page
	 * an import started from for a page or collection in its tree. Only
	 * that one takes the document out when its source no longer has it.
	 */
	public const META_OWNER = '_cortext_sync_owner';

	/** When the row was last edited in its source, as of the last run. */
	public const META_EDITED_TIME = '_cortext_source_edited_time';

	/** The source's edit time the row's body was fetched at. */
	public const META_CONTENT_TIME = '_cortext_source_content_time';

	/** Hash of the body last brought in from the source. */
	public const META_CONTENT_HASH = '_cortext_source_content_hash';

	/**
	 * Ties the records to the source by the id each row keeps.
	 *
	 * @param string $id_key        Meta key holding a row's id in the
	 *                               source.
	 * @param string $made_up_prefix How ids the source had to make up start.
	 *                               The source can't tell when such a row
	 *                               was deleted, so it never leaves.
	 */
	public function __construct(
		private readonly string $id_key,
		private readonly string $made_up_prefix = ''
	) {}

	/**
	 * Makes `$run_id` the collection's current run. Only the current run
	 * takes rows out, so when two runs of the same collection overlap, the
	 * older one doesn't take the rows the newer one has seen for deleted.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $run_id        Id of the run that starts.
	 */
	public function begin_run( int $collection_id, string $run_id ): void {
		update_post_meta( $collection_id, self::META_CURRENT_RUN, $run_id );
	}

	/**
	 * Whether `$run_id` is still the collection's current run.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $run_id        Id of the run.
	 */
	public static function is_current_run( int $collection_id, string $run_id ): bool {
		return get_post_meta( $collection_id, self::META_CURRENT_RUN, true ) === $run_id;
	}

	/**
	 * Marks a row as seen by run `$run_id` of the collection's sync, and as
	 * that collection's.
	 *
	 * @param int    $row_id        Row document ID.
	 * @param string $run_id        Id of the run.
	 * @param int    $collection_id Collection document ID.
	 */
	public function mark_seen( int $row_id, string $run_id, int $collection_id ): void {
		update_post_meta( $row_id, self::META_SEEN_RUN, $run_id );
		update_post_meta( $row_id, self::META_OWNER, (string) $collection_id );
	}

	/**
	 * Rows of the collection with these source ids, in any status, keyed by
	 * source id.
	 *
	 * @param int      $collection_id Collection document ID.
	 * @param string[] $source_ids    Ids in the source.
	 * @return array<string,int>
	 */
	public function rows_by_source_id( int $collection_id, array $source_ids ): array {
		$source_ids = array_values( array_filter( $source_ids ) );
		if ( array() === $source_ids ) {
			return array();
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'tax_query'      => self::collection_tax_query( $collection_id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => $this->id_key,
						'value'   => $source_ids,
						'compare' => 'IN',
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);
		update_meta_cache( 'post', $ids );

		$rows = array();
		foreach ( $ids as $id ) {
			$source_id = (string) get_post_meta( (int) $id, $this->id_key, true );
			// The oldest row wins if a source row came in twice.
			if ( ! isset( $rows[ $source_id ] ) || $rows[ $source_id ] > (int) $id ) {
				$rows[ $source_id ] = (int) $id;
			}
		}
		return $rows;
	}

	/**
	 * Rows this collection brought in from these source ids that no longer
	 * have its trait, in any status, keyed by source id: rows a run took out
	 * when the source dropped them (see `retire_missing_rows`), and rows
	 * whose trait was taken off in Cortext.
	 *
	 * @param int      $collection_id Collection document ID.
	 * @param string[] $source_ids    Ids in the source.
	 * @return array<string,int>
	 */
	public function rows_that_left( int $collection_id, array $source_ids ): array {
		$source_ids = array_values( array_filter( $source_ids ) );
		if ( array() === $source_ids ) {
			return array();
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'   => self::META_OWNER,
						'value' => (string) $collection_id,
					),
					array(
						'key'     => $this->id_key,
						'value'   => $source_ids,
						'compare' => 'IN',
					),
				),
				'fields'         => 'ids',
				'orderby'        => 'ID',
				'order'          => 'ASC',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);

		$rows = array();
		foreach ( $ids as $id ) {
			$rows[ (string) get_post_meta( (int) $id, $this->id_key, true ) ] ??= (int) $id;
		}
		return $rows;
	}

	/**
	 * Rows this collection brought in that run `$run_id` didn't see, because
	 * the source no longer has them, leave the collection: a row that still
	 * lives in another collection loses only this one's trait, the way
	 * removing the trait by hand does, and any other row goes to Trash. A
	 * collection this one is a kind of doesn't count as another place, since
	 * the row is only in it for being in this one. A row that leaves stays
	 * this collection's, so it comes back if the source has it again. Rows
	 * brought in before their collection was recorded count as this one's.
	 * Documents that got the trait in Cortext, pages in the tree included,
	 * are left alone, and so are archived and locked rows and rows with a
	 * made-up id. Nothing moves when a newer run of the collection has
	 * started. Call it only after a run went through every row the source
	 * has.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $run_id        Id of the run that just finished.
	 * @return array{trashed:int,left:int} Rows moved to Trash, and rows that
	 *                                     only left the collection.
	 */
	public function retire_missing_rows( int $collection_id, string $run_id ): array {
		$retired = array(
			'trashed' => 0,
			'left'    => 0,
		);
		if ( ! self::is_current_run( $collection_id, $run_id ) ) {
			return $retired;
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'any',
				'tax_query'      => self::collection_tax_query( $collection_id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					'relation' => 'AND',
					array(
						'key'     => $this->id_key,
						'compare' => 'EXISTS',
					),
					DocumentPlacement::outside_tree_meta_clause(),
					array(
						'relation' => 'OR',
						array(
							'key'   => self::META_OWNER,
							'value' => (string) $collection_id,
						),
						array(
							'key'     => self::META_OWNER,
							'compare' => 'NOT EXISTS',
						),
					),
					array(
						'relation' => 'OR',
						array(
							'key'     => self::META_SEEN_RUN,
							'value'   => $run_id,
							'compare' => '!=',
						),
						array(
							'key'     => self::META_SEEN_RUN,
							'compare' => 'NOT EXISTS',
						),
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);

		$documents = new Documents();
		foreach ( $ids as $id ) {
			$id = (int) $id;
			if ( Documents::STATUS_ARCHIVED === get_post_status( $id ) || DocumentFreeze::is_frozen( $id ) ) {
				continue;
			}
			if ( '' !== $this->made_up_prefix && str_starts_with( (string) get_post_meta( $id, $this->id_key, true ), $this->made_up_prefix ) ) {
				continue;
			}
			$others = array_values( array_diff( $documents->membership_ids( $id ), array( $collection_id ) ) );
			if ( self::lives_elsewhere( $others, $collection_id ) ) {
				$after = $documents->change_memberships( $id, $others );
				// A collection that's a kind of this one keeps it on the row.
				if ( is_array( $after ) && ! in_array( $collection_id, $after, true ) ) {
					update_post_meta( $id, self::META_OWNER, (string) $collection_id );
					++$retired['left'];
				}
				continue;
			}
			if ( wp_trash_post( $id ) ) {
				++$retired['trashed'];
			}
		}
		return $retired;
	}

	/**
	 * Gives the rows and pages a run writes the time they were last edited
	 * in their source, from `META_EDITED_TIME`, as their Last edited,
	 * instead of the time of the write, until `stop_following_edit_times`.
	 * Only while a run writes, so editing them in Cortext afterwards works
	 * as usual.
	 */
	public static function follow_edit_times(): void {
		add_filter( 'wp_insert_post_data', array( self::class, 'source_edit_time' ), 20, 2 );
	}

	/**
	 * Stops `follow_edit_times`.
	 *
	 * @return bool Whether it was following them.
	 */
	public static function stop_following_edit_times(): bool {
		return remove_filter( 'wp_insert_post_data', array( self::class, 'source_edit_time' ), 20 );
	}

	/**
	 * Sets a document's modified date to the source edit time it's saved
	 * with, or has from an earlier save. Not when it goes to Trash, which
	 * lists documents by when they were last modified. A revision of a
	 * document, which WordPress dates with the document's modified date,
	 * is dated now instead, so revisions stay in the order they were made
	 * and saves close together still make one.
	 *
	 * @param array $data    Slashed post data about to be written.
	 * @param array $postarr Sanitized post data passed to `wp_insert_post`.
	 * @return array
	 */
	public static function source_edit_time( array $data, array $postarr ): array {
		if ( 'revision' === ( $data['post_type'] ?? '' ) && Document::POST_TYPE === get_post_type( (int) ( $data['post_parent'] ?? 0 ) ) ) {
			$data['post_date_gmt']     = current_time( 'mysql', true );
			$data['post_date']         = current_time( 'mysql' );
			$data['post_modified_gmt'] = $data['post_date_gmt'];
			$data['post_modified']     = $data['post_date'];
			return $data;
		}
		if ( Document::POST_TYPE !== ( $data['post_type'] ?? '' ) || Documents::STATUS_TRASH === ( $data['post_status'] ?? '' ) ) {
			return $data;
		}
		$edited = (string) ( $postarr['meta_input'][ self::META_EDITED_TIME ]
			?? ( empty( $postarr['ID'] ) ? '' : get_post_meta( (int) $postarr['ID'], self::META_EDITED_TIME, true ) ) );
		$gmt    = (string) DateTimeValue::moment( $edited )?->format( 'Y-m-d H:i:s' );
		if ( '' !== $gmt ) {
			$data['post_modified_gmt'] = $gmt;
			$data['post_modified']     = get_date_from_gmt( $gmt );
		}
		return $data;
	}

	/**
	 * `tax_query` for the rows of a collection.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function collection_tax_query( int $collection_id ): array {
		return array(
			array(
				'taxonomy' => TraitTaxonomy::TAXONOMY,
				'field'    => 'term_id',
				'terms'    => array( TraitTaxonomy::term_id_for_trait( $collection_id ) ),
			),
		);
	}

	/**
	 * Whether a row's other collections give it a live place besides
	 * `$collection_id`. The collections `$collection_id` is a kind of don't,
	 * unless another of them brings them too.
	 *
	 * @param int[] $others        The row's other collections.
	 * @param int   $collection_id Collection the row leaves.
	 */
	private static function lives_elsewhere( array $others, int $collection_id ): bool {
		$own = TraitHierarchy::closure( array_diff( $others, TraitHierarchy::ancestors( $collection_id ) ) );
		foreach ( $own as $other_id ) {
			if ( $other_id !== $collection_id && Documents::is_live_status( (string) get_post_status( $other_id ) ) ) {
				return true;
			}
		}
		return false;
	}
}
