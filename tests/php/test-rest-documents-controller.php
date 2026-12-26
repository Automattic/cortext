<?php
/**
 * Tests for Cortext\Rest\DocumentsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Relations;
use Cortext\Rest\DocumentsController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Documents_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryReversePointerDelete;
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
		$this->install_in_memory_reverse_pointer_delete();
		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_reverse_pointer_delete();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_route_is_registered(): void {
		$routes = rest_get_server()->get_routes();
		$this->assertArrayHasKey( '/cortext/v1/documents', $routes );
	}

	public function test_requires_edit_posts_capability(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = $this->query();

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_returns_pages_and_rows_with_excerpts(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$page_id       = $this->create_page(
			array(
				'post_title'   => 'Welcome',
				'post_name'    => 'welcome',
				'post_content' => 'The quick brown fox.',
			)
		);
		$row_id        = $this->create_row( $collection_id, 'Launch plan' );

		$response = $this->query();

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertArrayHasKey( 'documents', $data );
		$this->assertArrayHasKey( 'total', $data );

		$by_id = array();
		foreach ( $data['documents'] as $document ) {
			$by_id[ $document['id'] ] = $document;
		}

		$this->assertArrayHasKey( $page_id, $by_id );
		$this->assertSame( 'Welcome', $by_id[ $page_id ]['title'] );
		$this->assertStringContainsString( 'quick brown fox', $by_id[ $page_id ]['excerpt'] );

		$this->assertArrayHasKey( $row_id, $by_id );
		$this->assertSame( 'Projects', $by_id[ $row_id ]['collection']['title'] );
	}

	public function test_matches_search(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$match     = $this->create_page( array( 'post_title' => 'Quarterly report' ) );
		$unrelated = $this->create_page( array( 'post_title' => 'Unrelated' ) );

		$response = $this->query( array( 'search' => 'quarterly' ) );

		$ids = array_column( $response->get_data()['documents'], 'id' );
		$this->assertContains( $match, $ids );
		$this->assertNotContains( $unrelated, $ids );
	}

	public function test_search_lists_tables_only_when_asked(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$page_id       = $this->create_page(
			array(
				'post_title'   => 'Quarterly report',
				'post_content' => '<!-- wp:cortext/data-view {"collectionId":' . $collection_id . '} /-->',
			)
		);

		$with    = array_column(
			$this->query(
				array(
					'search'         => 'quarterly',
					'include_tables' => true,
				)
			)->get_data()['documents'],
			null,
			'id'
		);
		$without = array_column( $this->query( array( 'search' => 'quarterly' ) )->get_data()['documents'], null, 'id' );

		$this->assertSame( array( array( 'collectionId' => $collection_id ) ), $with[ $page_id ]['tables'] );
		$this->assertArrayNotHasKey( 'tables', $without[ $page_id ] );
	}

	public function test_search_leaves_out_archived_and_trashed_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live     = $this->create_page( array( 'post_title' => 'Roadmap live' ) );
		$archived = $this->create_page(
			array(
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Roadmap archived',
			)
		);
		$trashed  = $this->create_page( array( 'post_title' => 'Roadmap trashed' ) );
		wp_trash_post( $trashed );

		$ids = array_column( $this->query( array( 'search' => 'roadmap' ) )->get_data()['documents'], 'id' );

		$this->assertContains( $live, $ids );
		$this->assertNotContains( $archived, $ids );
		$this->assertNotContains( $trashed, $ids );
	}

	public function test_status_trash_lists_pages_and_rows_with_trash_metadata(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection( 'albums', 'Albums' );
		$page_id       = $this->create_page(
			array(
				'post_title'  => 'Trashed page',
				'post_parent' => 123,
				'meta_input'  => array(
					DocumentIdentity::META_KEY       => '{"type":"emoji","value":"P"}',
					TrashCascade::PARENT_MARKER_META => '99',
				),
			)
		);
		wp_trash_post( $page_id );

		$row_id = $this->create_row( $collection_id, 'Trashed album' );
		wp_trash_post( $row_id );

		$visible_page = $this->create_page( array( 'post_title' => 'Still here' ) );

		$response = $this->query( array( 'status' => 'trash' ) );

		$this->assertSame( 200, $response->get_status() );
		$by_id = array_column( $response->get_data()['documents'], null, 'id' );

		$this->assertArrayHasKey( $page_id, $by_id );
		$this->assertArrayHasKey( $row_id, $by_id );
		$this->assertArrayNotHasKey( $visible_page, $by_id );

		$page = $by_id[ $page_id ];
		$this->assertSame( 123, $page['parent'] );
		$this->assertSame( 99, $page['meta'][ TrashCascade::PARENT_MARKER_META ] );
		$this->assertSame( '{"type":"emoji","value":"P"}', $page['meta']['cortext_document_icon'] );

		$row = $by_id[ $row_id ];
		$this->assertSame( $collection_id, $row['collection']['id'] );
		$this->assertSame( 'Albums', $row['collection']['title'] );
	}

	public function test_status_trash_surfaces_parent_marker_on_nested_collections(): void {
		// Without this marker in the response, the sidebar can't tell which
		// collection was trashed by which owner page, so the entries would
		// render as roots instead of nesting under their owner page.
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$owner_page = $this->create_page( array( 'post_title' => 'Owner' ) );
		$nested_id  = $this->create_collection( 'action-items', 'Action items' );
		// Sit the trashed collection underneath the owner page so the cascade
		// marker has a counterpart in the page tree.
		wp_update_post(
			array(
				'ID'          => $nested_id,
				'post_parent' => $owner_page,
			)
		);
		update_post_meta(
			$nested_id,
			TrashCascade::PARENT_MARKER_META,
			$owner_page
		);
		wp_trash_post( $nested_id );

		$response = $this->query( array( 'status' => 'trash' ) );

		$by_id = array_column( $response->get_data()['documents'], null, 'id' );
		$this->assertArrayHasKey( $nested_id, $by_id );
		$this->assertSame(
			$owner_page,
			$by_id[ $nested_id ]['meta'][ TrashCascade::PARENT_MARKER_META ]
		);
	}

	public function test_status_trash_excerpt_is_excluded(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_page( array( 'post_title' => 'Trashed' ) );
		wp_trash_post( $page_id );

		$response = $this->query( array( 'status' => 'trash' ) );

		$by_id = array_column( $response->get_data()['documents'], null, 'id' );
		$this->assertArrayHasKey( $page_id, $by_id );
		// Trash lists carry trash metadata; excerpts are only for live
		// document lists.
		$this->assertArrayHasKey( 'meta', $by_id[ $page_id ] );
		$this->assertArrayNotHasKey( 'excerpt', $by_id[ $page_id ] );
	}

	public function test_archived_listing_is_unpaginated_and_includes_archive_metadata(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$root_id    = $this->create_page(
			array(
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Archived root',
			)
		);
		$child_id   = $this->create_page(
			array(
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_parent' => $root_id,
				'post_title'  => 'Archived child',
				'meta_input'  => array(
					ArchiveCascade::PARENT_MARKER_META => $root_id,
				),
			)
		);
		$visible_id = $this->create_page( array( 'post_title' => 'Visible page' ) );

		$response = $this->query(
			array(
				'status'   => Documents::STATUS_ARCHIVED,
				'per_page' => 1,
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data  = $response->get_data();
		$by_id = array_column( $data['documents'], null, 'id' );
		$this->assertSame( 2, $data['total'] );
		$this->assertCount( 2, $data['documents'], 'Archived listings ignore per_page.' );
		$this->assertArrayHasKey( $root_id, $by_id );
		$this->assertArrayHasKey( $child_id, $by_id );
		$this->assertArrayNotHasKey( $visible_id, $by_id );
		$this->assertSame( $root_id, $by_id[ $child_id ]['meta'][ ArchiveCascade::PARENT_MARKER_META ] );
		$this->assertArrayHasKey( ArchiveCascade::COLLECTION_MARKER_META, $by_id[ $child_id ]['meta'] );
		$this->assertArrayHasKey( 'cortext_defines_trait', $by_id[ $child_id ] );
		$this->assertArrayNotHasKey( 'excerpt', $by_id[ $child_id ] );

		$default_ids = array_column( $this->query()->get_data()['documents'], 'id' );
		$this->assertContains( $visible_id, $default_ids );
		$this->assertNotContains( $root_id, $default_ids );
		$this->assertNotContains( $child_id, $default_ids );
	}

	public function test_lifecycle_counts_match_the_items_an_author_can_list(): void {
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );

		$collection_id = $this->create_page( array( 'post_status' => 'trash' ) );
		$root_id       = $this->create_page( array( 'post_status' => 'trash' ) );
		$this->create_page(
			array(
				'post_status' => 'trash',
				'meta_input'  => array( TrashCascade::PARENT_MARKER_META => $root_id ),
			)
		);
		// Its parent isn't in Trash anymore, so the view lists it on its own.
		$this->create_page(
			array(
				'post_status' => 'trash',
				'meta_input'  => array( TrashCascade::PARENT_MARKER_META => 999999 ),
			)
		);
		// A row whose collections are gone isn't listed.
		$this->create_page(
			array(
				'post_status' => 'trash',
				'meta_input'  => array( DocumentPlacement::OUTSIDE_TREE_META => '1' ),
			)
		);
		// Someone else's documents don't count, nor hide the author's.
		$other_root_id = $this->create_page(
			array(
				'post_status' => 'trash',
				'post_author' => $this->create_user( 'editor' ),
			)
		);
		$this->create_page(
			array(
				'post_status' => 'trash',
				'meta_input'  => array( TrashCascade::COLLECTION_MARKER_META => $other_root_id ),
			)
		);
		$this->create_page( array( 'post_status' => Documents::STATUS_ARCHIVED ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/documents/lifecycle-counts' ) );

		$this->assertSame( 200, $response->get_status() );
		// The collection, the root, the one without its parent, and the one
		// that went along with a document the author can't see.
		$this->assertSame(
			array(
				'trash'     => 4,
				'archived'  => 1,
				'published' => false,
			),
			$response->get_data()
		);
		$this->assertContains( $collection_id, array_column( $this->query( array( 'status' => 'trash' ) )->get_data()['documents'], 'id' ) );
	}

	public function test_lifecycle_counts_require_access_to_the_workspace(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/documents/lifecycle-counts' ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_lifecycle_counts_say_whether_the_user_has_published_documents(): void {
		$author_id = $this->create_user( 'author' );
		$editor_id = $this->create_user( 'editor' );
		$published = function (): bool {
			return rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/documents/lifecycle-counts' ) )->get_data()['published'];
		};

		wp_set_current_user( $editor_id );
		foreach ( array( 'private', 'draft', 'future', 'trash', Documents::STATUS_ARCHIVED ) as $status ) {
			$this->create_page( array( 'post_status' => $status ) + ( 'future' === $status ? array( 'post_date' => '2099-01-01 00:00:00' ) : array() ) );
		}
		$this->assertFalse( $published(), 'Nothing is published yet.' );

		$page_id = $this->create_page( array( 'post_status' => 'publish' ) );
		$this->assertTrue( $published() );

		// Published lists what the user can open, so an author has nothing there.
		wp_set_current_user( $author_id );
		$this->assertFalse( $published() );
		$this->create_page( array( 'post_status' => 'publish' ) );
		$this->assertTrue( $published() );

		wp_set_current_user( $editor_id );
		wp_update_post(
			array(
				'ID'          => $page_id,
				'post_status' => 'private',
			)
		);
		$this->assertTrue( $published(), "An editor sees the author's." );
	}

	public function test_lifecycle_counts_are_closed_to_people_who_cannot_publish(): void {
		wp_set_current_user( $this->create_user( 'contributor' ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/documents/lifecycle-counts' ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_default_listing_excludes_trashed_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live    = $this->create_page( array( 'post_title' => 'Live' ) );
		$trashed = $this->create_page( array( 'post_title' => 'Trashed' ) );
		wp_trash_post( $trashed );

		$ids = array_column( $this->query()->get_data()['documents'], 'id' );

		$this->assertContains( $live, $ids );
		$this->assertNotContains( $trashed, $ids );
	}

	public function test_traits_route_is_registered(): void {
		$routes = rest_get_server()->get_routes();
		$this->assertArrayHasKey( '/cortext/v1/documents/(?P<id>\d+)/traits', $routes );
	}

	public function test_put_traits_adds_membership_and_get_returns_all(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'projects', 'Projects' );
		$collection_b = $this->create_collection( 'people', 'People' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );

		$put = new WP_REST_Request( 'PUT', '/cortext/v1/documents/' . $row_id . '/traits' );
		$put->set_param( 'collection_ids', array( $collection_a, $collection_b ) );
		$put_response = rest_do_request( $put );
		$this->assertSame( 200, $put_response->get_status() );

		$get          = new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $row_id . '/traits' );
		$get_response = rest_do_request( $get );
		$this->assertSame( 200, $get_response->get_status() );

		$ids = array_map(
			static fn( array $collection ): int => $collection['id'],
			$get_response->get_data()['collections']
		);
		sort( $ids );
		$expected = array( $collection_a, $collection_b );
		sort( $expected );
		$this->assertSame( $expected, $ids );
	}

	public function test_get_traits_returns_the_singular_name_of_collections_that_have_one(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$authors   = $this->create_collection( 'authors', 'Authors' );
		$musicians = $this->create_collection( 'musicians', 'Musicians' );
		$row_id    = $this->create_row( $authors, 'Prince' );
		update_post_meta( $authors, Document::SINGULAR_NAME_META, 'Author' );

		$put = new WP_REST_Request( 'PUT', '/cortext/v1/documents/' . $row_id . '/traits' );
		$put->set_param( 'collection_ids', array( $authors, $musicians ) );
		$this->assertSame( 200, rest_do_request( $put )->get_status() );

		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $row_id . '/traits' ) );
		$this->assertSame( 200, $response->get_status() );

		$by_id = array_column( $response->get_data()['collections'], null, 'id' );
		$this->assertSame( 'Author', $by_id[ $authors ]['singular_name'] );
		$this->assertSame( 'Authors', $by_id[ $authors ]['title'] );
		$this->assertArrayNotHasKey( 'singular_name', $by_id[ $musicians ] );
	}

	public function test_put_traits_rejects_an_empty_set_for_a_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'projects', 'Projects' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );

		$put = new WP_REST_Request( 'PUT', '/cortext/v1/documents/' . $row_id . '/traits' );
		$put->set_param( 'collection_ids', array() );
		$response = rest_do_request( $put );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_membership_empty', $response->get_data()['code'] );
	}

	public function test_put_traits_rejects_unknown_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'projects', 'Projects' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );

		$put = new WP_REST_Request( 'PUT', '/cortext/v1/documents/' . $row_id . '/traits' );
		$put->set_param( 'collection_ids', array( $collection_a, 999999 ) );
		$response = rest_do_request( $put );

		$this->assertSame( 404, $response->get_status() );
		$this->assertSame( 'cortext_trait_not_found', $response->get_data()['code'] );
	}

	public function test_put_traits_rejects_trashed_collection_without_mutating_memberships(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$active_collection  = $this->create_collection( 'projects', 'Projects' );
		$trashed_collection = $this->create_collection( 'archived', 'Archived' );
		$row_id             = $this->create_row( $active_collection, 'Ada' );
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => 'trash',
			)
		);

		$response = $this->request_traits(
			$row_id,
			array( $active_collection, $trashed_collection )
		);

		$this->assertSame( 404, $response->get_status() );
		$this->assertSame( 'cortext_trait_not_found', $response->get_data()['code'] );
		$this->assertSame(
			array( $active_collection ),
			( new \Cortext\Documents() )->membership_ids( $row_id )
		);
	}

	public function test_put_traits_retains_unchanged_trashed_membership_while_editing_active_ones(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$trashed_collection = $this->create_collection( 'archived-retained', 'Archived' );
		$first_active       = $this->create_collection( 'projects-retained', 'Projects' );
		$second_active      = $this->create_collection( 'people-retained', 'People' );
		$row_id             = $this->create_row( $trashed_collection, 'Ada' );
		( new \Cortext\Documents() )->set_memberships(
			$row_id,
			array( $trashed_collection, $first_active )
		);
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => 'trash',
			)
		);

		$add_response = $this->request_traits(
			$row_id,
			array( $trashed_collection, $first_active, $second_active )
		);
		$this->assertSame( 200, $add_response->get_status() );

		$remove_response = $this->request_traits(
			$row_id,
			array( $trashed_collection, $second_active )
		);
		$this->assertSame( 200, $remove_response->get_status() );

		$ids = ( new \Cortext\Documents() )->membership_ids( $row_id );
		sort( $ids );
		$expected = array( $trashed_collection, $second_active );
		sort( $expected );
		$this->assertSame( $expected, $ids );
	}

	public function test_put_traits_rejects_leaving_only_trashed_memberships(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$active_collection  = $this->create_collection( 'only-active', 'Active' );
		$trashed_collection = $this->create_collection( 'only-trashed', 'Archived' );
		$row_id             = $this->create_row( $active_collection, 'Ada' );
		$this->add_membership( $row_id, $trashed_collection );
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => 'trash',
			)
		);

		$response = $this->request_traits( $row_id, array( $trashed_collection ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_membership_empty', $response->get_data()['code'] );
		$actual = ( new \Cortext\Documents() )->membership_ids( $row_id );
		sort( $actual );
		$expected = array( $active_collection, $trashed_collection );
		sort( $expected );
		$this->assertSame( $expected, $actual );
	}

	public function test_put_traits_rejects_adding_an_archived_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live_collection     = $this->create_collection( 'live', 'Live' );
		$archived_collection = $this->create_collection( 'archived', 'Archived' );
		$row_id              = $this->create_row( $live_collection, 'Ada' );
		$this->archive( $archived_collection );

		$response = $this->request_traits( $row_id, array( $live_collection, $archived_collection ) );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_membership_collection_archived', $response->get_data()['code'] );
		$this->assertSame( 'Unarchive this collection before adding documents to it.', $response->get_data()['message'] );
		$this->assertSame( array( $live_collection ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_put_traits_rejects_leaving_only_archived_memberships(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live_collection     = $this->create_collection( 'live', 'Live' );
		$archived_collection = $this->create_collection( 'archived', 'Archived' );
		$row_id              = $this->create_row( $live_collection, 'Ada' );
		$this->add_membership( $row_id, $archived_collection );
		$this->archive( $archived_collection );

		$response = $this->request_traits( $row_id, array( $archived_collection ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_membership_empty', $response->get_data()['code'] );
	}

	/**
	 * Archived and trashed rows are read-only, their traits included.
	 *
	 * @dataProvider retired_row_statuses
	 *
	 * @param string $status        Status the row is retired to.
	 * @param string $expected_code Error code the endpoint returns.
	 */
	public function test_put_traits_rejects_changes_on_a_retired_row( string $status, string $expected_code ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'a', 'A' );
		$collection_b = $this->create_collection( 'b', 'B' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_status' => $status,
			)
		);

		$response = $this->request_traits( $row_id, array( $collection_a, $collection_b ) );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( $expected_code, $response->get_data()['code'] );
		$this->assertSame( array( $collection_a ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public static function retired_row_statuses(): array {
		return array(
			'archived' => array( Documents::STATUS_ARCHIVED, 'cortext_document_archived' ),
			'trashed'  => array( 'trash', 'cortext_document_in_trash' ),
		);
	}

	/**
	 * A locked row is read-only, its traits included.
	 *
	 * @dataProvider locked_row_trait_changes
	 *
	 * @param bool $keeps_b Whether the request keeps the row's second collection.
	 * @param bool $adds_c  Whether the request adds a third collection.
	 */
	public function test_put_traits_rejects_changes_on_a_locked_row( bool $keeps_b, bool $adds_c ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'locked-a', 'A' );
		$collection_b = $this->create_collection( 'locked-b', 'B' );
		$collection_c = $this->create_collection( 'locked-c', 'C' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );
		$this->add_membership( $row_id, $collection_b );
		DocumentFreeze::freeze( $row_id );

		$requested = array_merge(
			array( $collection_a ),
			$keeps_b ? array( $collection_b ) : array(),
			$adds_c ? array( $collection_c ) : array()
		);
		$response  = $this->request_traits( $row_id, $requested );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_document_frozen', $response->get_data()['code'] );
		$this->assertEqualsCanonicalizing(
			array( $collection_a, $collection_b ),
			( new \Cortext\Documents() )->membership_ids( $row_id )
		);
	}

	public static function locked_row_trait_changes(): array {
		return array(
			'adding a trait'   => array( true, true ),
			'removing a trait' => array( false, false ),
		);
	}

	/**
	 * The lock belongs to the document whose traits change, so a locked
	 * collection still lets rows join and leave it.
	 */
	public function test_put_traits_lets_rows_join_and_leave_a_locked_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'open-a', 'A' );
		$collection_b = $this->create_collection( 'locked-b', 'B' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );
		DocumentFreeze::freeze( $collection_b );

		$joined = $this->request_traits( $row_id, array( $collection_a, $collection_b ) );

		$this->assertSame( 200, $joined->get_status() );
		$this->assertEqualsCanonicalizing(
			array( $collection_a, $collection_b ),
			( new \Cortext\Documents() )->membership_ids( $row_id )
		);

		$left = $this->request_traits( $row_id, array( $collection_a ) );

		$this->assertSame( 200, $left->get_status() );
		$this->assertSame( array( $collection_a ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_get_traits_marks_trashed_memberships_inactive(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$active_collection  = $this->create_collection( 'projects-flag', 'Projects' );
		$trashed_collection = $this->create_collection( 'archived-flag', 'Archived' );
		$row_id             = $this->create_row( $active_collection, 'Ada' );
		$this->add_membership( $row_id, $trashed_collection );
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => 'trash',
			)
		);

		$response = rest_do_request(
			new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $row_id . '/traits' )
		);

		$this->assertSame( 200, $response->get_status() );
		$active_by_id = array();
		foreach ( $response->get_data()['collections'] as $collection ) {
			$active_by_id[ (int) $collection['id'] ] = $collection['active'];
		}
		$this->assertTrue( $active_by_id[ $active_collection ] );
		$this->assertFalse( $active_by_id[ $trashed_collection ] );
	}

	public function test_get_traits_hides_the_details_of_a_collection_the_user_cannot_read(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$private_collection = $this->create_collection( 'private-traits', 'Secret plans' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$own_collection = $this->create_collection( 'own-traits', 'Mine' );
		$row_id         = $this->create_row( $own_collection, 'Ada' );
		$this->add_membership( $row_id, $private_collection );

		$response = rest_do_request(
			new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $row_id . '/traits' )
		);

		$this->assertSame( 200, $response->get_status() );
		$by_id = array_column( $response->get_data()['collections'], null, 'id' );
		$this->assertSame( 'Mine', $by_id[ $own_collection ]['title'] );
		$this->assertTrue( $by_id[ $own_collection ]['readable'] );
		$this->assertSame(
			array(
				'id'         => $private_collection,
				'active'     => true,
				'readable'   => false,
				'implied_by' => array(),
			),
			$by_id[ $private_collection ]
		);
	}

	public function test_put_traits_requires_permission_to_add_collection_membership(): void {
		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		$protected_collection = $this->create_collection( 'protected', 'Protected' );

		$attacker_id = $this->create_user( 'author' );
		wp_set_current_user( $attacker_id );
		$own_collection = $this->create_collection( 'mine', 'Mine' );
		$row_id         = $this->create_row( $own_collection, 'Ada' );

		$response = $this->request_traits(
			$row_id,
			array( $own_collection, $protected_collection )
		);

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_membership_collection_forbidden', $response->get_data()['code'] );
		$this->assertSame(
			array( $own_collection ),
			( new \Cortext\Documents() )->membership_ids( $row_id )
		);
	}

	public function test_put_traits_requires_permission_to_remove_collection_membership(): void {
		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		$protected_collection = $this->create_collection( 'protected-remove', 'Protected' );

		$attacker_id = $this->create_user( 'author' );
		wp_set_current_user( $attacker_id );
		$own_collection = $this->create_collection( 'mine-remove', 'Mine' );
		$row_id         = $this->create_row( $own_collection, 'Ada' );
		$this->add_membership( $row_id, $protected_collection );

		$response = $this->request_traits( $row_id, array( $own_collection ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_membership_collection_forbidden', $response->get_data()['code'] );
		$this->assertContains(
			$protected_collection,
			( new \Cortext\Documents() )->membership_ids( $row_id )
		);
	}

	public function test_duplicate_requires_permission_for_every_collection_the_copy_joins(): void {
		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		$protected_collection = $this->create_collection( 'protected-duplicate', 'Protected' );

		$attacker_id = $this->create_user( 'author' );
		wp_set_current_user( $attacker_id );
		$own_collection = $this->create_collection( 'mine-duplicate', 'Mine' );
		$row_id         = $this->create_row( $own_collection, 'Shared row' );
		$this->add_membership( $row_id, $protected_collection );

		$response = rest_do_request(
			new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $row_id . '/duplicate' )
		);

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_duplicate_collection_forbidden', $response->get_data()['code'] );
	}

	public function test_duplicate_leaves_a_retired_collection_behind_without_needing_access(): void {
		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		$protected_collection = $this->create_collection( 'protected-duplicate', 'Protected' );
		wp_trash_post( $protected_collection );

		wp_set_current_user( $this->create_user( 'author' ) );
		$own_collection = $this->create_collection( 'mine-duplicate', 'Mine' );
		$row_id         = $this->create_row( $own_collection, 'Shared row' );
		$this->add_membership( $row_id, $protected_collection );

		$response = rest_do_request(
			new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $row_id . '/duplicate' )
		);

		$this->assertSame( 201, $response->get_status() );
		$this->assertSame(
			array( $own_collection ),
			( new \Cortext\Documents() )->membership_ids( (int) $response->get_data()['id'] )
		);
	}

	public function test_traits_endpoint_rejects_collection_target(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'projects', 'Projects' );

		$response = rest_do_request(
			new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $collection_a . '/traits' )
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_membership_unsupported', $response->get_data()['code'] );
	}

	public function test_leaving_collection_detaches_relation_reverse_pointers_and_readd_restores(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks   = $this->create_collection( 'tasks', 'Tasks' );
		$people  = $this->create_collection( 'people', 'People' );
		$source  = $this->attach_relation_field( $tasks, $people );
		$reverse = $this->attach_relation_field( $people, $tasks );
		update_post_meta( $source, 'relation_reverse_field_id', (string) $reverse );
		update_post_meta( $reverse, 'relation_reverse_field_id', (string) $source );

		// A row in both Tasks and People, linked to a person via the Tasks
		// relation field.
		$row = $this->create_row( $tasks, 'Ship it' );
		$this->add_membership( $row, $people );
		$person = $this->create_row( $people, 'Ada' );
		add_post_meta( $row, Relations::meta_key( $source ), (string) $person );
		add_post_meta( $person, Relations::meta_key( $reverse ), (string) $row );

		// Leave Tasks (keep People): the related person should stop pointing back.
		$this->put_traits( $row, array( $people ) );
		$this->assertSame(
			array(),
			get_post_meta( $person, Relations::meta_key( $reverse ), false ),
			'Leaving a collection detaches its relation reverse pointers from related rows.'
		);
		$this->assertSame(
			array( (string) $person ),
			get_post_meta( $row, Relations::meta_key( $source ), false ),
			'The row keeps its forward value so re-adding the collection can restore the link.'
		);
		// Re-add Tasks: the membership comes back and the row's forward value is
		// untouched, so the reconcile path can rebuild the reverse pointer and the
		// index from it (those rebuilds run through `sync_relation_value` /
		// `index_row_field`, covered by their own tests and exercised in the real
		// environment, where the relation target query resolves).
		$this->put_traits( $row, array( $people, $tasks ) );
		$this->assertContains(
			$tasks,
			( new \Cortext\Documents() )->membership_ids( $row ),
			'Re-adding restores the collection membership.'
		);
		$this->assertSame(
			array( (string) $person ),
			get_post_meta( $row, Relations::meta_key( $source ), false ),
			'Re-adding keeps the row forward value intact for the reverse/index rebuild.'
		);
		$this->assertSame(
			array( (string) $row ),
			get_post_meta( $person, Relations::meta_key( $reverse ), false ),
			'Re-adding restores the reverse pointer removed when the row left the collection.'
		);
	}

	public function test_readd_keeps_single_reverse_link_claimed_by_another_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks   = $this->create_collection( 'tasks', 'Tasks' );
		$people  = $this->create_collection( 'people', 'People' );
		$source  = $this->attach_relation_field( $tasks, $people );
		$reverse = $this->attach_field(
			$people,
			'relation',
			array(
				'related_collection_id' => (string) $tasks,
				'relation_multiple'     => '0',
			)
		);
		update_post_meta( $source, 'relation_reverse_field_id', (string) $reverse );
		update_post_meta( $reverse, 'relation_reverse_field_id', (string) $source );

		$row = $this->create_row( $tasks, 'Ship it' );
		$this->add_membership( $row, $people );
		$claimed = $this->create_row( $people, 'Ada' );
		$free    = $this->create_row( $people, 'Grace' );
		add_post_meta( $row, Relations::meta_key( $source ), (string) $claimed );
		add_post_meta( $row, Relations::meta_key( $source ), (string) $free );
		add_post_meta( $claimed, Relations::meta_key( $reverse ), (string) $row );
		add_post_meta( $free, Relations::meta_key( $reverse ), (string) $row );

		$this->put_traits( $row, array( $people ) );

		// While the row is out of Tasks, another task takes Ada's only slot.
		$other = $this->create_row( $tasks, 'Write docs' );
		add_post_meta( $other, Relations::meta_key( $source ), (string) $claimed );
		update_post_meta( $claimed, Relations::meta_key( $reverse ), (string) $other );

		$this->put_traits( $row, array( $people, $tasks ) );

		$this->assertSame(
			array( (string) $other ),
			get_post_meta( $claimed, Relations::meta_key( $reverse ), false ),
			'The newer link keeps the single-valued reverse slot.'
		);
		$this->assertSame(
			array( (string) $claimed ),
			get_post_meta( $other, Relations::meta_key( $source ), false ),
			'Re-adding a membership does not rewrite another row\'s relation.'
		);
		$this->assertSame(
			array( (string) $free ),
			get_post_meta( $row, Relations::meta_key( $source ), false ),
			'The re-added row drops the target it lost and keeps the free one.'
		);
		$this->assertSame(
			array( (string) $row ),
			get_post_meta( $free, Relations::meta_key( $reverse ), false ),
			'A free single-valued reverse slot is restored.'
		);
	}

	public function test_put_traits_gives_a_tree_page_its_first_trait(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection = $this->create_collection( 'projects', 'Projects' );
		$parent     = $this->create_page();
		$page       = $this->create_page( array( 'post_parent' => $parent ) );

		$response = $this->request_traits( $page, array( $collection ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $collection ), ( new \Cortext\Documents() )->membership_ids( $page ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $page ) );
		$this->assertSame( $parent, get_post( $page )->post_parent );
	}

	public function test_put_traits_lets_a_tree_page_drop_every_trait(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'drop-a', 'A' );
		$collection_b = $this->create_collection( 'drop-b', 'B' );
		$page         = $this->create_page();
		$this->assertSame( 200, $this->request_traits( $page, array( $collection_a, $collection_b ) )->get_status() );

		$response = $this->request_traits( $page, array() );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array(), $response->get_data()['collections'] );
		$this->assertSame( array(), ( new \Cortext\Documents() )->membership_ids( $page ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $page ) );
	}

	public function test_put_traits_lets_a_tree_page_keep_only_an_archived_trait(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$archived = $this->create_collection( 'page-archived', 'Archived' );
		$live     = $this->create_collection( 'page-live', 'Live' );
		$page     = $this->create_page();
		$this->assertSame( 200, $this->request_traits( $page, array( $archived, $live ) )->get_status() );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$response = $this->request_traits( $page, array( $archived ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $archived ), ( new \Cortext\Documents() )->membership_ids( $page ) );
	}

	public function test_put_traits_rejects_changes_on_a_locked_page(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection = $this->create_collection( 'locked-page', 'Locked page' );
		$page       = $this->create_page();
		DocumentFreeze::freeze( $page );

		$response = $this->request_traits( $page, array( $collection ) );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_document_frozen', $response->get_data()['code'] );
		$this->assertSame( array(), ( new \Cortext\Documents() )->membership_ids( $page ) );
	}

	public function test_leaving_collection_keeps_relation_shared_by_retained_schema(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'shared-relation-a', 'Collection A' );
		$collection_b = $this->create_collection( 'shared-relation-b', 'Collection B' );
		$targets      = $this->create_collection( 'shared-relation-targets', 'Targets' );
		$source       = $this->attach_relation_field( $collection_a, $targets );
		$reverse      = $this->attach_relation_field( $targets, $collection_b );
		add_post_meta( $collection_b, 'cortext_fields', (string) $source );
		update_post_meta( $source, 'relation_reverse_field_id', (string) $reverse );
		update_post_meta( $reverse, 'relation_reverse_field_id', (string) $source );

		$row = $this->create_row( $collection_a, 'Shared row' );
		$this->add_membership( $row, $collection_b );
		$target = $this->create_row( $targets, 'Target row' );
		add_post_meta( $row, Relations::meta_key( $source ), (string) $target );
		add_post_meta( $target, Relations::meta_key( $reverse ), (string) $row );

		$response = $this->request_traits( $row, array( $collection_b ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array( (string) $row ),
			get_post_meta( $target, Relations::meta_key( $reverse ), false ),
			'A field still present in a retained schema must keep its reverse pointer.'
		);
	}

	public function test_joining_collection_materializes_formula_from_retained_field_values(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_collection  = $this->create_collection( 'source', 'Source' );
		$formula_collection = $this->create_collection( 'invoices', 'Invoices' );
		$amount_field       = $this->attach_field( $formula_collection, 'number' );
		$formula_field      = $this->attach_field( $formula_collection, 'formula' );
		$compiled           = ( new FormulaCompiler() )->compile(
			'field("Number field") * 2',
			$formula_collection,
			$formula_field
		);
		update_post_meta( $formula_field, 'formula_result_type', $compiled['result_type'] );
		update_post_meta( $formula_field, 'formula_ast', wp_json_encode( $compiled['ast'] ) );
		update_post_meta( $formula_field, 'formula_dep_field_ids', wp_json_encode( $compiled['deps'] ) );
		update_post_meta( $formula_field, 'formula_resolved_refs', wp_json_encode( $compiled['refs'] ) );
		update_post_meta( $formula_field, 'formula_is_volatile', ! empty( $compiled['volatile'] ) ? '1' : '0' );

		$row_id = $this->create_row( $source_collection, 'Invoice A' );
		update_post_meta( $row_id, Relations::meta_key( $amount_field ), '10' );
		update_post_meta( $row_id, Relations::meta_key( $formula_field ), '-999' );

		$response = $this->request_traits(
			$row_id,
			array( $source_collection, $formula_collection )
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 20.0, (float) get_post_meta( $row_id, Relations::meta_key( $formula_field ), true ) );
	}

	public function test_put_traits_brings_the_collections_a_trait_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$notes   = $this->create_collection( 'notes', 'Notes' );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$age_field     = $this->attach_field( $people, 'number' );
		$formula_field = $this->attach_field( $people, 'formula' );
		$compiled      = ( new FormulaCompiler() )->compile( 'field("Number field") * 2', $people, $formula_field );
		update_post_meta( $formula_field, 'formula_result_type', $compiled['result_type'] );
		update_post_meta( $formula_field, 'formula_ast', wp_json_encode( $compiled['ast'] ) );
		update_post_meta( $formula_field, 'formula_dep_field_ids', wp_json_encode( $compiled['deps'] ) );
		$row_id = $this->create_row( $notes, 'Ursula' );
		update_post_meta( $row_id, Relations::meta_key( $age_field ), '10' );

		$response = $this->request_traits( $row_id, array( $notes, $authors ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertContains( $people, array_column( $response->get_data()['collections'], 'id' ) );
		$this->assertSame(
			20.0,
			(float) get_post_meta( $row_id, Relations::meta_key( $formula_field ), true ),
			'The collection that came along is reconciled like one the request named.'
		);
	}

	public function test_get_traits_says_which_trait_brings_an_inherited_one(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$notes     = $this->create_collection( 'notes', 'Notes' );
		$people    = $this->create_collection( 'people', 'People' );
		$authors   = $this->create_collection( 'authors', 'Authors' );
		$novelists = $this->create_collection( 'novelists', 'Novelists' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		add_post_meta( $novelists, TraitHierarchy::META_KEY, $authors );
		$row_id = $this->create_row( $notes, 'Ursula' );
		$this->put_traits( $row_id, array( $notes, $novelists ) );

		$response = rest_do_request(
			new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $row_id . '/traits' )
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				$notes     => array(),
				$novelists => array(),
				$authors   => array( $novelists ),
				$people    => array( $authors ),
			),
			array_column( $response->get_data()['collections'], 'implied_by', 'id' )
		);
	}

	public function test_put_traits_removes_an_inherited_trait_together_with_its_source(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$notes   = $this->create_collection( 'notes', 'Notes' );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $notes, 'Ursula' );
		$this->put_traits( $row_id, array( $notes, $authors ) );

		$this->put_traits( $row_id, array( $notes ) );

		$this->assertSame( array( $notes ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	/**
	 * A page or row whose inherited trait comes only with a retired one drops
	 * both together; dropping the inherited one alone brings it right back.
	 *
	 * @dataProvider retired_carrier_cases
	 *
	 * @param string $status  Status the carrier is retired to.
	 * @param bool   $is_page Whether the document is a page in the tree.
	 */
	public function test_patch_traits_drops_an_inherited_trait_with_its_retired_source( string $status, bool $is_page ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$notes   = $this->create_collection( 'notes', 'Notes' );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$document = $is_page ? $this->create_page() : $this->create_row( $notes, 'Ursula' );
		$kept     = $is_page ? array() : array( $notes );
		$this->put_traits( $document, array_merge( $kept, array( $authors ) ) );
		wp_update_post(
			array(
				'ID'          => $authors,
				'post_status' => $status,
			)
		);

		$memberships = rest_do_request(
			new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $document . '/traits' )
		)->get_data()['collections'];
		$this->assertFalse( array_column( $memberships, 'active', 'id' )[ $authors ] );
		$this->assertSame( array( $authors ), array_column( $memberships, 'implied_by', 'id' )[ $people ] );

		$this->assertSame( 200, $this->patch_traits( $document, array(), array( $people ) )->get_status() );
		$this->assertContains(
			$people,
			( new \Cortext\Documents() )->membership_ids( $document ),
			'The retired source brings the inherited trait back.'
		);

		$response = $this->patch_traits( $document, array(), array( $people, $authors ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $kept, ( new \Cortext\Documents() )->membership_ids( $document ) );
		$this->assertEqualsCanonicalizing( array( $people, $authors ), $response->get_data()['removed'] );
		$this->assertNotSame(
			200,
			$this->patch_traits( $document, array( $authors ), array() )->get_status(),
			'A retired collection can\'t be joined again, so an Undo brings back only the live trait.'
		);
		$this->assertSame( 200, $this->patch_traits( $document, array( $people ), array() )->get_status() );
		$this->assertEqualsCanonicalizing( array_merge( $kept, array( $people ) ), ( new \Cortext\Documents() )->membership_ids( $document ) );
	}

	public static function retired_carrier_cases(): array {
		return array(
			'page, archived source' => array( Documents::STATUS_ARCHIVED, true ),
			'page, trashed source'  => array( 'trash', true ),
			'row, archived source'  => array( Documents::STATUS_ARCHIVED, false ),
			'row, trashed source'   => array( 'trash', false ),
		);
	}

	/**
	 * A page whose only trait is retired shows none of its properties.
	 *
	 * @dataProvider retired_trait_statuses
	 *
	 * @param string $status Status the collection is retired to.
	 */
	public function test_a_tree_page_shows_no_retired_trait( string $status ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$projects = $this->create_collection( 'projects', 'Projects' );
		$page     = $this->create_page();
		$this->put_traits( $page, array( $projects ) );
		wp_update_post(
			array(
				'ID'          => $projects,
				'post_status' => $status,
			)
		);

		$documents = new \Cortext\Documents();
		$this->assertSame( array( $projects ), $documents->membership_ids( $page ) );
		$this->assertSame( array(), $documents->find_visible_traits_for_document( get_post( $page ) ) );
	}

	public static function retired_trait_statuses(): array {
		return array(
			'archived' => array( Documents::STATUS_ARCHIVED ),
			'trashed'  => array( 'trash' ),
		);
	}

	public function test_put_traits_requires_permission_on_the_collections_a_trait_brings(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$people = $this->create_collection( 'people', 'People' );
		wp_set_current_user( $this->create_user( 'author' ) );
		$notes   = $this->create_collection( 'notes', 'Notes' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $notes, 'Ursula' );

		$response = $this->request_traits( $row_id, array( $notes, $authors ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_membership_collection_forbidden', $response->get_data()['code'] );
		$this->assertSame(
			'Couldn\'t add the trait: it comes with another trait you\'re not allowed to change.',
			$response->get_data()['message']
		);
		$this->assertSame( array( $notes ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_put_traits_leaving_out_an_inherited_trait_keeps_it_without_asking_for_permission(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$people = $this->create_collection( 'people', 'People' );
		wp_set_current_user( $this->create_user( 'author' ) );
		$notes   = $this->create_collection( 'notes', 'Notes' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $notes, 'Ursula' );
		( new \Cortext\Documents() )->set_memberships( $row_id, array( $notes, $authors ) );

		$response = $this->request_traits( $row_id, array( $notes, $authors ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing(
			array( $notes, $authors, $people ),
			( new \Cortext\Documents() )->membership_ids( $row_id )
		);
	}

	public function test_patch_traits_changes_the_current_memberships_and_says_what_changed(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks  = $this->create_collection( 'tasks', 'Tasks' );
		$people = $this->create_collection( 'people', 'People' );
		$notes  = $this->create_collection( 'notes', 'Notes' );
		$row_id = $this->create_row( $tasks, 'Ada' );
		$this->add_membership( $row_id, $people );

		$response = $this->patch_traits( $row_id, array( $notes ), array( $people ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( array( $tasks, $notes ), array_column( $response->get_data()['collections'], 'id' ) );
		$this->assertSame( array( $notes ), $response->get_data()['added'] );
		$this->assertSame( array( $people ), $response->get_data()['removed'] );
	}

	public function test_patch_traits_from_two_stale_views_keeps_both_changes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks   = $this->create_collection( 'tasks', 'Tasks' );
		$people  = $this->create_collection( 'people', 'People' );
		$notes   = $this->create_collection( 'notes', 'Notes' );
		$source  = $this->attach_relation_field( $people, $tasks );
		$reverse = $this->attach_relation_field( $tasks, $people );
		update_post_meta( $source, 'relation_reverse_field_id', (string) $reverse );
		update_post_meta( $reverse, 'relation_reverse_field_id', (string) $source );
		$row = $this->create_row( $tasks, 'Ada' );
		$this->add_membership( $row, $people );
		$task = $this->create_row( $tasks, 'Ship it' );
		add_post_meta( $row, Relations::meta_key( $source ), (string) $task );
		add_post_meta( $task, Relations::meta_key( $reverse ), (string) $row );

		// Both views loaded Tasks + People. One removes People, then the
		// other, still showing People, adds Notes.
		$this->assertSame( 200, $this->patch_traits( $row, array(), array( $people ) )->get_status() );
		$response = $this->patch_traits( $row, array( $notes ), array() );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( array( $tasks, $notes ), ( new \Cortext\Documents() )->membership_ids( $row ) );
		$this->assertSame( array( $notes ), $response->get_data()['added'] );
		$this->assertSame(
			array(),
			get_post_meta( $task, Relations::meta_key( $reverse ), false ),
			'The removed trait does not come back, and neither do its relation links.'
		);
	}

	public function test_patch_traits_undoing_an_add_takes_off_what_its_kind_of_brought(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$books   = $this->create_collection( 'books', 'Books' );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $books, 'Ursula' );

		$added = $this->patch_traits( $row_id, array( $authors ), array() )->get_data();
		$this->assertEqualsCanonicalizing( array( $authors, $people ), $added['added'] );
		$this->assertSame( array(), $added['removed'] );

		$undone = $this->patch_traits( $row_id, $added['removed'], $added['added'] );

		$this->assertSame( 200, $undone->get_status() );
		$this->assertSame( array( $books ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_patch_traits_undoing_an_add_keeps_a_kind_of_trait_the_document_already_had(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$books   = $this->create_collection( 'books', 'Books' );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $books, 'Ursula' );
		$this->add_membership( $row_id, $people );

		$added = $this->patch_traits( $row_id, array( $authors ), array() )->get_data();
		$this->assertSame( array( $authors ), $added['added'] );

		$this->patch_traits( $row_id, $added['removed'], $added['added'] );

		$this->assertEqualsCanonicalizing( array( $books, $people ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_patch_traits_undoing_a_remove_brings_the_trait_back(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$books   = $this->create_collection( 'books', 'Books' );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $books, 'Ursula' );
		$this->put_traits( $row_id, array( $books, $authors ) );

		$removed = $this->patch_traits( $row_id, array(), array( $authors ) )->get_data();
		$this->assertSame( array( $authors ), $removed['removed'] );
		$this->assertEqualsCanonicalizing( array( $books, $people ), array_column( $removed['collections'], 'id' ) );

		$this->patch_traits( $row_id, $removed['removed'], $removed['added'] );

		$this->assertEqualsCanonicalizing( array( $books, $people, $authors ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_patch_traits_keeps_a_row_in_one_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks  = $this->create_collection( 'tasks', 'Tasks' );
		$row_id = $this->create_row( $tasks, 'Ada' );

		$response = $this->patch_traits( $row_id, array(), array( $tasks ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_membership_empty', $response->get_data()['code'] );
		$this->assertSame( array( $tasks ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	public function test_patch_traits_needs_edit_on_the_collection_it_changes(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$protected_collection = $this->create_collection( 'protected', 'Protected' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$own_collection = $this->create_collection( 'mine', 'Mine' );
		$row_id         = $this->create_row( $own_collection, 'Ada' );

		$response = $this->patch_traits( $row_id, array( $protected_collection ), array() );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_membership_collection_forbidden', $response->get_data()['code'] );
		$this->assertSame( array( $own_collection ), ( new \Cortext\Documents() )->membership_ids( $row_id ) );
	}

	private function patch_traits( int $row_id, array $add, array $remove ): \WP_REST_Response {
		$request = new WP_REST_Request(
			'PATCH',
			'/cortext/v1/documents/' . $row_id . '/traits'
		);
		$request->set_param( 'add', $add );
		$request->set_param( 'remove', $remove );
		return rest_do_request( $request );
	}

	private function put_traits( int $row_id, array $collection_ids ): void {
		$response = $this->request_traits( $row_id, $collection_ids );
		$this->assertSame( 200, $response->get_status() );
	}

	private function request_traits( int $row_id, array $collection_ids ): \WP_REST_Response {
		$request = new WP_REST_Request(
			'PUT',
			'/cortext/v1/documents/' . $row_id . '/traits'
		);
		$request->set_param( 'collection_ids', $collection_ids );
		return rest_do_request( $request );
	}

	private function attach_field( int $collection_id, string $type, array $meta = array() ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => ucfirst( $type ) . ' field',
				'meta_input'  => array_merge( array( 'type' => $type ), $meta ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	private function attach_relation_field( int $owner_id, int $target_id ): int {
		return $this->attach_field(
			$owner_id,
			'relation',
			array(
				'related_collection_id' => (string) $target_id,
				'relation_multiple'     => '1',
			)
		);
	}

	private function archive( int $post_id ): void {
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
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

	private function query( array $params = array() ) {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/documents' );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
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

	private function create_page( array $args = array() ): int {
		$defaults = array(
			'post_type'   => Document::POST_TYPE,
			'post_status' => 'private',
			'post_title'  => 'Test page ' . wp_generate_uuid4(),
		);

		$id = wp_insert_post( array_merge( $defaults, $args ) );
		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );
		return (int) $id;
	}

	private function create_collection( string $slug, string $title = 'Collection' ): int {
		$id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_name'   => $slug,
			)
		);
		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( (int) $id, 'cortext_fields', (string) $field_id );

		return (int) $id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		$this->assertGreaterThan( 0, $id );

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $id );

		return $id;
	}
}
