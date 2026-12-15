<?php
/**
 * Tests for Document::pin_draft_date().
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use WorDBless\BaseTestCase;

final class Test_Document_Draft_Date extends BaseTestCase {

	private Document $document;

	public function set_up(): void {
		parent::set_up();

		$this->document = new Document();
		$this->document->register_post_type();
		add_filter( 'wp_insert_post_data', array( $this->document, 'pin_draft_date' ), 9 );
	}

	public function tear_down(): void {
		remove_filter( 'wp_insert_post_data', array( $this->document, 'pin_draft_date' ), 9 );
		parent::tear_down();
	}

	public function test_a_draft_keeps_the_day_it_was_made(): void {
		$post_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'draft',
				'post_title'  => 'Notes',
				'post_date'   => '2026-01-05 09:00:00',
			)
		);

		// WordPress moves an unpinned draft's date to now on every save,
		// and on the first rename, which makes it private.
		wp_update_post(
			array(
				'ID'         => $post_id,
				'post_title' => 'Meeting notes',
			)
		);
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => 'private',
			)
		);

		$this->assertSame( '2026-01-05 09:00:00', get_post( $post_id )->post_date );
		$this->assertSame( '2026-01-05 09:00:00', get_post( $post_id )->post_date_gmt );
	}

	public function test_other_post_types_keep_wordpress_floating_drafts(): void {
		$post_id = wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'draft',
				'post_title'  => 'Post',
			)
		);

		$this->assertSame( '0000-00-00 00:00:00', get_post( $post_id )->post_date_gmt );
	}
}
