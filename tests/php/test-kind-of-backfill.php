<?php
/**
 * Tests for Cortext\Documents\KindOfBackfill: the heartbeat finishes bringing
 * a collection's documents along when the inspector stopped halfway.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Documents\KindOfBackfill;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;

final class Test_Kind_Of_Backfill extends BaseTestCase {

	use InMemoryLock;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $people;
	private int $authors;

	/**
	 * @var int[]
	 */
	private array $rows = array();

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_in_memory_lock();
		( new ArchiveCascade() )->register_status();

		$this->people  = $this->create_collection( 'People' );
		$this->authors = $this->create_collection( 'Authors' );
		foreach ( array( 'Ursula', 'Octavia', 'Ted', 'Nnedi', 'Becky' ) as $title ) {
			$this->rows[] = $this->create_row( $this->authors, $title );
		}
		// The link is set, but none of its documents were brought along yet.
		TraitHierarchy::set_parents( $this->authors, array( $this->people ) );
	}

	public function tear_down(): void {
		remove_all_actions( 'heartbeat_tick' );
		delete_option( KindOfBackfill::PENDING_OPTION );
		delete_option( KindOfBackfill::LOCK_OPTION );
		$this->uninstall_in_memory_lock();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		parent::tear_down();
	}

	public function test_the_heartbeat_finishes_an_interrupted_link_a_batch_per_tick(): void {
		KindOfBackfill::track( $this->authors, 5 );
		$touched_at = $this->age_pending( $this->authors );
		( new KindOfBackfill( 2 ) )->register();

		$this->tick();

		$this->assertSame( 2, $this->rows_in( $this->people ) );
		$this->assertSame( array( $this->authors => $touched_at ), KindOfBackfill::pending() );
		$this->assertFalse( get_option( KindOfBackfill::LOCK_OPTION ) );

		$this->tick();
		$this->tick();

		$this->assertSame( 5, $this->rows_in( $this->people ) );
		$this->assertSame( array(), KindOfBackfill::pending() );
	}

	public function test_a_collection_still_being_linked_from_the_inspector_is_left_alone(): void {
		KindOfBackfill::track( $this->authors, 5 );

		( new KindOfBackfill( 10 ) )->run();

		$this->assertSame( 0, $this->rows_in( $this->people ) );
		$this->assertArrayHasKey( $this->authors, KindOfBackfill::pending() );
	}

	public function test_a_collection_whose_batch_fails_drops_off_the_list(): void {
		KindOfBackfill::track( $this->authors, 5 );
		$this->age_pending( $this->authors );
		// People keeps its trait but is no longer a collection, so bringing
		// documents into it fails.
		wp_update_post(
			array(
				'ID'        => $this->people,
				'post_type' => 'post',
			)
		);

		( new KindOfBackfill( 10 ) )->run();

		$this->assertSame( 0, $this->rows_in( $this->people ) );
		$this->assertSame( array(), KindOfBackfill::pending() );
		$this->assertFalse( get_option( KindOfBackfill::LOCK_OPTION ) );
	}

	public function test_a_tick_waits_while_another_one_holds_the_lock(): void {
		KindOfBackfill::track( $this->authors, 5 );
		$this->age_pending( $this->authors );
		add_option( KindOfBackfill::LOCK_OPTION, time() + MINUTE_IN_SECONDS );

		( new KindOfBackfill( 10 ) )->run();

		$this->assertSame( 0, $this->rows_in( $this->people ) );
	}

	public function test_a_lock_left_by_a_request_that_died_is_ignored(): void {
		KindOfBackfill::track( $this->authors, 5 );
		$this->age_pending( $this->authors );
		add_option( KindOfBackfill::LOCK_OPTION, time() - HOUR_IN_SECONDS );

		( new KindOfBackfill( 10 ) )->run();

		$this->assertSame( 5, $this->rows_in( $this->people ) );
		$this->assertFalse( get_option( KindOfBackfill::LOCK_OPTION ) );
	}

	private function tick(): void {
		do_action( 'heartbeat_tick', array(), 'toplevel_page_cortext' );
	}

	/**
	 * Moves a pending collection's last batch back past the idle wait, as if
	 * the inspector stopped a while ago.
	 *
	 * @param int $collection_id Collection document id.
	 * @return int The new time.
	 */
	private function age_pending( int $collection_id ): int {
		$pending                   = KindOfBackfill::pending();
		$pending[ $collection_id ] = time() - KindOfBackfill::IDLE_SECONDS - 1;
		update_option( KindOfBackfill::PENDING_OPTION, $pending );
		return $pending[ $collection_id ];
	}

	private function rows_in( int $collection_id ): int {
		$documents = new Documents();
		return count(
			array_filter(
				$this->rows,
				static fn( int $row_id ): bool => in_array( $collection_id, $documents->membership_ids( $row_id ), true )
			)
		);
	}

	private function create_collection( string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $id, 'cortext_fields', (string) $field_id );

		return $id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );

		return $id;
	}
}
