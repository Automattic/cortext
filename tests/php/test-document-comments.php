<?php
/**
 * Tests for Cortext\Comments\DocumentComments.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Comments\DocumentComments;
use WorDBless\BaseTestCase;
use WP_Comment_Query;
use WP_Error;
use WP_REST_Comments_Controller;
use WP_REST_Request;

final class Test_Document_Comments extends BaseTestCase {

	public function test_other_comment_queries_leave_document_comments_out(): void {
		$query = $this->query( array() );
		$this->assertSame( array( DocumentComments::COMMENT_TYPE ), $query->query_vars['type__not_in'] );

		$query = $this->query( array( 'type' => 'all' ) );
		$this->assertSame( array( DocumentComments::COMMENT_TYPE ), $query->query_vars['type__not_in'] );

		$query = $this->query( array( 'type__not_in' => array( 'pingback' ) ) );
		$this->assertSame( array( 'pingback', DocumentComments::COMMENT_TYPE ), $query->query_vars['type__not_in'] );
	}

	public function test_queries_that_ask_for_them_keep_them(): void {
		foreach (
			array(
				array( 'type' => DocumentComments::COMMENT_TYPE ),
				array( 'type__in' => array( 'comment', DocumentComments::COMMENT_TYPE ) ),
			) as $vars
		) {
			$query = $this->query( $vars );
			$this->assertNotContains( DocumentComments::COMMENT_TYPE, (array) $query->query_vars['type__not_in'] );
		}
	}

	public function test_core_rest_lists_leave_them_out_even_when_asked(): void {
		$args = ( new DocumentComments() )->exclude_from_rest_list(
			array(
				'type'         => DocumentComments::COMMENT_TYPE,
				'type__not_in' => array( 'pingback' ),
			)
		);

		$this->assertSame( array( 'pingback', DocumentComments::COMMENT_TYPE ), $args['type__not_in'] );
	}

	public function test_core_rest_items_answer_as_missing(): void {
		$comments = new DocumentComments();
		$handler  = array( 'callback' => array( new WP_REST_Comments_Controller(), 'get_item' ) );
		$ours     = $this->cache_comment( DocumentComments::COMMENT_TYPE );
		$regular  = $this->cache_comment( 'comment' );

		// Core matches routes whatever their case.
		foreach ( array( 'comments', 'Comments' ) as $route ) {
			$request       = new WP_REST_Request( 'GET', "/wp/v2/{$route}/{$ours}" );
			$request['id'] = $ours;
			$response      = $comments->hide_from_rest_item( null, $handler, $request );
			$this->assertInstanceOf( WP_Error::class, $response, $route );
			$this->assertSame( 404, $response->get_error_data()['status'] );
		}

		$request       = new WP_REST_Request( 'GET', "/wp/v2/comments/{$regular}" );
		$request['id'] = $regular;
		$this->assertNull( $comments->hide_from_rest_item( null, $handler, $request ) );
	}

	public function test_nobody_edits_them_through_core(): void {
		$comments = new DocumentComments();
		$ours     = $this->cache_comment( DocumentComments::COMMENT_TYPE );
		$regular  = $this->cache_comment( 'comment' );

		$this->assertSame( array( 'do_not_allow' ), $comments->deny_core_edits( array( 'edit_posts' ), 'edit_comment', 1, array( $ours ) ) );
		$this->assertSame( array( 'edit_posts' ), $comments->deny_core_edits( array( 'edit_posts' ), 'edit_comment', 1, array( $regular ) ) );
		$this->assertSame( array( 'edit_posts' ), $comments->deny_core_edits( array( 'edit_posts' ), 'edit_post', 1, array( $ours ) ) );
	}

	/**
	 * Puts a comment where `get_comment()` finds it; WorDBless has no
	 * comments table.
	 *
	 * @param string $type Comment type.
	 */
	private function cache_comment( string $type ): int {
		$id = wp_rand( 100000, 999999 );
		wp_cache_set(
			$id,
			(object) array(
				'comment_ID'   => $id,
				'comment_type' => $type,
			),
			'comment'
		);
		return $id;
	}

	/**
	 * Runs the filter on a query with these vars.
	 *
	 * @param array<string,mixed> $vars Query vars.
	 */
	private function query( array $vars ): WP_Comment_Query {
		$query             = new WP_Comment_Query();
		$query->query_vars = wp_parse_args( $vars, $query->query_var_defaults );
		( new DocumentComments() )->exclude_from_other_queries( $query );
		return $query;
	}
}
