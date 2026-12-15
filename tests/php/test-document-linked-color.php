<?php
/**
 * Tests for the color a document shows where it's linked from, as in a
 * mention: Document::linked_color() and the published mention markup.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\MentionRenderer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;

final class Test_Document_Linked_Color extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private TraitTaxonomy $traits;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$this->traits = new TraitTaxonomy();
		$this->traits->register_taxonomy();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => 'linked-color-admin',
					'user_pass'  => 'password',
					'role'       => 'administrator',
				)
			)
		);
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_a_collection_shows_its_own_color(): void {
		$collection = $this->create_collection( 'Projects', 5 );

		$this->assertSame( 5, Document::linked_color( $collection ) );
	}

	public function test_a_row_shows_its_oldest_collections_color(): void {
		$older = $this->create_collection( 'Tasks', 2 );
		$newer = $this->create_collection( 'Bugs', 4 );
		$row   = $this->create_document( 'Fix the sidebar' );
		wp_set_object_terms(
			$row,
			array( TraitTaxonomy::term_id_for_trait( $newer ), TraitTaxonomy::term_id_for_trait( $older ) ),
			TraitTaxonomy::TAXONOMY,
			false
		);
		DocumentPlacement::place_outside_tree( $row );

		$this->assertSame( 2, Document::linked_color( $row ) );
	}

	public function test_a_page_in_no_collection_shows_none(): void {
		$this->assertNull( Document::linked_color( $this->create_document( 'Notes' ) ) );
	}

	public function test_published_mentions_carry_the_color(): void {
		$collection = $this->create_collection( 'Projects', 3 );
		$page       = $this->create_document( 'Notes' );
		$html       = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%1$d" href="old">Projects</a> <a class="cortext-mention" data-crtxt-mention="%2$d" href="old">Notes</a></p>',
			$collection,
			$page
		);

		$rendered = ( new MentionRenderer() )->refresh_mentions( $html );

		$this->assertMatchesRegularExpression( '/data-crtxt-mention="' . $collection . '"[^>]*data-crtxt-collection-color="3"/', $rendered );
		$this->assertSame( 1, substr_count( $rendered, 'data-crtxt-collection-color' ) );
	}

	private function create_document( string $title ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => $title,
				'post_name'   => sanitize_title( $title ),
			)
		);
	}

	private function create_collection( string $title, int $color ): int {
		$collection = $this->create_document( $title );
		$this->traits->ensure_mirror_term( $collection );
		update_post_meta( $collection, Document::COLLECTION_COLOR_META, $color );
		return $collection;
	}
}
