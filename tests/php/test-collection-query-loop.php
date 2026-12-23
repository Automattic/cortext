<?php
/**
 * Tests for the "Collection" Query Loop variation's server side.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\CollectionQueryLoop;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Block;
use WP_Query;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Collection_Query_Loop extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private CollectionQueryLoop $loop;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$this->loop = new CollectionQueryLoop();
		$this->loop->register();
	}

	public function tear_down(): void {
		remove_filter( 'query_loop_block_query_vars', array( $this->loop, 'filter_block_query' ), 10 );
		remove_filter( 'rest_' . Document::POST_TYPE . '_query', array( $this->loop, 'filter_rest_query' ), 10 );
		remove_filter( 'private_title_format', array( $this->loop, 'private_title_format' ), 10 );
		remove_filter( 'render_block', array( $this->loop, 'remove_dead_links' ), 10 );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_loop_lists_published_and_private_rows_of_a_published_collection(): void {
		$books   = $this->create_collection( 'publish' );
		$films   = $this->create_collection( 'publish' );
		$public  = $this->create_row( $books, 'publish', 'Public book' );
		$private = $this->create_row( $books, 'private', 'Private book' );
		$this->create_row( $books, 'draft', 'Draft book' );
		$this->create_row( $films, 'publish', 'A film' );

		$this->assertEqualsCanonicalizing( array( $public, $private ), $this->block_query_ids( $books ) );
	}

	public function test_loop_lists_nothing_for_an_unpublished_collection(): void {
		$books = $this->create_collection( 'private' );
		$this->create_row( $books, 'publish', 'Public book' );

		$this->assertSame( array(), $this->block_query_ids( $books ) );
	}

	public function test_loop_lists_nothing_for_a_page(): void {
		$page = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Just a page',
			)
		);

		$this->assertSame( array(), $this->block_query_ids( $page ) );
	}

	public function test_loop_lists_nothing_before_a_collection_is_picked(): void {
		$this->create_row( $this->create_collection( 'publish' ), 'publish', 'Public book' );

		$this->assertSame( array(), $this->block_query_ids( 0 ) );
	}

	public function test_query_loop_without_a_collection_is_left_alone(): void {
		$block = $this->post_template_block( array( 'postType' => 'post' ) );

		$this->assertSame( 'post', build_query_vars_from_query_block( $block, 1 )['post_type'] );
		$this->assertArrayNotHasKey( 'post_status', build_query_vars_from_query_block( $block, 1 ) );
	}

	public function test_editor_preview_uses_the_same_scope_over_rest(): void {
		$books   = $this->create_collection( 'publish' );
		$hidden  = $this->create_collection( 'private' );
		$private = $this->create_row( $books, 'private', 'Private book' );
		$this->create_row( $hidden, 'publish', 'Hidden book' );
		wp_set_current_user( $this->create_admin() );
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );

		$this->assertSame( array( $private ), $this->rest_ids( $books ) );
		$this->assertSame( array(), $this->rest_ids( $hidden ) );
	}

	public function test_row_titles_drop_the_private_prefix(): void {
		$row = $this->create_row( $this->create_collection( 'publish' ), 'private', 'The Left Hand of Darkness' );

		$this->assertSame( 'The Left Hand of Darkness', get_the_title( $row ) );
	}

	public function test_blocks_link_only_to_rows_the_visitor_can_open(): void {
		$books   = $this->create_collection( 'publish' );
		$public  = $this->create_row( $books, 'publish', 'Public book' );
		$private = $this->create_row( $books, 'private', 'Private book' );
		$title   = array( 'isLink' => true );

		$this->assertStringContainsString( '<a href=', $this->render_in_row( 'core/post-title', $title, $public ) );
		$this->assertStringContainsString( '<a ', $this->render_in_row( 'core/read-more', array(), $public ) );

		$hidden = $this->render_in_row( 'core/post-title', $title, $private );
		$this->assertStringContainsString( 'Private book', $hidden );
		$this->assertStringNotContainsString( '<a ', $hidden );
		$this->assertSame( '', $this->render_in_row( 'core/read-more', array(), $private ) );

		wp_set_current_user( $this->create_admin() );
		$this->assertStringContainsString( '<a href=', $this->render_in_row( 'core/post-title', $title, $private ) );
	}

	/**
	 * Renders a block as Post Template does for one row.
	 *
	 * @param string              $name   Block name.
	 * @param array<string,mixed> $attrs  Block attributes.
	 * @param int                 $row_id Row the block shows.
	 */
	private function render_in_row( string $name, array $attrs, int $row_id ): string {
		$block = new WP_Block(
			array(
				'blockName'    => $name,
				'attrs'        => $attrs,
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			),
			array(
				'postId'   => $row_id,
				'postType' => Document::POST_TYPE,
			)
		);
		return $block->render();
	}

	private function create_admin(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => 'administrator',
			)
		);
	}

	/**
	 * Row IDs the editor preview request returns.
	 *
	 * @param int $collection_id Collection id.
	 * @return int[]
	 */
	private function rest_ids( int $collection_id ): array {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( CollectionQueryLoop::QUERY_ARG, $collection_id );
		$request->set_param( '_fields', 'id' );
		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 200, $response->get_status() );
		return array_map( 'intval', array_column( $response->get_data(), 'id' ) );
	}

	/**
	 * Row IDs a Collection Query Loop would render.
	 *
	 * @param int $collection_id Collection id.
	 * @return int[]
	 */
	private function block_query_ids( int $collection_id ): array {
		$block = $this->post_template_block(
			array(
				'postType'                     => Document::POST_TYPE,
				CollectionQueryLoop::QUERY_ARG => $collection_id,
			)
		);
		$query = new WP_Query( build_query_vars_from_query_block( $block, 1 ) );
		return array_map( 'intval', wp_list_pluck( $query->posts, 'ID' ) );
	}

	/**
	 * A Post Template block with the given Query Loop query in context.
	 *
	 * @param array<string,mixed> $query Query Loop `query` attribute.
	 */
	private function post_template_block( array $query ): WP_Block {
		return new WP_Block(
			array(
				'blockName'    => 'core/post-template',
				'attrs'        => array(),
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			),
			array( 'query' => array_merge( array( 'perPage' => 10 ), $query ) )
		);
	}

	private function create_collection( string $status ): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
			)
		);
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		return $collection_id;
	}

	private function create_row( int $collection_id, string $status, string $title ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		return $row_id;
	}
}
