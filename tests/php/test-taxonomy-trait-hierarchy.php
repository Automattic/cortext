<?php
/**
 * Tests for Cortext\Taxonomy\TraitHierarchy.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;

final class Test_Taxonomy_Trait_Hierarchy extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();

		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();

		// Wire the meta listeners directly; `register()` would queue them on
		// `init`, which has already fired in the test harness.
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();

		parent::tear_down();
	}

	public function test_a_collection_that_is_not_a_kind_of_another_has_no_ancestors(): void {
		$people = $this->create_collection();

		$this->assertSame( array(), TraitHierarchy::ancestors( $people ) );
		$this->assertSame( array( $people ), TraitHierarchy::closure( array( $people ) ) );
	}

	public function test_ancestors_follow_the_chain_nearest_first(): void {
		$people    = $this->create_collection();
		$authors   = $this->create_collection( $people );
		$novelists = $this->create_collection( $authors );

		$this->assertSame( array( $authors ), TraitHierarchy::parents( $novelists ) );
		$this->assertSame( array( $authors, $people ), TraitHierarchy::ancestors( $novelists ) );
	}

	public function test_in_cycle_finds_a_loop_through_another_collection(): void {
		$people    = $this->create_collection();
		$authors   = $this->create_collection( $people );
		$novelists = $this->create_collection( $authors );

		$this->assertFalse( TraitHierarchy::in_cycle( $novelists ) );

		add_post_meta( $people, TraitHierarchy::META_KEY, $novelists );

		$this->assertTrue( TraitHierarchy::in_cycle( $novelists ) );
		$this->assertTrue( TraitHierarchy::in_cycle( $people ) );
	}

	public function test_closure_lists_a_shared_ancestor_once(): void {
		$people  = $this->create_collection();
		$authors = $this->create_collection( $people );
		$editors = $this->create_collection( $people );

		$this->assertSame(
			array( $authors, $people, $editors ),
			TraitHierarchy::closure( array( $authors, $editors ) )
		);
	}

	public function test_specific_first_puts_a_trait_after_the_ones_that_are_a_kind_of_it(): void {
		$people    = $this->create_collection();
		$authors   = $this->create_collection( $people );
		$novelists = $this->create_collection( $authors );
		$musicians = $this->create_collection();

		$this->assertSame(
			array( $musicians, $novelists, $authors, $people ),
			TraitHierarchy::specific_first( array( $people, $musicians, $authors, $novelists ) ),
			'Unrelated traits keep their order; the rest go from most specific to most general.'
		);
	}

	public function test_implied_by_names_the_carried_traits_that_are_directly_a_kind_of_it(): void {
		$people    = $this->create_collection();
		$authors   = $this->create_collection( $people );
		$novelists = $this->create_collection( $authors );
		$editors   = $this->create_collection( $people );
		$carried   = array( $novelists, $authors, $editors, $people );

		$this->assertSame( array( $authors, $editors ), TraitHierarchy::implied_by( $people, $carried ) );
		$this->assertSame( array( $novelists ), TraitHierarchy::implied_by( $authors, $carried ) );
		$this->assertSame( array(), TraitHierarchy::implied_by( $novelists, $carried ) );
	}

	public function test_deleting_a_collection_for_good_drops_the_links_to_it(): void {
		$people  = $this->create_collection();
		$authors = $this->create_collection( $people );
		$editors = $this->create_collection( $people );

		wp_delete_post( $people, true );

		$this->assertSame( array(), TraitHierarchy::parents( $authors ) );
		$this->assertSame( array(), TraitHierarchy::parents( $editors ) );
	}

	/**
	 * Creates a collection, optionally as a kind of another one.
	 *
	 * @param int $kind_of Collection this one is a kind of, 0 for none.
	 */
	private function create_collection( int $kind_of = 0 ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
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

		if ( $kind_of > 0 ) {
			add_post_meta( $id, TraitHierarchy::META_KEY, $kind_of );
		}

		return $id;
	}
}
