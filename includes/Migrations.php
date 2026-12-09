<?php
/**
 * Brings stored data up to what the running code expects, once per change.
 *
 * The data version lives in an option. On each request it is compared with
 * `DATA_VERSION`, and the migrations above the stored version run in order.
 * The version moves past a migration only when that migration has nothing
 * left, so a request cut short leaves it pending and the next request picks it
 * up where the data stands. Migrations run inside a normal request rather than
 * on WP-Cron because desktop has no WP-Cron. Each request stops after
 * `TIME_BUDGET` seconds, since desktop serves every request from a single PHP
 * worker.
 *
 * A site without the option and without documents is a fresh install: it gets
 * the current version and runs nothing. A site without the option that has
 * documents runs every migration. That covers sites on 0.4 and earlier as
 * well as sites on 0.5.0, whose data can differ from 0.4 data, so each
 * migration has to be right for both.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Query;

final class Migrations {

	public const VERSION_OPTION = 'cortext_data_version';

	public const LOCK_OPTION = 'cortext_migrations_lock';

	/** Version of the last migration below. */
	public const DATA_VERSION = 2;

	private const BATCH_SIZE = 1000;

	private const TIME_BUDGET = 2.0;

	private const LOCK_TTL = 5 * MINUTE_IN_SECONDS;

	private int $batch_size;
	private float $time_budget;

	/**
	 * Documents the current run never takes out of the tree.
	 *
	 * @var int[]|null
	 */
	private ?array $kept_in_tree = null;

	/**
	 * Takes the batch size and time budget as arguments so tests can stop a
	 * migration halfway.
	 *
	 * @param int   $batch_size  Documents per batch.
	 * @param float $time_budget Seconds a request may spend on migrations.
	 */
	public function __construct( int $batch_size = self::BATCH_SIZE, float $time_budget = self::TIME_BUDGET ) {
		$this->batch_size  = $batch_size;
		$this->time_budget = $time_budget;
	}

	public function register(): void {
		// After the document type, the trait taxonomy and the archived status
		// are registered, which the queries below rely on.
		add_action( 'init', array( $this, 'run' ), 20 );
	}

	public function run(): void {
		if ( wp_installing() ) {
			return;
		}

		$stored = get_option( self::VERSION_OPTION );
		if ( false === $stored && ! $this->has_documents() ) {
			update_option( self::VERSION_OPTION, self::DATA_VERSION );
			return;
		}

		$version = (int) $stored;
		if ( $version >= self::DATA_VERSION || ! OptionLock::claim( self::LOCK_OPTION, self::LOCK_TTL ) ) {
			return;
		}

		try {
			$deadline = microtime( true ) + $this->time_budget;
			foreach ( $this->migrations() as $target => $migrate ) {
				if ( $target <= $version ) {
					continue;
				}
				do {
					$more = $migrate();
				} while ( $more && microtime( true ) < $deadline );

				if ( $more ) {
					return;
				}
				update_option( self::VERSION_OPTION, $target );
			}
		} finally {
			OptionLock::release( self::LOCK_OPTION );
		}
	}

	/**
	 * Migrations by the data version they bring the site to. Each one handles
	 * a batch and returns whether documents may be left.
	 *
	 * @return array<int,callable():bool>
	 */
	private function migrations(): array {
		return array(
			1 => array( $this, 'place_old_rows_outside_tree' ),
			2 => array( $this, 'add_current_users_as_members' ),
		);
	}

	/**
	 * Takes rows created before Cortext 0.5 out of the page tree.
	 *
	 * Before 0.5 a document with a trait was a row, and rows never had a
	 * parent. 0.5 marks rows as outside the tree and treats unmarked documents
	 * as pages, so those rows showed up as pages. A document with a trait and
	 * no parent is taken out of the tree unless it is a collection or has
	 * documents under it: a row never had children, so someone uses it as a
	 * page, and taking it out would also hide its children from the sidebar.
	 * A document with a trait and a parent was put in the tree on purpose and
	 * stays there.
	 *
	 * On a site that ran 0.5.0, a top-level page that took a trait there and
	 * has no children looks the same as an old row, and nothing stored tells
	 * them apart, so it leaves the tree too. It stays in its collections.
	 */
	private function place_old_rows_outside_tree(): bool {
		$query = new WP_Query(
			array(
				'post_type'              => Document::POST_TYPE,
				'post_status'            => self::statuses(),
				'post_parent'            => 0,
				'post__not_in'           => $this->kept_in_tree(),
				// Full posts rather than ids: adding meta looks each post up,
				// and this loads the whole batch in one query.
				'posts_per_page'         => $this->batch_size,
				'orderby'                => 'ID',
				'order'                  => 'ASC',
				'no_found_rows'          => true,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
				'tax_query'              => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'operator' => 'EXISTS',
					),
				),
				'meta_query'             => array( DocumentPlacement::in_tree_meta_clause() ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
			)
		);

		// The query only returns documents without the mark, so adding it
		// skips the lookup `DocumentPlacement::place_outside_tree()` makes
		// first, which costs about a third of the time on a large site. Each
		// post leaves the cache once marked, so memory holds one batch at most.
		foreach ( $query->posts as $document ) {
			add_post_meta( (int) $document->ID, DocumentPlacement::OUTSIDE_TREE_META, '1' );
			wp_cache_delete( (int) $document->ID, 'posts' );
		}

		return count( $query->posts ) >= $this->batch_size;
	}

	/**
	 * Makes everyone who could use Cortext before membership a member, so
	 * nobody loses access on upgrade. Before, anyone who could publish posts
	 * got in. Administrators are members without being added.
	 */
	private function add_current_users_as_members(): bool {
		$users = get_users(
			array(
				'capability'         => Membership::ROLE_CAPABILITY,
				'capability__not_in' => array( Membership::CAPABILITY, Membership::ALWAYS_MEMBER_CAPABILITY ),
				'number'             => $this->batch_size,
				'count_total'        => false,
			)
		);
		foreach ( $users as $user ) {
			Membership::add( $user );
		}
		return count( $users ) >= $this->batch_size;
	}

	/**
	 * Collections, and top-level documents with documents under them. Nested
	 * parents are left out: the batch query only takes top-level documents.
	 *
	 * @return int[]
	 */
	private function kept_in_tree(): array {
		if ( null === $this->kept_in_tree ) {
			$children = new WP_Query(
				array(
					'post_type'              => Document::POST_TYPE,
					'post_status'            => self::statuses(),
					'post_parent__not_in'    => array( 0 ),
					'fields'                 => 'id=>parent',
					'posts_per_page'         => -1,
					'no_found_rows'          => true,
					'update_post_meta_cache' => false,
					'update_post_term_cache' => false,
				)
			);

			$parents = array();
			foreach ( $children->posts as $child ) {
				$parents[ (int) $child->post_parent ] = true;
			}
			// A parent that is itself someone's child is nested.
			foreach ( $children->posts as $child ) {
				unset( $parents[ (int) $child->ID ] );
			}

			$this->kept_in_tree = array_values(
				array_unique( array_merge( TraitTaxonomy::all_trait_ids(), array_keys( $parents ) ) )
			);
		}

		return $this->kept_in_tree;
	}

	private function has_documents(): bool {
		$query = new WP_Query(
			array(
				'post_type'              => Document::POST_TYPE,
				'post_status'            => self::statuses(),
				'fields'                 => 'ids',
				'posts_per_page'         => 1,
				'no_found_rows'          => true,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
			)
		);

		return array() !== $query->posts;
	}

	/**
	 * Every status a document keeps between requests.
	 *
	 * @return string[]
	 */
	private static function statuses(): array {
		return array_merge( Documents::DEFAULT_STATUSES, array( Documents::STATUS_ARCHIVED, Documents::STATUS_TRASH ) );
	}
}
