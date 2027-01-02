<?php
/**
 * What tells an outdated copy of a document apart, and what keeps the version
 * it's about to replace. Both read stored properties and versions.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Collections\ViewConfig;
use Cortext\Editor\RevisionThrottle;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFingerprint;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;

final class Test_Outdated_Document extends TestCase {

	private int $post_id;

	protected function setUp(): void {
		wp_set_current_user( 1 );
		$this->post_id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Document',
				'post_content' => 'First text',
			)
		);
	}

	protected function tearDown(): void {
		wp_delete_post( $this->post_id, true );
	}

	public function test_a_property_written_on_its_own_changes_the_fingerprint(): void {
		$modified = get_post( $this->post_id )->post_modified_gmt;
		$before   = $this->fingerprint();
		add_post_meta( $this->post_id, 'field-1', '7' );

		$this->assertSame( $modified, get_post( $this->post_id )->post_modified_gmt );
		$this->assertNotSame( $before, $this->fingerprint() );
	}

	public function test_saving_the_views_leaves_the_fingerprint_alone(): void {
		$before = $this->fingerprint();
		$saved  = ViewConfig::save( $this->post_id, ViewConfig::defaults() );

		$this->assertTrue( $saved );
		$this->assertNotNull( ViewConfig::saved( $this->post_id ) );
		$this->assertSame( $before, $this->fingerprint() );

		$this->write( 'Text from elsewhere' );
		$this->assertNotSame( $before, $this->fingerprint() );
	}

	public function test_taking_the_lock_leaves_the_fingerprint_alone(): void {
		$before = $this->fingerprint();
		$data   = $this->lock( array( 'fingerprint' => $before ) );

		$this->assertFalse( $data['postLock']['isLocked'] );
		$this->assertArrayNotHasKey( 'post', $data );
		$this->assertSame( $before, $this->fingerprint() );
	}

	public function test_keeps_the_version_that_later_saves_replace(): void {
		wp_save_post_revision( $this->post_id );
		$this->write( 'Text to keep' );
		$this->lock( array( 'keep_version' => true ) );
		$this->write( 'Text that replaces it' );
		RevisionThrottle::settle( $this->post_id );
		$this->write( 'And some more' );
		RevisionThrottle::settle( $this->post_id );

		$this->assertContains( 'Text to keep', wp_list_pluck( wp_get_post_revisions( $this->post_id ), 'post_content' ) );
	}

	private function fingerprint(): string {
		return DocumentFingerprint::of( get_post( $this->post_id ) );
	}

	private function write( string $text ): void {
		wp_update_post(
			array(
				'ID'           => $this->post_id,
				'post_content' => $text,
			)
		);
	}

	private function lock( array $params ): array {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $this->post_id . '/lock' );
		$request->set_body_params( $params );
		return rest_do_request( $request )->get_data();
	}
}
