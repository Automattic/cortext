<?php
/**
 * Tests for Cortext\Editor\BlockLossRevision.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Editor\BlockLossRevision;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;

final class Test_Block_Loss_Revision extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;

	private const VIEW = '<!-- wp:cortext/data-view {"collectionId":12} /-->';

	public function set_up(): void {
		parent::set_up();
		$this->install_in_memory_posts_query();
		$this->install_final_post_storage();
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		parent::tear_down();
	}

	private function paragraphs( int $count ): string {
		return str_repeat( "<!-- wp:paragraph -->\n<p>Text</p>\n<!-- /wp:paragraph -->\n\n", $count );
	}

	private function create_document( string $content ): int {
		( new Document() )->register_post_type();
		return (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Plan',
				'post_content' => $content,
			)
		);
	}

	public function test_registers_on_pre_post_update(): void {
		$guard = new BlockLossRevision();
		$guard->register();

		$this->assertSame( 10, has_action( 'pre_post_update', array( $guard, 'keep_content_before_block_loss' ) ) );
		remove_action( 'pre_post_update', array( $guard, 'keep_content_before_block_loss' ) );
	}

	public function test_drops_blocks_when_a_cortext_block_goes(): void {
		$this->assertTrue(
			BlockLossRevision::drops_blocks(
				self::VIEW . $this->paragraphs( 3 ),
				$this->paragraphs( 3 )
			)
		);
	}

	public function test_drops_blocks_when_more_than_half_of_the_blocks_go(): void {
		$this->assertTrue( BlockLossRevision::drops_blocks( $this->paragraphs( 6 ), $this->paragraphs( 2 ) ) );
	}

	public function test_does_not_drop_blocks_on_ordinary_edits(): void {
		$this->assertFalse( BlockLossRevision::drops_blocks( $this->paragraphs( 6 ), $this->paragraphs( 3 ) ) );
		$this->assertFalse( BlockLossRevision::drops_blocks( self::VIEW, self::VIEW . $this->paragraphs( 1 ) ) );
		$this->assertFalse( BlockLossRevision::drops_blocks( '', $this->paragraphs( 1 ) ) );
		$this->assertFalse(
			BlockLossRevision::drops_blocks(
				'<!-- wp:cortext/page /-->' . $this->paragraphs( 2 ),
				$this->paragraphs( 3 )
			),
			'A page block turning into its mention is not a loss.'
		);
	}

	public function test_saves_the_stored_content_before_a_view_is_dropped(): void {
		$stored  = self::VIEW . $this->paragraphs( 2 );
		$post_id = $this->create_document( $stored );

		( new BlockLossRevision() )->keep_content_before_block_loss(
			$post_id,
			array( 'post_content' => $this->paragraphs( 2 ) )
		);

		$revisions = wp_get_post_revisions( $post_id );
		$this->assertCount( 1, $revisions );
		$this->assertSame( $stored, reset( $revisions )->post_content );
	}

	public function test_does_not_repeat_a_revision_of_the_same_content(): void {
		$post_id = $this->create_document( self::VIEW . $this->paragraphs( 2 ) );
		$guard   = new BlockLossRevision();
		$data    = array( 'post_content' => $this->paragraphs( 2 ) );

		$guard->keep_content_before_block_loss( $post_id, $data );
		$guard->keep_content_before_block_loss( $post_id, $data );

		$this->assertCount( 1, wp_get_post_revisions( $post_id ) );
	}

	public function test_leaves_ordinary_edits_alone(): void {
		$post_id = $this->create_document( self::VIEW . $this->paragraphs( 2 ) );

		( new BlockLossRevision() )->keep_content_before_block_loss(
			$post_id,
			array( 'post_content' => self::VIEW . $this->paragraphs( 3 ) )
		);

		$this->assertCount( 0, wp_get_post_revisions( $post_id ) );
	}

	public function test_ignores_posts_that_are_not_documents(): void {
		$post_id = (int) wp_insert_post(
			array(
				'post_type'    => 'post',
				'post_status'  => 'publish',
				'post_title'   => 'Post',
				'post_content' => self::VIEW,
			)
		);

		( new BlockLossRevision() )->keep_content_before_block_loss( $post_id, array( 'post_content' => '' ) );

		$this->assertCount( 0, wp_get_post_revisions( $post_id ) );
	}
}
