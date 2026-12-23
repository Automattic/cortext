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
use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\RowsController;
use Cortext\Rest\SavedViewToken;
use Cortext\SubItems;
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
		$html = ( new DataView() )->render(
			array(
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
			),
			''
		);
		preg_match( '#<script type="application/json" class="cortext-dv-init">(.*)</script>#s', $html, $matches );
		$views = json_decode( $matches[1], true )['views'];

		$this->assertNotNull( $views[0]['rows']['firstPage'] );
		$this->assertNull( $views[1]['rows']['firstPage'] );
		$this->assertSame( 'pages', $views[1]['rows']['mode'] );
	}

	public function test_render_leaves_the_first_page_to_logged_in_visitors(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );

		$rows = $this->render_init( array( 'type' => 'table' ) )['rows'];

		$this->assertSame( 'pages', $rows['mode'] );
		$this->assertNull( $rows['firstPage'] );
	}

	/**
	 * A view that nests brings its top level first.
	 *
	 * @dataProvider views_that_nest
	 *
	 * @param string $type Layout.
	 */
	public function test_a_nested_view_opens_on_the_top_level_and_loads_sub_items_with_the_same_query( string $type ): void {
		$rows = $this->turn_on_sub_items();
		$init = $this->render_init( array( 'type' => $type ) )['rows'];

		$this->assertTrue( $init['nested'] );
		$this->assertSame( '0', $init['query']['parent'] );
		$this->assertSame( PublicViewFields::source_token( $this->source_id ), $init['query']['source'] );
		$this->assertSame( array( 1, 0, 0 ), $this->child_counts( $init['firstPage']['rows'], $rows ) );
	}

	public static function views_that_nest(): array {
		return array(
			'table' => array( 'table' ),
			'list'  => array( 'list' ),
		);
	}

	/**
	 * A view on one level lists every row.
	 *
	 * @dataProvider views_on_one_level
	 *
	 * @param array $view Saved view; FIELD stands for the collection's field.
	 */
	public function test_other_views_list_every_row_on_one_level( array $view ): void {
		$this->turn_on_sub_items();
		$view = json_decode( str_replace( 'FIELD', 'field-' . $this->field_id, (string) wp_json_encode( $view ) ), true );
		$init = $this->render_init( $view )['rows'];

		$this->assertFalse( $init['nested'] );
		$this->assertArrayNotHasKey( 'parent', $init['query'] );
		$response = $this->query_rows( $init['query'] )->get_data();
		$this->assertNull( $response['collection']['sub_items'] );
		foreach ( $response['rows'] as $row ) {
			$this->assertArrayNotHasKey( 'parent', $row );
			$this->assertArrayNotHasKey( 'child_count', $row );
		}
	}

	public static function views_on_one_level(): array {
		return array(
			'filtered' => array(
				array(
					'filters' => array(
						array(
							'field'    => 'FIELD',
							'operator' => 'contains',
							'value'    => 'x',
						),
					),
				),
			),
			'grouped'  => array( array( 'groupBy' => array( 'field' => 'FIELD' ) ) ),
			'grid'     => array( array( 'type' => 'grid' ) ),
		);
	}

	public function test_a_collection_without_sub_items_lists_every_row(): void {
		$init = $this->render_init( array( 'type' => 'table' ) )['rows'];

		$this->assertFalse( $init['nested'] );
		$this->assertArrayNotHasKey( 'parent', $init['query'] );
	}

	public function test_how_rows_nest_needs_a_page_that_shows_it(): void {
		$this->turn_on_sub_items();
		$source  = PublicViewFields::source_token( $this->page_showing_the_field() );
		$request = array( 'context' => 'view' );

		$this->assertArrayHasKey( 'child_count', $this->query_rows( $request + array( 'source' => $source ) )->get_data()['rows'][0] );
		$tampered = substr( $source, 0, -1 ) . ( str_ends_with( $source, '0' ) ? '1' : '0' );
		foreach ( array( '', $tampered ) as $unsigned ) {
			$data = $this->query_rows( $request + array( 'source' => $unsigned ) )->get_data();
			$this->assertNull( $data['collection']['sub_items'] );
			$this->assertArrayNotHasKey( 'parent', $data['rows'][0] );
			$this->assertArrayNotHasKey( 'child_count', $data['rows'][0] );
		}
	}

	/**
	 * A sub-item visitors can't see leaves no arrow behind.
	 *
	 * @dataProvider statuses_visitors_do_not_see
	 *
	 * @param string $status Status of the only sub-item.
	 * @param string $type   Layout.
	 */
	public function test_a_hidden_sub_item_does_not_count( string $status, string $type ): void {
		$rows = $this->turn_on_sub_items();
		$this->hide_row( $rows[1], $status );

		$first_page = $this->render_init( array( 'type' => $type ) )['rows']['firstPage'];

		$this->assertNotContains( $rows[1], array_column( $first_page['rows'], 'id' ) );
		$this->assertSame( array( 0, 0 ), $this->child_counts( $first_page['rows'], array( $rows[0], $rows[2] ) ) );
		$this->assertStringNotContainsString( 'Secret', (string) wp_json_encode( $first_page ) );
	}

	/**
	 * A sub-item whose parent visitors can't see says nothing about it.
	 *
	 * @dataProvider statuses_visitors_do_not_see
	 *
	 * @param string $status Status of the parent.
	 * @param string $type   Layout.
	 */
	public function test_a_hidden_parent_is_not_named( string $status, string $type ): void {
		$rows = $this->turn_on_sub_items();
		$this->hide_row( $rows[0], $status );

		$first_page = $this->render_init( array( 'type' => $type ) )['rows']['firstPage'];

		$this->assertNotContains( $rows[0], array_column( $first_page['rows'], 'id' ) );
		$this->assertSame( 0, array_column( $first_page['rows'], 'parent', 'id' )[ $rows[1] ] );
		$this->assertStringNotContainsString( 'Secret', (string) wp_json_encode( $first_page ) );
	}

	public static function statuses_visitors_do_not_see(): array {
		$cases = array();
		foreach ( array( 'draft', 'pending', 'future', Documents::STATUS_ARCHIVED, 'trash' ) as $status ) {
			foreach ( array( 'table', 'list' ) as $type ) {
				$cases[ "$status, $type" ] = array( $status, $type );
			}
		}
		return $cases;
	}

	/**
	 * Private rows of a published collection are part of it.
	 *
	 * @dataProvider views_that_nest
	 *
	 * @param string $type Layout.
	 */
	public function test_a_private_sub_item_shows_and_counts( string $type ): void {
		$rows = $this->turn_on_sub_items();
		wp_update_post(
			array(
				'ID'          => $rows[1],
				'post_status' => 'private',
			)
		);

		$first_page = $this->render_init( array( 'type' => $type ) )['rows']['firstPage'];

		$this->assertSame( array( 1, 0 ), $this->child_counts( $first_page['rows'], array( $rows[0], $rows[2] ) ) );
	}

	private function hide_row( int $row_id, string $status ): void {
		wp_update_post(
			array(
				'ID'            => $row_id,
				'post_title'    => 'Secret',
				'post_status'   => $status,
				// A date to come, or WordPress publishes a scheduled document.
				'post_date'     => 'future' === $status ? '2099-01-01 00:00:00' : current_time( 'mysql' ),
				'post_date_gmt' => 'future' === $status ? '2099-01-01 00:00:00' : current_time( 'mysql', true ),
			)
		);
		$this->assertSame( $status, get_post_status( $row_id ) );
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
			'calendar'                => array(
				array(
					'type'   => 'calendar',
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
	 * Turns on sub-items and puts the second row under the first.
	 *
	 * @return int[] The rows' IDs, in the order they were created.
	 */
	private function turn_on_sub_items(): array {
		$fields = array();
		foreach ( array( '0', '1' ) as $multiple ) {
			$fields[] = (int) wp_insert_post(
				array(
					'post_type'   => Field::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => $multiple ? 'Sub-items' : 'Parent',
					'meta_input'  => array(
						'type'                  => 'relation',
						'relation_multiple'     => $multiple,
						'related_collection_id' => (string) $this->collection_id,
					),
				)
			);
		}
		foreach ( $fields as $index => $field_id ) {
			update_post_meta( $field_id, 'relation_reverse_field_id', (string) $fields[ 1 - $index ] );
			add_post_meta( $this->collection_id, 'cortext_fields', (string) $field_id );
		}
		SubItems::turn_on( $this->collection_id, $fields[0] );

		$rows = array_column( $this->query_rows( array( 'context' => 'view' ) )->get_data()['rows'], 'id' );
		sort( $rows );
		add_post_meta( $rows[1], 'field-' . $fields[0], (string) $rows[0] );
		add_post_meta( $rows[0], 'field-' . $fields[1], (string) $rows[1] );
		return $rows;
	}

	private function child_counts( array $rows, array $ids ): array {
		$counts = array_column( $rows, 'child_count', 'id' );
		return array_map( static fn( int $id ): int => $counts[ $id ], $ids );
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

	private function create_page( array $attributes, string $password = '' ): int {
		// Keep the block JSON as a database would, unslashed.
		$this->install_final_post_storage();
		$page_id = (int) wp_insert_post(
			array(
				'post_type'     => Document::POST_TYPE,
				'post_status'   => 'publish',
				'post_password' => $password,
				'post_title'    => 'Page',
				'post_content'  => serialize_block( $this->parsed_block( $attributes ) ),
			)
		);
		$this->uninstall_database_slashing();
		return $page_id;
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
