<?php
/**
 * Tests for Cortext\Media\Uploads: who can add files from Cortext without
 * being able to upload on the blog, and where.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Media\CortextMedia;
use Cortext\Media\Uploads;
use Cortext\PostType\Document;
use Cortext\PostType\Template;
use Cortext\Roles;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;
use WP_User;

final class Test_Media_Uploads extends BaseTestCase {

	use InMemoryTermStore;
	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new Template() )->register_post_type();
		$media = new CortextMedia();
		$media->register();
		$media->register_taxonomy();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		( new Uploads() )->register();
		// A request that passed its permission check stops here.
		add_filter( 'rest_dispatch_request', array( $this, 'stop_before_the_callback' ), 10, 4 );
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		$GLOBALS['wp_rest_server'] = null;
		$_REQUEST                  = array();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	/**
	 * @param mixed                $result  Result so far.
	 * @param WP_REST_Request      $request Request.
	 * @param string               $route   Route.
	 * @param array<string,mixed>  $handler Handler.
	 */
	public function stop_before_the_callback( $result, $request, string $route, array $handler ) {
		return str_starts_with( $route, '/wp/v2/media' ) && 'get_items' !== $handler['callback'][1] ? array( 'allowed' => true ) : $result;
	}

	/**
	 * @return array<string,array{string}>
	 */
	public static function writing_roles(): array {
		return array(
			'admin'  => array( Roles::ADMIN ),
			'editor' => array( Roles::EDITOR ),
			'author' => array( Roles::AUTHOR ),
		);
	}

	/**
	 * @dataProvider writing_roles
	 */
	public function test_every_role_that_writes_uploads_to_its_documents( string $role ): void {
		foreach ( array( 'subscriber', '' ) as $blog_role ) {
			$user = $this->sign_in( $blog_role, $role );
			$this->assertSame( 200, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $this->document( $user->ID ) ) ) );
			$this->assertFalse( current_user_can( 'upload_files' ), 'Only during the request.' );
		}
	}

	public function test_uploads_to_a_template(): void {
		$user     = $this->sign_in( 'subscriber', Roles::AUTHOR );
		$template = $this->document( $user->ID, Template::POST_TYPE );
		$this->assertTrue( current_user_can( 'edit_post', $template ) );
		$this->assertSame( 200, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $template ) ) );
	}

	public function test_nobody_uploads_without_a_document_they_can_edit(): void {
		$other = $this->create_user( 'administrator' );
		$user  = $this->sign_in( 'subscriber', Roles::AUTHOR );
		$post  = $this->document( $user->ID, 'post' );

		$this->assertSame( 403, $this->rest( 'POST', '/wp/v2/media' ) );
		$this->assertSame( 403, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $post ) ) );
		$this->assertSame( 403, $this->rest( 'POST', '/wp/v2/media', array( 'post' => 999999 ) ) );
		$this->assertSame( 403, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $this->document( $other->ID ) ) ) );
	}

	public function test_no_access_no_uploads_from_the_next_request(): void {
		$user     = $this->sign_in( 'subscriber', Roles::EDITOR );
		$document = $this->document( $user->ID );
		$own      = $this->attachment( $user->ID, $document );
		$this->assertSame( 200, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $document ) ) );

		Roles::choose( get_userdata( $user->ID ), Roles::NONE );
		wp_set_current_user( 0 );
		wp_set_current_user( $user->ID );
		$this->assertSame( 403, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $document ) ) );
		$this->assertSame( 403, $this->rest( 'DELETE', "/wp/v2/media/$own", array( 'force' => true ) ) );
		foreach ( array( 'upload-attachment', 'query-attachments', 'save-attachment', 'delete-post' ) as $action ) {
			$this->assertFalse(
				$this->during(
					$action,
					array(
						'post_id' => $document,
						'id'      => $own,
						'changes' => array( 'title' => 'x' ),
					)
				)['upload'],
				$action
			);
		}
	}

	public function test_people_outside_cortext_get_nothing(): void {
		foreach ( array( 'subscriber', 'contributor', '' ) as $blog_role ) {
			$user = $this->create_user( $blog_role );
			wp_set_current_user( $user->ID );
			$this->assertSame( 403, $this->rest( 'POST', '/wp/v2/media', array( 'post' => $this->document( $user->ID ) ) ), $blog_role );
			$this->assertFalse( $this->during( 'query-attachments' )['upload'], $blog_role );
		}
		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->rest( 'POST', '/wp/v2/media' ) );
	}

	public function test_changes_and_deletes_only_what_they_uploaded_in_cortext(): void {
		$other    = $this->create_user( 'administrator' );
		$user     = $this->sign_in( 'subscriber', Roles::EDITOR );
		$document = $this->document( $user->ID );
		$own      = $this->attachment( $user->ID, $document );
		$theirs   = $this->attachment( $other->ID, $document );
		$blog     = $this->attachment( $user->ID, 0 );

		foreach ( array( $own => 200, $theirs => 403, $blog => 403 ) as $id => $status ) {
			$this->assertSame( $status, $this->rest( 'POST', "/wp/v2/media/$id", array( 'title' => 'New' ) ), "update $id" );
			$this->assertSame( $status, $this->rest( 'DELETE', "/wp/v2/media/$id", array( 'force' => true ) ), "delete $id" );
			$this->assertSame( $status, $this->rest( 'POST', "/wp/v2/media/$id/edit", array( 'src' => 'http://example.org/a.jpg' ) ), "crop $id" );
			$this->assertSame( $status, $this->rest( 'POST', "/wp/v2/media/$id/post-process", array( 'action' => 'create-image-subsizes' ) ), "sizes $id" );
			$this->assertSame( $status, $this->rest( 'GET', "/wp/v2/media/$id", array( 'context' => 'edit' ) ), "read $id" );
		}
		// Outside those requests, not even their own.
		$this->assertFalse( current_user_can( 'edit_post', $own ) );
		$this->assertFalse( current_user_can( 'delete_post', $own ) );
	}

	public function test_a_file_only_moves_to_a_document_they_can_edit(): void {
		$other    = $this->create_user( 'administrator' );
		$user     = $this->sign_in( 'subscriber', Roles::AUTHOR );
		$document = $this->document( $user->ID );
		$own      = $this->attachment( $user->ID, $document );
		$theirs   = $this->document( $other->ID );

		$this->assertSame( 200, $this->rest( 'POST', "/wp/v2/media/$own", array( 'post' => $document ) ) );
		$this->assertSame( 403, $this->rest( 'POST', "/wp/v2/media/$own", array( 'post' => $theirs ) ) );
		$change = static fn( int $parent ): array => array(
			'id'      => $own,
			'changes' => array( 'parent' => $parent ),
		);
		$this->assertTrue( $this->during( 'save-attachment', $change( $document ), $own )['edit'] );
		$this->assertFalse( $this->during( 'save-attachment', $change( $theirs ), $own )['edit'] );
	}

	public function test_media_window_requests(): void {
		$other    = $this->create_user( 'administrator' );
		$user     = $this->sign_in( 'subscriber', Roles::AUTHOR );
		$document = $this->document( $user->ID );
		$own      = $this->attachment( $user->ID, $document );
		$theirs   = $this->attachment( $other->ID, $this->document( $other->ID ) );

		$this->assertTrue( $this->during( 'upload-attachment', array( 'post_id' => $document ) )['upload'] );
		$this->assertFalse( $this->during( 'upload-attachment' )['upload'] );
		$this->assertFalse( $this->during( 'upload-attachment', array( 'post_id' => $this->document( $other->ID ) ) )['upload'] );
		// WordPress would take the parent from here instead of `post_id`.
		$this->assertFalse(
			$this->during(
				'upload-attachment',
				array(
					'post_id'   => $document,
					'post_data' => array( 'post_parent' => 1 ),
				)
			)['upload']
		);
		$this->assertTrue( $this->during( 'media-create-image-subsizes', array( 'attachment_id' => $own ) )['upload'] );
		$this->assertFalse( $this->during( 'media-create-image-subsizes', array( 'attachment_id' => $theirs ) )['upload'] );
		$this->assertTrue( $this->during( 'get-attachment', array( 'id' => $own ) )['upload'] );
		$this->assertFalse( $this->during( 'get-attachment', array( 'id' => $theirs ) )['upload'] );
		foreach ( array( 'delete-post', 'image-editor', 'imgedit-preview' ) as $action ) {
			$key = 'delete-post' === $action ? 'id' : 'postid';
			$this->assertTrue( $this->during( $action, array( $key => $own ), $own )['edit'], $action );
			$this->assertFalse( $this->during( $action, array( $key => $theirs ), $theirs )['edit'], $action );
		}
		// Nothing else in wp-admin.
		foreach ( array( 'crop-image', 'save-attachment-order', 'send-attachment-to-editor', 'inline-save', 'trash-post' ) as $action ) {
			$during = $this->during(
				$action,
				array(
					'id'      => $own,
					'post_id' => $document,
				),
				$own
			);
			$this->assertFalse( $during['upload'] || $during['edit'], $action );
		}
	}

	public function test_the_media_window_lists_only_their_own_cortext_files(): void {
		$user = $this->sign_in( 'subscriber', Roles::EDITOR );
		do_action( 'wp_ajax_query-attachments' );
		$args = apply_filters( 'ajax_query_attachments_args', array( 'author' => 1 ) );
		Uploads::close();
		$this->assertSame( $user->ID, $args['author'] );
		$this->assertSame( CortextMedia::TERM, $args[ CortextMedia::TAXONOMY ] );
	}

	public function test_media_lists_in_cortext_have_only_their_own_files(): void {
		$other    = $this->create_user( 'administrator' );
		$user     = $this->sign_in( 'subscriber', Roles::EDITOR );
		$document = $this->document( $user->ID );
		$own      = $this->attachment( $user->ID, $document );
		$this->attachment( $other->ID, $document );

		$request = new WP_REST_Request( 'GET', '/wp/v2/media' );
		$request->set_query_params( array( 'context' => 'edit' ) );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $own ), array_column( $response->get_data(), 'id' ) );

		$scoped = new WP_REST_Request( 'GET', '/wp/v2/media' );
		$scoped->set_param( 'cortext_origin', '1' );
		$args = apply_filters( 'rest_attachment_query', array(), $scoped );
		$this->assertSame( array( $user->ID ), $args['author__in'] );

		wp_set_current_user( $this->create_user( 'author' )->ID );
		$this->assertArrayNotHasKey( 'author__in', apply_filters( 'rest_attachment_query', array(), $scoped ), 'The blog role still decides.' );
	}

	public function test_file_types_stay_the_ones_the_site_accepts(): void {
		$this->sign_in( 'subscriber', Roles::ADMIN );
		$before = get_allowed_mime_types();
		$types  = null;
		$caps   = null;
		add_action(
			'wp_ajax_query-attachments',
			static function () use ( &$types, &$caps ): void {
				$types = get_allowed_mime_types();
				$caps  = array_filter( array( 'unfiltered_upload', 'unfiltered_html', 'edit_posts', 'edit_others_posts', 'publish_posts', 'manage_options' ), 'current_user_can' );
			},
			5
		);
		do_action( 'wp_ajax_query-attachments' );
		Uploads::close();
		$this->assertSame( $before, $types );
		$this->assertSame( array(), $caps );
		$this->assertArrayNotHasKey( 'svg', $types );
		$this->assertArrayNotHasKey( 'htm|html', $types );
	}

	public function test_the_app_is_told_it_can_upload(): void {
		$this->sign_in( 'subscriber', Roles::AUTHOR );
		$this->assertStringContainsString( 'POST', $this->allowed_methods() );
		$this->assertFalse( current_user_can( 'upload_files' ) );

		wp_set_current_user( $this->create_user( 'subscriber' )->ID );
		$this->assertStringNotContainsString( 'POST', $this->allowed_methods() );
	}

	public function test_a_file_added_this_way_is_marked_as_cortexts(): void {
		$user = $this->sign_in( 'subscriber', Roles::AUTHOR );
		$made = 0;
		add_action(
			'wp_ajax_image-editor',
			function () use ( &$made, $user ): void {
				// A cropped copy has no parent.
				$made = (int) wp_insert_attachment(
					array(
						'post_title'  => 'Cropped',
						'post_author' => $user->ID,
					)
				);
			},
			5
		);
		$this->during( 'image-editor', array( 'postid' => $this->attachment( $user->ID, $this->document( $user->ID ) ) ) );
		$this->assertTrue( has_term( CortextMedia::TERM, CortextMedia::TAXONOMY, $made ) );
	}

	public function test_blog_uploaders_are_left_to_wordpress(): void {
		$user = $this->create_user( 'author' );
		wp_set_current_user( $user->ID );
		$own = $this->attachment( $user->ID, 0 );
		$this->assertTrue( current_user_can( 'upload_files' ) );
		$this->assertSame( 200, $this->rest( 'POST', '/wp/v2/media' ) );
		$this->assertSame( 200, $this->rest( 'POST', "/wp/v2/media/$own", array( 'title' => 'New' ) ) );
	}

	public function test_can_upload_says_who_adds_files_from_cortext(): void {
		$this->sign_in( 'subscriber', Roles::AUTHOR );
		$this->assertTrue( Uploads::can_upload() );
		$this->sign_in( 'editor', Roles::NONE );
		$this->assertTrue( Uploads::can_upload(), 'On the blog.' );
		$this->sign_in( 'subscriber', Roles::NONE );
		$this->assertFalse( Uploads::can_upload() );
	}

	/**
	 * What the current user can do while WordPress answers an Ajax request.
	 *
	 * @param string              $action  Ajax action.
	 * @param array<string,mixed> $params  Request.
	 * @param int                 $post_id Post to check editing on.
	 * @return array{upload:bool,edit:bool}
	 */
	private function during( string $action, array $params = array(), int $post_id = 0 ): array {
		$_REQUEST = array( 'action' => $action ) + $params;
		$seen     = array();
		$look     = static function () use ( &$seen, $post_id ): void {
			$seen = array(
				'upload' => current_user_can( 'upload_files' ),
				'edit'   => $post_id > 0 && current_user_can( 'edit_post', $post_id ),
			);
		};
		add_action( "wp_ajax_$action", $look, 1 );
		do_action( "wp_ajax_$action" );
		remove_action( "wp_ajax_$action", $look, 1 );
		// Each of these is its own request.
		Uploads::close();
		return $seen;
	}

	private function allowed_methods(): string {
		$server   = rest_get_server();
		$request  = new WP_REST_Request( 'OPTIONS', '/wp/v2/media' );
		$response = rest_do_request( $request );
		$response = apply_filters( 'rest_post_dispatch', $response, $server, $request );
		return (string) ( $response->get_headers()['Allow'] ?? '' );
	}

	/**
	 * @param array<string,mixed> $params Request parameters.
	 */
	private function rest( string $method, string $route, array $params = array() ): int {
		$request = new WP_REST_Request( $method, $route );
		foreach ( $params as $name => $value ) {
			$request->set_param( $name, $value );
		}
		return rest_do_request( $request )->get_status();
	}

	private function sign_in( string $blog_role, string $role ): WP_User {
		$user = $this->create_user( $blog_role );
		Roles::choose( $user, $role );
		wp_set_current_user( 0 );
		return wp_set_current_user( $user->ID );
	}

	private function create_user( string $role ): WP_User {
		$user = get_userdata(
			wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_', false ),
					'user_pass'  => 'password',
					'role'       => $role,
				)
			)
		);
		if ( '' === $role ) {
			$user->set_role( '' );
		}
		return $user;
	}

	private function document( int $author, string $type = Document::POST_TYPE ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => $type,
				'post_status' => 'private',
				'post_title'  => 'Doc',
				'post_author' => $author,
			)
		);
	}

	private function attachment( int $author, int $parent_id ): int {
		return (int) wp_insert_attachment(
			array(
				'post_title'     => 'Image',
				'post_mime_type' => 'image/jpeg',
				'post_author'    => $author,
				'post_parent'    => $parent_id,
			)
		);
	}
}
