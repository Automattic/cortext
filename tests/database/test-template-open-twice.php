<?php
/**
 * Two editors with the same template open.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\PostType\Template;
use Cortext\Templates;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;
use WP_REST_Response;

final class Test_Template_Open_Twice extends TestCase {

	private int $id;

	protected function setUp(): void {
		wp_set_current_user( 1 );
		$this->id = (int) wp_insert_post(
			array(
				'post_type'    => Template::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Trip',
				'post_content' => 'First text',
				'meta_input'   => array( Template::META_KIND => Templates::KIND_PAGE ),
			)
		);
	}

	protected function tearDown(): void {
		foreach ( $this->templates() as $id ) {
			wp_delete_post( $id, true );
		}
	}

	public function test_refuses_the_text_when_it_changed_since(): void {
		$seen = $this->get()['cortext_seen'];
		$this->assertSame( 200, $this->save( 'One', $seen )->get_status() );

		$refused = $this->save( 'Two', $seen );
		$this->assertSame( 409, $refused->get_status() );
		$this->assertSame( 'cortext_document_changed', $refused->get_data()['code'] );
		$this->assertSame( 'One', get_post( $this->id )->post_content );

		$this->assertSame( 200, $this->save( 'Two', $this->get()['cortext_seen'] )->get_status() );
	}

	public function test_keeping_a_version_leaves_it_as_a_copy(): void {
		$data = $this->lock(
			array(
				'keep_version' => true,
				'fingerprint'  => $this->get()['cortext_fingerprint'],
			)
		);
		$this->assertFalse( $data['postLock']['isLocked'] );
		$this->assertArrayNotHasKey( 'post', $data );

		$copies = array_values( array_diff( $this->templates(), array( $this->id ) ) );
		$this->assertCount( 1, $copies );
		$this->assertSame( 'Copy of Trip', get_post( $copies[0] )->post_title );
		$this->assertSame( 'First text', get_post( $copies[0] )->post_content );
		$this->assertSame( '', get_post_meta( $copies[0], Template::META_IS_DEFAULT, true ) );
	}

	public function test_makes_no_copy_when_it_changed_yet_again(): void {
		$old = $this->get()['cortext_fingerprint'];
		$this->save( 'One', $this->get()['cortext_seen'] );

		$data = $this->lock(
			array(
				'keep_version' => true,
				'fingerprint'  => $old,
			)
		);
		$this->assertSame( 'One', $data['post']['content']['raw'] );
		$this->assertSame( array( $this->id ), $this->templates() );
	}

	private function templates(): array {
		return get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
				's'           => 'Trip',
			)
		);
	}

	private function get(): array {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_templates/' . $this->id );
		$request->set_param( 'context', 'edit' );
		return rest_do_request( $request )->get_data();
	}

	private function save( string $content, array $seen ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_templates/' . $this->id );
		$request->set_body_params(
			array(
				'content'      => $content,
				'cortext_seen' => $seen,
			)
		);
		return rest_do_request( $request );
	}

	private function lock( array $params ): array {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $this->id . '/lock' );
		$request->set_body_params( $params );
		return rest_do_request( $request )->get_data();
	}
}
