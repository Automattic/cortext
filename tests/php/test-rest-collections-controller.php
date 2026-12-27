<?php
/**
 * Tests for Cortext\Rest\CollectionsController and Cortext\Collections\ViewConfig.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublishedView;
use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Rest\CollectionsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Block;
use WP_Block_Type_Registry;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Collections_Controller extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Document() )->register_collection_meta();
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new CollectionsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_get_views_returns_default_view_config(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Views' );

		$response = $this->get_collection_views( $collection_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertArrayNotHasKey( 'active_view', $data );
		$this->assertSame( 'table', $data['default_view']['type'] );
		$this->assertArrayNotHasKey( 'page', $data['default_view'] );
		$this->assertArrayNotHasKey( 'search', $data['default_view'] );
		$this->assertSame( 'compact', $data['default_layouts']['table']['layout']['density'] );
		$this->assertSame( 230, $data['default_layouts']['grid']['layout']['previewSize'] );
		$this->assertCount( 1, $data['view_list'] );
		$this->assertSame( 'default', $data['view_list'][0]['slug'] );
		$this->assertSame( 'Table', $data['view_list'][0]['title'] );
		$this->assertSame( 'table', $data['view_list'][0]['view']['type'] );
		$this->assertSame( 'side', $data['view_list'][0]['view']['rowDetailMode'] );
	}

	public function test_update_views_persists_view_config(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Saved Views' );

		$payload = array(
			'active_view' => 'view-2',
			'view_list'   => array(
				array(
					'slug'  => 'default',
					'title' => 'Table',
					'view'  => array(
						'type'         => 'table',
						'fields'       => array( 'title' ),
						'sort'         => null,
						'filters'      => array(),
						'calculations' => array(),
						'perPage'      => 25,
						'layout'       => array( 'density' => 'compact' ),
					),
				),
				array(
					'slug'  => 'view-2',
					'title' => 'Filtered',
					'view'  => array(
						'type'          => 'table',
						'fields'        => array( 'title', 'field-10' ),
						'sort'          => array(
							'field'     => 'field-10',
							'direction' => 'asc',
						),
						'filters'       => array(
							array(
								'field'    => 'field-10',
								'operator' => 'is',
								'value'    => 'open',
							),
						),
						'calculations'  => array( 'field-10' => 'count' ),
						'perPage'       => 50,
						'page'          => 2,
						'search'        => 'open',
						'groupByField'  => 'field-10',
						'layout'        => array(
							'density' => 'comfortable',
							'styles'  => array(
								'field-10' => array( 'width' => 240 ),
							),
						),
						'rowDetailMode' => 'modal',
					),
				),
			),
		);

		$response = $this->update_collection_views( $collection_id, $payload );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertArrayNotHasKey( 'active_view', $data );
		$this->assertSame( 'Filtered', $data['view_list'][1]['title'] );
		$this->assertSame( 'modal', $data['view_list'][1]['view']['rowDetailMode'] );
		$this->assertArrayNotHasKey( 'page', $data['view_list'][1]['view'] );
		$this->assertArrayNotHasKey( 'search', $data['view_list'][1]['view'] );

		$stored = json_decode( get_post_meta( $collection_id, 'cortext_view_config', true ), true );
		$this->assertSame( array_diff_key( $data, array( 'version' => '' ) ), $stored );

		$get_response = $this->get_collection_views( $collection_id );
		$this->assertSame( $data, $get_response->get_data() );
	}

	public function test_update_views_refuses_a_change_that_started_from_other_views(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Two sessions' );
		$views         = $this->get_collection_views( $collection_id )->get_data();

		$first                          = $views;
		$first['view_list'][0]['title'] = 'First';
		$saved                          = $this->update_collection_views( $collection_id, $first );
		$this->assertSame( 200, $saved->get_status() );

		// The second session still starts from the views before that save.
		$second                          = $views;
		$second['view_list'][0]['title'] = 'Second';
		$refused                         = $this->update_collection_views( $collection_id, $second );
		$this->assertSame( 409, $refused->get_status() );
		$this->assertSame( 'cortext_collection_views_changed', $refused->get_data()['code'] );
		$this->assertSame( $saved->get_data(), $refused->get_data()['data']['views'] );
		$this->assertSame( $saved->get_data(), $this->get_collection_views( $collection_id )->get_data() );

		// Starting again from what it got back, the change goes through.
		$second['version'] = $refused->get_data()['data']['views']['version'];
		$this->assertSame( 200, $this->update_collection_views( $collection_id, $second )->get_status() );
		$this->assertSame( 'Second', $this->get_collection_views( $collection_id )->get_data()['view_list'][0]['title'] );
	}

	public function test_update_views_preserves_json_escapes_in_storage(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Escaped Views' );
		add_post_meta(
			$collection_id,
			'cortext_view_config',
			wp_json_encode(
				array(
					'view_list' => array(
						array(
							'slug'  => 'default',
							'title' => 'Initial',
							'view'  => array( 'type' => 'table' ),
						),
					),
				)
			),
			true
		);

		$payload = array(
			'view_list' => array(
				array(
					'slug'  => 'default',
					'title' => 'Quotes "and" slash \\ view',
					'view'  => array(
						'type'         => 'table',
						'fields'       => array( 'title' ),
						'sort'         => null,
						'filters'      => array(
							array(
								'field'    => 'title',
								'operator' => 'is',
								'value'    => 'A "quoted" C:\\Drafts value',
							),
						),
						'calculations' => array(),
						'perPage'      => 25,
						'layout'       => array( 'density' => 'compact' ),
					),
				),
			),
		);

		$response = $this->update_collection_views( $collection_id, $payload );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Quotes "and" slash \\ view', $data['view_list'][0]['title'] );
		$this->assertSame( 'A "quoted" C:\\Drafts value', $data['view_list'][0]['view']['filters'][0]['value'] );

		$stored_raw = get_post_meta( $collection_id, 'cortext_view_config', true );
		$stored     = json_decode( $stored_raw, true );
		if ( ! is_array( $stored ) ) {
			$stored = json_decode( wp_unslash( $stored_raw ), true );
		}
		$this->assertSame( array_diff_key( $data, array( 'version' => '' ) ), $stored );
		$this->assertSame( $data, $this->get_collection_views( $collection_id )->get_data() );
	}

	public function test_update_views_fills_in_the_default_layout_only_for_views_of_its_type(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Layout Types' );

		$data = $this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug' => 'default',
						'view' => array(
							'type'   => 'table',
							'layout' => array( 'styles' => array( 'title' => array( 'width' => 200 ) ) ),
						),
					),
					array(
						'slug' => 'view-1',
						'view' => array(
							'type'   => 'grid',
							'layout' => array( 'previewSize' => 230 ),
						),
					),
					array(
						'slug' => 'view-2',
						'view' => array( 'type' => 'list' ),
					),
				),
			)
		)->get_data();

		$this->assertSame( 'compact', $data['view_list'][0]['view']['layout']['density'] );
		$this->assertSame( array( 'previewSize' => 230 ), $data['view_list'][1]['view']['layout'] );
		$this->assertArrayNotHasKey( 'layout', $data['view_list'][2]['view'] );
		$this->assertSame( 'List', $data['view_list'][2]['title'] );
	}

	public function test_update_views_keeps_the_default_layouts_a_config_leaves_out(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Layouts' );

		$data = $this->update_collection_views(
			$collection_id,
			array(
				'default_layouts' => array( 'table' => array( 'layout' => array( 'density' => 'comfortable' ) ) ),
				'view_list'       => array(
					array(
						'slug' => 'default',
						'view' => array( 'type' => 'table' ),
					),
				),
			)
		)->get_data();

		$this->assertSame( 'comfortable', $data['default_layouts']['table']['layout']['density'] );
		$this->assertSame( 230, $data['default_layouts']['grid']['layout']['previewSize'] );
		$this->assertArrayHasKey( 'list', $data['default_layouts'] );
	}

	public function test_update_views_rejects_empty_view_list(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Invalid Views' );

		$response = $this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(),
			)
		);

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_update_views_rejects_malformed_view_payload(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Malformed Views' );

		$response = $this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug'  => 'default',
						'title' => 'Broken',
						'view'  => array( 'not-an-object' ),
					),
				),
			)
		);

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_update_views_rejects_duplicate_slugs(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Duplicate Views' );

		$response = $this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug'  => 'default',
						'title' => 'One',
						'view'  => array( 'type' => 'table' ),
					),
					array(
						'slug'  => 'default',
						'title' => 'Two',
						'view'  => array( 'type' => 'table' ),
					),
				),
			)
		);

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_get_views_returns_default_for_malformed_stored_payload(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Stored Malformed Views' );

		update_post_meta( $collection_id, 'cortext_view_config', '{"view_list": "broken"}' );

		$response = $this->get_collection_views( $collection_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertCount( 1, $data['view_list'] );
		$this->assertSame( 'Table', $data['view_list'][0]['title'] );
	}

	public function test_get_views_dedupes_colliding_stored_slugs(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Colliding Views' );

		update_post_meta(
			$collection_id,
			'cortext_view_config',
			wp_json_encode(
				array(
					'view_list' => array(
						array(
							'slug'  => 'view-2',
							'title' => 'First',
							'view'  => array( 'type' => 'table' ),
						),
						array(
							'slug'  => 'view-2',
							'title' => 'Second',
							'view'  => array( 'type' => 'table' ),
						),
						array(
							'slug'  => '',
							'title' => 'Third',
							'view'  => array( 'type' => 'table' ),
						),
					),
				)
			)
		);

		$data  = $this->get_collection_views( $collection_id )->get_data();
		$slugs = array_column( $data['view_list'], 'slug' );

		$this->assertCount( 3, $slugs );
		$this->assertSame( $slugs, array_values( array_unique( $slugs ) ) );
		$this->assertSame( 'view-2', $slugs[0] );
	}

	public function test_render_shows_the_first_named_view_from_block_attributes(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Inline Views', 'publish' );
		$page_id       = $this->create_collection( 'Host Page', 'publish' );

		// A block saved while `active_view` was stored still shows its first.
		$view = $this->rendered_view(
			array(
				'collectionId' => $collection_id,
				'active_view'  => 'view-1',
				'view_list'    => array(
					array(
						'slug'  => 'default',
						'title' => 'Wide',
						'view'  => array(
							'type'   => 'grid',
							'fields' => array( 'title', 'field-1' ),
						),
					),
					array(
						'slug'  => 'view-1',
						'title' => 'Table',
						'view'  => array( 'fields' => array( 'title' ) ),
					),
				),
			),
			$page_id
		);

		$this->assertSame( 'grid', $view['type'] );
		$this->assertSame( array( 'title', 'field-1' ), $view['fields'] );
	}

	public function test_render_lists_every_view_of_the_block_for_visitors(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Tabbed Views', 'publish' );
		$page_id       = $this->create_collection( 'Tabbed Page', 'publish' );
		$filters       = array(
			array(
				'field'    => 'title',
				'operator' => 'contains',
				'value'    => 'needle',
			),
		);

		$views = $this->rendered_views(
			array(
				'collectionId' => $collection_id,
				'view_list'    => array(
					array(
						'slug'  => 'default',
						'title' => 'All',
						'view'  => array( 'type' => 'table' ),
					),
					array(
						'slug'  => 'view-1',
						'title' => 'Covers',
						'view'  => array(
							'type'    => 'grid',
							'filters' => $filters,
						),
					),
				),
			),
			$page_id
		);

		$this->assertSame( array( 'default', 'view-1' ), array_column( $views, 'slug' ) );
		$this->assertSame( array( 'All', 'Covers' ), array_column( $views, 'title' ) );
		$this->assertSame( 'grid', $views[1]['view']['type'] );
		// The server applies each view's filters. What they look for isn't on the page.
		$this->assertStringNotContainsString( 'needle', (string) wp_json_encode( $views ) );
		$tokens = array_column( array_column( array_column( $views, 'rows' ), 'query' ), PublishedView::PARAM );
		$this->assertCount( 2, array_unique( $tokens ) );
		$this->assertSame( $filters, PublishedView::read( $tokens[1], $collection_id )['view']['filters'] );
	}

	public function test_render_owner_block_lists_the_views_from_collection_meta(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Owner Views', 'publish' );
		$this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug'  => 'view-1',
						'title' => 'List',
						'view'  => array(
							'type'   => 'list',
							'fields' => array( 'title', 'field-2' ),
						),
					),
					array(
						'slug'  => 'default',
						'title' => 'Table',
						'view'  => array( 'type' => 'table' ),
					),
				),
			)
		);

		$views = $this->rendered_views(
			array(
				'collectionId' => $collection_id,
			),
			$collection_id
		);

		$this->assertSame( array( 'view-1', 'default' ), array_column( $views, 'slug' ) );
		$this->assertSame( 'list', $views[0]['view']['type'] );
		$this->assertSame( array( 'title', 'field-2' ), $views[0]['view']['fields'] );
	}

	public function test_render_loads_rows_with_the_filters_of_the_first_view(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Filtered Views', 'publish' );
		$this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug' => 'default',
						'view' => array(
							'type'    => 'table',
							'filters' => array(
								array(
									'field'    => 'title',
									'operator' => 'contains',
									'value'    => 'needle',
								),
							),
						),
					),
					array(
						'slug' => 'view-1',
						'view' => array( 'type' => 'table' ),
					),
				),
			)
		);

		$init = $this->rendered_init(
			array(
				'collectionId' => $collection_id,
				'view'         => array( 'filters' => array() ),
			),
			$collection_id
		);

		$view = PublishedView::read( $init['rows']['query'][ PublishedView::PARAM ], $collection_id )['view'];
		$this->assertSame( 'needle', $view['filters'][0]['value'] );
	}

	public function test_render_shows_the_default_view_without_saved_views(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Unsaved Views', 'publish' );

		$view = $this->rendered_view( array( 'collectionId' => $collection_id ), $collection_id );

		$this->assertSame( 'table', $view['type'] );
		$this->assertSame( 'side', $view['rowDetailMode'] );
	}

	public function test_render_shows_the_single_view_of_a_block_saved_before_named_views(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Single View', 'publish' );
		$page_id       = $this->create_collection( 'Single View Page', 'publish' );

		$view = $this->rendered_view(
			array(
				'collectionId' => $collection_id,
				'view'         => array(
					'type'   => 'list',
					'fields' => array( 'title', 'field-1' ),
					'search' => 'Le Guin',
				),
			),
			$page_id
		);

		$this->assertSame( 'list', $view['type'] );
		$this->assertSame( array( 'title', 'field-1' ), $view['fields'] );
		$this->assertArrayNotHasKey( 'search', $view );
	}

	public function test_get_views_opens_the_owner_block_view_of_a_collection_saved_before_named_views(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Owner Single View' );
		$this->set_owner_block_view(
			$collection_id,
			array(
				'type'   => 'grid',
				'fields' => array( 'title', 'field-1' ),
				'search' => 'Le Guin',
			)
		);

		$data = $this->get_collection_views( $collection_id )->get_data();

		$this->assertCount( 1, $data['view_list'] );
		$this->assertSame( 'Grid', $data['view_list'][0]['title'] );
		$this->assertSame( 'grid', $data['view_list'][0]['view']['type'] );
		$this->assertSame( array( 'title', 'field-1' ), $data['view_list'][0]['view']['fields'] );
		$this->assertArrayNotHasKey( 'search', $data['view_list'][0]['view'] );
	}

	public function test_get_views_prefers_saved_views_over_the_owner_block_view(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection( 'Owner Saved Views' );
		$this->set_owner_block_view( $collection_id, array( 'type' => 'grid' ) );
		$this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug'  => 'default',
						'title' => 'Saved',
						'view'  => array( 'type' => 'list' ),
					),
				),
			)
		);

		$data = $this->get_collection_views( $collection_id )->get_data();

		$this->assertSame( 'Saved', $data['view_list'][0]['title'] );
		$this->assertSame( 'list', $data['view_list'][0]['view']['type'] );
	}

	/**
	 * Locked, archived and trashed collections keep their saved views.
	 *
	 * @dataProvider read_only_states
	 *
	 * @param string $state Read-only state to put the collection in.
	 * @param string $code  Error code the write fails with.
	 */
	public function test_update_views_rejects_read_only_collections( string $state, string $code ): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection( 'Read-only Views', 'locked' === $state ? 'private' : $state );
		if ( 'locked' === $state ) {
			DocumentFreeze::freeze( $collection_id );
		}

		$response = $this->update_collection_views(
			$collection_id,
			array(
				'view_list' => array(
					array(
						'slug'  => 'default',
						'title' => 'Renamed',
						'view'  => array( 'type' => 'table' ),
					),
				),
			)
		);

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( $code, $response->get_data()['code'] );
		$this->assertSame( '', (string) get_post_meta( $collection_id, 'cortext_view_config', true ) );
	}

	public static function read_only_states(): array {
		return array(
			'locked'   => array( 'locked', 'cortext_document_frozen' ),
			'archived' => array( Documents::STATUS_ARCHIVED, 'cortext_document_archived' ),
			'in trash' => array( Documents::STATUS_TRASH, 'cortext_document_in_trash' ),
		);
	}

	public function test_collection_views_require_edit_permission(): void {
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$collection_id = $this->create_collection( 'Private Views' );

		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->get_collection_views( $collection_id )->get_status() );
		$this->assertSame(
			403,
			$this->update_collection_views(
				$collection_id,
				array(
					'view_list' => array(
						array(
							'slug'  => 'default',
							'title' => 'Table',
							'view'  => array( 'type' => 'table' ),
						),
					),
				)
			)->get_status()
		);
	}

	private function create_collection( string $title, string $status = 'private' ): int {
		$collection_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
				'post_author' => get_current_user_id(),
			),
			true
		);

		if ( is_wp_error( $collection_id ) ) {
			$this->fail( $collection_id->get_error_message() );
		}
		( new TraitTaxonomy() )->ensure_mirror_term( (int) $collection_id );
		return (int) $collection_id;
	}

	private function get_collection_views( int $collection_id ) {
		$request = new WP_REST_Request( 'GET', "/cortext/v1/collections/{$collection_id}/views" );

		return rest_do_request( $request );
	}

	private function update_collection_views( int $collection_id, array $body ) {
		$request = new WP_REST_Request( 'PUT', "/cortext/v1/collections/{$collection_id}/views" );
		$request->set_header( 'Content-Type', 'application/json' );
		$request->set_body( wp_json_encode( $body ) );

		return rest_do_request( $request );
	}

	private function rendered_view( array $attributes, int $post_id ): array {
		return $this->rendered_init( $attributes, $post_id )['view'];
	}

	/**
	 * The view that opens for visitors, with its rows.
	 *
	 * @param array $attributes Block attributes.
	 * @param int   $post_id    Post the block is in.
	 */
	private function rendered_init( array $attributes, int $post_id ): array {
		return $this->rendered_views( $attributes, $post_id )[0];
	}

	/**
	 * Every view visitors can switch between.
	 *
	 * @param array $attributes Block attributes.
	 * @param int   $post_id    Post the block is in.
	 */
	private function rendered_views( array $attributes, int $post_id ): array {
		$registry = WP_Block_Type_Registry::get_instance();
		if ( ! $registry->is_registered( DataView::BLOCK_NAME ) ) {
			( new DataView() )->register_block();
		}
		$block = new WP_Block(
			array(
				'blockName' => DataView::BLOCK_NAME,
				'attrs'     => $attributes,
			),
			array( 'postId' => $post_id )
		);

		$html = $block->render();
		$this->assertMatchesRegularExpression( '#<script[^>]*>(.*)</script>#s', $html );
		preg_match( '#<script[^>]*>(.*)</script>#s', $html, $matches );

		return json_decode( $matches[1], true )['views'];
	}

	private function set_owner_block_view( int $collection_id, array $view ): void {
		$markup = '<!-- wp:cortext/data-view ' . wp_json_encode(
			array(
				'collectionId' => $collection_id,
				'view'         => $view,
			)
		) . ' /-->';
		$this->install_final_post_storage();
		wp_update_post(
			wp_slash(
				array(
					'ID'           => $collection_id,
					'post_content' => $markup,
				)
			)
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
