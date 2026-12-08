<?php
/**
 * Tests for Cortext\Rest\DocumentVisibilityController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Membership;
use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Rest\DocumentVisibilityController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Document_Visibility_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	/**
	 * Users the next user query returns. WorDBless can't run WP_User_Query,
	 * so tests hand the list over through `users_pre_query`.
	 *
	 * @var int[]
	 */
	private array $site_users = array();

	/**
	 * Capabilities the last user query asked for.
	 *
	 * @var string[]
	 */
	private array $queried_capabilities = array();

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		add_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10, 2 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentVisibilityController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		remove_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10 );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	/**
	 * @param mixed          $result Short-circuit value.
	 * @param \WP_User_Query $query  User query.
	 * @return int[] User IDs, which is what core expects for `fields => all`.
	 */
	public function answer_user_query( $result, $query ) {
		unset( $result );
		$this->queried_capabilities = (array) ( $query->query_vars['capability__in'] ?? array() );
		$query->total_users       = count( $this->site_users );
		return $this->site_users;
	}

	public function test_lists_who_can_see_and_edit_a_private_document(): void {
		$admin_id       = $this->create_user( 'administrator', 'Ada' );
		$editor_id      = $this->create_user( 'editor', 'Eve' );
		$author_id      = $this->create_user( 'author', 'Ann' );
		$other_author   = $this->create_user( 'author', 'Otto' );
		$contributor_id = $this->create_user( 'contributor', 'Cam' );
		$subscriber_id  = $this->create_user( 'subscriber', 'Sam' );

		$this->site_users = array( $admin_id, $editor_id, $author_id, $other_author, $contributor_id, $subscriber_id );

		wp_set_current_user( $author_id );
		$document_id = $this->create_document( $author_id, 'private' );

		$response = $this->visibility( $document_id );
		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();

		$this->assertFalse( $data['isPublic'] );
		$this->assertFalse( $data['truncated'] );

		$people = $this->people_by_name( $data['groups'] );
		$this->assertSame( array( 'Ada', 'Ann', 'Eve' ), array_keys( $people ) );
		$this->assertTrue( $people['Ann']['isAuthor'] );
		$this->assertTrue( $people['Ann']['isCurrentUser'] );
		$this->assertFalse( $people['Eve']['isAuthor'] );
		// The site's user list is cut to workspace members before the cap, so
		// a crowd of Subscribers can't push Editors out.
		$this->assertSame( Membership::user_query_args()['capability__in'], $this->queried_capabilities );

		$roles = array_column( $data['groups'], 'total', 'role' );
		$this->assertSame(
			array(
				'administrator' => 1,
				'author'        => 1,
				'editor'        => 1,
			),
			$this->sorted( $roles )
		);
		foreach ( $data['groups'] as $group ) {
			$this->assertNotSame( '', $group['label'] );
		}
	}

	public function test_published_documents_are_public_but_only_editors_are_listed(): void {
		$author_id    = $this->create_user( 'author', 'Ann' );
		$other_author = $this->create_user( 'author', 'Otto' );

		$this->site_users = array( $author_id, $other_author );

		wp_set_current_user( $author_id );
		$document_id = $this->create_document( $author_id, 'publish' );

		$data   = $this->visibility( $document_id )->get_data();
		$people = $this->people_by_name( $data['groups'] );

		// Otto can read it on the web but can't open it in Cortext.
		$this->assertTrue( $data['isPublic'] );
		$this->assertSame( array( 'Ann' ), array_keys( $people ) );
	}

	public function test_only_people_who_can_edit_the_document_can_ask(): void {
		$author_id    = $this->create_user( 'author', 'Ann' );
		$other_author = $this->create_user( 'author', 'Otto' );

		wp_set_current_user( $author_id );
		$document_id = $this->create_document( $author_id, 'publish' );

		wp_set_current_user( $other_author );
		$this->assertSame( 403, $this->visibility( $document_id )->get_status() );

		wp_set_current_user( $this->create_user( 'subscriber', 'Sam' ) );
		$this->assertSame( 403, $this->visibility( $document_id )->get_status() );
	}

	public function test_missing_or_non_document_posts_are_not_found(): void {
		wp_set_current_user( $this->create_user( 'administrator', 'Ada' ) );
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Blog post',
			)
		);

		$this->assertSame( 404, $this->visibility( $post_id )->get_status() );
		$this->assertSame( 404, $this->visibility( $post_id + 1000 )->get_status() );
	}

	private function visibility( int $id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', "/cortext/v1/documents/{$id}/visibility" );
		$request->set_param( 'id', $id );
		return rest_do_request( $request );
	}

	/**
	 * @param array<int, array<string, mixed>> $groups Response groups.
	 * @return array<string, array<string, mixed>>
	 */
	private function people_by_name( array $groups ): array {
		$people = array();
		foreach ( $groups as $group ) {
			foreach ( $group['users'] as $user ) {
				$people[ $user['name'] ] = $user;
			}
		}
		ksort( $people );
		return $people;
	}

	/**
	 * @param array<string, int> $values Values keyed by role.
	 * @return array<string, int>
	 */
	private function sorted( array $values ): array {
		ksort( $values );
		return $values;
	}

	public function test_a_private_row_of_a_published_collection_is_public_through_it(): void {
		$author_id        = $this->create_user( 'author', 'Ann' );
		$this->site_users = array( $author_id );
		wp_set_current_user( $author_id );

		$collection_id = $this->create_document( $author_id, 'publish' );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		$row_id = $this->create_document( $author_id, 'private' );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );

		$data = $this->visibility( $row_id )->get_data();
		$this->assertFalse( $data['isPublic'] );
		$this->assertSame( array( $collection_id ), array_column( $data['publicThrough'], 'id' ) );

		update_post_meta( $collection_id, Document::PUBLIC_ROWS_META, 'published' );
		$this->assertSame( array(), $this->visibility( $row_id )->get_data()['publicThrough'] );
	}

	private function create_document( int $author_id, string $status ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Plans',
				'post_author' => $author_id,
			)
		);
	}

	private function create_user( string $role, string $name ): int {
		return (int) wp_insert_user(
			array(
				'user_login'   => uniqid( "cortext_{$role}_", false ),
				'user_pass'    => 'password',
				'role'         => $role,
				'display_name' => $name,
			)
		);
	}
}
