<?php
/**
 * Tests for how a published data-view block loads its rows: the plan and
 * first page render() embeds, the signed saved view, and the cache headers
 * on public rows responses.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublicViewFields;
use Cortext\Collections\ViewConfig;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\RowsController;
use Cortext\Rest\SavedViewToken;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Block;
use WP_Error;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Public_Data_View_Rows extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $collection_id;
	private int $field_id;
	private int $source_id    = 0;
	private int $first_row_id = 0;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new RowsController() )->register();
		do_action( 'rest_api_init' );

		$this->collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Albums',
			)
		);
		$this->field_id      = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Notes',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $this->collection_id, 'cortext_fields', (string) $this->field_id );

		foreach ( array( 'First', 'Second', 'Third' ) as $title ) {
			$row_id = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'publish',
					'post_title'  => $title,
				)
			);
			wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $this->collection_id ) ), TraitTaxonomy::TAXONOMY, false );
			DocumentPlacement::place_outside_tree( $row_id );
			$this->first_row_id = $this->first_row_id > 0 ? $this->first_row_id : $row_id;
		}
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );

		parent::tear_down();
	}

	public function test_saved_view_token_round_trips_filters(): void {
		$filters = array(
			array(
				'field'    => 'field-' . $this->field_id,
				'operator' => 'contains',
				'value'    => 'visible',
			),
		);
		$args    = SavedViewToken::args_for(
			$this->collection_id,
			array(
				'search'  => 'needle',
				'filters' => $filters,
			)
		);

		$this->assertSame(
			array( 'filters' => $filters ),
			SavedViewToken::read( $this->collection_id, $args[ SavedViewToken::PARAM ] )
		);
	}

	public function test_saved_view_token_is_empty_without_filters(): void {
		$this->assertSame(
			array(),
			SavedViewToken::args_for(
				$this->collection_id,
				array(
					'search'  => 'needle',
					'filters' => array(),
				)
			)
		);
	}

	public function test_saved_view_token_rejects_edits_and_other_collections(): void {
		$token = SavedViewToken::args_for(
			$this->collection_id,
			array(
				'filters' => array(
					array(
						'field'    => 'field-' . $this->field_id,
						'operator' => 'contains',
						'value'    => 'needle',
					),
				),
			)
		)[ SavedViewToken::PARAM ];

		$tampered = str_replace( 'needle', 'other', $token );
		$this->assertInstanceOf( WP_Error::class, SavedViewToken::read( $this->collection_id, $tampered ) );
		$this->assertInstanceOf( WP_Error::class, SavedViewToken::read( $this->collection_id + 1, $token ) );
		$this->assertInstanceOf( WP_Error::class, SavedViewToken::read( $this->collection_id, 'not-a-token' ) );
	}

	public function test_rows_endpoint_reads_filters_from_a_signed_saved_view(): void {
		$filters = array(
			array(
				'field'    => 'field-' . $this->field_id,
				'operator' => 'contains',
				'value'    => 'visible',
			),
		);
		$seen    = null;
		$capture = static function ( $response, $handler, WP_REST_Request $request ) use ( &$seen ) {
			$seen = $request->get_param( 'filters' );
			return $response;
		};
		add_filter( 'rest_request_after_callbacks', $capture, 10, 3 );

		$response = $this->query_rows(
			array(
				'context' => 'view',
				'source'  => PublicViewFields::source_token( $this->page_showing_the_field() ),
			) + SavedViewToken::args_for(
				$this->collection_id,
				array( 'filters' => $filters )
			)
		);
		remove_filter( 'rest_request_after_callbacks', $capture, 10 );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $filters, $seen );
	}

	public function test_rows_endpoint_refuses_a_saved_view_that_does_not_match_its_signature(): void {
		$response = $this->query_rows(
			array(
				'context'             => 'view',
				SavedViewToken::PARAM => str_repeat( '0', 64 ) . '.{"search":"x","filters":[]}',
			)
		);

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_invalid_saved_view', $response->as_error()->get_error_code() );
	}

	public function test_rows_endpoint_applies_a_saved_view_and_sends_it_along(): void {
		$filters = array(
			array(
				'field'    => 'field-' . $this->field_id,
				'operator' => 'contains',
				'value'    => 'visible',
			),
		);
		ViewConfig::save(
			$this->collection_id,
			ViewConfig::normalize(
				array(
					'view_list' => array(
						array(
							'slug'  => 'default',
							'title' => 'Table',
							'view'  => array( 'type' => 'table' ),
						),
						array(
							'slug'  => 'latest',
							'title' => 'Latest',
							'view'  => array(
								'type'    => 'grid',
								'sort'    => array(
									'field'     => 'title',
									'direction' => 'desc',
								),
								'filters' => $filters,
							),
						),
					),
				),
				false
			)
		);

		$source_id               = $this->page_showing_the_field();
		list( $response, $seen ) = $this->query_rows_seeing_order(
			array(
				'context' => 'view',
				'source'  => PublicViewFields::source_token( $source_id ),
				'view'    => 'latest',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				'sort'    => array(
					'field'     => 'title',
					'direction' => 'desc',
				),
				'group'   => null,
				'filters' => $filters,
			),
			$seen
		);
		$this->assertSame( 'latest', $response->get_data()['view']['slug'] );
		$this->assertSame( 'grid', $response->get_data()['view']['view']['type'] );

		// A slug that names no view gets the first.
		$response = $this->query_rows(
			array(
				'context' => 'view',
				'source'  => PublicViewFields::source_token( $source_id ),
				'view'    => 'gone',
			)
		);
		$this->assertSame( 'default', $response->get_data()['view']['slug'] );
	}

	public function test_rows_endpoint_opens_the_first_view_when_asked_for_any(): void {
		ViewConfig::save(
			$this->collection_id,
			ViewConfig::normalize(
				array(
					'view_list' => array(
						array(
							'slug'  => 'view-2',
							'title' => 'Board',
							'view'  => array( 'type' => 'grid' ),
						),
						array(
							'slug'  => 'default',
							'title' => 'Table',
							'view'  => array( 'type' => 'table' ),
						),
					),
				),
				false
			)
		);

		$response = $this->query_rows(
			array(
				'context' => 'view',
				'view'    => '*',
			)
		);

		$this->assertSame( 'view-2', $response->get_data()['view']['slug'] );
	}

	public function test_rows_endpoint_applies_a_view_it_is_sent_leaving_out_an_order_it_cannot_run(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		list( $response, $seen ) = $this->query_rows_seeing_order(
			array(
				'view' => array(
					'sort'    => array(
						'field'     => 'field-999',
						'direction' => 'desc',
					),
					'groupBy' => array(
						'field'     => 'title',
						'direction' => 'asc',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				'sort'    => null,
				'group'   => array(
					'field'     => 'title',
					'direction' => 'asc',
				),
				'filters' => array(),
			),
			$seen
		);
		$this->assertArrayNotHasKey( 'view', $response->get_data() );
	}

	public function test_rows_endpoint_sends_how_row_pages_lay_out_properties(): void {
		update_post_meta(
			$this->collection_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => 'field-' . $this->field_id,
						'visible' => false,
					),
				),
			)
		);

		$response = $this->query_rows( array( 'context' => 'view' ) );

		$this->assertSame(
			array(
				'fields' => array(
					array(
						'field'   => 'field-' . $this->field_id,
						'visible' => false,
					),
				),
			),
			$response->get_data()['collection']['detail_layout']
		);
	}

	public function test_rows_endpoint_without_a_view_sends_none(): void {
		$response = $this->query_rows( array( 'context' => 'view' ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertArrayNotHasKey( 'view', $response->get_data() );
	}

	public function test_public_rows_can_be_cached_for_logged_out_visitors_only(): void {
		$anonymous = $this->query_rows( array( 'context' => 'view' ) );
		$this->assertSame(
			'public, max-age=60, stale-while-revalidate=300',
			$anonymous->get_headers()['Cache-Control'] ?? null
		);

		wp_set_current_user( $this->create_user( 'editor' ) );
		foreach ( array( 'view', 'edit' ) as $context ) {
			$response = $this->query_rows( array( 'context' => $context ) );
			$this->assertSame( 200, $response->get_status(), $context );
			$this->assertArrayNotHasKey( 'Cache-Control', $response->get_headers(), $context );
		}
	}

	public function test_public_rows_link_only_to_pages_readers_can_open(): void {
		$rows  = $this->query_rows( array( 'context' => 'view' ) )->get_data()['rows'] ?? array();
		$links = array_column( $rows, 'link', 'id' );
		$this->assertCount( 3, $rows );
		$this->assertSame( get_permalink( $rows[0]['id'] ), $links[ $rows[0]['id'] ] );

		wp_update_post(
			array(
				'ID'          => $rows[0]['id'],
				'post_status' => 'private',
			)
		);
		$links = array_column( $this->query_rows( array( 'context' => 'view' ) )->get_data()['rows'], 'link', 'id' );
		$this->assertSame( '', $links[ $rows[0]['id'] ] );
	}

	public function test_render_embeds_the_first_page_for_logged_out_visitors(): void {
		$init = $this->render_init(
			array(
				'type'    => 'table',
				'perPage' => 2,
				'sort'    => array(
					'field'     => 'title',
					'direction' => 'desc',
				),
			)
		);

		$this->assertSame( 'pages', $init['rows']['mode'] );
		$this->assertSame( rest_url( 'cortext/v1/rows' ), $init['rows']['url'] );
		$this->assertSame(
			array(
				'trait'    => $this->collection_id,
				'context'  => 'view',
				'source'   => PublicViewFields::source_token( $this->source_id ),
				'sort'     => array(
					'field'     => 'title',
					'direction' => 'desc',
				),
				'per_page' => 2,
			),
			$init['rows']['query']
		);

		$first_page = $init['rows']['firstPage'];
		$this->assertSame( 1, $first_page['page'] );
		$this->assertSame( 3, $first_page['total'] );
		$this->assertSame( 2, $first_page['totalPages'] );
		$this->assertCount( 2, $first_page['rows'] );
		$this->assertSame( $this->field_id, $first_page['fields'][0]['id'] );
	}

	public function test_render_embeds_only_the_properties_the_view_shows(): void {
		$init = $this->render_init( array( 'fields' => array( 'title' ) ) );

		$this->assertSame( array(), $init['rows']['firstPage']['fields'] );
	}

	public function test_the_page_carries_related_titles_only_where_visitors_see_them(): void {
		$shown  = $this->relate_first_row( 'Shown person' );
		$hidden = $this->relate_first_row( 'Hidden person' );
		$closed = $this->relate_first_row( 'Closed person', 'private' );
		$draft  = $this->relate_first_row( 'Draft person', 'publish', 'draft' );
		$fields = static fn( array ...$ids ): array => array( 'fields' => array_map( static fn( int $id ): string => "field-{$id}", array_merge( ...$ids ) ) );

		$html = $this->render_html( $fields( $shown, $closed, $draft ) );
		$this->assertStringContainsString( 'Shown person', $html );
		$this->assertStringNotContainsString( 'Hidden person', $html );
		$this->assertStringNotContainsString( 'Closed person', $html );
		$this->assertStringNotContainsString( 'Draft person', $html );

		// The same properties hold the title once the view shows them.
		$this->assertStringContainsString( 'Hidden person', $this->render_html( $fields( $hidden ) ) );
	}

	public function test_a_block_outside_the_pages_content_shows_titles_when_its_view_orders_by_a_property(): void {
		$order = array(
			'field'     => 'field-' . $this->field_id,
			'direction' => 'asc',
		);
		// A template's block on a page behind a password: nothing signs it.
		$rows = $this->render_init(
			array(
				'sort'    => $order,
				'groupBy' => $order,
			),
			'secret'
		)['rows'];

		$this->assertArrayNotHasKey( 'sort', $rows['query'] );
		$this->assertArrayNotHasKey( 'group', $rows['query'] );
		$this->assertSame( array(), $rows['firstPage']['fields'] );
		$this->assertCount( 3, $rows['firstPage']['rows'] );
	}

	public function test_a_password_protected_page_signs_its_source_only_for_who_entered_the_password(): void {
		$view = array( 'fields' => array( 'field-' . $this->field_id ) );

		// Blocks around the content, as in a template, render even while the
		// content asks for the password.
		$this->assertSame( '', $this->render_init( $view, 'secret' )['rows']['query']['source'] );

		require_once ABSPATH . WPINC . '/class-phpass.php';
		$_COOKIE[ 'wp-postpass_' . COOKIEHASH ] = ( new \PasswordHash( 8, true ) )->HashPassword( 'secret' );
		$init                                   = $this->render_init( $view, 'secret' );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );

		// The browser sends the query as is, with no cookies.
		$response = $this->query_rows( $init['rows']['query'] + array( 'page' => 1 ) );

		$this->assertSame( array( $this->field_id ), array_column( $response->get_data()['fields'], 'id' ) );
	}

	public function test_render_signs_saved_search_and_filters_into_the_query(): void {
		$view = array(
			'search'  => 'needle',
			'filters' => array(
				array(
					'field'    => 'field-' . $this->field_id,
					'operator' => 'contains',
					'value'    => 'visible',
				),
			),
		);

		$query = $this->render_init( $view )['rows']['query'];

		$this->assertSame(
			SavedViewToken::args_for( $this->collection_id, $view )[ SavedViewToken::PARAM ],
			$query[ SavedViewToken::PARAM ]
		);
		$this->assertArrayNotHasKey( 'search', $query );
		$this->assertArrayNotHasKey( 'filters', $query );
	}

	public function test_render_brings_the_first_page_only_for_the_view_that_opens(): void {
		$attributes = array(
			'collectionId' => $this->collection_id,
			'view_list'    => array(
				array(
					'slug' => 'default',
					'view' => array( 'type' => 'table' ),
				),
				array(
					'slug' => 'view-1',
					'view' => array( 'type' => 'list' ),
				),
			),
		);
		$views      = $this->render_views( $attributes, $this->create_page( $attributes ) );

		$this->assertNotNull( $views[0]['rows']['firstPage'] );
		$this->assertNull( $views[1]['rows']['firstPage'] );
		$this->assertSame( 'pages', $views[1]['rows']['mode'] );
	}

	public function test_render_on_a_wordpress_page_shows_the_collection_views(): void {
		$this->give_the_collection_views();
		$attributes = array(
			'collectionId' => $this->collection_id,
			'view'         => array( 'type' => 'table' ),
		);
		$wp_page    = $this->create_page( $attributes, '', 'page' );
		$cortext    = $this->create_page( $attributes );

		$on_page    = $this->render_views( $attributes, $wp_page );
		$in_cortext = $this->render_views( $attributes, $cortext );

		$this->assertSame( array( 'table', 'grid' ), $this->view_types( $on_page ) );
		$this->assertSame( array( 'Covers' ), array_slice( array_column( $on_page, 'title' ), 1 ) );
		$this->assertSame( PublicViewFields::source_token( $wp_page ), $on_page[0]['rows']['query']['source'] );
		$this->assertSame( array( 'table' ), $this->view_types( $in_cortext ) );
		$this->assertSame( PublicViewFields::source_token( $cortext ), $in_cortext[0]['rows']['query']['source'] );
	}

	public function test_a_block_outside_its_posts_content_signs_the_collection_and_shows_its_views(): void {
		$this->give_the_collection_views();
		$attributes = array( 'collectionId' => $this->collection_id );
		$unrelated  = $this->create_page( array( 'collectionId' => 0 ), '', 'page' );

		// A template or widget area renders with no post, a template on a
		// single page with a post that doesn't hold the block.
		foreach ( array( 0, $unrelated ) as $post_id ) {
			$views = $this->render_views( $attributes, $post_id );

			$this->assertSame( array( 'table', 'grid' ), $this->view_types( $views ) );
			$this->assertSame( PublicViewFields::source_token( $this->collection_id ), $views[0]['rows']['query']['source'] );
			$this->assertSame( $this->field_id, $views[0]['rows']['firstPage']['fields'][0]['id'] ?? null );
		}
	}

	public function test_visitors_get_rows_sorted_and_paged_through_the_collection_source(): void {
		$this->give_the_collection_views();
		$source = PublicViewFields::source_token( $this->collection_id );

		$response = $this->query_rows(
			array(
				'context'  => 'view',
				'source'   => $source,
				'per_page' => 2,
				'page'     => 2,
				'sort'     => array(
					'field'     => 'field-' . $this->field_id,
					'direction' => 'desc',
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 3, $response->get_data()['total'] );
		$this->assertSame( 2, $response->get_data()['totalPages'] );
		$this->assertCount( 1, $response->get_data()['rows'] );
		$this->assertSame( $this->field_id, $response->get_data()['fields'][0]['id'] );
	}

	public function test_visitors_get_titles_only_without_a_valid_source(): void {
		$this->give_the_collection_views();

		foreach ( array( '', (string) $this->collection_id, "{$this->collection_id}.forged" ) as $source ) {
			$response = $this->query_rows(
				array(
					'context' => 'view',
					'source'  => $source,
				)
			);

			$this->assertSame( array(), $response->get_data()['fields'], $source );
			$this->assertArrayNotHasKey( 'field-' . $this->field_id, $response->get_data()['rows'][0]['meta'] ?? array(), $source );
		}
	}

	public function test_render_leaves_the_first_page_to_logged_in_visitors(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );

		$rows = $this->render_init( array( 'type' => 'table' ) )['rows'];

		$this->assertSame( 'pages', $rows['mode'] );
		$this->assertNull( $rows['firstPage'] );
	}

	/**
	 * Boards, unsortable groups and filters the server can't run load every row.
	 *
	 * @dataProvider views_that_need_every_row
	 *
	 * @param array $view Saved view; FIELD stands for the collection's field.
	 */
	public function test_render_loads_every_row_when_the_view_needs_them( array $view ): void {
		$view = json_decode( str_replace( 'FIELD', 'field-' . $this->field_id, (string) wp_json_encode( $view ) ), true );

		$rows = $this->render_init( $view )['rows'];

		$this->assertSame( 'all', $rows['mode'] );
		$this->assertSame( 100, $rows['query']['per_page'] );
		$this->assertArrayNotHasKey( SavedViewToken::PARAM, $rows['query'] );
		$this->assertNull( $rows['firstPage'] );
	}

	public static function views_that_need_every_row(): array {
		return array(
			'board'                   => array(
				array(
					'type'   => 'board',
					'search' => 'needle',
				),
			),
			'unsortable group'        => array(
				array(
					'groupBy' => array( 'field' => 'field-999' ),
				),
			),
			'filter the server lacks' => array(
				array(
					'filters' => array(
						array(
							'field'    => 'FIELD',
							'operator' => 'noSuchOperator',
							'value'    => 'x',
						),
					),
				),
			),
		);
	}

	/**
	 * Relates the first row to a new row of another collection.
	 *
	 * @param string $title             Title of the related row.
	 * @param string $collection_status Status of its collection.
	 * @param string $status            Status of the related row.
	 * @return int[] The relation and a rollup of its titles.
	 */
	private function relate_first_row( string $title, string $collection_status = 'publish', string $status = 'publish' ): array {
		$insert     = static fn( string $type, string $post_status, string $post_title, array $meta = array() ): int => (int) wp_insert_post(
			array(
				'post_type'   => $type,
				'post_status' => $post_status,
				'post_title'  => $post_title,
				'meta_input'  => $meta,
			)
		);
		$collection = $insert( Document::POST_TYPE, $collection_status, 'Related' );
		$relation   = $insert(
			Field::POST_TYPE,
			'private',
			'Relation',
			array(
				'type'                  => 'relation',
				'related_collection_id' => (string) $collection,
			)
		);
		$rollup     = $insert(
			Field::POST_TYPE,
			'private',
			'Rollup',
			array(
				'type'                     => 'rollup',
				'rollup_relation_field_id' => (string) $relation,
				'rollup_target_type'       => 'title',
				'rollup_aggregator'        => 'show_original',
			)
		);
		add_post_meta( $this->collection_id, 'cortext_fields', (string) $relation );
		add_post_meta( $this->collection_id, 'cortext_fields', (string) $rollup );
		add_post_meta( $this->first_row_id, "field-{$relation}", (string) $insert( Document::POST_TYPE, $status, $title ) );
		return array( $relation, $rollup );
	}

	private function render_views( array $attributes, int $post_id ): array {
		register_block_type( DataView::BLOCK_NAME, array( 'uses_context' => array( 'postId', 'postType' ) ) );
		try {
			$block = new \WP_Block(
				array(
					'blockName' => DataView::BLOCK_NAME,
					'attrs'     => $attributes,
				),
				array(
					'postId'   => $post_id,
					'postType' => get_post_type( $post_id ),
				)
			);
			$html  = ( new DataView() )->render( $attributes, '', $block );
		} finally {
			unregister_block_type( DataView::BLOCK_NAME );
		}
		$this->assertSame( 1, preg_match( '#<script type="application/json" class="cortext-dv-init">(.*)</script>#s', $html, $matches ) );
		return json_decode( $matches[1], true )['views'];
	}

	private function render_init( array $view, string $password = '' ): array {
		$html = $this->render_html( $view, $password );
		$this->assertSame( 1, preg_match( '#<script type="application/json" class="cortext-dv-init">(.*)</script>#s', $html, $matches ) );
		return json_decode( $matches[1], true )['views'][0];
	}

	private function render_html( array $view, string $password = '' ): string {
		$attributes      = array(
			'collectionId' => $this->collection_id,
			'view'         => $view,
		);
		$this->source_id = $this->create_page( $attributes, $password );
		// The block reads only the context its `block.json` asks for.
		( new DataView() )->register_block();
		$html = ( new DataView() )->render(
			$attributes,
			'',
			new WP_Block( $this->parsed_block( $attributes ), array( 'postId' => $this->source_id ) )
		);
		unregister_block_type( DataView::BLOCK_NAME );
		return $html;
	}

	/**
	 * Queries rows, catching the order and filters the endpoint ran with.
	 *
	 * @param array $params Request params.
	 * @return array{0:\WP_REST_Response,1:array|null}
	 */
	private function query_rows_seeing_order( array $params ): array {
		$seen    = null;
		$capture = static function ( $response, $handler, WP_REST_Request $request ) use ( &$seen ) {
			$seen = array(
				'sort'    => $request->get_param( 'sort' ),
				'group'   => $request->get_param( 'group' ),
				'filters' => $request->get_param( 'filters' ),
			);
			return $response;
		};
		add_filter( 'rest_request_after_callbacks', $capture, 10, 3 );
		$response = $this->query_rows( $params );
		remove_filter( 'rest_request_after_callbacks', $capture, 10 );
		return array( $response, $seen );
	}

	/**
	 * A published page whose view shows the Notes property, the source a
	 * visitor's rows request names.
	 */
	private function page_showing_the_field(): int {
		return $this->create_page(
			array(
				'collectionId' => $this->collection_id,
				'view'         => array( 'fields' => array( 'field-' . $this->field_id ) ),
			)
		);
	}

	private function create_page( array $attributes, string $password = '', string $post_type = Document::POST_TYPE ): int {
		// Keep the block JSON as a database would, unslashed.
		$this->install_final_post_storage();
		$page_id = (int) wp_insert_post(
			array(
				'post_type'     => $post_type,
				'post_status'   => 'publish',
				'post_password' => $password,
				'post_title'    => 'Page',
				'post_content'  => serialize_block( $this->parsed_block( $attributes ) ),
			)
		);
		$this->uninstall_database_slashing();
		return $page_id;
	}

	/**
	 * Gives the collection its own page block and two named views, a table
	 * with the field and a grid, as a collection made in the app has.
	 */
	private function give_the_collection_views(): void {
		update_post_meta(
			$this->collection_id,
			ViewConfig::META_KEY,
			wp_json_encode(
				array(
					'view_list' => array(
						array(
							'slug'  => 'default',
							'title' => 'All',
							'view'  => array(
								'type'   => 'table',
								'fields' => array( 'title', 'field-' . $this->field_id ),
							),
						),
						array(
							'slug'  => 'grid',
							'title' => 'Covers',
							'view'  => array( 'type' => 'grid' ),
						),
					),
				)
			)
		);
		$this->install_final_post_storage();
		wp_update_post(
			array(
				'ID'           => $this->collection_id,
				'post_content' => serialize_block( $this->parsed_block( array( 'collectionId' => $this->collection_id ) ) ),
			)
		);
		$this->uninstall_database_slashing();
	}

	/**
	 * The layout of each rendered view, in order.
	 *
	 * @param array $views Rendered views.
	 * @return string[]
	 */
	private function view_types( array $views ): array {
		return array_map( static fn( array $entry ): string => $entry['view']['type'], $views );
	}

	private function parsed_block( array $attributes ): array {
		return array(
			'blockName'    => DataView::BLOCK_NAME,
			'attrs'        => $attributes,
			'innerBlocks'  => array(),
			'innerHTML'    => '',
			'innerContent' => array(),
		);
	}

	private function query_rows( array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_param( 'trait', $this->collection_id );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => $role . '-' . wp_generate_password( 6, false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
