<?php
/**
 * Tests for Cortext\Rest\RowsController.
 *
 * The universal-document refactor cut down the rows surface: there's now a
 * single read endpoint (`GET /cortext/v1/rows?trait=<id>`) which returns
 * rows of a collection identified by trait id. Creation, update,
 * permanent-delete, restore, and duplicate moved either to core
 * `/wp/v2/crtxt_documents/*` (CRUD) or `/cortext/v1/documents/{id}/*`
 * (duplicate, reorder). Legacy tests for those routes live in
 * test-rest-documents-controller-mutations.php and
 * test-rest-rows-reorder.php; this file owns the read surface and a few
 * helpers (filter projection, sanitize_include_param, field definitions).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublishedView;
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\Fields\OptionGroups;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\Formula\Functions as FormulaFunctions;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentLastEditor;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\FieldsController;
use Cortext\Rest\RowsController;
use Cortext\Rest\RowsFilterQuery;
use Cortext\Rest\RowsManualOrder;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Rows_Controller extends BaseTestCase {

	use DatabaseSlashing;
	use PublishedViewTokens;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new RowsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_route_is_registered(): void {
		$routes = rest_get_server()->get_routes();
		$this->assertArrayHasKey( '/cortext/v1/rows', $routes );
	}

	public function test_edit_context_requires_edit_posts_capability(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$fixture = $this->create_collection_fixture( 'sub-edit' );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_edit_context_requires_permission_for_the_collection(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'protected-edit' );
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_edit_context_rejects_a_private_collection_the_user_cannot_read(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_collection_fixture( 'editor-private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Secret row', 'private' );

		wp_set_current_user( $this->create_user( 'author' ) );

		foreach ( array( 'full', 'ids' ) as $shape ) {
			$response = $this->query_rows(
				array(
					'trait'   => $fixture['collection_id'],
					'context' => 'edit',
					'shape'   => $shape,
				)
			);
			$this->assertSame( 403, $response->get_status(), $shape );
		}
	}

	public function test_rows_say_whether_the_user_can_edit_them(): void {
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$fixture = $this->create_collection_fixture( 'author-rows' );
		$own_row = $this->create_row_fixture( $fixture['collection_id'], 'Mine', 'private' );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$editor_row = $this->create_row_fixture( $fixture['collection_id'], 'Added by an Editor', 'private' );

		wp_set_current_user( $author_id );
		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$rows = array_column( $response->get_data()['rows'], 'cortext_can_edit', 'id' );
		$this->assertTrue( $rows[ $own_row ] );
		$this->assertFalse( $rows[ $editor_row ] );
	}

	public function test_the_app_hears_whether_the_user_can_add_rows(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_collection_fixture( 'editor-published', 'number', 'publish' );
		$read    = fn( string $context ): array => $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => $context,
			)
		)->get_data()['collection'];
		$this->assertTrue( $read( 'edit' )['can_add_rows'] );

		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertFalse( $read( 'edit' )['can_add_rows'] );
	}

	public function test_edit_context_lets_an_editor_read_another_users_private_collection(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'author-private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Author row', 'private' );

		wp_set_current_user( $this->create_user( 'editor' ) );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 1, $response->get_data()['total'] );
	}

	public function test_edit_context_lets_an_author_read_a_published_collection_they_cannot_edit(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'author-published', 'text', 'publish' );
		$this->create_row_fixture( $fixture['collection_id'], 'Published row', 'publish' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertFalse( current_user_can( 'edit_post', $fixture['collection_id'] ) );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 1, $response->get_data()['total'] );
	}

	/**
	 * What the app reads about a collection names properties a page may hide.
	 *
	 * @dataProvider ways_to_ask_for_a_page
	 *
	 * @param array $params Extra request params.
	 */
	public function test_view_context_says_nothing_about_the_collection_itself( array $params ): void {
		$fixture = $this->create_collection_fixture( 'pub-rows', 'text', 'publish' );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( 'title' ) ) );

		$response = $this->query_public_rows( $fixture['collection_id'], $page_id, $params );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( 'rows', 'total', 'totalPages', 'fields' ), array_keys( $response->get_data() ) );
	}

	public static function ways_to_ask_for_a_page(): array {
		return array(
			'page'        => array( array() ),
			'empty lists' => array( array( 'include' => array() ) ),
		);
	}

	public function test_view_context_returns_collection_rows_for_published_collection_except_drafts(): void {
		wp_set_current_user( 0 );

		$fixture = $this->create_collection_fixture( 'pub-visible-rows', 'text', 'publish' );

		$this->create_row_fixture( $fixture['collection_id'], 'Visible row', 'publish' );
		$this->create_row_fixture( $fixture['collection_id'], 'Private row', 'private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Draft row', 'draft' );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( 'title' ) ) );

		$response = $this->query_public_rows( $fixture['collection_id'], $page_id );

		$this->assertSame( 200, $response->get_status() );
		$data   = $response->get_data();
		$titles = array_map(
			static fn( array $row ): string => $row['title']['raw'],
			$data['rows']
		);
		sort( $titles );

		$this->assertSame( 2, $data['total'] );
		$this->assertSame(
			array( 'Private row', 'Visible row' ),
			$titles
		);
	}

	public function test_view_context_rows_carry_only_the_properties_the_page_view_shows(): void {
		$fixture  = $this->create_collection_fixture( 'pub-shown', 'text', 'publish' );
		$shown    = $fixture['field_id'];
		$hidden   = $this->add_field_to_collection( $fixture['collection_id'], 'text' );
		$row_id   = $this->create_row_fixture(
			$fixture['collection_id'],
			'Row',
			'private',
			array(
				"field-{$shown}"  => 'Shown',
				"field-{$hidden}" => 'Hidden',
			)
		);
		$page_id  = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( 'title', "field-{$shown}" ) ) );
		$response = $this->query_public_rows( $fixture['collection_id'], $page_id );

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$row  = array_column( $data['rows'], null, 'id' )[ $row_id ];
		$this->assertSame( array( $shown ), array_column( $data['fields'], 'id' ) );
		$this->assertSame( 'Shown', $row['meta'][ "field-{$shown}" ] );
		$this->assertArrayNotHasKey( "field-{$hidden}", $row['meta'] );
		foreach ( array( 'created_by', 'created_by_id', 'modified_by', 'modified_by_id', 'cortext_frozen', 'cover' ) as $key ) {
			$this->assertArrayNotHasKey( $key, $row );
		}
	}

	public function test_view_context_rows_carry_the_creator_when_the_view_shows_that_column(): void {
		$fixture = $this->create_collection_fixture( 'pub-creator', 'text', 'publish' );
		$author  = $this->create_user( 'editor' );
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_author' => $author,
			)
		);
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( 'title', 'created_by' ) ) );

		$row = $this->query_public_rows( $fixture['collection_id'], $page_id )->get_data()['rows'][0];

		$this->assertArrayNotHasKey( 'created_by_id', $row );
		$this->assertSame( get_userdata( $author )->display_name, $row['created_by'] );
		$this->assertArrayNotHasKey( 'modified_by', $row );
		$this->assertArrayNotHasKey( 'modified_by_id', $row );
		$this->assertArrayNotHasKey( 'cortext_frozen', $row );
	}

	public function test_view_context_rows_carry_what_a_board_groups_by_but_not_what_it_filters_by(): void {
		$fixture  = $this->create_collection_fixture( 'pub-board', 'text', 'publish' );
		$filtered = $fixture['field_id'];
		$group    = $this->add_field_to_collection( $fixture['collection_id'], 'select' );
		$card     = $this->add_field_to_collection( $fixture['collection_id'], 'number' );
		$hidden   = $this->add_field_to_collection( $fixture['collection_id'], 'text' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$page_id = $this->create_page_showing(
			$fixture['collection_id'],
			array(
				'type'         => 'board',
				'layout'       => array( 'groupField' => "field-{$group}" ),
				'fieldsByType' => array( 'board' => array( "field-{$card}" ) ),
				'filters'      => array(
					array(
						'relation' => 'and',
						'filters'  => array(
							array(
								'field'    => "field-{$filtered}",
								'operator' => 'contains',
								'value'    => 'a',
							),
						),
					),
				),
			)
		);

		$data = $this->query_public_rows( $fixture['collection_id'], $page_id )->get_data();
		$ids  = array_column( $data['fields'], 'id' );
		sort( $ids );

		$this->assertSame( array( $group, $card ), $ids );
		$this->assertStringNotContainsString( "field-{$filtered}", (string) wp_json_encode( $data ) );
		$this->assertStringNotContainsString( "field-{$hidden}", (string) wp_json_encode( $data ) );
		$this->assertArrayHasKey( 'cover', $data['rows'][0] );
	}

	public function test_view_context_rows_keep_the_saved_sort_and_grouping_of_properties_not_shown(): void {
		$fixture = $this->create_collection_fixture( 'pub-order', 'number', 'publish' );
		$group   = $this->add_field_to_collection( $fixture['collection_id'], 'select' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$sort    = array(
			'field'     => "field-{$fixture['field_id']}",
			'direction' => 'desc',
		);
		$groupby = array(
			'field'     => "field-{$group}",
			'direction' => 'asc',
		);
		$page_id = $this->create_page_showing(
			$fixture['collection_id'],
			array(
				'fields'  => array( 'title' ),
				'sort'    => $sort,
				'groupBy' => $groupby,
			)
		);

		$seen    = null;
		$capture = static function ( $response, $handler, WP_REST_Request $request ) use ( &$seen ) {
			$seen = array( $request->get_param( 'sort' ), $request->get_param( 'group' ) );
			return $response;
		};
		add_filter( 'rest_request_after_callbacks', $capture, 10, 3 );
		$response = $this->query_public_rows( $fixture['collection_id'], $page_id );
		remove_filter( 'rest_request_after_callbacks', $capture, 10 );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $sort, $groupby ), $seen );
		// Groups show their name. What only sorts stays on the server.
		$this->assertSame( array( $group ), array_column( $response->get_data()['fields'], 'id' ) );
		$this->assertArrayNotHasKey( $sort['field'], $response->get_data()['rows'][0]['meta'] );
	}

	public function test_view_context_rows_carry_the_collections_properties_when_the_table_has_no_saved_columns(): void {
		$fixture = $this->create_collection_fixture( 'pub-all', 'text', 'publish' );
		$other   = $this->add_field_to_collection( $fixture['collection_id'], 'number' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$page_id = $this->create_page_showing( $fixture['collection_id'], null );

		$data = $this->query_public_rows( $fixture['collection_id'], $page_id )->get_data();

		$this->assertSame( array( $fixture['field_id'], $other ), array_column( $data['fields'], 'id' ) );
		$this->assertArrayNotHasKey( 'created_by', $data['rows'][0], 'Who made a document shows only once someone picks that column.' );
		$this->assertArrayNotHasKey( 'modified_by', $data['rows'][0] );
		$this->assertArrayNotHasKey( 'cortext_frozen', $data['rows'][0] );
	}

	public function test_view_context_gives_nothing_without_a_published_view_of_the_collection(): void {
		$fixture = $this->create_collection_fixture( 'pub-sourceless', 'text', 'publish' );
		$other   = $this->create_collection_fixture( 'pub-elsewhere', 'text', 'publish' );
		$view    = array( 'fields' => array( 'title', "field-{$fixture['field_id']}" ) );
		$page_id = $this->create_page_showing( $fixture['collection_id'], $view );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$token     = self::view_token( $page_id, $fixture['collection_id'] );
		$elsewhere = self::view_token( $this->create_page_showing( $other['collection_id'], $view ), $other['collection_id'] );

		foreach ( array( '', (string) $page_id, 'A' . substr( $token, 1 ) . 'A', substr( $token, 0, -4 ), $elsewhere ) as $forged ) {
			foreach ( array( 0, $this->create_user( 'subscriber' ), $this->create_user( 'editor' ) ) as $user_id ) {
				wp_set_current_user( $user_id );
				$response = $this->query_rows(
					array(
						'trait'              => $fixture['collection_id'],
						'context'            => 'view',
						PublishedView::PARAM => $forged,
					)
				);
				$this->assertSame( 'cortext_invalid_published_view', $response->as_error()->get_error_code(), $forged );
			}
		}
		// What pages cached before 0.9 ask for.
		$old = $this->query_public_rows(
			$fixture['collection_id'],
			$page_id,
			array(
				PublishedView::PARAM => '',
				'source'             => "{$page_id}.x",
			)
		);
		$this->assertSame( 403, $old->get_status() );
	}

	public function test_view_context_a_collection_page_shows_its_properties_until_its_view_hides_some(): void {
		$fixture = $this->create_collection_fixture( 'pub-own-page', 'text', 'publish' );
		$other   = $this->add_field_to_collection( $fixture['collection_id'], 'number' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$this->install_final_post_storage();
		wp_update_post(
			array(
				'ID'           => $fixture['collection_id'],
				'post_content' => '<!-- wp:cortext/data-view {"collectionId":' . $fixture['collection_id'] . '} /-->',
			)
		);
		$this->uninstall_database_slashing();

		$data = $this->query_public_rows( $fixture['collection_id'], $fixture['collection_id'] )->get_data();

		$this->assertSame( array( $fixture['field_id'], $other ), array_column( $data['fields'], 'id' ) );
		$this->assertArrayNotHasKey( 'created_by', $data['rows'][0] );
	}

	public function test_view_context_rows_stop_once_the_page_is_unpublished(): void {
		$fixture = $this->create_collection_fixture( 'pub-unpublished', 'text', 'publish' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( "field-{$fixture['field_id']}" ) ) );
		$params  = array( PublishedView::PARAM => self::view_token( $page_id, $fixture['collection_id'] ) );
		$this->assertCount( 1, $this->query_public_rows( $fixture['collection_id'], $page_id, $params )->get_data()['rows'] );

		wp_update_post(
			array(
				'ID'          => $page_id,
				'post_status' => 'draft',
			)
		);

		$this->assertSame( 403, $this->query_public_rows( $fixture['collection_id'], $page_id, $params )->get_status() );
	}

	public function test_view_context_keeps_a_property_the_view_only_filters_by_on_the_server(): void {
		$fixture = $this->create_collection_fixture( 'pub-probe', 'text', 'publish' );
		$hidden  = $this->add_field_to_collection( $fixture['collection_id'], 'text' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private', array( "field-{$hidden}" => 'secret' ) );
		$filters = array(
			array(
				'field'    => "field-{$hidden}",
				'operator' => 'is',
				'value'    => 'secret',
			),
		);
		$page_id = $this->create_page_showing(
			$fixture['collection_id'],
			array(
				'fields'  => array( "field-{$fixture['field_id']}" ),
				'filters' => $filters,
			)
		);

		$response = $this->query_public_rows( $fixture['collection_id'], $page_id );

		$this->assertSame( 200, $response->get_status() );
		$json = (string) wp_json_encode( $response->get_data() );
		$this->assertStringNotContainsString( "field-{$hidden}", $json );
		$this->assertStringNotContainsString( 'secret', $json );
		// Nor can a request order or filter by it to learn the values.
		$order = array(
			'field'     => "field-{$hidden}",
			'direction' => 'asc',
		);
		foreach ( array(
			'sort'    => $order,
			'group'   => $order,
			'filters' => $filters,
		) as $param => $value ) {
			$probe = $this->query_public_rows( $fixture['collection_id'], $page_id, array( $param => $value ) );
			$this->assertSame( 'cortext_rows_param_requires_edit_context', $probe->as_error()->get_error_code(), $param );
		}
	}

	public function test_edit_context_rows_keep_every_property_and_author(): void {
		$fixture = $this->create_collection_fixture( 'edit-all', 'text', 'publish' );
		$other   = $this->add_field_to_collection( $fixture['collection_id'], 'number' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( 'title' ) ) );
		wp_set_current_user( $this->create_user( 'editor' ) );

		$data = $this->query_rows(
			array(
				'trait'              => $fixture['collection_id'],
				'context'            => 'edit',
				PublishedView::PARAM => self::view_token( $page_id, $fixture['collection_id'] ),
			)
		)->get_data();

		$this->assertSame( array( $fixture['field_id'], $other ), array_column( $data['fields'], 'id' ) );
		foreach ( array( 'created_by', 'created_by_id', 'modified_by', 'modified_by_id', 'cortext_frozen', 'cover' ) as $key ) {
			$this->assertArrayHasKey( $key, $data['rows'][0] );
		}
	}

	public function test_place_rows_carry_their_coordinates(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture  = $this->create_collection_fixture( 'offices', PlaceValue::TYPE );
		$field_id = $fixture['field_id'];
		$this->create_row_fixture(
			$fixture['collection_id'],
			'Madrid office',
			'private',
			array(
				"field-{$field_id}"                  => 'Puerta del Sol',
				PlaceValue::coords_key( $field_id )  => '40.4168,-3.7038',
				PlaceValue::address_key( $field_id ) => 'Madrid',
			)
		);
		$this->create_row_fixture( $fixture['collection_id'], 'Remote', 'private' );

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( 200, $response->get_status() );
		$meta = array_column( array_column( $response->get_data()['rows'], 'meta' ), null, "field-{$field_id}" );
		$this->assertSame( '40.4168,-3.7038', $meta['Puerta del Sol'][ PlaceValue::coords_key( $field_id ) ] );
		$this->assertSame( 'Madrid', $meta['Puerta del Sol'][ PlaceValue::address_key( $field_id ) ] );
		$this->assertSame( '', $meta[''][ PlaceValue::coords_key( $field_id ) ] );
	}

	public function test_default_context_uses_editor_row_statuses(): void {
		wp_set_current_user( $this->create_user( 'author' ) );

		$fixture = $this->create_collection_fixture( 'edit-visible-rows' );

		$this->create_row_fixture( $fixture['collection_id'], 'Visible row', 'publish' );
		$this->create_row_fixture( $fixture['collection_id'], 'Private row', 'private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Draft row', 'draft' );

		$response = $this->query_rows(
			array(
				'trait' => $fixture['collection_id'],
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data   = $response->get_data();
		$titles = array_map(
			static fn( array $row ): string => $row['title']['raw'],
			$data['rows']
		);
		sort( $titles );

		$this->assertSame( 3, $data['total'] );
		$this->assertSame(
			array( 'Draft row', 'Private row', 'Visible row' ),
			$titles
		);
	}

	public function test_trashed_collection_still_lists_its_trashed_rows(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$fixture = $this->create_collection_fixture( 'trashed-rows' );
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Trashed row', 'private' );
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_status' => 'trash',
			)
		);
		wp_update_post(
			array(
				'ID'          => $fixture['collection_id'],
				'post_status' => 'trash',
			)
		);

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 1, $response->get_data()['total'] );
		$this->assertSame( 'Trashed row', $response->get_data()['rows'][0]['title']['raw'] );
	}

	public function test_active_collection_leaves_trashed_rows_out(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$fixture = $this->create_collection_fixture( 'active-with-trashed-row' );
		$this->create_row_fixture( $fixture['collection_id'], 'Kept row', 'private' );
		$trashed = $this->create_row_fixture( $fixture['collection_id'], 'Trashed row', 'private' );
		wp_update_post(
			array(
				'ID'          => $trashed,
				'post_status' => 'trash',
			)
		);

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( 1, $response->get_data()['total'] );
		$this->assertSame( 'Kept row', $response->get_data()['rows'][0]['title']['raw'] );
	}

	public function test_archived_collection_still_lists_its_archived_rows(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		( new ArchiveCascade() )->register_status();

		$fixture = $this->create_collection_fixture( 'archived-rows' );
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Archived row', 'private' );
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		wp_update_post(
			array(
				'ID'          => $fixture['collection_id'],
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 1, $response->get_data()['total'] );
		$this->assertSame( 'Archived row', $response->get_data()['rows'][0]['title']['raw'] );
	}

	public function test_active_collection_leaves_archived_rows_out(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		( new ArchiveCascade() )->register_status();

		$fixture = $this->create_collection_fixture( 'active-with-archived-row' );
		$this->create_row_fixture( $fixture['collection_id'], 'Kept row', 'private' );
		$archived = $this->create_row_fixture( $fixture['collection_id'], 'Archived row', 'private' );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( 1, $response->get_data()['total'] );
		$this->assertSame( 'Kept row', $response->get_data()['rows'][0]['title']['raw'] );
	}

	public function test_view_context_rejects_unpublished_collection(): void {
		wp_set_current_user( 0 );

		$fixture = $this->create_collection_fixture( 'private-rows', 'text', 'private' );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'view',
			)
		);

		// `private` collection rejects anonymous read with 401/403 depending on
		// `rest_authorization_required_code`.
		$this->assertGreaterThanOrEqual( 400, $response->get_status() );
	}

	public function test_a_collections_password_covers_its_rows(): void {
		$fixture       = $this->create_relation_rollup_fixture( 'password' );
		$collection_id = (int) get_post_meta( $fixture['relation_field_id'], 'related_collection_id', true );
		wp_update_post(
			array(
				'ID'            => $collection_id,
				'post_status'   => 'publish',
				'post_password' => 'secret',
			)
		);
		foreach ( array( $fixture['source_collection_id'], $fixture['source_row_id'] ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_status' => 'publish',
				)
			);
		}
		$other_page = $this->create_page_showing( $collection_id, null );
		$elsewhere  = self::view_token( $other_page, $collection_id );
		$rows       = fn( string $token ): \WP_REST_Response => $this->query_rows(
			array(
				'trait'              => $collection_id,
				'context'            => 'view',
				PublishedView::PARAM => $token,
			)
		);
		$linked     = function () use ( $fixture ): array {
			$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$fixture['source_row_id']}" );
			return rest_do_request( $request )->get_data()['cortext_hydrated_meta'];
		};

		foreach ( array( 0, $this->create_user( 'subscriber' ) ) as $user_id ) {
			wp_set_current_user( $user_id );
			$this->assertContains( $rows( '' )->get_status(), array( 401, 403 ) );
			$this->assertContains( $rows( $elsewhere )->get_status(), array( 401, 403 ) );
			$this->assertSame( array(), $linked()[ "field-{$fixture['relation_field_id']}" ] );
			$this->assertSame( 0, $linked()[ "field-{$fixture['sum_field_id']}" ] );
		}

		// Its page signs the requests once the password is in.
		wp_set_current_user( 0 );
		require_once ABSPATH . WPINC . '/class-phpass.php';
		$_COOKIE[ 'wp-postpass_' . COOKIEHASH ] = ( new \PasswordHash( 8, true ) )->HashPassword( 'secret' );
		$own                                    = self::view_token( $collection_id, $collection_id );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );
		$this->assertSame( 200, $rows( $own )->get_status() );

		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertSame( 200, $rows( $elsewhere )->get_status() );
		$this->assertSame( array( 'Private documents' ), array_column( array_column( $linked()[ "field-{$fixture['relation_field_id']}" ], 'title' ), 'raw' ) );
	}

	public function test_view_context_rejects_private_collection_owned_by_another_author(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'protected-view', 'text', 'private' );
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'view',
			)
		);

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_rejects_nonexistent_collection(): void {
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = $this->query_rows( array( 'trait' => 99999 ) );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_rejects_non_collection_post(): void {
		wp_set_current_user( $this->create_user( 'author' ) );

		$post_id = wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Regular post',
			)
		);

		$response = $this->query_rows( array( 'trait' => $post_id ) );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_core_rest_legacy_create_validates_collection_before_insert(): void {
		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		$fixture  = $this->create_collection_fixture( 'legacy-create' );
		$document = new Document();
		add_filter(
			'rest_pre_insert_' . Document::POST_TYPE,
			array( $document, 'validate_membership_update' ),
			9,
			2
		);
		add_action(
			'rest_after_insert_' . Document::POST_TYPE,
			array( $document, 'assign_trait_from_request' ),
			10,
			3
		);
		$valid_request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$valid_request->set_param( 'title', 'Valid legacy row' );
		$valid_request->set_param( 'status', 'private' );
		$valid_request->set_param( 'cortext_trait', $fixture['collection_id'] );

		$valid_response = rest_do_request( $valid_request );

		$this->assertSame( 201, $valid_response->get_status() );
		$row_id  = (int) $valid_response->get_data()['id'];
		$term_id = TraitTaxonomy::term_id_for_trait( $fixture['collection_id'] );
		$this->assertTrue( has_term( $term_id, TraitTaxonomy::TAXONOMY, $row_id ) );

		wp_set_current_user( $this->create_user( 'author' ) );
		$before            = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'draft', 'private', 'publish' ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
			)
		);
		$forbidden_request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$forbidden_request->set_param( 'title', 'Forbidden legacy row' );
		$forbidden_request->set_param( 'status', 'private' );
		$forbidden_request->set_param( 'cortext_trait', $fixture['collection_id'] );

		$forbidden_response = rest_do_request( $forbidden_request );
		$after              = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'draft', 'private', 'publish' ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
			)
		);

		$this->assertSame( 403, $forbidden_response->get_status() );
		$this->assertSame(
			'cortext_membership_collection_forbidden',
			$forbidden_response->get_data()['code']
		);
		$this->assertCount( count( $before ), $after, 'Validation must run before core inserts a document.' );
	}

	public function test_response_shape(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'shape' );

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertArrayHasKey( 'rows', $data );
		$this->assertArrayHasKey( 'total', $data );
		$this->assertArrayHasKey( 'totalPages', $data );
		$this->assertArrayHasKey( 'collection', $data );
		$this->assertArrayHasKey( 'fields', $data );
		$this->assertArrayNotHasKey( 'calculations', $data );
	}

	public function test_query_rows_returns_calculations_for_full_result_set_with_paged_rows(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture   = $this->create_collection_fixture( 'calculations', 'number' );
		$score_id  = $fixture['field_id'];
		$status_id = $this->create_collection_field( $fixture['collection_id'], 'Status', 'text' );
		$notes_id  = $this->create_collection_field( $fixture['collection_id'], 'Notes', 'text' );
		$due_id    = $this->create_collection_field( $fixture['collection_id'], 'Due', 'date' );

		$this->create_row_fixture(
			$fixture['collection_id'],
			'Alpha row',
			'private',
			array(
				"field-{$score_id}"  => 10,
				"field-{$status_id}" => 'Alpha',
				"field-{$due_id}"    => '2026-02-01',
			)
		);
		$this->create_row_fixture(
			$fixture['collection_id'],
			'Beta row',
			'private',
			array(
				"field-{$score_id}"  => 20,
				"field-{$status_id}" => 'Beta',
				"field-{$notes_id}"  => 'Filled',
				"field-{$due_id}"    => '2026-01-01',
			)
		);
		$this->create_row_fixture(
			$fixture['collection_id'],
			'Gamma row',
			'private',
			array(
				"field-{$score_id}"  => 30,
				"field-{$status_id}" => 'Alpha',
				"field-{$due_id}"    => '2026-03-01',
			)
		);

		$response = $this->query_rows(
			array(
				'trait'        => $fixture['collection_id'],
				'per_page'     => 1,
				'calculations' => array(
					"field-{$score_id}"  => 'sum',
					"field-{$status_id}" => 'countUnique',
					"field-{$notes_id}"  => 'percentEmpty',
					"field-{$due_id}"    => 'min',
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertCount( 1, $data['rows'] );
		$this->assertSame( 3, $data['total'] );
		$this->assertSame( 60.0, $data['calculations'][ "field-{$score_id}" ]['value'] );
		$this->assertSame( 2, $data['calculations'][ "field-{$status_id}" ]['value'] );
		$this->assertEqualsWithDelta( 2 / 3, $data['calculations'][ "field-{$notes_id}" ]['value'], 0.00001 );
		$this->assertSame( '2026-01-01', $data['calculations'][ "field-{$due_id}" ]['value'] );
	}

	public function test_person_calculations_count_guests_like_the_cell(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-calc', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$guest_row = $this->create_row_for_collection( $fixture['collection_id'], 'Guest only' );
		$gone_row  = $this->create_row_for_collection( $fixture['collection_id'], 'Deleted user only' );
		$this->create_row_for_collection( $fixture['collection_id'], 'Nobody' );
		update_post_meta( $guest_row, PersonGuests::key( $person_id ), '[{"name":"Rosa"}]' );
		add_post_meta( $gone_row, "field-{$person_id}", 999999 );

		$response = $this->query_rows(
			array(
				'trait'        => $fixture['collection_id'],
				'per_page'     => 1,
				'calculations' => array( "field-{$person_id}" => 'notEmpty' ),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 1, $response->get_data()['calculations'][ "field-{$person_id}" ]['value'] );
	}

	public function test_query_rows_skips_calculations_the_field_does_not_offer(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'badcalc', 'text' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );

		$response = $this->query_rows(
			array(
				'trait'        => $fixture['collection_id'],
				'calculations' => array(
					"field-{$fixture['field_id']}" => 'sum',
					'field-999999'                 => 'count',
					'title'                        => 'count',
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertCount( 1, $data['rows'] );
		$this->assertSame( array( 'title' ), array_keys( $data['calculations'] ) );
	}

	public function test_query_rows_counts_rows_for_a_page_past_the_end(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'past-end' );
		$this->create_row_fixture( $fixture['collection_id'], 'First', 'private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Second', 'private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Third', 'private' );

		// WP_Query leaves found_posts at 0 when a page comes back empty. The
		// in-memory store counts anyway, so put core's behavior back.
		$empty_page_counts_nothing = static function ( $posts, \WP_Query $query ) {
			if ( array() === $posts ) {
				$query->found_posts   = 0;
				$query->max_num_pages = 0;
			}
			return $posts;
		};
		add_filter( 'posts_pre_query', $empty_page_counts_nothing, 11, 2 );
		try {
			foreach ( array( 'full', 'ids' ) as $shape ) {
				$response = $this->query_rows(
					array(
						'trait'    => $fixture['collection_id'],
						'shape'    => $shape,
						'per_page' => 2,
						'page'     => 3,
					)
				);

				$this->assertSame( 200, $response->get_status() );
				$data = $response->get_data();
				$this->assertSame( array(), $data[ 'full' === $shape ? 'rows' : 'ids' ] );
				$this->assertSame( 3, $data['total'], $shape );
				$this->assertSame( 2, $data['totalPages'], $shape );
			}
		} finally {
			remove_filter( 'posts_pre_query', $empty_page_counts_nothing, 11 );
		}
	}

	public function test_ids_shape_returns_paginated_ids_and_totals(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'ids-shape' );

		$first  = $this->create_row_fixture( $fixture['collection_id'], 'Private row', 'private' );
		$second = $this->create_row_fixture( $fixture['collection_id'], 'Draft row', 'draft' );
		$this->create_row_fixture( $fixture['collection_id'], 'Published row', 'publish' );

		$response = $this->query_rows(
			array(
				'trait'    => $fixture['collection_id'],
				'shape'    => 'ids',
				'per_page' => 2,
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertSame( array( $first, $second ), $data['ids'] );
		$this->assertSame( 3, $data['total'] );
		$this->assertSame( 2, $data['totalPages'] );
		$this->assertArrayNotHasKey( 'rows', $data );
		$this->assertArrayNotHasKey( 'fields', $data );
		$this->assertArrayNotHasKey( 'calculations', $data );
	}

	public function test_ids_shape_returns_same_calculations_as_full_rows(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture   = $this->create_collection_fixture( 'ids-calculations', 'number' );
		$score_id  = $fixture['field_id'];
		$status_id = $this->create_collection_field( $fixture['collection_id'], 'Status', 'text' );
		$notes_id  = $this->create_collection_field( $fixture['collection_id'], 'Notes', 'text' );
		$due_id    = $this->create_collection_field( $fixture['collection_id'], 'Due', 'date' );

		$this->create_row_fixture(
			$fixture['collection_id'],
			'Alpha row',
			'private',
			array(
				"field-{$score_id}"  => 10,
				"field-{$status_id}" => 'Alpha',
				"field-{$due_id}"    => '2026-02-01',
			)
		);
		$this->create_row_fixture(
			$fixture['collection_id'],
			'Beta row',
			'private',
			array(
				"field-{$score_id}"  => 20,
				"field-{$status_id}" => 'Beta',
				"field-{$notes_id}"  => 'Filled',
				"field-{$due_id}"    => '2026-01-01',
			)
		);
		$this->create_row_fixture(
			$fixture['collection_id'],
			'Gamma row',
			'private',
			array(
				"field-{$score_id}"  => 30,
				"field-{$status_id}" => 'Alpha',
				"field-{$due_id}"    => '2026-03-01',
			)
		);

		$params = array(
			'trait'        => $fixture['collection_id'],
			'per_page'     => 1,
			'calculations' => array(
				"field-{$score_id}"  => 'sum',
				"field-{$status_id}" => 'countUnique',
				"field-{$notes_id}"  => 'percentEmpty',
				"field-{$due_id}"    => 'min',
			),
		);

		$full = $this->query_rows( $params );
		$ids  = $this->query_rows( array_merge( $params, array( 'shape' => 'ids' ) ) );

		$this->assertSame( 200, $full->get_status() );
		$this->assertSame( 200, $ids->get_status() );

		$ids_data = $ids->get_data();
		$this->assertCount( 1, $ids_data['ids'] );
		$this->assertSame( 3, $ids_data['total'] );

		// Calculations cover the whole scope, so paging to one row per page must
		// not change them, and neither must the response shape.
		$this->assertSame( 60.0, $ids_data['calculations'][ "field-{$score_id}" ]['value'] );
		$this->assertSame( $full->get_data()['calculations'], $ids_data['calculations'] );
	}

	public function test_ids_shape_requires_edit_context(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'ids-context', 'text', 'publish' );

		$page_id = $this->create_page_showing( $fixture['collection_id'], null );

		$response = $this->query_public_rows( $fixture['collection_id'], $page_id, array( 'shape' => 'ids' ) );

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_view_context_takes_nothing_but_the_page_from_a_request(): void {
		wp_set_current_user( 0 );
		$fixture  = $this->create_collection_fixture( 'view-params', 'number', 'publish' );
		$field_id = $fixture['field_id'];

		$cases   = array(
			'search'       => 'alpha',
			'filters'      => array(
				array(
					'field'    => "field-{$field_id}",
					'operator' => 'isEmpty',
				),
			),
			'calculations' => array( "field-{$field_id}" => 'sum' ),
			'view'         => array( 'filters' => array( array( 'field' => 'title' ) ) ),
			'sort'         => array( 'field' => 'title' ),
			'group'        => array( 'field' => 'title' ),
			'include'      => array( 1 ),
			'fields'       => array( "field-{$field_id}" ),
		);
		$page_id = $this->create_page_showing( $fixture['collection_id'], null );
		foreach ( $cases + array( 'a view slug' => '*' ) as $param => $value ) {
			$response = $this->query_public_rows( $fixture['collection_id'], $page_id, array( 'a view slug' === $param ? 'view' : $param => $value ) );

			$this->assertSame( 400, $response->get_status(), $param );
			$this->assertSame( 'cortext_rows_param_requires_edit_context', $response->as_error()->get_error_code(), $param );
		}
	}

	public function test_view_context_accepts_empty_params(): void {
		wp_set_current_user( 0 );
		$fixture  = $this->create_collection_fixture( 'view-sort', 'number', 'publish' );
		$field_id = $fixture['field_id'];
		$this->create_row_fixture( $fixture['collection_id'], 'Low', 'publish', array( "field-{$field_id}" => '1' ) );
		$this->create_row_fixture( $fixture['collection_id'], 'High', 'publish', array( "field-{$field_id}" => '2' ) );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( "field-{$field_id}" ) ) );
		wp_set_current_user( 0 );

		$response = $this->query_public_rows(
			$fixture['collection_id'],
			$page_id,
			array(
				'search'       => '',
				'filters'      => array(),
				'calculations' => array(),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 2, $response->get_data()['total'] );
	}

	public function test_edit_context_rejects_more_than_25_filters(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'filter-cap', 'text' );
		$filter  = array(
			'field'    => "field-{$fixture['field_id']}",
			'operator' => 'is',
			'value'    => 'alpha',
		);

		$allowed = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'filters' => array_fill( 0, 25, $filter ),
			)
		);
		$this->assertSame( 200, $allowed->get_status() );

		$rejected = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'filters' => array_fill( 0, 26, $filter ),
			)
		);
		$this->assertSame( 400, $rejected->get_status() );
		$this->assertSame( 'cortext_too_many_filters', $rejected->as_error()->get_error_code() );
	}

	public function test_edit_context_keeps_search_filters_and_calculations(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture  = $this->create_collection_fixture( 'edit-params', 'number' );
		$field_id = $fixture['field_id'];

		$response = $this->query_rows(
			array(
				'trait'        => $fixture['collection_id'],
				'search'       => 'Alpha alpha row',
				'filters'      => array(
					array(
						'field'    => "field-{$field_id}",
						'operator' => 'lessThan',
						'value'    => 10,
					),
				),
				'calculations' => array( "field-{$field_id}" => 'sum' ),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertArrayHasKey( "field-{$field_id}", $response->get_data()['calculations'] );
	}

	public function test_rejects_group_by_a_field_the_server_cannot_order(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'group-multiselect', 'multiselect' );

		$response = $this->query_rows(
			array(
				'trait' => $fixture['collection_id'],
				'group' => array( 'field' => 'field-' . $fixture['field_id'] ),
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_invalid_sort_field', $response->get_data()['code'] );
	}

	public function test_ids_shape_allows_larger_pages_than_full_rows(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'ids-large-page' );

		$ids_response = $this->query_rows(
			array(
				'trait'    => $fixture['collection_id'],
				'shape'    => 'ids',
				'per_page' => 101,
			)
		);
		$this->assertSame( 200, $ids_response->get_status() );

		$full_response = $this->query_rows(
			array(
				'trait'    => $fixture['collection_id'],
				'per_page' => 101,
			)
		);
		$this->assertSame( 400, $full_response->get_status() );
	}

	public function test_ids_shape_reads_from_field_value_index_when_available(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'ids-index' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row one', 'private' );
		$this->create_row_fixture( $fixture['collection_id'], 'Row two', 'private' );

		// build_plan() only selects the index path when the sort uses an indexed
		// field.
		$params = array(
			'trait' => $fixture['collection_id'],
			'shape' => 'ids',
			'sort'  => array(
				'field'     => 'field-' . $fixture['field_id'],
				'direction' => 'asc',
			),
		);

		$fallback = $this->query_rows( $params );
		$this->assertSame( 200, $fallback->get_status() );
		$this->assertCount( 2, $fallback->get_data()['ids'] );

		// WorDBless cannot run the sidecar aggregate SQL, so the indexed path
		// returns no rows here. This distinguishes it from the two-row fallback.
		$this->with_readable_index(
			function () use ( $params ): void {
				$response = $this->query_rows( $params );
				$this->assertSame( 200, $response->get_status() );
				$data = $response->get_data();
				$this->assertSame( array(), $data['ids'] );
				$this->assertSame( 0, $data['total'] );
				$this->assertSame( 0, $data['totalPages'] );
			}
		);
	}

	public function test_wp_v2_row_records_include_cover_and_normalized_hydrated_meta(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'wpv2-hydrated', 'number' );
		$select  = $this->add_field_to_collection(
			$fixture['collection_id'],
			'select',
			array(
				'options' => wp_json_encode(
					array(
						array( 'value' => 'Alpha' ),
						array( 'value' => 'Beta' ),
					)
				),
			)
		);
		$multi   = $this->add_field_to_collection(
			$fixture['collection_id'],
			'multiselect',
			array(
				'options' => wp_json_encode(
					array(
						array( 'value' => 'Alpha' ),
						array( 'value' => 'Gamma' ),
					)
				),
			)
		);
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Hydrated row', 'private' );

		add_post_meta( $row_id, 'field-' . $fixture['field_id'], '7.5' );
		add_post_meta( $row_id, 'field-' . $select, 'Beta, Alpha' );
		add_post_meta( $row_id, 'field-' . $multi, 'Alpha; Missing; Gamma' );

		$attachment_id = $this->create_attachment_fixture();
		update_post_meta( $row_id, '_thumbnail_id', $attachment_id );
		update_post_meta( $attachment_id, '_wp_attachment_image_alt', 'Cover alt' );

		$image_filter = static function ( $downsize, int $image_id ) use ( $attachment_id ) {
			if ( $image_id !== $attachment_id ) {
				return $downsize;
			}
			return array( 'https://example.test/cover.jpg', 1200, 800, false );
		};

		add_filter( 'image_downsize', $image_filter, 10, 2 );
		try {
			$single = $this->get_document_record( $row_id );
			$list   = $this->get_document_record_from_list( $row_id );
		} finally {
			remove_filter( 'image_downsize', $image_filter, 10 );
		}

		foreach ( array( $single, $list ) as $record ) {
			$this->assertSame( 7.5, $record['cortext_hydrated_meta'][ 'field-' . $fixture['field_id'] ] );
			$this->assertSame( 'Beta', $record['cortext_hydrated_meta'][ 'field-' . $select ] );
			$this->assertSame( array( 'Alpha', 'Gamma' ), $record['cortext_hydrated_meta'][ 'field-' . $multi ] );
			$this->assertSame(
				array(
					'id'  => $attachment_id,
					'url' => 'https://example.test/cover.jpg',
					'alt' => 'Cover alt',
				),
				$record['cover']
			);
		}
	}

	public function test_wp_v2_fields_projection_skips_unrequested_row_enrichment(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'wpv2-projected', 'number' );
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Projected row', 'private' );

		add_post_meta( $row_id, 'field-' . $fixture['field_id'], '7.5' );
		update_post_meta( $row_id, '_modified_by', get_current_user_id() );
		update_post_meta( $row_id, '_thumbnail_id', $this->create_attachment_fixture() );

		$observed_keys = array();
		$meta_filter   = static function ( $value, int $object_id, string $meta_key ) use ( &$observed_keys, $row_id ) {
			if ( $row_id === $object_id ) {
				$observed_keys[] = $meta_key;
			}
			return $value;
		};

		add_filter( 'get_post_metadata', $meta_filter, 10, 3 );
		try {
			$record = $this->get_document_record( $row_id, 'id,link,title' );
		} finally {
			remove_filter( 'get_post_metadata', $meta_filter, 10 );
		}

		$this->assertSame( array( 'id', 'link', 'title' ), array_keys( $record ) );
		$this->assertNotContains( 'field-' . $fixture['field_id'], $observed_keys );
		$this->assertNotContains( '_modified_by', $observed_keys );
		$this->assertNotContains( '_thumbnail_id', $observed_keys );
	}

	public function test_wp_v2_record_says_who_created_and_edited_a_page(): void {
		$author = $this->create_user( 'author' );
		$editor = $this->create_user( 'editor' );
		wp_set_current_user( $author );
		$page_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Plain page',
				'post_status' => 'publish',
				'post_author' => $author,
			)
		);
		update_post_meta( $page_id, DocumentLastEditor::META_KEY, $editor );

		$record = $this->get_document_record( $page_id );

		$this->assertSame( $author, $record['created_by_id'] );
		$this->assertSame( get_userdata( $author )->display_name, $record['created_by'] );
		$this->assertSame( $editor, $record['modified_by_id'] );
		$this->assertSame( get_userdata( $editor )->display_name, $record['modified_by'] );
		$this->assertNotSame( '', $record['created_at'] );
		$this->assertNotSame( '', $record['modified_at'] );
		$this->assertArrayNotHasKey( 'cover', $record );

		$request  = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$page_id}" );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );
		$this->assertArrayNotHasKey( 'created_by', $response->get_data() );
		$this->assertArrayNotHasKey( 'modified_at', $response->get_data() );
	}

	public function test_wp_v2_row_format_context_is_fresh_for_each_request(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'wpv2-fresh-context', 'number' );
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Converted row', 'private' );
		$key     = 'field-' . $fixture['field_id'];

		add_post_meta( $row_id, $key, '7.5' );
		$first = $this->get_document_record( $row_id, 'cortext_hydrated_meta' );
		$this->assertSame( 7.5, $first['cortext_hydrated_meta'][ $key ] );

		update_post_meta( $fixture['field_id'], 'type', 'text' );

		$second = $this->get_document_record( $row_id, 'cortext_hydrated_meta' );
		$this->assertSame( '7.5', $second['cortext_hydrated_meta'][ $key ] );
	}

	public function test_field_definitions_in_response(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture  = $this->create_collection_fixture( 'fielddef', 'number' );
		$relation = $this->add_field_to_collection( $fixture['collection_id'], 'relation' );
		$files    = $this->add_field_to_collection( $fixture['collection_id'], 'files' );
		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$fields = $response->get_data()['fields'];
		$this->assertNotEmpty( $fields );
		$by_id = array_column( $fields, null, 'id' );
		$this->assertArrayHasKey( $fixture['field_id'], $by_id );
		$this->assertSame( 'number', $by_id[ $fixture['field_id'] ]['type'] );
		$this->assertTrue( $by_id[ $fixture['field_id'] ]['sortable'] );
		$this->assertTrue( $by_id[ $relation ]['sortable'] );
		$this->assertFalse( $by_id[ $files ]['sortable'] );
	}

	public function test_field_definitions_tell_a_status_from_a_select(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture   = $this->create_collection_fixture( 'statusdef', 'select' );
		$status_id = $this->add_field_to_collection(
			$fixture['collection_id'],
			'select',
			array( OptionGroups::META_KEY => '1' )
		);

		$by_id = array_column(
			$this->query_rows( array( 'trait' => $fixture['collection_id'] ) )->get_data()['fields'],
			null,
			'id'
		);

		$this->assertTrue( $by_id[ $status_id ]['statusGroups'] );
		$this->assertFalse( $by_id[ $fixture['field_id'] ]['statusGroups'] );
	}

	public function test_query_rows_materializes_formula_values(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture    = $this->create_collection_fixture( 'formulaval', 'number' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Invoice A' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Total', 'field("Score") * 2' );

		update_post_meta( $row_id, "field-{$fixture['field_id']}", '10' );
		update_post_meta( $row_id, "field-{$formula_id}", '-999' );

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 20.0, $data['rows'][0]['meta'][ "field-{$formula_id}" ] );
		$this->assertSame( 20.0, (float) get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_formula_reading_last_edited_by_follows_a_rest_save(): void {
		$author = $this->create_user( 'author' );
		$editor = $this->create_user( 'editor' );
		wp_set_current_user( $author );
		$fixture    = $this->create_collection_fixture( 'formula-last-editor', 'number' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Invoice A' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Editor', 'prop("Last edited by")' );

		// The two hooks whose order matters: recording the editor, and the
		// formula recompute that runs after a REST save.
		$last_editor  = new DocumentLastEditor();
		$document     = new Document();
		$after_insert = 'rest_after_insert_' . Document::POST_TYPE;
		$last_editor->register();
		add_action( $after_insert, array( $document, 'apply_meta_updates' ), 20, 3 );

		try {
			wp_set_current_user( $editor );
			$request = new WP_REST_Request( 'POST', "/wp/v2/crtxt_documents/{$row_id}" );
			$request->set_body_params( array( 'meta' => array( "field-{$fixture['field_id']}" => '10' ) ) );
			// A full response recomputes the formulas again while it is built.
			$request->set_param( '_fields', 'id' );
			$response = rest_do_request( $request );
		} finally {
			remove_action( 'save_post_' . Document::POST_TYPE, array( $last_editor, 'record' ) );
			remove_action( $after_insert, array( $document, 'apply_meta_updates' ), 20 );
		}

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			get_userdata( $editor )->display_name,
			get_post_meta( $row_id, "field-{$formula_id}", true )
		);
	}

	public function test_recompute_row_only_writes_changed_formula_values(): void {
		$fixture    = $this->create_collection_fixture( 'formula-unchanged', 'number' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Invoice A' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Total', 'field("Score") * 2' );
		$key        = "field-{$formula_id}";

		update_post_meta( $row_id, "field-{$fixture['field_id']}", '10' );
		// MySQL hands meta back as strings, while the formula computes `20.0`.
		update_post_meta( $row_id, $key, '20' );

		$writes = 0;
		$count  = static function ( $meta_id, $object_id, $meta_key ) use ( &$writes, $key ): void {
			if ( $key === $meta_key ) {
				++$writes;
			}
		};
		add_action( 'updated_post_meta', $count, 10, 3 );

		FormulaMaterializer::recompute_row( $fixture['collection_id'], $row_id );
		$this->assertSame( 0, $writes );

		update_post_meta( $row_id, "field-{$fixture['field_id']}", '11' );
		FormulaMaterializer::recompute_row( $fixture['collection_id'], $row_id );
		remove_action( 'updated_post_meta', $count, 10 );

		$this->assertSame( 1, $writes );
		$this->assertSame( 22.0, (float) get_post_meta( $row_id, $key, true ) );
	}

	public function test_query_rows_renders_a_flagged_rollup_empty(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$source = $this->create_collection_fixture( 'rollupsource', 'text' );
		$target = $this->create_collection_fixture( 'rolluptarget', 'number' );

		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$rollup_id   = $this->add_field_to_collection(
			$source['collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $relation_id,
				'rollup_target_field_id'   => (string) $target['field_id'],
				'rollup_aggregator'        => 'sum',
				'rollup_target_type'       => 'number',
			)
		);

		$row_id = $this->create_row_for_collection( $source['collection_id'], 'Project A' );
		foreach ( array( '10', '20' ) as $amount ) {
			$target_row_id = $this->create_row_for_collection( $target['collection_id'], "Invoice {$amount}" );
			update_post_meta( $target_row_id, "field-{$target['field_id']}", $amount );
			add_post_meta( $row_id, "field-{$relation_id}", (string) $target_row_id );
		}

		$data = $this->query_rows( array( 'trait' => $source['collection_id'] ) )->get_data();
		$this->assertSame( 30.0, (float) $data['rows'][0]['meta'][ "field-{$rollup_id}" ] );

		update_post_meta( $rollup_id, 'rollup_invalid', 'target_must_be_number' );

		$data = $this->query_rows( array( 'trait' => $source['collection_id'] ) )->get_data();
		$this->assertNull( $data['rows'][0]['meta'][ "field-{$rollup_id}" ] );
	}

	public function test_query_rows_reads_date_ranges_and_widens_date_rollups_and_calculations(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$source = $this->create_collection_fixture( 'rangesource', 'text' );
		$target = $this->create_collection_fixture( 'rangetarget', 'date' );

		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$rollups     = array();
		foreach ( array( 'earliest', 'latest', 'date_range' ) as $aggregator ) {
			$rollups[ $aggregator ] = $this->add_field_to_collection(
				$source['collection_id'],
				'rollup',
				array(
					'rollup_relation_field_id' => (string) $relation_id,
					'rollup_target_field_id'   => (string) $target['field_id'],
					'rollup_aggregator'        => $aggregator,
					'rollup_target_type'       => 'date',
				)
			);
		}

		$row_id = $this->create_row_for_collection( $source['collection_id'], 'Trip' );
		foreach ( array( '2026-03-05', '2026-03-01/2026-03-20' ) as $value ) {
			$target_row_id = $this->create_row_for_collection( $target['collection_id'], "Leg {$value}" );
			update_post_meta( $target_row_id, "field-{$target['field_id']}", $value );
			add_post_meta( $row_id, "field-{$relation_id}", (string) $target_row_id );
		}

		$meta = $this->query_rows( array( 'trait' => $source['collection_id'] ) )->get_data()['rows'][0]['meta'];
		$this->assertSame( '2026-03-01', $meta[ "field-{$rollups['earliest']}" ] );
		$this->assertSame( '2026-03-20', $meta[ "field-{$rollups['latest']}" ] );
		$this->assertSame(
			array(
				'start' => '2026-03-01',
				'end'   => '2026-03-20',
			),
			$meta[ "field-{$rollups['date_range']}" ]
		);

		$data   = $this->query_rows(
			array(
				'trait'        => $target['collection_id'],
				'calculations' => array( "field-{$target['field_id']}" => 'max' ),
			)
		)->get_data();
		$values = array_map( static fn( $row ) => $row['meta'][ "field-{$target['field_id']}" ], $data['rows'] );
		$this->assertContains( '2026-03-01/2026-03-20', $values );
		$this->assertSame( '2026-03-20', $data['calculations'][ "field-{$target['field_id']}" ]['value'] );
	}

	public function test_former_date_ranges_read_as_text_keep_both_ends(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'formerdates', 'text' );
		update_post_meta( $fixture['field_id'], 'prior_date_format', 'F j, Y' );
		// West of UTC, so a day formatted from UTC midnight would slip back.
		update_option( 'timezone_string', 'America/New_York' );
		$this->create_row_fixture( $fixture['collection_id'], 'Trip', 'private', array( "field-{$fixture['field_id']}" => '2026-06-01/2026-06-19' ) );
		$this->create_row_fixture( $fixture['collection_id'], 'Day', 'private', array( "field-{$fixture['field_id']}" => '2026-06-05' ) );

		$values = array_map(
			static fn( array $row ): string => $row['meta'][ "field-{$fixture['field_id']}" ],
			$this->query_rows( array( 'trait' => $fixture['collection_id'] ) )->get_data()['rows']
		);

		delete_option( 'timezone_string' );

		$this->assertContains( 'June 1, 2026 - June 19, 2026', $values );
		$this->assertContains( 'June 5, 2026', $values );
	}

	public function test_text_that_is_not_a_date_comes_back_when_the_type_does(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		( new FieldsController() )->register_routes();
		$fixture = $this->create_collection_fixture( 'neverdates', 'text' );
		$key     = "field-{$fixture['field_id']}";
		$texts   = array( '0.00', '-3', 'Dec 5', '8/10', '5 December 2026' );
		foreach ( $texts as $text ) {
			$this->create_row_fixture( $fixture['collection_id'], $text, 'private', array( $key => $text ) );
		}
		$values_as = function ( string $type ) use ( $fixture, $key ): array {
			$request = new WP_REST_Request( 'POST', "/cortext/v1/fields/{$fixture['field_id']}/convert" );
			$request->set_param( 'type', $type );
			$this->assertSame( 200, rest_do_request( $request )->get_status() );
			$rows = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) )->get_data()['rows'];
			return array_column( array_column( $rows, 'meta' ), $key );
		};

		$this->assertEqualsCanonicalizing( array( '', '', '', '', '2026-12-05' ), $values_as( 'date' ) );
		$this->assertEqualsCanonicalizing( $texts, $values_as( 'text' ) );
	}

	public function test_recomputing_collection_formulas_includes_archived_rows(): void {
		( new ArchiveCascade() )->register_status();

		$fixture    = $this->create_collection_fixture( 'formula-archived', 'number' );
		$row_id     = $this->create_row_fixture(
			$fixture['collection_id'],
			'Archived invoice',
			Documents::STATUS_ARCHIVED,
			array( "field-{$fixture['field_id']}" => '10' )
		);
		$formula_id = $this->create_formula_field(
			$fixture['collection_id'],
			'Total',
			'field("Score") * 2'
		);

		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $row_id ) );
		$this->assertSame( 20.0, (float) get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_core_rest_row_updates_recompute_formula_values(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture    = $this->create_collection_fixture( 'formularest', 'number' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Invoice A' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Total', 'field("Score") * 2' );

		$document = new Document();
		$document->register_field_meta();
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $document, 'prepare_meta_updates' ), 10, 2 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $document, 'apply_meta_updates' ), 20, 3 );

		$request = new WP_REST_Request( 'PUT', "/wp/v2/crtxt_documents/{$row_id}" );
		$request->set_param( 'id', $row_id );
		$request->set_param(
			'meta',
			array(
				"field-{$fixture['field_id']}" => '15',
				"field-{$formula_id}"          => '999',
			)
		);
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 30.0, (float) get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_rest_prepare_row_hydrates_formula_values(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture    = $this->create_collection_fixture( 'formulahydrate', 'number' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Invoice A' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Total', 'field("Score") + 5' );

		update_post_meta( $row_id, "field-{$fixture['field_id']}", '10' );

		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$row_id}" );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'context', 'edit' );
		$response = rest_do_request( $request );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 15.0, $data['cortext_hydrated_meta'][ "field-{$formula_id}" ] );
	}

	public function test_core_rest_row_updates_recompute_formulas_for_secondary_membership(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$primary   = $this->create_collection_fixture( 'primary-formula', 'number' );
		$secondary = $this->create_collection_fixture( 'secondary-formula', 'number' );
		$row_id    = $this->create_row_for_collection( $primary['collection_id'], 'Shared invoice' );
		$this->add_membership( $row_id, $secondary['collection_id'] );
		$formula_id = $this->create_formula_field(
			$secondary['collection_id'],
			'Secondary total',
			'field("Score") * 2'
		);

		$document = new Document();
		$document->register_field_meta();
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $document, 'prepare_meta_updates' ), 10, 2 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $document, 'apply_meta_updates' ), 20, 3 );

		$request = new WP_REST_Request( 'PUT', "/wp/v2/crtxt_documents/{$row_id}" );
		$request->set_param( 'id', $row_id );
		$request->set_param(
			'meta',
			array( "field-{$secondary['field_id']}" => '15' )
		);
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 30.0, (float) get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_rest_prepare_row_hydrates_formulas_for_secondary_membership(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$primary   = $this->create_collection_fixture( 'primary-hydrate', 'number' );
		$secondary = $this->create_collection_fixture( 'secondary-hydrate', 'number' );
		$row_id    = $this->create_row_for_collection( $primary['collection_id'], 'Shared invoice' );
		$this->add_membership( $row_id, $secondary['collection_id'] );
		$formula_id = $this->create_formula_field(
			$secondary['collection_id'],
			'Secondary total',
			'field("Score") + 5'
		);
		update_post_meta( $row_id, "field-{$secondary['field_id']}", '10' );

		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$row_id}" );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'context', 'edit' );
		$response = rest_do_request( $request );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 15.0, $data['cortext_hydrated_meta'][ "field-{$formula_id}" ] );
	}

	public function test_rest_prepare_row_hides_hydrated_fields_from_uneditable_membership(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$protected  = $this->create_collection_fixture( 'protected-hydrate', 'number' );
		$formula_id = $this->create_formula_field(
			$protected['collection_id'],
			'Protected total',
			'field("Score") + 5'
		);
		wp_set_current_user( $this->create_user( 'author' ) );
		$own    = $this->create_collection_fixture( 'own-hydrate', 'number' );
		$row_id = $this->create_row_for_collection( $own['collection_id'], 'Shared invoice' );
		$this->add_membership( $row_id, $protected['collection_id'] );
		update_post_meta( $row_id, "field-{$protected['field_id']}", '10' );

		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$row_id}" );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'context', 'edit' );
		$response = rest_do_request( $request );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertArrayNotHasKey( "field-{$formula_id}", $data['cortext_hydrated_meta'] ?? array() );
	}

	public function test_formula_result_type_controls_sort_and_filter_schema(): void {
		$fixture    = $this->create_collection_fixture( 'formulaquery', 'number' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Total', 'field("Score") + 5' );
		$key        = "field-{$formula_id}";

		$query  = new RowsFilterQuery();
		$schema = $query->field_schema_for( $fixture['collection_id'] );

		$this->assertSame( 'number', $schema[ $key ]['type'] );
		$this->assertTrue(
			$query->validate_sort(
				array(
					'field'     => $key,
					'direction' => 'asc',
				),
				$schema,
				$fixture['collection_id']
			)
		);
		$this->assertIsArray(
			$query->compile_filters(
				array(
					array(
						'field'    => $key,
						'operator' => 'greaterThan',
						'value'    => 10,
					),
				),
				$schema,
				$fixture['collection_id']
			)
		);
	}

	public function test_volatile_formula_refresh_only_runs_when_query_needs_it(): void {
		$fixture    = $this->create_collection_fixture( 'formulanow', 'number' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Age', 'dateBetween(now(), prop("Created"), "days")' );
		$method     = new \ReflectionMethod( RowsController::class, 'query_needs_volatile_formula_materialization' );
		$method->setAccessible( true );
		$controller = new RowsController();

		$plain_request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$this->assertFalse( $method->invoke( $controller, $fixture['collection_id'], $plain_request ) );

		$sort_request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$sort_request->set_param(
			'sort',
			array(
				'field'     => "field-{$formula_id}",
				'direction' => 'asc',
			)
		);
		$this->assertTrue( $method->invoke( $controller, $fixture['collection_id'], $sort_request ) );

		$group_request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$group_request->set_param( 'group', array( 'field' => "field-{$formula_id}" ) );
		$this->assertTrue( $method->invoke( $controller, $fixture['collection_id'], $group_request ) );
	}

	public function test_failed_rows_query_returns_an_error_instead_of_no_rows(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_collection_fixture( 'rows-query-error', 'text' );
		$this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		$fail = static function ( $posts ) {
			$GLOBALS['wpdb']->last_error = 'Query execution was interrupted';
			return array();
		};

		add_filter( 'posts_results', $fail );
		try {
			$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );
		} finally {
			remove_filter( 'posts_results', $fail );
			$GLOBALS['wpdb']->last_error = '';
		}

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_rows_query_failed', $response->as_error()->get_error_code() );
		$this->assertSame( 200, $this->query_rows( array( 'trait' => $fixture['collection_id'] ) )->get_status() );
	}

	public function test_a_failed_later_page_isnt_hidden_by_the_count_that_follows(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_collection_fixture( 'rows-query-error-page', 'text' );
		$this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		// Only the page fails, and reads as an empty page with nothing found,
		// as it does on a real database. The count that follows works.
		$fail = static function ( $posts, $query ) {
			if ( 2 === (int) $query->get( 'paged' ) ) {
				$GLOBALS['wpdb']->last_error = 'Query execution was interrupted';
				$query->found_posts          = 0;
				return array();
			}
			return $posts;
		};
		// A real database clears the last error on every query; the test
		// database doesn't.
		$clear = static function ( $results ) {
			$GLOBALS['wpdb']->last_error = '';
			return $results;
		};

		add_filter( 'wordbless_wpdb_query_results', $clear );
		add_filter( 'the_posts', $fail, 10, 2 );
		try {
			$response = $this->query_rows(
				array(
					'trait' => $fixture['collection_id'],
					'page'  => 2,
				)
			);
		} finally {
			remove_filter( 'wordbless_wpdb_query_results', $clear );
			remove_filter( 'the_posts', $fail );
			$GLOBALS['wpdb']->last_error = '';
		}

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_rows_query_failed', $response->as_error()->get_error_code() );
	}

	public function test_failed_calculations_return_an_error_instead_of_empty_totals(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_collection_fixture( 'rows-query-error-totals', 'number' );
		$this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		// The totals read every row at once; only that query fails.
		$fail = static function ( $posts, $query ) {
			if ( -1 === (int) $query->get( 'posts_per_page' ) ) {
				$GLOBALS['wpdb']->last_error = 'Query execution was interrupted';
				return array();
			}
			return $posts;
		};

		add_filter( 'posts_results', $fail, 10, 2 );
		try {
			$response = $this->query_rows(
				array(
					'trait'        => $fixture['collection_id'],
					'context'      => 'edit',
					'calculations' => array( "field-{$fixture['field_id']}" => 'sum' ),
				)
			);
		} finally {
			remove_filter( 'posts_results', $fail );
			$GLOBALS['wpdb']->last_error = '';
		}

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_rows_query_failed', $response->as_error()->get_error_code() );
	}

	public function test_public_rollups_calculate_the_formulas_they_read_for_the_visitor(): void {
		$fixture = $this->live_order_fixture();
		$label   = $this->create_formula_field( $fixture['source'], 'Label', 'concat("Total ", format(prop("Relation").map(current.prop("Score")).sum()))' );
		$parents = $this->create_collection_fixture( 'live-public-programs', 'text', 'publish' );
		$links   = $this->add_field_to_collection(
			$parents['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $fixture['source'],
				'relation_multiple'     => '1',
			)
		);
		$rollup  = $this->add_field_to_collection(
			$parents['collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $links,
				'rollup_target_field_id'   => (string) $label,
				'rollup_aggregator'        => 'show_original',
			)
		);
		$program = $this->create_row_for_collection( $parents['collection_id'], 'Program' );
		add_post_meta( $program, "field-{$links}", (string) $fixture['beta'] );
		FormulaMaterializer::recompute_row( $fixture['source'], $fixture['beta'] );
		$this->assertSame( 'Total 1005', get_post_meta( $fixture['beta'], "field-{$label}", true ) );
		$key     = "field-{$rollup}";
		$page_id = $this->create_page_showing( $parents['collection_id'], array( 'fields' => array( $key ) ) );
		$shown   = fn(): array => $this->query_public_rows( $parents['collection_id'], $page_id )->get_data()['rows'][0]['meta'][ $key ];

		// Visitors see the published invoice, not the draft.
		$this->assertSame( array( 'Total 5' ), $shown() );

		$this->make_private( $fixture['target'] );
		$this->assertSame( array( 'Total 0' ), $shown() );
	}

	public function test_view_context_calculates_formulas_without_storing_them(): void {
		$fixture    = $this->create_collection_fixture( 'formula-view', 'number', 'publish' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Age', 'dateBetween(now(), prop("Created"), "days")' );
		$key        = "field-{$formula_id}";
		$params     = array(
			'trait' => $fixture['collection_id'],
			'sort'  => array(
				'field'     => $key,
				'direction' => 'asc',
			),
		);

		update_post_meta( $row_id, $key, '-999' );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( $key ) ) );

		wp_set_current_user( 0 );
		$view = $this->query_public_rows( $fixture['collection_id'], $page_id );
		$this->assertSame( 200, $view->get_status() );
		$this->assertSame( 0.0, $view->get_data()['rows'][0]['meta'][ $key ] );
		$this->assertSame( '-999', get_post_meta( $row_id, $key, true ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$edit = $this->query_rows( $params );
		$this->assertSame( 200, $edit->get_status() );
		$this->assertNotSame( '-999', get_post_meta( $row_id, $key, true ) );
	}

	public function test_wp_v2_view_context_calculates_formulas_without_storing_them(): void {
		$fixture    = $this->create_collection_fixture( 'wpv2-formula-view', 'number', 'publish' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Age', 'dateBetween(now(), prop("Created"), "days")' );
		$key        = "field-{$formula_id}";
		update_post_meta( $row_id, $key, '-999' );

		wp_set_current_user( 0 );
		$single = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$row_id}" ) );
		$this->assertSame( 200, $single->get_status() );
		$this->assertSame( 0.0, $single->get_data()['cortext_hydrated_meta'][ $key ] );

		$list = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$list->set_param( 'include', array( $row_id ) );
		$records = rest_do_request( $list )->get_data();
		$this->assertSame( array( $row_id ), array_column( $records, 'id' ) );
		$this->assertSame( 0.0, $records[0]['cortext_hydrated_meta'][ $key ] );

		$this->assertSame( '-999', get_post_meta( $row_id, $key, true ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->get_document_record( $row_id, 'cortext_hydrated_meta' );
		$this->assertNotSame( '-999', get_post_meta( $row_id, $key, true ) );
	}

	public function test_public_reads_never_show_a_stored_formula_value_from_a_private_rollup(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target      = $this->create_collection_fixture( 'private-invoices', 'number' );
		$source      = $this->create_collection_fixture( 'public-projects', 'text', 'publish' );
		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$this->add_field_to_collection(
			$source['collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $relation_id,
				'rollup_target_field_id'   => (string) $target['field_id'],
				'rollup_aggregator'        => 'sum',
				'rollup_target_type'       => 'number',
			)
		);
		$formula_id = $this->create_formula_field( $source['collection_id'], 'Invoiced', 'prop("Rollup") + 0' );
		$key        = "field-{$formula_id}";
		$row_id     = $this->create_row_for_collection( $source['collection_id'], 'Launch' );
		$invoice_id = $this->create_row_fixture( $target['collection_id'], 'Invoice', 'private', array( "field-{$target['field_id']}" => '999' ) );
		add_post_meta( $row_id, "field-{$relation_id}", (string) $invoice_id );
		FormulaMaterializer::recompute_row( $source['collection_id'], $row_id );
		$this->assertSame( 999.0, (float) get_post_meta( $row_id, $key, true ), 'An editor stores the private sum.' );

		$page_id = $this->create_page_showing( $source['collection_id'], array( 'fields' => array( $key ) ) );

		$rows   = $this->query_public_rows( $source['collection_id'], $page_id );
		$single = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$row_id}" ) );
		$values = ( new RowsController() )->typed_values_for_row( get_post( $row_id ) );

		// A visitor can't list the invoices, so the rollup reads none, as the
		// rollup column shows it to them.
		$this->assertSame( 0.0, $single->get_data()['cortext_hydrated_meta'][ $key ] );
		$this->assertSame( 0.0, $rows->get_data()['rows'][0]['meta'][ $key ] );
		$this->assertSame( 0.0, $values['fields'][ $formula_id ] );
		$this->assertSame( 999.0, (float) get_post_meta( $row_id, $key, true ) );
	}

	public function test_public_rows_calculate_a_formula_over_a_private_rollup_as_the_visitor(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$fixture = $this->create_relation_rollup_fixture( 'payroll' ); // Sum rollup: 10 + 20 + 30, target private.
		$source  = $fixture['source_collection_id'];
		update_post_meta( $fixture['sum_field_id'], 'rollup_target_type', 'number' );
		wp_update_post(
			array(
				'ID'         => $fixture['sum_field_id'],
				'post_title' => 'Salary sum',
			)
		);
		foreach ( array( $source, $fixture['source_row_id'] ) as $post_id ) {
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_status' => 'publish',
				)
			);
		}
		$formula_id = $this->create_formula_field( $source, 'Doubled', 'prop("Salary sum") * 2' );
		$key        = "field-{$formula_id}";
		$this->assertSame( 120.0, (float) $this->source_row_meta( $fixture )[ $key ] ); // The editor's read stores 120.

		$page_id = $this->create_page_showing( $source, array( 'fields' => array( $key ) ) );
		$rows    = array_column( $this->query_public_rows( $source, $page_id )->get_data()['rows'], null, 'id' );
		$this->assertSame( 0.0, (float) $rows[ $fixture['source_row_id'] ]['meta'][ $key ] );

		$document = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$fixture['source_row_id']}" ) );
		$this->assertSame( 200, $document->get_status() );
		$this->assertSame( 120.0, (float) get_post_meta( $fixture['source_row_id'], $key, true ) ); // Public reads don't store.
	}

	public function test_public_views_sort_group_and_filter_by_the_values_visitors_see(): void {
		$fixture = $this->live_order_fixture();
		$key     = $fixture['key'];
		$order   = array(
			'field'     => $key,
			'direction' => 'desc',
		);
		$filter  = array(
			array(
				'field'    => $key,
				'operator' => 'greaterThan',
				'value'    => 7,
			),
		);
		$titles  = function ( array $view, array $params = array() ) use ( $fixture, $key ): array {
			$page_id = $this->create_page_showing( $fixture['source'], $view + array( 'fields' => array( 'title', $key ) ) );
			return array_map(
				static fn( array $row ): string => $row['title']['raw'],
				$this->query_public_rows( $fixture['source'], $page_id, $params )->get_data()['rows']
			);
		};

		// Stored, the draft invoice puts Beta first at 1005. Visitors don't
		// see it, so Beta reads 5 and Alpha's 10 leads.
		$this->assertSame( array( 'Alpha', 'Beta' ), $titles( array( 'sort' => $order ) ) );
		$this->assertSame( array( 'Alpha', 'Beta' ), $titles( array( 'groupBy' => $order ) ) );
		$this->assertSame(
			array( 'Beta' ),
			$titles(
				array( 'sort' => $order ),
				array(
					'per_page' => 1,
					'page'     => 2,
				)
			)
		);

		// The saved filter keeps the rows whose live value matches. The test
		// database doesn't run WHERE, so check the query asks for Alpha alone.
		global $wpdb;
		$sql     = array();
		$capture = static function ( string $request ) use ( &$sql ): string {
			$sql[] = $request;
			return $request;
		};
		add_filter( 'posts_request', $capture );
		$titles( array( 'filters' => $filter ) );
		remove_filter( 'posts_request', $capture );
		$this->assertStringContainsString( "{$wpdb->posts}.ID IN ({$fixture['alpha']})", implode( "\n", $sql ) );
		$this->assertSame( 1005.0, (float) get_post_meta( $fixture['beta'], $key, true ) );
	}

	public function test_editor_reads_calculate_formulas_for_people_who_cannot_read_the_linked_collection(): void {
		$fixture = $this->live_order_fixture();
		$source  = $fixture['source'];
		$key     = $fixture['key'];
		$beta    = $fixture['beta'];
		$label   = $this->create_formula_field( $source, 'Label', 'concat("Total ", format(prop("Relation").map(current.prop("Score")).sum()))' );
		$parents = $this->create_collection_fixture( 'live-programs', 'text', 'publish' );
		$links   = $this->add_field_to_collection(
			$parents['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $source,
				'relation_multiple'     => '1',
			)
		);
		$rollup  = $this->add_field_to_collection(
			$parents['collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $links,
				'rollup_target_field_id'   => substr( $key, 6 ),
				'rollup_aggregator'        => 'sum',
			)
		);
		$program = $this->create_row_for_collection( $parents['collection_id'], 'Program' );
		add_post_meta( $program, "field-{$links}", (string) $beta );

		$this->make_private( $fixture['target'] );

		$desc = array(
			'field'     => $key,
			'direction' => 'desc',
		);
		$read = function ( array $params = array() ) use ( $source ): array {
			$response = $this->query_rows(
				$params + array(
					'trait'   => $source,
					'context' => 'edit',
				)
			);
			$this->assertSame( 200, $response->get_status() );
			return $response->get_data();
		};
		$cell = static fn( array $data, string $field ): mixed => current(
			array_filter( $data['rows'], static fn( array $row ): bool => $row['id'] === $beta )
		)['meta'][ $field ];
		$sums = array(
			'calculations' => array( $key => 'sum' ),
		);

		// The collection is the author's, but they can't read the one its
		// formulas use.
		$author = $this->create_user( 'author' );
		foreach ( array( $source, $beta ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_author' => $author,
				)
			);
		}
		wp_set_current_user( $author );
		$data = $read( $sums );
		$this->assertSame( 0.0, (float) $cell( $data, $key ) );
		$this->assertSame( 'Total 0', $cell( $data, "field-{$label}" ) );
		$this->assertSame( 0.0, (float) $data['calculations'][ $key ]['value'] );
		$this->assertSame( 0.0, (float) $this->get_document_record( $beta )['cortext_hydrated_meta'][ $key ] );
		$rolled = $this->query_rows(
			array(
				'trait'   => $parents['collection_id'],
				'context' => 'edit',
			)
		)->get_data();
		$this->assertSame( 0.0, (float) $rolled['rows'][0]['meta'][ "field-{$rollup}" ] );

		// Equal values keep the default order, whatever is stored.
		$default = $read( array( 'shape' => 'ids' ) )['ids'];
		$this->assertSame(
			$default,
			$read(
				array(
					'shape' => 'ids',
					'sort'  => $desc,
				)
			)['ids']
		);
		$this->assertSame( $default, array_column( $read( array( 'sort' => $desc ) )['rows'], 'id' ) );

		// The test database doesn't run WHERE, so check what the query asks.
		$sql     = array();
		$capture = static function ( string $request ) use ( &$sql ): string {
			$sql[] = $request;
			return $request;
		};
		add_filter( 'posts_request', $capture );
		$read(
			array(
				'filters' => array(
					array(
						'field'    => $key,
						'operator' => 'greaterThan',
						'value'    => 7,
					),
				),
			)
		);
		$this->assertStringContainsString( '1 = 0', implode( "\n", $sql ) );
		$sql = array();
		$read( array( 'search' => '1005' ) );
		remove_filter( 'posts_request', $capture );
		$this->assertStringContainsString( 'LIKE', implode( "\n", $sql ) );
		$this->assertStringNotContainsString( "field-{$label}", implode( "\n", $sql ) );
		$this->assertSame( 1005.0, (float) get_post_meta( $beta, $key, true ) ); // These reads don't store.

		// An editor can read both, so the stored values are theirs.
		wp_set_current_user( $this->create_user( 'editor' ) );
		$data = $read( $sums );
		$this->assertSame( 1005.0, (float) $cell( $data, $key ) );
		$this->assertSame( 1015.0, (float) $data['calculations'][ $key ]['value'] );
	}

	public function test_manual_order_starts_from_the_formula_values_the_reader_sees(): void {
		$fixture = $this->live_order_fixture();
		$sort    = array(
			'field'     => $fixture['key'],
			'direction' => 'desc',
		);
		$order   = new \ReflectionMethod( RowsManualOrder::class, 'row_ids_for_sort' );
		$ids     = fn( ?array $sort ): array => $order->invoke( new RowsManualOrder(), $fixture['source'], $sort );
		update_post_meta( $fixture['alpha'], $fixture['key'], '2000' );
		$this->assertSame( array( $fixture['alpha'], $fixture['beta'] ), $ids( $sort ) );

		$this->make_private( $fixture['target'] );
		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertSame( $ids( null ), $ids( $sort ) );
		$this->assertSame( $fixture['beta'], $ids( null )[0] );
	}

	private function make_private( int $post_id ): void {
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => 'private',
			)
		);
	}

	/**
	 * Two published projects whose formula sums their invoices: Beta links
	 * one of 5 and a draft of 1000, Alpha one of 10. Stored as an editor
	 * calculates them, and created in that order.
	 *
	 * @return array{source:int,target:int,key:string,alpha:int,beta:int}
	 */
	private function live_order_fixture(): array {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target      = $this->create_collection_fixture( 'live-invoices', 'number', 'publish' );
		$source      = $this->create_collection_fixture( 'live-projects', 'text', 'publish' );
		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$formula_id  = $this->create_formula_field( $source['collection_id'], 'Invoiced', 'prop("Relation").map(current.prop("Score")).sum()' );
		$amount      = "field-{$target['field_id']}";
		$rows        = array(
			'beta'  => array(
				$this->create_row_fixture( $target['collection_id'], 'Five', 'publish', array( $amount => '5' ) ),
				$this->create_row_fixture( $target['collection_id'], 'Draft', 'draft', array( $amount => '1000' ) ),
			),
			'alpha' => array( $this->create_row_fixture( $target['collection_id'], 'Ten', 'publish', array( $amount => '10' ) ) ),
		);
		$ids         = array();
		foreach ( $rows as $name => $invoices ) {
			$ids[ $name ] = $this->create_row_for_collection( $source['collection_id'], ucfirst( $name ) );
			foreach ( $invoices as $invoice ) {
				add_post_meta( $ids[ $name ], "field-{$relation_id}", (string) $invoice );
			}
			FormulaMaterializer::recompute_row( $source['collection_id'], $ids[ $name ] );
		}
		$this->assertSame( 1005.0, (float) get_post_meta( $ids['beta'], "field-{$formula_id}", true ) );

		return array(
			'source' => $source['collection_id'],
			'target' => $target['collection_id'],
			'key'    => "field-{$formula_id}",
		) + $ids;
	}

	public function test_public_rows_calculate_a_formula_over_a_rollup_without_draft_targets(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_relation_rollup_fixture( 'draftsum' );
		$source  = $fixture['source_collection_id'];
		$target  = (int) get_post_meta( $fixture['relation_field_id'], 'related_collection_id', true );
		update_post_meta( $fixture['sum_field_id'], 'rollup_target_type', 'number' );
		wp_update_post(
			array(
				'ID'         => $fixture['sum_field_id'],
				'post_title' => 'Total',
			)
		);
		foreach ( array( $source, $target ) as $collection_id ) {
			wp_update_post(
				array(
					'ID'          => $collection_id,
					'post_status' => 'publish',
				)
			);
		}
		wp_update_post(
			array(
				'ID'          => $fixture['trashed_target_id'],
				'post_status' => 'draft',
			)
		);
		$formula_id = $this->create_formula_field( $source, 'Doubled', 'prop("Total") * 2' );
		$key        = "field-{$formula_id}";
		$this->assertSame( 120.0, (float) $this->source_row_meta( $fixture )[ $key ] );

		$page_id = $this->create_page_showing( $source, array( 'fields' => array( $key ) ) );
		$rows    = array_column( $this->query_public_rows( $source, $page_id )->get_data()['rows'], null, 'id' );
		$this->assertSame( 60.0, (float) $rows[ $fixture['source_row_id'] ]['meta'][ $key ] );
	}

	/**
	 * @dataProvider hidden_formula_targets
	 *
	 * A private row of a published collection counts, without its title. A row
	 * whose status relations hide doesn't, and nothing shows from a collection
	 * the visitor can't read.
	 *
	 * @param string $status            Status of the linked row visitors don't see.
	 * @param string $collection_status Status of the collection both linked rows belong to.
	 */
	public function test_public_formulas_list_only_the_related_titles_visitors_see( string $status, string $collection_status ): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target      = $this->create_collection_fixture( 'titles-target', 'text', $collection_status );
		$source      = $this->create_collection_fixture( 'titles-source', 'text', 'publish' );
		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$formula_id  = $this->create_formula_field( $source['collection_id'], 'Linked', 'prop("Relation").join(", ")' );
		$key         = "field-{$formula_id}";
		$row_id      = $this->create_row_for_collection( $source['collection_id'], 'Project' );
		$shown       = $this->create_row_fixture( $target['collection_id'], 'Shown', 'publish' );
		$private     = $this->create_row_fixture( $target['collection_id'], 'Secret', 'private' );
		$hidden      = $this->create_row_fixture( $target['collection_id'], 'Hidden', $status );
		if ( 'future' === $status ) {
			wp_update_post(
				array(
					'ID'            => $hidden,
					'post_status'   => 'future',
					'post_date_gmt' => gmdate( 'Y-m-d H:i:s', time() + WEEK_IN_SECONDS ),
					'edit_date'     => true,
				)
			);
		}
		$this->assertSame( $status, get_post_status( $hidden ) );
		foreach ( array( $shown, $private, $hidden ) as $linked ) {
			add_post_meta( $row_id, "field-{$relation_id}", (string) $linked );
		}
		FormulaMaterializer::recompute_row( $source['collection_id'], $row_id );
		$this->assertSame( 'Shown, Secret, Hidden', get_post_meta( $row_id, $key, true ) );

		$page_id = $this->create_page_showing( $source['collection_id'], array( 'fields' => array( 'title', $key ) ) );
		wp_set_current_user( 0 );
		$expected = 'publish' === $collection_status ? 'Shown, Private document' : '';
		$rows     = array_column( $this->query_public_rows( $source['collection_id'], $page_id )->get_data()['rows'], null, 'id' );
		$this->assertSame( $expected, (string) $rows[ $row_id ]['meta'][ $key ] );
		$values = ( new RowsController() )->typed_values_for_row( get_post( $row_id ) )['fields'];
		$this->assertSame( $expected, (string) $values[ $formula_id ] );
	}

	public static function hidden_formula_targets(): array {
		return array(
			'unreadable collection' => array( 'private', 'private' ),
			'pending'               => array( 'pending', 'publish' ),
			'scheduled'             => array( 'future', 'publish' ),
		);
	}

	public function test_typed_values_for_row_in_view_context_calculates_formulas_without_storing_them(): void {
		$fixture    = $this->create_collection_fixture( 'typed-formula-view', 'number', 'publish' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Age', 'dateBetween(now(), prop("Created"), "days")' );
		update_post_meta( $row_id, "field-{$formula_id}", '-999' );

		wp_set_current_user( 0 );
		$values = ( new RowsController() )->typed_values_for_row( get_post( $row_id ) );

		$this->assertSame( 0.0, $values['fields'][ $formula_id ] );
		$this->assertSame( '-999', get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_wp_v2_edit_context_without_permission_does_not_recompute_formulas(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture    = $this->create_collection_fixture( 'wpv2-formula-forbidden', 'number', 'publish' );
		$row_id     = $this->create_row_for_collection( $fixture['collection_id'], 'Row' );
		$formula_id = $this->create_formula_field( $fixture['collection_id'], 'Age', 'dateBetween(now(), prop("Created"), "days")' );
		$key        = "field-{$formula_id}";
		update_post_meta( $row_id, $key, '-999' );

		foreach ( array( 0, $this->create_user( 'subscriber' ), $this->create_user( 'author' ) ) as $user_id ) {
			wp_set_current_user( $user_id );
			$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$row_id}" );
			$request->set_param( 'context', 'edit' );
			$response = rest_do_request( $request );

			$this->assertContains( $response->get_status(), array( 401, 403 ) );
			$this->assertSame( '-999', get_post_meta( $row_id, $key, true ) );
		}
	}

	public function test_formulas_read_created_by_and_last_edited_by(): void {
		$author = (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'cortext_', false ),
				'user_pass'    => 'password',
				'role'         => 'author',
				'display_name' => 'Ada',
			)
		);
		$editor = (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'cortext_', false ),
				'user_pass'    => 'password',
				'role'         => 'editor',
				'display_name' => 'Grace',
			)
		);
		wp_set_current_user( $author );
		$fixture = $this->create_collection_fixture( 'formulapeople', 'number' );
		$row_id  = $this->create_row_fixture( $fixture['collection_id'], 'Row', 'private' );
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_author' => $author,
			)
		);
		update_post_meta( $row_id, DocumentLastEditor::META_KEY, $editor );

		$formula_id = $this->create_formula_field(
			$fixture['collection_id'],
			'People',
			'concat(prop("Created by"), " / ", prop("Last edited by"))'
		);

		$this->assertSame( 'Ada / Grace', get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_formulas_read_the_start_and_end_of_a_date_range(): void {
		$fixture = $this->create_collection_fixture( 'formula-range', 'date' );
		$range   = $this->create_row_fixture( $fixture['collection_id'], 'Trip', 'private', array( "field-{$fixture['field_id']}" => '2026-03-01/2026-03-05' ) );
		$single  = $this->create_row_fixture( $fixture['collection_id'], 'Day', 'private', array( "field-{$fixture['field_id']}" => '2026-03-09' ) );

		$length = $this->create_formula_field( $fixture['collection_id'], 'Length', 'dateBetween(dateEnd(prop("Score")), dateStart(prop("Score")), "days")' );
		$starts = $this->create_formula_field( $fixture['collection_id'], 'Starts', 'formatDate(prop("Score"), "YYYY-MM-DD")' );

		$this->assertSame( 4.0, (float) get_post_meta( $range, "field-{$length}", true ) );
		$this->assertSame( 0.0, (float) get_post_meta( $single, "field-{$length}", true ) );
		$this->assertSame( '2026-03-01', get_post_meta( $range, "field-{$starts}", true ) );

		$picked = $this->create_formula_field( $fixture['collection_id'], 'Picked end', 'dateEnd(if(true, prop("Score"), prop("Score")))' );
		$this->assertSame( '2026-03-05', get_post_meta( $range, "field-{$picked}", true ) );
	}

	public function test_date_between_uses_calendar_months(): void {
		$method = new \ReflectionMethod( FormulaFunctions::class, 'date_between' );
		$method->setAccessible( true );

		$this->assertSame(
			2.0,
			$method->invoke(
				null,
				array(
					array( 'value' => '2024-03-01' ),
					array( 'value' => '2024-01-01' ),
					array( 'value' => 'months' ),
				)
			)
		);
	}

	public function test_sanitize_include_param_dedupes_drops_zero_and_normalizes(): void {
		$controller = new RowsController();
		$method     = new \ReflectionMethod( $controller, 'sanitize_include_param' );
		$method->setAccessible( true );

		$this->assertSame(
			array( 1, 2, 3 ),
			$method->invoke( $controller, array( '1', 0, 2, '3', 2, '0', null, false ) )
		);
	}

	public function test_validate_include_param_rejects_more_than_100_ids(): void {
		$controller = new RowsController();
		$method     = new \ReflectionMethod( $controller, 'validate_include_param' );
		$method->setAccessible( true );

		$this->assertNotTrue( $method->invoke( $controller, range( 1, 101 ), new WP_REST_Request(), 'include' ) );
		$this->assertTrue( $method->invoke( $controller, range( 1, 100 ), new WP_REST_Request(), 'include' ) );
	}

	public function test_query_rows_short_circuits_when_include_is_empty_after_sanitize(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'includezero' );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'include' => array( '0', '' ),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertSame( 0, $data['total'] );
		$this->assertSame( array(), $data['rows'] );
	}

	public function test_query_rows_rejects_include_with_more_than_100_ids(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$fixture = $this->create_collection_fixture( 'includehundred' );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'include' => range( 1, 101 ),
			)
		);

		$this->assertGreaterThanOrEqual( 400, $response->get_status() );
	}

	public function test_files_field_saves_attachment_ids_in_the_requested_order(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture  = $this->create_collection_fixture( 'files-order', 'text' );
		$files_id = $this->add_field_to_collection( $fixture['collection_id'], 'files' );
		$row_id   = $this->create_row_for_collection( $fixture['collection_id'], 'Contract' );
		$first    = $this->create_attachment( $row_id, 'first.jpg', 'image/jpeg' );
		$second   = $this->create_attachment( $row_id, 'second.pdf', 'application/pdf' );
		$this->register_row_meta_hooks();

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$files_id}" => array( $first, $second, $first ) ) )->get_status() );
		$this->assertSame( array( $first, $second ), array_map( 'intval', get_post_meta( $row_id, "field-{$files_id}", false ) ) );

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$files_id}" => array( $second, $first ) ) )->get_status() );
		$this->assertSame( array( $second, $first ), array_map( 'intval', get_post_meta( $row_id, "field-{$files_id}", false ) ) );

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$files_id}" => array() ) )->get_status() );
		$this->assertSame( array(), get_post_meta( $row_id, "field-{$files_id}", false ) );
	}

	public function test_files_field_rejects_ids_that_are_not_attachments(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture  = $this->create_collection_fixture( 'files-reject', 'text' );
		$files_id = $this->add_field_to_collection( $fixture['collection_id'], 'files' );
		$row_id   = $this->create_row_for_collection( $fixture['collection_id'], 'Contract' );
		$this->register_row_meta_hooks();

		$response = $this->update_row_meta( $row_id, array( "field-{$files_id}" => array( $fixture['collection_id'] ) ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_invalid_attachment', $response->as_error()->get_error_code() );
		$this->assertSame( array(), get_post_meta( $row_id, "field-{$files_id}", false ) );
	}

	public function test_rows_hydrate_files_and_skip_missing_or_trashed_attachments(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture  = $this->create_collection_fixture( 'files-hydrate', 'text' );
		$files_id = $this->add_field_to_collection( $fixture['collection_id'], 'files' );
		$row_id   = $this->create_row_for_collection( $fixture['collection_id'], 'Contract' );
		$image    = $this->create_attachment( $row_id, 'photo.jpg', 'image/jpeg' );
		$pdf      = $this->create_attachment( $row_id, 'contract.pdf', 'application/pdf' );
		$trashed  = $this->create_attachment( $row_id, 'old.pdf', 'application/pdf' );
		wp_trash_post( $trashed );
		foreach ( array( $pdf, $trashed, 999999, $image ) as $attachment_id ) {
			add_post_meta( $row_id, "field-{$files_id}", $attachment_id );
		}

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);
		$rows     = array_column( $response->get_data()['rows'], null, 'id' );
		$files    = $rows[ $row_id ]['meta'][ "field-{$files_id}" ];

		$this->assertSame( array( $pdf, $image ), array_column( $files, 'id' ) );
		$this->assertSame( array( 'contract.pdf', 'photo.jpg' ), array_column( $files, 'filename' ) );
		$this->assertSame( array( 'application/pdf', 'image/jpeg' ), array_column( $files, 'mime' ) );
		$this->assertSame( '', $files[0]['thumbnail'] );
		$this->assertSame( '', $files[0]['preview'] );
		$this->assertNotSame( '', $files[1]['thumbnail'] );
		$this->assertNotSame( '', $files[1]['preview'] );
		$this->assertStringEndsWith( 'photo.jpg', $files[1]['url'] );
	}

	public function test_person_field_saves_people_in_the_requested_order(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-order', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$ana       = $this->create_user( 'editor' );
		$bo        = $this->create_user( 'author' );
		$this->register_row_meta_hooks();

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $bo, $ana, $bo ) ) )->get_status() );
		$this->assertSame( array( $bo, $ana ), array_map( 'intval', get_post_meta( $row_id, "field-{$person_id}", false ) ) );

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$person_id}" => array() ) )->get_status() );
		$this->assertSame( array(), get_post_meta( $row_id, "field-{$person_id}", false ) );
	}

	public function test_person_field_rejects_people_outside_the_workspace(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-reject', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$this->register_row_meta_hooks();

		foreach ( array( $this->create_user( 'subscriber' ), 999999 ) as $user_id ) {
			$response = $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $user_id ) ) );

			$this->assertSame( 400, $response->get_status() );
			$this->assertSame( 'cortext_invalid_person', $response->as_error()->get_error_code() );
		}
		$this->assertSame( array(), get_post_meta( $row_id, "field-{$person_id}", false ) );
	}

	public function test_person_field_keeps_someone_who_left_the_workspace(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-left', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$former    = $this->create_user( 'subscriber' );
		$member    = $this->create_user( 'editor' );
		add_post_meta( $row_id, "field-{$person_id}", $former );
		$this->register_row_meta_hooks();

		$response = $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $former, $member ) ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $former, $member ), array_map( 'intval', get_post_meta( $row_id, "field-{$person_id}", false ) ) );
	}

	public function test_person_field_limited_to_one_takes_one_person_but_keeps_earlier_ones(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-single', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person', array( Field::PERSON_SINGLE_META => '1' ) );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$ana       = $this->create_user( 'editor' );
		$bo        = $this->create_user( 'editor' );
		$this->register_row_meta_hooks();

		$response = $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $ana, $bo ) ) );
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_too_many_people', $response->as_error()->get_error_code() );

		// Saved before the limit: sending them back, or fewer of them, is fine.
		$cy = $this->create_user( 'editor' );
		foreach ( array( $ana, $bo, $cy ) as $user_id ) {
			add_post_meta( $row_id, "field-{$person_id}", $user_id );
		}
		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $ana, $bo, $cy ) ) )->get_status() );
		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $ana, $bo ) ) )->get_status() );
		$this->assertSame( array( $ana, $bo ), array_map( 'intval', get_post_meta( $row_id, "field-{$person_id}", false ) ) );

		$response = $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $ana, $cy ) ) );
		$this->assertSame( 400, $response->get_status() );

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $bo ) ) )->get_status() );
		$this->assertSame( array( $bo ), array_map( 'intval', get_post_meta( $row_id, "field-{$person_id}", false ) ) );
	}

	public function test_person_field_rejects_members_who_cannot_open_the_row(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-private', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_fixture( $fixture['collection_id'], 'Draft plan', 'private' );
		$author    = $this->create_user( 'author' );
		$this->register_row_meta_hooks();

		$response = $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $author ) ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_invalid_person', $response->as_error()->get_error_code() );
	}

	public function test_person_field_saves_people_on_a_new_row(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-create', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$ana       = $this->create_user( 'editor' );
		$bo        = $this->create_user( 'editor' );
		$document  = new Document();
		$this->register_row_meta_hooks();
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $document, 'assign_trait_from_request' ), 10, 3 );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'title', 'Launch' );
		$request->set_param( 'status', 'private' );
		$request->set_param( 'cortext_trait', $fixture['collection_id'] );
		$request->set_param( 'meta', array( "field-{$person_id}" => array( $bo, $ana ) ) );
		$response = rest_do_request( $request );

		$this->assertSame( 201, $response->get_status() );
		$row_id = (int) $response->get_data()['id'];
		$this->assertSame( array( $bo, $ana ), array_map( 'intval', get_post_meta( $row_id, "field-{$person_id}", false ) ) );
	}

	public function test_person_field_keeps_guests_after_its_users(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-guests', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$ana       = $this->create_user( 'editor' );
		$this->register_row_meta_hooks();

		$response = $this->update_row_meta(
			$row_id,
			array(
				"field-{$person_id}"            => array( $ana ),
				PersonGuests::key( $person_id ) => wp_json_encode(
					array(
						array(
							'name'  => 'Rosa Ortega',
							'email' => 'rosa@example.org',
						),
						array( 'name' => '  ' ),
						array(
							'name'  => 'Bo',
							'email' => 'not an email',
						),
					)
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				array(
					'name'  => 'Rosa Ortega',
					'email' => 'rosa@example.org',
				),
				array( 'name' => 'Bo' ),
			),
			PersonGuests::read( $row_id, $person_id )
		);

		$rows   = array_column(
			$this->query_rows(
				array(
					'trait'   => $fixture['collection_id'],
					'context' => 'edit',
				)
			)->get_data()['rows'],
			null,
			'id'
		);
		$people = $rows[ $row_id ]['meta'][ "field-{$person_id}" ];
		$this->assertSame( array( $ana, 0, 0 ), array_column( $people, 'id' ) );
		$this->assertSame( array( 'Rosa Ortega', 'Bo' ), array_column( array_slice( $people, 1 ), 'name' ) );
		$this->assertTrue( $people[1]['guest'] );
		$this->assertSame( '', $people[1]['avatar'] );
		$this->assertSame( 'rosa@example.org', $people[1]['email'] );
	}

	public function test_public_rows_leave_guest_emails_out(): void {
		$fixture   = $this->create_collection_fixture( 'person-guests-public', 'text', 'publish' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_fixture( $fixture['collection_id'], 'Launch', 'publish' );
		update_post_meta(
			$row_id,
			PersonGuests::key( $person_id ),
			wp_slash(
				PersonGuests::normalize(
					array(
						array(
							'name'  => 'Rosa Ortega',
							'email' => 'rosa@example.org',
						),
					)
				)
			)
		);
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( "field-{$person_id}" ) ) );

		$rows  = array_column(
			$this->query_public_rows( $fixture['collection_id'], $page_id )->get_data()['rows'],
			null,
			'id'
		);
		$guest = $rows[ $row_id ]['meta'][ "field-{$person_id}" ][0];

		$this->assertSame( 'Rosa Ortega', $guest['name'] );
		$this->assertArrayNotHasKey( 'email', $guest );
	}

	public function test_rows_show_guest_emails_to_whoever_can_edit_the_collection(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$fixture   = $this->create_collection_fixture( 'person-guests-readers', 'text', 'publish' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_fixture( $fixture['collection_id'], 'Launch', 'publish' );
		update_post_meta( $row_id, PersonGuests::key( $person_id ), '[{"name":"Rosa Ortega","email":"rosa@example.org"}]' );
		$guest = fn(): array => $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		)->get_data()['rows'][0]['meta'][ "field-{$person_id}" ][0];

		$this->assertSame( 'rosa@example.org', $guest()['email'] );

		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertSame( 'Rosa Ortega', $guest()['name'] );
		$this->assertArrayNotHasKey( 'email', $guest() );
	}

	public function test_person_field_limited_to_one_counts_guests(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-guests-single', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person', array( Field::PERSON_SINGLE_META => '1' ) );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$ana       = $this->create_user( 'editor' );
		$guest     = wp_json_encode( array( array( 'name' => 'Rosa Ortega' ) ) );
		$this->register_row_meta_hooks();

		$response = $this->update_row_meta(
			$row_id,
			array(
				"field-{$person_id}"            => array( $ana ),
				PersonGuests::key( $person_id ) => $guest,
			)
		);
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_too_many_people', $response->as_error()->get_error_code() );

		// A guest on its own is one person.
		$this->assertSame( 200, $this->update_row_meta( $row_id, array( PersonGuests::key( $person_id ) => $guest ) )->get_status() );

		// Adding a user next to that guest is a second one.
		$response = $this->update_row_meta( $row_id, array( "field-{$person_id}" => array( $ana ) ) );
		$this->assertSame( 400, $response->get_status() );
	}

	public function test_saving_a_row_turns_a_guest_into_the_member_with_their_email(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-guests-promote', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$ana       = $this->create_user( 'editor' );
		$rosa      = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'rosa_', false ),
				'user_pass'  => 'password',
				'user_email' => 'rosa@example.org',
				'role'       => 'editor',
			)
		);
		add_post_meta( $row_id, "field-{$person_id}", $ana );
		update_post_meta(
			$row_id,
			PersonGuests::key( $person_id ),
			wp_slash(
				PersonGuests::normalize(
					array(
						array(
							'name'  => 'Rosa',
							'email' => 'rosa@example.org',
						),
						array(
							'name'  => 'Cy',
							'email' => 'cy@example.org',
						),
					)
				)
			)
		);
		$this->register_row_meta_hooks();

		$this->assertSame( 200, $this->update_row_meta( $row_id, array( "field-{$fixture['field_id']}" => 'Notes' ) )->get_status() );

		$this->assertSame( array( $ana, $rosa ), array_map( 'intval', get_post_meta( $row_id, "field-{$person_id}", false ) ) );
		$this->assertSame(
			array(
				array(
					'name'  => 'Cy',
					'email' => 'cy@example.org',
				),
			),
			PersonGuests::read( $row_id, $person_id )
		);
	}

	public function test_rows_hydrate_people_and_skip_deleted_users(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture   = $this->create_collection_fixture( 'person-hydrate', 'text' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_for_collection( $fixture['collection_id'], 'Launch' );
		$ana       = $this->create_user( 'editor' );
		wp_update_user(
			array(
				'ID'           => $ana,
				'display_name' => 'Ana Ruiz',
			)
		);
		foreach ( array( 999999, $ana ) as $user_id ) {
			add_post_meta( $row_id, "field-{$person_id}", $user_id );
		}

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);
		$rows     = array_column( $response->get_data()['rows'], null, 'id' );
		$people   = $rows[ $row_id ]['meta'][ "field-{$person_id}" ];

		$this->assertSame( array( $ana ), array_column( $people, 'id' ) );
		$this->assertSame( 'Ana Ruiz', $people[0]['name'] );
		$this->assertArrayHasKey( 'avatar', $people[0] );
		$this->assertArrayNotHasKey( 'email', $people[0] );
	}

	public function test_rows_use_the_generated_preview_of_a_pdf_as_its_thumbnail(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture  = $this->create_collection_fixture( 'files-pdf-preview', 'text' );
		$files_id = $this->add_field_to_collection( $fixture['collection_id'], 'files' );
		$row_id   = $this->create_row_for_collection( $fixture['collection_id'], 'Contract' );
		$pdf      = $this->create_attachment( $row_id, 'brief.pdf', 'application/pdf' );
		// Core writes these sizes when it renders a preview of the first page.
		update_post_meta(
			$pdf,
			'_wp_attachment_metadata',
			array(
				'sizes' => array(
					'full'      => array(
						'file'      => 'brief-pdf.jpg',
						'width'     => 1088,
						'height'    => 1408,
						'mime-type' => 'image/jpeg',
					),
					'thumbnail' => array(
						'file'      => 'brief-pdf-116x150.jpg',
						'width'     => 116,
						'height'    => 150,
						'mime-type' => 'image/jpeg',
					),
				),
			)
		);
		add_post_meta( $row_id, "field-{$files_id}", $pdf );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'context' => 'edit',
			)
		);
		$rows     = array_column( $response->get_data()['rows'], null, 'id' );
		$file     = $rows[ $row_id ]['meta'][ "field-{$files_id}" ][0];

		$this->assertStringEndsWith( 'brief-pdf-116x150.jpg', $file['thumbnail'] );
		$this->assertStringEndsWith( 'brief.pdf', $file['url'] );
	}

	public function test_public_rows_show_the_files_of_private_rows(): void {
		// Rows are private by default and a published collection shows them.
		// Their files follow the row, wherever each file was uploaded.
		$fixture  = $this->create_collection_fixture( 'files-public', 'text', 'publish' );
		$files_id = $this->add_field_to_collection( $fixture['collection_id'], 'files' );
		$row_id   = $this->create_row_fixture( $fixture['collection_id'], 'Private row', 'private' );
		$other    = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Private notes',
			)
		);
		$own      = $this->create_attachment( $row_id, 'own.jpg', 'image/jpeg' );
		$picked   = $this->create_attachment( $other, 'picked.jpg', 'image/jpeg' );
		add_post_meta( $row_id, "field-{$files_id}", $own );
		add_post_meta( $row_id, "field-{$files_id}", $picked );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( "field-{$files_id}" ) ) );

		$response = $this->query_public_rows( $fixture['collection_id'], $page_id );
		$rows     = array_column( $response->get_data()['rows'], null, 'id' );

		$this->assertSame( array( $own, $picked ), array_column( $rows[ $row_id ]['meta'][ "field-{$files_id}" ], 'id' ) );
	}

	public function test_public_rows_follow_the_person_mentions_setting_for_avatars(): void {
		update_option( 'show_avatars', 1 );
		$fixture   = $this->create_collection_fixture( 'person-public', 'text', 'publish' );
		$person_id = $this->add_field_to_collection( $fixture['collection_id'], 'person' );
		$row_id    = $this->create_row_fixture( $fixture['collection_id'], 'Launch', 'publish' );
		add_post_meta( $row_id, "field-{$person_id}", $this->create_user( 'editor' ) );
		$page_id = $this->create_page_showing( $fixture['collection_id'], array( 'fields' => array( "field-{$person_id}" ) ) );
		$person  = function () use ( $fixture, $row_id, $person_id, $page_id ): array {
			$rows = array_column(
				$this->query_public_rows( $fixture['collection_id'], $page_id )->get_data()['rows'],
				null,
				'id'
			);
			return $rows[ $row_id ]['meta'][ "field-{$person_id}" ][0];
		};

		$this->assertNotSame( '', $person()['avatar'] );

		$name_only = static fn(): string => 'name';
		add_filter( 'cortext_public_person_mentions', $name_only );
		try {
			$this->assertSame( '', $person()['avatar'] );
			$this->assertNotSame( '', $person()['name'] );
		} finally {
			remove_filter( 'cortext_public_person_mentions', $name_only );
		}
	}

	public function test_relation_refs_carry_target_status_and_skip_trashed_targets(): void {
		( new ArchiveCascade() )->register_status();
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_relation_rollup_fixture( 'relstatus' );

		( new ArchiveCascade() )->archive( $fixture['archived_target_id'] );
		wp_trash_post( $fixture['trashed_target_id'] );

		$refs = $this->relation_refs_for_source_row( $fixture );

		$this->assertSame(
			array(
				$fixture['active_target_id']   => 'private',
				$fixture['archived_target_id'] => Documents::STATUS_ARCHIVED,
			),
			array_column( $refs, 'status', 'id' )
		);
	}

	public function test_rows_and_relation_refs_carry_icons_and_the_address_of_uploaded_ones(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_relation_rollup_fixture( 'relicons' );
		$image   = (int) wp_insert_attachment(
			array(
				'post_mime_type' => 'image/png',
				'post_title'     => 'Logo',
			),
			'2026/12/logo.png'
		);
		$emoji   = '{"type":"emoji","value":"📘"}';
		$upload  = '{"type":"image","id":' . $image . '}';
		update_post_meta( $fixture['active_target_id'], 'cortext_document_icon', wp_slash( $emoji ) );
		update_post_meta( $fixture['archived_target_id'], 'cortext_document_icon', wp_slash( $upload ) );
		update_post_meta( $fixture['source_row_id'], 'cortext_document_icon', wp_slash( $upload ) );

		$refs = array_column( $this->relation_refs_for_source_row( $fixture ), null, 'id' );

		$this->assertSame( $emoji, $refs[ $fixture['active_target_id'] ]['icon'] );
		$this->assertArrayNotHasKey( 'icon_url', $refs[ $fixture['active_target_id'] ] );
		$this->assertStringEndsWith( '2026/12/logo.png', $refs[ $fixture['archived_target_id'] ]['icon_url'] );
		$this->assertArrayNotHasKey( 'icon', $refs[ $fixture['trashed_target_id'] ] );

		$rows = array_column( $this->query_rows( array( 'trait' => $fixture['source_collection_id'] ) )->get_data()['rows'], null, 'id' );
		$this->assertStringEndsWith( '2026/12/logo.png', $rows[ $fixture['source_row_id'] ]['icon_url'] );
	}

	public function test_archiving_a_relation_target_keeps_rollup_values(): void {
		( new ArchiveCascade() )->register_status();
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_relation_rollup_fixture( 'relrollup' );

		$before = $this->rollup_values_for_source_row( $fixture );
		( new ArchiveCascade() )->archive( $fixture['archived_target_id'] );
		$after = $this->rollup_values_for_source_row( $fixture );

		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $fixture['archived_target_id'] ) );
		$this->assertSame( array( 3, 60.0 ), $before );
		$this->assertSame( $before, $after );
	}

	public function test_checkbox_rollups_count_checked_and_unchecked_rows(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target      = $this->create_collection_fixture( 'checkroll-target', 'checkbox' );
		$source      = $this->create_collection_fixture( 'checkroll-source', 'text' );
		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$rollups     = array();
		foreach ( array( 'checked', 'unchecked', 'percent_checked', 'percent_unchecked' ) as $aggregator ) {
			$rollups[ $aggregator ] = $this->add_field_to_collection(
				$source['collection_id'],
				'rollup',
				array(
					'rollup_relation_field_id' => (string) $relation_id,
					'rollup_target_field_id'   => (string) $target['field_id'],
					'rollup_aggregator'        => $aggregator,
				)
			);
		}

		$done_key   = "field-{$target['field_id']}";
		$source_row = $this->create_row_fixture( $source['collection_id'], 'Source', 'private' );
		$related    = array(
			$this->create_row_fixture( $target['collection_id'], 'Checked', 'private', array( $done_key => '1' ) ),
			$this->create_row_fixture( $target['collection_id'], 'Unchecked', 'private', array( $done_key => '' ) ),
			// A box never set counts as unchecked.
			$this->create_row_fixture( $target['collection_id'], 'Never set', 'private' ),
			$this->create_row_fixture( $target['collection_id'], 'Also checked', 'private', array( $done_key => '1' ) ),
		);
		$trashed = $this->create_row_fixture( $target['collection_id'], 'Trashed', 'private', array( $done_key => '1' ) );
		wp_trash_post( $trashed );
		foreach ( array_merge( $related, array( $trashed ) ) as $target_id ) {
			add_post_meta( $source_row, "field-{$relation_id}", (string) $target_id );
		}

		$response = $this->query_rows(
			array(
				'trait'   => $source['collection_id'],
				'context' => 'edit',
			)
		);
		$this->assertSame( 200, $response->get_status() );
		$meta = array_column( $response->get_data()['rows'], null, 'id' )[ $source_row ]['meta'];

		$this->assertSame( 2, $meta[ "field-{$rollups['checked']}" ] );
		$this->assertSame( 2, $meta[ "field-{$rollups['unchecked']}" ] );
		$this->assertSame( 0.5, $meta[ "field-{$rollups['percent_checked']}" ] );
		$this->assertSame( 0.5, $meta[ "field-{$rollups['percent_unchecked']}" ] );
	}

	public function test_rollups_read_the_related_documents_titles(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_relation_rollup_fixture( 'titleroll' );
		$names   = $this->add_field_to_collection(
			$fixture['source_collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $fixture['relation_field_id'],
				'rollup_target_type'       => 'title',
				'rollup_aggregator'        => 'show_original',
			)
		);
		$unique  = $this->add_field_to_collection(
			$fixture['source_collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $fixture['relation_field_id'],
				'rollup_target_type'       => 'title',
				'rollup_aggregator'        => 'count_unique',
			)
		);

		$meta = $this->source_row_meta( $fixture );

		$this->assertSame( array( 'Active', 'Archived', 'Trashed' ), $meta[ "field-{$names}" ] );
		$this->assertSame( 3, $meta[ "field-{$unique}" ] );
	}

	public function test_relation_refs_and_rollups_hide_a_target_collection_the_user_cannot_read(): void {
		$editor_id = $this->create_user( 'editor' );
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $editor_id );
		$fixture = $this->create_relation_rollup_fixture( 'relhidden' );
		foreach ( array( $fixture['source_collection_id'], $fixture['source_row_id'] ) as $post_id ) {
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_author' => $author_id,
				)
			);
		}

		wp_set_current_user( $author_id );

		$this->assertSame( array(), $this->relation_refs_for_source_row( $fixture ) );
		$this->assertSame( array( 0, 0 ), $this->rollup_values_for_source_row( $fixture ) );
	}

	public function test_relation_refs_and_rollups_show_a_published_target_to_logged_out_visitors(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->create_relation_rollup_fixture( 'relpublic' );
		$target  = (int) get_post_meta( $fixture['relation_field_id'], 'related_collection_id', true );
		foreach ( array( $fixture['source_collection_id'], $target ) as $collection_id ) {
			wp_update_post(
				array(
					'ID'          => $collection_id,
					'post_status' => 'publish',
				)
			);
		}

		$page_id = $this->create_page_showing(
			$fixture['source_collection_id'],
			array( 'fields' => array( "field-{$fixture['relation_field_id']}", "field-{$fixture['count_field_id']}" ) )
		);

		$response = $this->query_public_rows( $fixture['source_collection_id'], $page_id );
		$this->assertSame( 200, $response->get_status() );
		$rows = array_column( $response->get_data()['rows'], null, 'id' );
		$meta = $rows[ $fixture['source_row_id'] ]['meta'];

		$this->assertSame( array( 0 ), array_column( $meta[ "field-{$fixture['relation_field_id']}" ], 'id' ) );
		$this->assertSame( 3, $meta[ "field-{$fixture['count_field_id']}" ] );
	}

	public function test_rows_report_their_parent_and_sub_item_count(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$fixture   = $this->create_collection_fixture( 'subitems' );
		$hierarchy = $this->turn_on_sub_items( $fixture['collection_id'] );
		$parent_id = $this->create_row_for_collection( $fixture['collection_id'], 'Parent' );
		$child_id  = $this->create_sub_item( $fixture['collection_id'], 'Child', $parent_id, $hierarchy );

		$response = $this->query_rows(
			array(
				'trait'   => $fixture['collection_id'],
				'include' => array( $parent_id, $child_id ),
			)
		);
		$rows     = array_column( $response->get_data()['rows'], null, 'id' );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 0, $rows[ $parent_id ]['parent'] );
		$this->assertSame( 1, $rows[ $parent_id ]['child_count'] );
		$this->assertSame( $parent_id, $rows[ $child_id ]['parent'] );
		$this->assertSame( 0, $rows[ $child_id ]['child_count'] );
		$this->assertSame(
			array(
				'parent_field'   => "field-{$hierarchy['parent_field_id']}",
				'children_field' => "field-{$hierarchy['children_field_id']}",
			),
			$response->get_data()['collection']['sub_items']
		);
	}

	public function test_rows_list_every_level_without_the_parent_param(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$fixture   = $this->create_collection_fixture( 'subitemflat' );
		$hierarchy = $this->turn_on_sub_items( $fixture['collection_id'] );
		$parent_id = $this->create_row_for_collection( $fixture['collection_id'], 'Parent' );
		$child_id  = $this->create_sub_item( $fixture['collection_id'], 'Child', $parent_id, $hierarchy );

		$response = $this->query_rows( array( 'trait' => $fixture['collection_id'] ) );

		$this->assertSame( array( $parent_id, $child_id ), array_column( $response->get_data()['rows'], 'id' ) );
		$this->assertSame( 2, $response->get_data()['total'] );
	}

	public function test_a_collection_without_sub_items_ignores_the_parent_param(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$fixture = $this->create_collection_fixture( 'flatlist' );
		$first   = $this->create_row_for_collection( $fixture['collection_id'], 'First' );
		$second  = $this->create_row_for_collection( $fixture['collection_id'], 'Second' );

		$response = $this->query_rows(
			array(
				'trait'  => $fixture['collection_id'],
				'parent' => $first,
			)
		);

		$this->assertSame( array( $first, $second ), array_column( $response->get_data()['rows'], 'id' ) );
		$this->assertNull( $response->get_data()['collection']['sub_items'] );
		$this->assertSame( 0, $response->get_data()['rows'][0]['child_count'] );
	}

	public function test_the_parent_param_refuses_more_than_100_parents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$fixture = $this->create_collection_fixture( 'manyparents' );
		$args    = array( 'trait' => $fixture['collection_id'] );

		$this->assertSame( 200, $this->query_rows( $args + array( 'parent' => range( 1, 100 ) ) )->get_status() );
		$this->assertSame( 400, $this->query_rows( $args + array( 'parent' => range( 1, 101 ) ) )->get_status() );
	}

	/**
	 * Gives a collection a parent property and its reverse, and names the
	 * first one as its hierarchy.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array{parent_field_id:int,children_field_id:int}
	 */
	private function turn_on_sub_items( int $collection_id ): array {
		$parent_field_id   = $this->add_field_to_collection(
			$collection_id,
			'relation',
			array(
				'related_collection_id' => (string) $collection_id,
				'relation_multiple'     => '0',
			)
		);
		$children_field_id = $this->add_field_to_collection(
			$collection_id,
			'relation',
			array(
				'related_collection_id'     => (string) $collection_id,
				'relation_multiple'         => '1',
				'relation_reverse_field_id' => (string) $parent_field_id,
			)
		);
		update_post_meta( $parent_field_id, 'relation_reverse_field_id', (string) $children_field_id );
		SubItems::turn_on( $collection_id, $parent_field_id );

		return array(
			'parent_field_id'   => $parent_field_id,
			'children_field_id' => $children_field_id,
		);
	}

	/**
	 * Creates a row under a parent, writing both sides of the link the way
	 * `Relations` stores them.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $title         Row title.
	 * @param int    $parent_id     Parent row ID.
	 * @param array  $hierarchy     Property IDs from `turn_on_sub_items()`.
	 */
	private function create_sub_item( int $collection_id, string $title, int $parent_id, array $hierarchy ): int {
		$row_id = $this->create_row_for_collection( $collection_id, $title );
		add_post_meta( $row_id, "field-{$hierarchy['parent_field_id']}", (string) $parent_id );
		add_post_meta( $parent_id, "field-{$hierarchy['children_field_id']}", (string) $row_id );
		return $row_id;
	}

	/**
	 * Visitors get only the related rows that are ready to show.
	 *
	 * @dataProvider unpublished_statuses
	 *
	 * @param string $status Status of one of the related rows.
	 */
	public function test_public_reads_leave_unpublished_and_archived_targets_out_of_relations_and_rollups( string $status ): void {
		( new ArchiveCascade() )->register_status();
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$fixture = $this->create_relation_rollup_fixture( 'reldraft' );
		$source  = $fixture['source_collection_id'];
		$target  = (int) get_post_meta( $fixture['relation_field_id'], 'related_collection_id', true );
		// A rollup of the related rows' own relation, so the same rows are left out one level down too.
		$peers_id  = $this->add_field_to_collection(
			$target,
			'relation',
			array(
				'related_collection_id' => (string) $target,
				'relation_multiple'     => '1',
			)
		);
		$nested_id = $this->add_field_to_collection(
			$source,
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $fixture['relation_field_id'],
				'rollup_target_field_id'   => (string) $peers_id,
				'rollup_aggregator'        => 'show_original',
			)
		);
		$hidden_id = $fixture['trashed_target_id'];
		add_post_meta( $fixture['active_target_id'], "field-{$peers_id}", (string) $hidden_id );
		add_post_meta( $fixture['active_target_id'], "field-{$peers_id}", (string) $fixture['archived_target_id'] );
		add_post_meta( $fixture['active_target_id'], "field-{$peers_id}", (string) $fixture['active_target_id'] );
		foreach ( array( $source, $target ) as $collection_id ) {
			wp_update_post(
				array(
					'ID'          => $collection_id,
					'post_status' => 'publish',
				)
			);
		}
		wp_update_post(
			array(
				'ID'            => $hidden_id,
				'post_status'   => $status,
				'post_date_gmt' => gmdate( 'Y-m-d H:i:s', time() + WEEK_IN_SECONDS ),
				'edit_date'     => true,
			)
		);
		$this->assertSame( $status, get_post_status( $hidden_id ) );

		( new ArchiveCascade() )->archive( $fixture['archived_target_id'] );
		wp_update_post(
			array(
				'ID'          => $fixture['active_target_id'],
				'post_status' => 'publish',
			)
		);

		$relation = "field-{$fixture['relation_field_id']}";
		$count    = "field-{$fixture['count_field_id']}";
		$sum      = "field-{$fixture['sum_field_id']}";
		$nested   = "field-{$nested_id}";
		$shown    = array( $fixture['active_target_id'] );

		$page_id  = $this->create_page_showing( $source, array( 'fields' => array( $relation, $count, $sum, $nested ) ) );
		$response = $this->query_public_rows( $source, $page_id );
		$this->assertSame( 200, $response->get_status() );
		$meta = array_column( $response->get_data()['rows'], null, 'id' )[ $fixture['source_row_id'] ]['meta'];
		$this->assertSame( $shown, array_column( $meta[ $relation ], 'id' ) );
		$this->assertSame( 1, $meta[ $count ] );
		$this->assertSame( 10.0, $meta[ $sum ] );
		$this->assertSame( $shown, array_column( $meta[ $nested ], 'id' ) );

		// The row's own page reads its values here.
		$values = ( new RowsController() )->typed_values_for_row( get_post( $fixture['source_row_id'] ) )['fields'];
		$this->assertSame( $shown, array_column( $values[ $fixture['relation_field_id'] ], 'id' ) );
		$this->assertSame( 10.0, $values[ $fixture['sum_field_id'] ] );

		wp_set_current_user( $editor_id );
		$this->assertCount( 3, $this->relation_refs_for_source_row( $fixture ) );
		$this->assertSame( array( 3, 60.0 ), $this->rollup_values_for_source_row( $fixture ) );
	}

	/**
	 * Every property that names a related document leaves out the titles of
	 * the ones the viewer can't open, and shows them again once they can.
	 */
	public function test_public_reads_name_only_the_related_documents_the_viewer_can_open(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$fixture  = $this->create_relation_rollup_fixture( 'relnames' );
		$source   = $fixture['source_collection_id'];
		$target   = (int) get_post_meta( $fixture['relation_field_id'], 'related_collection_id', true );
		$rollup   = fn( int $relation_id, string $target_field, string $aggregator, int $collection_id ): int => $this->add_field_to_collection(
			$collection_id,
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $relation_id,
				'rollup_target_field_id'   => $target_field,
				'rollup_target_type'       => '' === $target_field ? 'title' : 'relation',
				'rollup_aggregator'        => $aggregator,
			)
		);
		$peers    = $this->add_field_to_collection(
			$target,
			'relation',
			array(
				'related_collection_id' => (string) $target,
				'relation_multiple'     => '1',
			)
		);
		$single   = $this->add_field_to_collection(
			$source,
			'relation',
			array(
				'related_collection_id' => (string) $target,
				'relation_multiple'     => '0',
			)
		);
		$active   = $fixture['active_target_id'];
		$archived = $fixture['archived_target_id'];
		foreach ( array( $active, $archived ) as $id ) {
			add_post_meta( $id, "field-{$peers}", (string) $fixture['trashed_target_id'] );
			add_post_meta( $id, "field-{$peers}", (string) $active );
		}
		add_post_meta( $fixture['source_row_id'], "field-{$single}", (string) $active );
		wp_update_post(
			array(
				'ID'         => $single,
				'post_title' => 'Main',
			)
		);
		$relation = $fixture['relation_field_id'];
		$fields   = array(
			'relation' => $relation,
			'single'   => $single,
			'titles'   => $rollup( $relation, '', 'show_original', $source ),
			'peers'    => $rollup( $relation, (string) $peers, 'show_original', $source ),
			'joined'   => $this->create_formula_field( $source, 'Joined', 'prop("Relation").join(", ")' ),
			'mapped'   => $this->create_formula_field( $source, 'Mapped', 'prop("Relation").map(current.prop("Title")).join("/")' ),
			'count'    => $fixture['count_field_id'],
		);
		FormulaMaterializer::recompute_row( $source, $fixture['source_row_id'] );
		foreach ( array( $source, $target, $fixture['source_row_id'], $active ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_status' => 'publish',
				)
			);
		}
		$page_id = $this->create_page_showing( $source, array( 'fields' => array_map( static fn( int $id ): string => "field-{$id}", array_values( $fields ) ) ) );
		$names   = static fn( mixed $value ): mixed => is_array( $value )
			? array_map( static fn( mixed $entry ): mixed => is_array( $entry ) ? $entry['title']['raw'] : $entry, $value )
			: $value;
		$read    = function () use ( $source, $page_id, $fixture, $fields, $names ): array {
			$rows = $this->query_rows(
				array(
					'trait'              => $source,
					'context'            => 'view',
					PublishedView::PARAM => self::view_token( $page_id, $source ),
				)
			);
			$row  = array_column( $rows->get_data()['rows'], null, 'id' )[ $fixture['source_row_id'] ];
			$page = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$fixture['source_row_id']}" ) )->get_data();
			$own  = ( new RowsController() )->typed_values_for_row( get_post( $fixture['source_row_id'] ) )['fields'];
			$seen = array();
			foreach ( $fields as $name => $id ) {
				$seen[ $name ] = $names( $row['meta'][ "field-{$id}" ] );
				$this->assertSame( $seen[ $name ], $names( $own[ $id ] ), $name );
			}
			return array( $seen, (string) wp_json_encode( array( $row['meta'], $page ) ) );
		};
		$visitor = array(
			'relation' => array( 'Active', 'Private documents' ),
			'single'   => array( 'Active' ),
			'titles'   => array( 'Active', 'Private documents' ),
			'peers'    => array( 'Active', 'Active', 'Private documents' ),
			'joined'   => 'Active, Private document, Private document',
			'mapped'   => 'Active/Private document/Private document',
			'count'    => 3,
		);

		foreach ( array( 0, $this->create_user( 'author' ) ) as $user_id ) {
			wp_set_current_user( $user_id );
			[ $seen, $json ] = $read();
			$this->assertSame( $visitor, $seen );
			$this->assertDoesNotMatchRegularExpression( '/Archived|Trashed|archived"|trashed/', $json );
		}

		// Someone who can open them sees every title on the same page.
		wp_set_current_user( $editor_id );
		[ $seen ] = $read();
		$this->assertSame( array( 'Active', 'Archived', 'Trashed' ), $seen['relation'] );
		$this->assertSame( array( 'Active', 'Archived', 'Trashed' ), $seen['titles'] );
		$this->assertSame( 'Active, Archived, Trashed', $seen['joined'] );
		$this->assertSame( 'Active/Archived/Trashed', $seen['mapped'] );

		// Going private takes the title away.
		wp_update_post(
			array(
				'ID'          => $active,
				'post_status' => 'private',
			)
		);
		wp_set_current_user( 0 );
		[ $seen, $json ] = $read();
		$this->assertSame( array( 'Private documents' ), $seen['relation'] );
		$this->assertSame( array( 'Private document' ), $seen['single'] );
		$this->assertStringNotContainsString( 'Active', $json );
	}

	/**
	 * Visitors get the icon of a related document only when they can open it.
	 *
	 * @dataProvider unopenable_statuses
	 *
	 * @param string $status Status of the related document.
	 */
	public function test_public_reads_leave_out_icons_of_related_documents_visitors_cannot_open( string $status ): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$fixture = $this->create_relation_rollup_fixture( 'relhidicon' );
		$source  = $fixture['source_collection_id'];
		$related = $fixture['active_target_id'];
		$target  = (int) get_post_meta( $fixture['relation_field_id'], 'related_collection_id', true );
		foreach ( array( $source, $target ) as $collection_id ) {
			wp_update_post(
				array(
					'ID'          => $collection_id,
					'post_status' => 'publish',
				)
			);
		}
		$image = (int) wp_insert_attachment(
			array(
				'post_mime_type' => 'image/png',
				'post_title'     => 'Logo',
			),
			'2026/12/related-logo.png'
		);
		update_post_meta( $related, 'cortext_document_icon', wp_slash( '{"type":"image","id":' . $image . '}' ) );
		$set_status = static fn( string $new_status ) => wp_update_post(
			array(
				'ID'            => $related,
				'post_status'   => $new_status,
				'post_date_gmt' => gmdate( 'Y-m-d H:i:s', time() + ( 'future' === $new_status ? WEEK_IN_SECONDS : -WEEK_IN_SECONDS ) ),
				'edit_date'     => true,
			)
		);
		$set_status( $status );
		$this->assertSame( $status, get_post_status( $related ) );
		$page_id = $this->create_page_showing( $source, array( 'fields' => array( "field-{$fixture['relation_field_id']}" ) ) );
		$public  = fn(): string => (string) wp_json_encode( $this->query_public_rows( $source, $page_id )->get_data()['rows'], JSON_UNESCAPED_SLASHES );

		$rows = $public();
		$this->assertStringNotContainsString( 'related-logo.png', $rows );
		$this->assertStringNotContainsString( 'cortext_document_icon":"{', $rows );
		$this->assertStringNotContainsString( '"icon"', $rows );

		wp_set_current_user( $editor_id );
		$this->assertArrayHasKey( 'icon_url', array_column( $this->relation_refs_for_source_row( $fixture ), null, 'id' )[ $related ] );

		$set_status( 'publish' );
		$this->assertStringContainsString( 'related-logo.png', $public() );
	}

	public static function unopenable_statuses(): array {
		return self::unpublished_statuses() + array( 'private' => array( 'private' ) );
	}

	public static function unpublished_statuses(): array {
		return array(
			'draft'     => array( 'draft' ),
			'pending'   => array( 'pending' ),
			'scheduled' => array( 'future' ),
		);
	}

	public function test_a_version_shows_only_links_and_files_its_reader_could_add(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$private_id   = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Private post',
			)
		);
		$private_file = $this->create_attachment( $private_id, 'private.pdf', 'application/pdf' );
		$kept_file    = $this->create_attachment( $private_id, 'kept.pdf', 'application/pdf' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$source   = $this->create_collection_fixture( 'version-source' );
		$target   = $this->create_collection_fixture( 'version-target' );
		$relation = $this->add_field_to_collection( $source['collection_id'], 'relation', array( 'related_collection_id' => (string) $target['collection_id'] ) );
		$files    = $this->add_field_to_collection( $source['collection_id'], 'files' );
		$row_id   = $this->create_row_fixture( $source['collection_id'], 'Row', 'private' );
		$linked   = $this->create_row_fixture( $target['collection_id'], 'Linked row', 'private' );
		add_post_meta( $row_id, "field-{$files}", (string) $kept_file );

		$version_id = (int) wp_insert_post(
			array(
				'post_type'   => 'revision',
				'post_status' => 'inherit',
				'post_parent' => $row_id,
				'post_name'   => "{$row_id}-autosave-v1",
			)
		);
		foreach ( array( $linked, $private_id ) as $id ) {
			add_metadata( 'post', $version_id, "field-{$relation}", (string) $id );
		}
		foreach ( array( $kept_file, $private_file ) as $id ) {
			add_metadata( 'post', $version_id, "field-{$files}", (string) $id );
		}

		$read   = new \ReflectionMethod( RowsController::class, 'revision_hydrated_meta' );
		$values = $read->invoke( new RowsController(), $version_id, $row_id );

		$this->assertSame( array( $linked ), array_column( $values[ "field-{$relation}" ], 'id' ) );
		$this->assertSame( array( $kept_file ), array_column( $values[ "field-{$files}" ], 'id' ) );
	}

	/**
	 * Builds a source collection whose row relates to three target rows, plus
	 * count and sum rollups over that relation.
	 *
	 * @param string $slug Collection slug prefix.
	 * @return array<string,int>
	 */
	private function create_relation_rollup_fixture( string $slug ): array {
		$target      = $this->create_collection_fixture( "{$slug}-target", 'number' );
		$source      = $this->create_collection_fixture( "{$slug}-source", 'text' );
		$relation_id = $this->add_field_to_collection(
			$source['collection_id'],
			'relation',
			array(
				'related_collection_id' => (string) $target['collection_id'],
				'relation_multiple'     => '1',
			)
		);
		$count_id    = $this->add_field_to_collection(
			$source['collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $relation_id,
				'rollup_aggregator'        => 'count',
			)
		);
		$sum_id      = $this->add_field_to_collection(
			$source['collection_id'],
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $relation_id,
				'rollup_target_field_id'   => (string) $target['field_id'],
				'rollup_aggregator'        => 'sum',
			)
		);

		$score_key   = "field-{$target['field_id']}";
		$active_id   = $this->create_row_fixture( $target['collection_id'], 'Active', 'private', array( $score_key => '10' ) );
		$archived_id = $this->create_row_fixture( $target['collection_id'], 'Archived', 'private', array( $score_key => '20' ) );
		$trashed_id  = $this->create_row_fixture( $target['collection_id'], 'Trashed', 'private', array( $score_key => '30' ) );
		$source_row  = $this->create_row_fixture( $source['collection_id'], 'Source', 'private' );
		foreach ( array( $active_id, $archived_id, $trashed_id ) as $target_id ) {
			add_post_meta( $source_row, "field-{$relation_id}", (string) $target_id );
		}

		return array(
			'source_collection_id' => $source['collection_id'],
			'source_row_id'        => $source_row,
			'relation_field_id'    => $relation_id,
			'count_field_id'       => $count_id,
			'sum_field_id'         => $sum_id,
			'active_target_id'     => $active_id,
			'archived_target_id'   => $archived_id,
			'trashed_target_id'    => $trashed_id,
		);
	}

	private function source_row_meta( array $fixture ): array {
		$response = $this->query_rows(
			array(
				'trait'   => $fixture['source_collection_id'],
				'context' => 'edit',
			)
		);
		$this->assertSame( 200, $response->get_status() );
		$rows = array_column( $response->get_data()['rows'], null, 'id' );
		return $rows[ $fixture['source_row_id'] ]['meta'];
	}

	private function relation_refs_for_source_row( array $fixture ): array {
		return $this->source_row_meta( $fixture )[ "field-{$fixture['relation_field_id']}" ];
	}

	private function rollup_values_for_source_row( array $fixture ): array {
		$meta = $this->source_row_meta( $fixture );
		return array(
			$meta[ "field-{$fixture['count_field_id']}" ],
			$meta[ "field-{$fixture['sum_field_id']}" ],
		);
	}

	private function query_rows( array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	/**
	 * Forces FieldValueIndex::can_read() to return true for the callback, then
	 * restores the postmeta-only default. WorDBless has no index table, so this
	 * checks path selection without running the indexed SQL.
	 *
	 * @param callable $callback Callback to run while the index reports readable.
	 */
	private function with_readable_index( callable $callback ): void {
		$reflection  = new \ReflectionClass( FieldValueIndex::class );
		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );

		update_option(
			'cortext_field_values_index_state',
			array(
				'status' => FieldValueIndex::STATUS_READY,
				'schema' => 4,
			)
		);
		$table_cache->setValue( null, array( ( new FieldValueIndex() )->table_name() => true ) );

		try {
			$callback();
		} finally {
			$table_cache->setValue( null, array() );
			FieldValueIndex::flush_runtime_caches();
			delete_option( 'cortext_field_values_index_state' );
		}
	}

	private function get_document_record( int $document_id, ?string $fields = null ): array {
		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$document_id}" );
		$request->set_param( 'context', 'edit' );
		if ( null !== $fields ) {
			$request->set_param( '_fields', $fields );
		}
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		return $response->get_data();
	}

	private function get_document_record_from_list( int $document_id ): array {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'context', 'edit' );
		$request->set_param( 'status', array( 'draft', 'private', 'publish' ) );
		$request->set_param( 'include', array( $document_id ) );
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		foreach ( $response->get_data() as $record ) {
			if ( isset( $record['id'] ) && (int) $record['id'] === $document_id ) {
				return $record;
			}
		}

		$this->fail( 'Expected the list response to contain the document.' );
	}

	/**
	 * Publishes a document holding one data-view block of the collection.
	 *
	 * @param int        $collection_id Collection the block shows.
	 * @param array|null $view          Saved view, or null for the block default.
	 * @param string     $post_status   Status of the document.
	 */
	private function create_page_showing( int $collection_id, ?array $view, string $post_status = 'publish' ): int {
		$attrs = array( 'collectionId' => $collection_id );
		if ( null !== $view ) {
			$attrs['view'] = $view;
		}
		// Keep the block JSON as a database would, unslashed.
		$this->install_final_post_storage();
		$page_id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => $post_status,
				'post_title'   => 'Page',
				'post_content' => serialize_block(
					array(
						'blockName'    => DataView::BLOCK_NAME,
						'attrs'        => $attrs,
						'innerBlocks'  => array(),
						'innerHTML'    => '',
						'innerContent' => array(),
					)
				),
			)
		);
		$this->uninstall_database_slashing();
		return $page_id;
	}

	/**
	 * Reads a collection's rows the way a logged-out visitor of a page does.
	 *
	 * @param int   $collection_id Collection to read.
	 * @param int   $source_id     Document showing the collection.
	 * @param array $params        Extra query params.
	 */
	private function query_public_rows( int $collection_id, int $source_id, array $params = array() ): \WP_REST_Response {
		wp_set_current_user( 0 );
		return $this->query_rows(
			$params + array(
				'trait'              => $collection_id,
				'context'            => 'view',
				PublishedView::PARAM => self::view_token( $source_id, $collection_id ),
			)
		);
	}

	/**
	 * Creates a collection document and one scalar field.
	 *
	 * @param string $slug        Cosmetic slug stored as `post_name`.
	 * @param string $field_type  Type of the seeded field.
	 * @param string $post_status Collection post status.
	 * @return array{collection_id:int,field_id:int}
	 */
	private function create_collection_fixture(
		string $slug,
		string $field_type = 'number',
		string $post_status = 'private'
	): array {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $post_status,
				'post_title'  => ucfirst( $slug ),
				'post_name'   => $slug,
			)
		);

		$field_id = $this->create_collection_field( $collection_id, 'Score', $field_type );

		return array(
			'collection_id' => $collection_id,
			'field_id'      => $field_id,
		);
	}

	private function create_collection_field( int $collection_id, string $title, string $field_type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $field_type ),
			)
		);

		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		return $field_id;
	}

	private function create_attachment( int $parent_id, string $filename, string $mime ): int {
		$attachment_id = (int) wp_insert_post(
			array(
				'post_type'      => 'attachment',
				'post_parent'    => $parent_id,
				'post_status'    => 'inherit',
				'post_mime_type' => $mime,
				'post_title'     => pathinfo( $filename, PATHINFO_FILENAME ),
			)
		);
		update_post_meta( $attachment_id, '_wp_attached_file', "2026/11/{$filename}" );
		return $attachment_id;
	}

	private function register_row_meta_hooks(): void {
		$document = new Document();
		$document->register_field_meta();
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $document, 'prepare_meta_updates' ), 10, 2 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $document, 'apply_meta_updates' ), 20, 3 );
	}

	private function update_row_meta( int $row_id, array $meta ): \WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', "/wp/v2/crtxt_documents/{$row_id}" );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'meta', $meta );
		return rest_do_request( $request );
	}

	private function add_field_to_collection( int $collection_id, string $field_type, array $meta = array() ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => ucfirst( $field_type ),
				'meta_input'  => array_merge( array( 'type' => $field_type ), $meta ),
			)
		);

		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		return $field_id;
	}

	private function create_row_fixture( int $collection_id, string $title, string $post_status, array $meta = array() ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $post_status,
				'post_title'  => $title,
			)
		);

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		if ( $term_id > 0 ) {
			wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
			DocumentPlacement::place_outside_tree( $row_id );
		}

		foreach ( $meta as $key => $value ) {
			update_post_meta( $row_id, $key, $value );
		}

		return $row_id;
	}

	private function create_row_for_collection( int $collection_id, string $title ): int {
		return $this->create_row_fixture( $collection_id, $title, 'publish' );
	}

	private function add_membership( int $row_id, int $collection_id ): void {
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		$existing = wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
		$existing = is_array( $existing ) ? array_map( 'intval', $existing ) : array();
		wp_set_object_terms(
			$row_id,
			array_values( array_unique( array_merge( $existing, array( $term_id ) ) ) ),
			TraitTaxonomy::TAXONOMY,
			false
		);
	}

	private function create_formula_field( int $collection_id, string $title, string $expression ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => 'formula' ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		$compiled = ( new FormulaCompiler() )->compile( $expression, $collection_id, $field_id );
		update_post_meta( $field_id, 'expression', $expression );
		update_post_meta( $field_id, 'formula_result_type', $compiled['result_type'] );
		update_post_meta( $field_id, 'formula_ast', wp_json_encode( $compiled['ast'] ) );
		update_post_meta( $field_id, 'formula_dep_field_ids', wp_json_encode( $compiled['deps'] ) );
		update_post_meta( $field_id, 'formula_resolved_refs', wp_json_encode( $compiled['refs'] ) );
		update_post_meta( $field_id, 'formula_is_volatile', ! empty( $compiled['volatile'] ) ? '1' : '0' );
		FormulaMaterializer::recompute_collection( $collection_id );

		return $field_id;
	}

	private function create_attachment_fixture(): int {
		return (int) wp_insert_post(
			array(
				'post_type'      => 'attachment',
				'post_status'    => 'inherit',
				'post_mime_type' => 'image/jpeg',
				'post_title'     => 'Cover',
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
