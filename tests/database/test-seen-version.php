<?php
/**
 * Saves from a page that has an old copy of a document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\PostType\Document;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;
use WP_REST_Response;

final class Test_Seen_Version extends TestCase {

	private const ICON = 'cortext_document_icon';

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

	/**
	 * A save from an old version of a part is refused.
	 *
	 * @dataProvider parts
	 *
	 * @param array $first  What the first tab saves.
	 * @param array $second What the second tab saves.
	 */
	public function test_refuses_a_part_that_changed_since( array $first, array $second ): void {
		// The app sends a property that isn't there yet with no version.
		$old = $this->seen() + array( 'meta.' . self::ICON => '' );
		$this->assertSame( 200, $this->save( $first + array( 'cortext_seen' => $old ) )->get_status() );
		$saved = $this->seen();

		$answer = $this->save( $second + array( 'cortext_seen' => $old ) );
		$this->assertSame( 409, $answer->get_status() );
		$this->assertSame( 'cortext_document_changed', $answer->get_data()['code'] );
		$this->assertSame( $saved, $this->seen() );

		// Sending the first one again is fine, and so is the second once the
		// page has seen what's stored.
		$this->assertSame( 200, $this->save( $first + array( 'cortext_seen' => $old ) )->get_status() );
		$this->assertSame( 200, $this->save( $second + array( 'cortext_seen' => $saved ) )->get_status() );
	}

	public static function parts(): array {
		return array(
			'title' => array( array( 'title' => 'One' ), array( 'title' => 'Two' ) ),
			'text'  => array( array( 'content' => 'One' ), array( 'content' => 'Two' ) ),
			'meta'  => array( array( 'meta' => array( self::ICON => self::icon( 'a' ) ) ), array( 'meta' => array( self::ICON => self::icon( 'b' ) ) ) ),
		);
	}

	public function test_saves_the_parts_that_did_not_change(): void {
		$old = $this->seen();
		$this->save( array( 'content' => 'One' ) );

		$answer = $this->save(
			array(
				'title'        => 'Two',
				'meta'         => array( self::ICON => self::icon( 'b' ) ),
				'cortext_seen' => $old,
			)
		);

		$this->assertSame( 200, $answer->get_status() );
		$this->assertSame( 'One', get_post( $this->post_id )->post_content );
		$this->assertSame( 'Two', get_post( $this->post_id )->post_title );
	}

	public function test_saves_as_always_without_a_version(): void {
		$this->save( array( 'content' => 'One' ) );
		$this->assertSame( 200, $this->save( array( 'content' => 'Two' ) )->get_status() );
		$this->assertSame( 'Two', get_post( $this->post_id )->post_content );
	}

	public function test_an_old_autosave_leaves_a_draft_as_it_is(): void {
		wp_update_post(
			array(
				'ID'          => $this->post_id,
				'post_status' => 'draft',
			)
		);
		$old = $this->seen();
		$this->save( array( 'content' => 'One' ) );

		$this->save(
			array(
				'content'      => 'Two',
				'cortext_seen' => $old,
			),
			'/autosaves'
		);

		$this->assertSame( 'One', get_post( $this->post_id )->post_content );
	}

	private static function icon( string $value ): string {
		return (string) wp_json_encode(
			array(
				'type'  => 'emoji',
				'value' => $value,
			)
		);
	}

	private function save( array $params, string $path = '' ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $this->post_id . $path );
		$request->set_body_params( $params );
		return rest_do_request( $request );
	}

	private function seen(): array {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents/' . $this->post_id );
		$request->set_param( 'context', 'edit' );
		return rest_do_request( $request )->get_data()['cortext_seen'];
	}
}
