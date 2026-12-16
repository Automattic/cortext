<?php
/**
 * Tests for Cortext\Import\Origin.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Origin;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;

final class Test_Import_Origin extends BaseTestCase {

	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		parent::tear_down();
	}

	public function test_a_document_is_found_by_its_source_and_id(): void {
		$book = $this->document( Origin::meta( 'scf', 'post:12' ) );
		$this->document( Origin::meta( 'scf', 'post:13' ) );
		$this->document( Origin::meta( 'other', 'post:12' ) );

		$this->assertSame( $book, Origin::find_document( 'scf', 'post:12' ) );
		$this->assertSame( 0, Origin::find_document( 'scf', 'post:14' ) );
	}

	public function test_the_newest_copy_outside_trash_is_found(): void {
		$this->document( Origin::meta( 'scf', 'post_type:book' ) );
		$newest  = $this->document( Origin::meta( 'scf', 'post_type:book' ) );
		$trashed = $this->document( Origin::meta( 'scf', 'post_type:book' ) );
		wp_trash_post( $trashed );

		$this->assertSame( $newest, Origin::find_document( 'scf', 'post_type:book' ) );
	}

	public function test_an_archived_document_is_still_found(): void {
		$archived = $this->document( Origin::meta( 'scf', 'post_type:book' ) );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => 'crtxt_archived',
			)
		);

		$this->assertSame( $archived, Origin::find_document( 'scf', 'post_type:book' ) );
	}

	public function test_the_id_is_read_only_for_its_own_source(): void {
		$document = $this->document();
		Origin::record( $document, 'scf', 'field:field_abc' );

		$this->assertSame( 'field:field_abc', Origin::id_in( $document, 'scf' ) );
		$this->assertSame( '', Origin::id_in( $document, 'other' ) );
		$this->assertSame( '', Origin::id_in( $this->document(), 'scf' ) );
	}

	private function document( array $meta = array() ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Document',
				'post_status' => 'private',
				'meta_input'  => $meta,
			)
		);
	}
}
