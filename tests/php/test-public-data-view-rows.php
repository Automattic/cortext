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
use Cortext\Collections\ViewConfig;
use Cortext\Dependencies;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\RowsController;
use Cortext\Rest\SavedViewToken;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Error;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Public_Data_View_Rows extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $collection_id;
	private int $field_id;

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
		}
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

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
			array( 'context' => 'view' ) + SavedViewToken::args_for(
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

		list( $response, $seen ) = $this->query_rows_seeing_order(
			array(
				'context' => 'view',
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

	public function test_render_names_the_collections_dependencies(): void {
		$this->assertNull( $this->render_data( array( 'type' => 'timeline' ) )['dependencyField'] );

		$blocked_by = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Blocked by',
				'meta_input'  => array(
					'type'                  => 'relation',
					'related_collection_id' => (string) $this->collection_id,
				),
			)
		);
		add_post_meta( $this->collection_id, 'cortext_fields', (string) $blocked_by );
		Dependencies::turn_on( $this->collection_id, $blocked_by );

		$this->assertSame(
			"field-{$blocked_by}",
			$this->render_data( array( 'type' => 'timeline' ) )['dependencyField']
		);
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
			'timeline'                => array(
				array(
					'type'   => 'timeline',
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

	private function render_init( array $view ): array {
		return $this->render_data( $view )['views'][0];
	}

	private function render_data( array $view ): array {
		$html = ( new DataView() )->render(
			array(
				'collectionId' => $this->collection_id,
				'view'         => $view,
			),
			''
		);
		$this->assertSame( 1, preg_match( '#<script type="application/json" class="cortext-dv-init">(.*)</script>#s', $html, $matches ) );
		return json_decode( $matches[1], true );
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
