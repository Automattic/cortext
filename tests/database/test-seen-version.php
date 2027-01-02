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

	use DatabaseDocuments;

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

	/**
	 * These are saved on their own, before or after the rest of the document.
	 *
	 * @dataProvider linked_types
	 *
	 * @param string $type Property type.
	 */
	public function test_refuses_a_person_file_or_relation_that_changed_since( string $type ): void {
		$targets       = self::create_collection( 'Targets' );
		$collection    = self::create_collection( 'Trips' );
		$this->post_id = self::create_row( $collection, 'Lisbon' );
		$field_id      = self::create_property( $collection, 'Linked', $type, 'relation' === $type ? array( 'related_collection_id' => $targets ) : array() );
		$reverse_id    = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
		$first         = self::linked( $type, $targets );
		$second        = self::linked( $type, $targets );
		$save          = fn( array $ids, array $seen, array $more = array() ): WP_REST_Response => $this->save(
			array(
				'meta'         => array( "field-{$field_id}" => $ids ),
				'cortext_seen' => $seen,
			) + $more
		);

		$old = $this->seen() + array( "meta.field-{$field_id}" => '' );
		$this->assertSame( 200, $save( array( $first ), $old )->get_status() );
		$saved    = $this->seen();
		$pointers = self::stored_values( $reverse_id );

		$this->assertSame( 409, $save( array( $second ), $old )->get_status() );
		$this->assertSame( 409, $save( array( $second ), $old, array( 'title' => 'Porto' ) )->get_status() );
		$this->assertSame( $saved, $this->seen() );
		$this->assertSame( array( $this->post_id => array( (string) $first ) ), self::stored_values( $field_id ) );
		$this->assertSame( $pointers, self::stored_values( $reverse_id ) );

		$this->assertSame( 200, $save( array( $first ), $old )->get_status() );
		$this->assertSame( 200, $save( array( $second ), $saved )->get_status() );
		$this->assertSame( array( $this->post_id => array( (string) $second ) ), self::stored_values( $field_id ) );
	}

	public static function linked_types(): array {
		return array( array( 'person' ), array( 'files' ), array( 'relation' ) );
	}

	/** A refused title leaves the relation that came with it as it was. */
	public function test_writes_no_relation_when_another_part_is_refused(): void {
		$targets       = self::create_collection( 'Targets' );
		$collection    = self::create_collection( 'Trips' );
		$this->post_id = self::create_row( $collection, 'Lisbon' );
		$field_id      = self::create_property( $collection, 'Linked', 'relation', array( 'related_collection_id' => $targets ) );
		$old           = $this->seen();
		$this->save( array( 'title' => 'Porto' ) );

		$write = array(
			'title'        => 'Faro',
			'meta'         => array( "field-{$field_id}" => array( self::create_row( $targets, 'One' ) ) ),
			'cortext_seen' => $old,
		);
		$this->assertSame( 409, $this->save( $write )->get_status() );
		$this->assertSame( array(), self::stored_values( $field_id ) );

		$this->save( $write, '/autosaves' );
		$this->assertSame( array(), self::stored_values( $field_id ) );
	}

	/** The app can send back what only the server writes, as it was. */
	public function test_ignores_what_the_server_keeps(): void {
		$collection    = self::create_collection( 'Trips' );
		$this->post_id = $collection;
		$old           = $this->seen();
		$fields        = get_post_meta( $collection, 'cortext_fields', false );
		self::create_property( $collection, 'Owner', 'text' );

		$answer = $this->save(
			array(
				'meta'         => array(
					'cortext_fields' => $fields,
					self::ICON       => self::icon( 'a' ),
				),
				'cortext_seen' => $old,
			)
		);
		$this->assertSame( 200, $answer->get_status() );
		$this->assertCount( 2, get_post_meta( $collection, 'cortext_fields', false ) );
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

	private static function linked( string $type, int $collection_id ): int {
		if ( 'relation' === $type ) {
			return self::create_row( $collection_id, 'Target' );
		}
		if ( 'files' === $type ) {
			return (int) wp_insert_attachment(
				array(
					'post_mime_type' => 'image/png',
					'post_title'     => 'File',
				),
				'file.png'
			);
		}
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'person' ),
				'user_pass'  => wp_generate_password(),
				'role'       => 'administrator',
			)
		);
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
