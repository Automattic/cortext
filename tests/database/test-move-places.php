<?php
/**
 * Runs `GET /cortext/v1/documents/<id>/move-places` against a real database:
 * the order, the stretches and the search all come from SQL.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;
use WP_REST_Response;

final class Test_Move_Places extends TestCase {

	private int $root = 0;

	private int $editor = 0;

	protected function setUp(): void {
		wp_set_current_user( 1 );
		$this->root   = $this->document( 'Root' );
		$this->editor = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'author' ),
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
	}

	protected function tearDown(): void {
		wp_set_current_user( 1 );
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
			)
		) as $post ) {
			wp_delete_post( $post->ID, true );
		}
	}

	public function test_it_opens_only_the_branches_down_to_the_document(): void {
		$cooking = $this->document( 'Cooking', $this->root );
		$this->document( 'Garden', $this->root );
		$bread = $this->document( 'Bread', $cooking );
		$this->document( 'Sourdough', $bread );

		$data = $this->places( $bread )->get_data();

		$this->assertSame( array( $this->root, $cooking ), $data['path'] );
		$this->assertSame( array( 0, $this->root, $cooking ), array_column( $data['branches'], 'parent' ) );
		$this->assertSame( array( 'Cooking', 'Garden' ), $this->titles( $data['branches'][1] ) );
		$this->assertSame( array( true, false ), array_column( $data['branches'][1]['documents'], 'has_children' ) );
	}

	public function test_a_large_branch_comes_in_stretches_around_the_document(): void {
		$ids = array();
		for ( $i = 0; $i < 65; $i++ ) {
			// Created with the same order, as documents imported together are.
			$ids[] = $this->document( "Child $i", $this->root );
		}

		$branch = $this->places( $ids[50] )->get_data()['branches'][1];
		$this->assertSame( array( 65, 40 ), array( $branch['total'], $branch['offset'] ) );
		$this->assertSame( array_slice( $ids, 40, 20 ), array_column( $branch['documents'], 'id' ) );

		$rest = $this->places(
			$ids[50],
			array(
				'parent' => $this->root,
				'offset' => 60,
			)
		)->get_data()['branches'][0];
		$this->assertSame( array_slice( $ids, 60 ), array_column( $rest['documents'], 'id' ) );
	}

	public function test_a_collection_only_shows_to_reach_what_is_inside(): void {
		$moving = $this->document( 'Moving', $this->root );
		$this->collection( 'Empty', $this->root );
		$outer = $this->collection( 'Outer', $this->root );
		$inner = $this->collection( 'Inner', $outer );
		$this->document( 'Deep', $inner );

		$branch = $this->places( $moving )->get_data()['branches'][1];

		$this->assertSame( array( 'Moving', 'Outer' ), $this->titles( $branch ) );
		$this->assertSame( array( true, false ), array_column( $branch['documents'], 'can_hold' ) );
		$this->assertTrue( $branch['documents'][1]['has_children'] );
	}

	public function test_a_collection_that_moves_shows_where_it_is(): void {
		$inside = $this->document( 'Inside', $this->root );
		$moving = $this->collection( 'Moving', $inside );

		$data = $this->places( $moving )->get_data();

		$this->assertSame( array( $this->root, $inside ), $data['path'] );
		$this->assertSame( array( 'Moving' ), $this->titles( $data['branches'][2] ) );
	}

	public function test_search_shows_each_result_under_its_parents(): void {
		$kitchen = $this->document( 'Kitchen', $this->root );
		$list    = $this->document( 'Shopping list', $kitchen );
		$moving  = $this->document( 'Shopping trip', $this->root );
		$bags    = $this->document( 'Shopping bags', $moving );
		$this->collection( 'Shopping', $this->root );
		$archived = $this->document( 'Shopping old', $this->root );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => 'trash',
			)
		);

		$data = $this->places( $moving, array( 'search' => 'shop' ) )->get_data();

		// What moves comes last, so the picker can tell why it's no place to go.
		$this->assertSame( $list, $data['matches'][0] );
		$this->assertEqualsCanonicalizing( array( $moving, $bags ), array_slice( $data['matches'], 1 ) );
		$this->assertEqualsCanonicalizing( array( 'Root', 'Kitchen', 'Shopping list', 'Shopping trip', 'Shopping bags' ), array_column( $data['documents'], 'title' ) );
		$this->assertFalse( $data['has_more'] );
	}

	public function test_it_tells_nothing_of_documents_out_of_sight(): void {
		$secret = $this->document( 'Secret plan', $this->root );
		wp_set_current_user( $this->editor );
		$mine   = $this->document( 'Mine' );
		$hidden = $this->document( 'Mine too', 0 );
		wp_update_post(
			array(
				'ID'          => $hidden,
				'post_parent' => $secret,
			)
		);

		// Another person's document can't be asked about.
		$this->assertSame( 403, $this->places( $secret )->get_status() );

		$responses = array(
			$this->places( $mine )->get_data(),
			$this->places( $hidden )->get_data(),
			$this->places( $mine, array( 'search' => 'secret' ) )->get_data(),
			$this->places( $mine, array( 'search' => 'mine too' ) )->get_data(),
			$this->places( $mine, array( 'parent' => $secret ) )->get_data(),
		);
		$this->assertStringNotContainsString( 'Secret', (string) wp_json_encode( $responses ) );
		$this->assertStringNotContainsString( 'Root', (string) wp_json_encode( $responses ) );
		$this->assertNull( $responses[1]['path'] );
		$this->assertSame( array(), $responses[3]['matches'] );
		$this->assertSame( array(), $responses[4]['branches'] );
	}

	/**
	 * Asks for places.
	 *
	 * @param int                 $id     Document that moves.
	 * @param array<string,mixed> $params Query parameters.
	 */
	private function places( int $id, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', "/cortext/v1/documents/$id/move-places" );
		$request->set_query_params( $params );
		return rest_do_request( $request );
	}

	/**
	 * Titles in a branch.
	 *
	 * @param array<string,mixed> $branch Branch.
	 * @return string[]
	 */
	private function titles( array $branch ): array {
		return array_column( $branch['documents'], 'title' );
	}

	private function document( string $title, int $parent_id = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_parent' => $parent_id,
			),
			true
		);
	}

	private function collection( string $title, int $parent_id ): int {
		$id = $this->document( $title, $parent_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $id );
		return $id;
	}
}
