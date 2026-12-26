<?php
/**
 * Deletes properties from a real database.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use PHPUnit\Framework\TestCase;

final class Test_Delete_Property extends TestCase {

	use DatabaseDocuments;

	protected function setUp(): void {
		wp_set_current_user( 1 );
	}

	public function test_its_values_leave_documents_and_revisions_but_no_other_post(): void {
		$collection_id = self::create_collection( 'Books' );
		$author        = self::create_property( $collection_id, 'Author', 'text' );
		$pages         = self::create_property( $collection_id, 'Pages', 'number' );
		$row_id        = self::create_row( $collection_id, 'Dune', array( $author => 'Herbert', $pages => '600' ) );
		$trashed_id    = self::create_row( $collection_id, 'Emma', array( $author => 'Austen' ), 'trash' );
		$revision_id   = (int) _wp_put_post_revision( $row_id );
		update_metadata( 'post', $revision_id, "field-{$author}", 'Frank' );

		// Another plugin can use the same key on its own posts.
		$post_id          = (int) wp_insert_post( array( 'post_title' => 'Form entry' ) );
		$post_revision_id = (int) _wp_put_post_revision( $post_id );
		update_metadata( 'post', $post_id, "field-{$author}", 'Mine' );
		update_metadata( 'post', $post_revision_id, "field-{$author}", 'Mine too' );
		$this->assertSame( 'Herbert', get_post_meta( $row_id, "field-{$author}", true ) );

		wp_delete_post( $author, true );

		$this->assertSame(
			array(
				$post_id          => array( 'Mine' ),
				$post_revision_id => array( 'Mine too' ),
			),
			self::stored_values( $author )
		);
		$this->assertSame( '', get_post_meta( $row_id, "field-{$author}", true ), 'The cached value is gone too.' );
		$this->assertSame( '', get_post_meta( $trashed_id, "field-{$author}", true ) );
		$this->assertSame( '600', get_post_meta( $row_id, "field-{$pages}", true ) );
	}

	public function test_deleting_a_relation_clears_both_sides(): void {
		$tasks   = self::create_collection( 'Tasks' );
		$people  = self::create_collection( 'People' );
		$owner   = self::create_property( $tasks, 'Owner', 'relation', array( 'related_collection_id' => $people ) );
		$reverse = (int) get_post_meta( $owner, 'relation_reverse_field_id', true );
		$ana     = self::create_row( $people, 'Ana' );
		$task    = self::create_row( $tasks, 'Write' );
		$saved   = self::request( 'POST', "/wp/v2/crtxt_documents/{$task}", array( 'meta' => array( "field-{$owner}" => array( $ana ) ) ) );
		$this->assertSame( 200, $saved->get_status(), (string) wp_json_encode( $saved->get_data() ) );
		$this->assertSame( array( $ana => array( (string) $task ) ), self::stored_values( $reverse ) );

		wp_delete_post( $owner, true );

		$this->assertNull( get_post( $reverse ) );
		$this->assertSame( array(), self::stored_values( $owner ) );
		$this->assertSame( array(), self::stored_values( $reverse ) );
	}
}
