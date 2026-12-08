<?php
/**
 * Tests for synced collections of another WordPress site's content.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\SourcesController;
use Cortext\Rest\WordPressSitesController;
use Cortext\Sources\Sources;
use Cortext\Sources\WordPressSite;
use Cortext\Sync\SyncRunner;
use Cortext\WordPressSite\Credentials;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Sources_WordPress_Site extends BaseTestCase {

	use SyncedCollectionsHarness;

	private const SITE = 'https://example.com';

	private const USERNAME = 'ada';

	private const PASSWORD = 'abcd efgh ijkl mnop';

	/**
	 * Posts the site has, by id.
	 *
	 * @var array<int,array>
	 */
	private array $posts = array();

	/**
	 * Addresses asked for, in order, with their method.
	 *
	 * @var string[]
	 */
	private array $requests = array();

	/**
	 * Where the site's REST API lives: a path prefix like `/wp-json`, or
	 * null for a site without pretty permalinks, which only answers
	 * `?rest_route=`.
	 *
	 * @var string|null
	 */
	private ?string $prefix = '/wp-json';

	/**
	 * `Link` header of the home page, or an empty string for none.
	 *
	 * @var string
	 */
	private string $link = '';

	/**
	 * Whether the site answers only to someone signed in.
	 *
	 * @var bool
	 */
	private bool $private = false;

	private bool $rate_limited = false;

	/**
	 * Whether the site leaves out the `X-WP-Total` headers, as a proxy can.
	 *
	 * @var bool
	 */
	private bool $no_counts = false;

	/**
	 * Ids of posts the signed-in account can't edit. Like WordPress, the
	 * site counts them but leaves them out of an `edit` listing.
	 *
	 * @var int[]
	 */
	private array $not_editable = array();

	/**
	 * Runs once, right after the first page of posts is served.
	 *
	 * @var callable|null
	 */
	private $between_pages = null;

	private int $admin_id;

	public function set_up(): void {
		parent::set_up();
		$this->set_up_synced_collections();

		$this->posts         = array();
		$this->requests      = array();
		$this->prefix        = '/wp-json';
		$this->link          = '';
		$this->private       = false;
		$this->rate_limited  = false;
		$this->no_counts     = false;
		$this->not_editable  = array();
		$this->between_pages = null;
		add_filter( 'pre_http_request', array( $this, 'fake_site' ), 10, 3 );
		add_filter( 'cortext_sources', array( WordPressSite::class, 'register' ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		( new WordPressSitesController() )->register();
		do_action( 'rest_api_init' );

		$this->admin_id = $this->create_user( 'administrator' );
		wp_set_current_user( $this->admin_id );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_site' ), 10 );
		$this->tear_down_synced_collections();
		parent::tear_down();
	}

	public function test_discovery_follows_the_link_header(): void {
		$this->prefix = '/api';
		$this->link   = '<https://example.com/api/>; rel="https://api.w.org/"';

		$response = $this->types( 'Example.com/' );

		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		$data = $response->get_data();
		$this->assertSame( 'https://example.com/api/', $data['url'] );
		$this->assertSame( 'https://example.com', $data['site'] );
		$this->assertSame( 'Ada\'s Notes', $data['site_name'] );
		$this->assertFalse( $data['authenticated'] );
		$this->assertSame( array( 'post', 'page' ), array_column( $data['types'], 'slug' ), 'Media, patterns and routes with a pattern stay out.' );
		$this->assertSame( 'posts', $data['types'][0]['rest_base'] );
		$this->assertSame(
			array(
				array(
					'slug'      => 'category',
					'name'      => 'Categories',
					'rest_base' => 'categories',
				),
				array(
					'slug'      => 'post_tag',
					'name'      => 'Tags',
					'rest_base' => 'tags',
				),
			),
			$data['types'][0]['taxonomies']
		);
	}

	public function test_discovery_falls_back_to_rest_route_and_syncs_through_it(): void {
		$this->prefix = null;
		$this->post( 1, 'Hello' );

		$response = $this->types( self::SITE );
		$this->assertSame( 'https://example.com/?rest_route=/', $response->get_data()['url'] );

		$id = $this->synced_collection();
		$this->sync_until_done( $id );

		$this->assertSame( array( 1 ), array_keys( $this->rows( $id ) ) );
		$this->assertNotEmpty( preg_grep( '#\?rest_route=/wp/v2/posts&#', $this->requests ) );
	}

	public function test_a_public_sync_brings_titles_terms_and_content(): void {
		$this->post(
			1,
			'Tea &amp; Biscuits&nbsp;&lt;3',
			array(
				'categories' => array( 'Food &amp; Drink' ),
				'tags'       => array( 'tea', 'snacks' ),
				'content'    => '<p>Brew it <strong>strong</strong>.</p>',
			)
		);
		$this->post(
			2,
			'Locked',
			array(
				'protected' => true,
				'content'   => '<p>Secret recipe.</p>',
			)
		);
		$id = $this->synced_collection();

		$this->sync_until_done( $id );

		$rows   = $this->rows( $id );
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'Tea & Biscuits <3', get_post_field( 'post_title', $rows[1] ) );
		$this->assertSame( array( 'author', 'date', 'modified', 'tax:category', 'tax:post_tag', 'link' ), array_keys( $fields ), 'Status shows only when signed in.' );
		$this->assertSame( array( 'Food & Drink' ), get_post_meta( $rows[1], 'field-' . $fields['tax:category']['id'], false ) );
		$this->assertSame( array( 'tea', 'snacks' ), get_post_meta( $rows[1], 'field-' . $fields['tax:post_tag']['id'], false ) );
		$this->assertSame( array( 'tea', 'snacks' ), array_column( json_decode( get_post_meta( $fields['tax:post_tag']['id'], 'options', true ), true ), 'value' ) );
		$this->assertSame( 'Ada Lovelace', get_post_meta( $rows[1], 'field-' . $fields['author']['id'], true ) );
		$this->assertSame( 'https://example.com/?p=1', get_post_meta( $rows[1], 'field-' . $fields['link']['id'], true ) );
		$this->assertStringStartsWith( '2026-11-01', (string) get_post_meta( $rows[1], 'field-' . $fields['date']['id'], true ) );

		$content = get_post_field( 'post_content', $rows[1] );
		$this->assertStringContainsString( '<strong>strong</strong>', $content );
		$this->assertSame( $content, serialize_blocks( parse_blocks( $content ) ), 'The content is valid block markup.' );
		$this->assertStringNotContainsString( 'Secret', get_post_field( 'post_content', $rows[2] ), 'A password-protected post brings no content.' );

		$this->assertSame( '', Sources::row_url( $rows[1] ), 'Rows open in Cortext.' );
		$this->assertSame( 'Ada\'s Notes: Posts', Sources::describe( $id )['label'] );
		$this->assertSame( self::SITE, Sources::describe( $id )['url'] );
		$listings = preg_grep( '#/wp-json/wp/v2/posts\?per_page=50&#', $this->requests );
		$listing  = (string) current( $listings );
		$this->assertCount( 1, $listings );
		$this->assertStringContainsString( 'orderby=id', $listing );
		$this->assertStringNotContainsString( 'status=any', $listing );
		$this->assertStringNotContainsString( 'modified_after', $listing, 'A first sync lists everything.' );
	}

	public function test_a_later_sync_only_asks_for_what_changed(): void {
		$this->post( 1, 'Before' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row = $this->rows( $id )[1];

		$this->post( 1, 'After', array( 'modified_gmt' => gmdate( 'Y-m-d\TH:i:s', time() + 60 ) ) );
		$this->requests = array();
		$this->sync_until_done( $id );

		$this->assertSame( 'After', get_post_field( 'post_title', $row ) );
		$listing = (string) current( preg_grep( '#/wp/v2/posts\?#', $this->requests ) );
		$this->assertStringContainsString( 'modified_after=', $listing );
	}

	public function test_a_full_sync_takes_out_deleted_and_unpublished_content(): void {
		$this->post( 1, 'Kept' );
		$this->post( 2, 'Deleted' );
		$this->post( 3, 'Unpublished' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$rows = $this->rows( $id );

		unset( $this->posts[2] );
		$this->post( 3, 'Unpublished', array( 'status' => 'draft' ) );
		$this->sync_until_done( $id );
		$this->assertSame( 'private', get_post_status( $rows[2] ), 'A sync of what changed can\'t tell what was deleted.' );

		$this->sync_until_done( $id, true );
		$this->assertSame( 'private', get_post_status( $rows[1] ) );
		$this->assertSame( 'trash', get_post_status( $rows[2] ) );
		$this->assertSame( 'trash', get_post_status( $rows[3] ) );
	}

	public function test_signing_in_brings_drafts_and_their_status(): void {
		$this->assertSame( 400, $this->connect( 'http://example.com', self::USERNAME, self::PASSWORD )->get_status(), 'An application password only travels over https.' );
		$this->assertSame( 401, $this->connect( self::SITE, self::USERNAME, 'wrong' )->get_status() );

		$response = $this->connect( 'example.com', self::USERNAME, self::PASSWORD );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				'connected' => true,
				'username'  => self::USERNAME,
				'name'      => 'Ada Lovelace',
			),
			$response->get_data()
		);
		$this->assertStringNotContainsString( 'abcd', (string) wp_json_encode( $this->connection( self::SITE )->get_data() ) );

		$this->post( 1, 'Out' );
		$this->post( 2, 'Draft', array( 'status' => 'draft' ) );
		$this->post( 3, 'Secret', array( 'status' => 'private' ) );
		$id = $this->synced_collection();
		$this->assertTrue( Sources::of( $id )['config']['authenticated'] );
		$this->sync_until_done( $id );

		$rows   = $this->rows( $id );
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( array( 1, 2, 3 ), array_keys( $rows ) );
		$this->assertSame( 'Secret', get_post_field( 'post_title', $rows[3] ), 'The title is as written, without "Private:".' );
		$this->assertSame( 'draft', get_post_meta( $rows[2], 'field-' . $fields['status']['id'], true ) );
		$this->assertSame( 'publish', get_post_meta( $rows[1], 'field-' . $fields['status']['id'], true ) );
		$this->assertStringContainsString( 'context=edit', (string) end( $this->requests ) );

		$this->assertSame( 200, $this->disconnect( self::SITE )->get_status() );
		$this->assertFalse( Sources::describe( $id )['can_sync'], 'Signed out, the collection waits for its creator to sign in again.' );
	}

	public function test_credentials_the_site_turns_down_are_forgotten(): void {
		$this->connect( self::SITE, self::USERNAME, self::PASSWORD );
		$this->post( 1, 'Hello' );
		$id = $this->synced_collection();
		( new Credentials( $this->admin_id ) )->save( self::SITE, self::USERNAME, 'revoked', 'Ada Lovelace' );

		$response = $this->sync( $id );

		$this->assertSame( 401, $response->get_status() );
		$this->assertNull( ( new Credentials( $this->admin_id ) )->get( self::SITE ) );
		$this->assertFalse( Sources::describe( $id )['can_sync'] );
	}

	public function test_a_private_site_without_credentials_says_what_works(): void {
		$this->private = true;

		$response = $this->types( self::SITE );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_wordpress_site_private', $response->get_data()['code'] );
		$this->assertStringContainsString( 'application password', $response->get_data()['message'] );
		$this->assertSame( 'cortext_wordpress_site_private', $this->create_synced( WordPressSite::TYPE, array( 'url' => self::SITE ) )->get_data()['code'] );

		$this->connect( self::SITE, self::USERNAME, self::PASSWORD );
		$this->assertTrue( $this->types( self::SITE )->get_data()['authenticated'], 'Signed in, the site opens up.' );
	}

	public function test_a_rate_limit_keeps_its_place(): void {
		for ( $id = 1; $id <= 60; $id++ ) {
			$this->post( $id, "Post {$id}" );
		}
		$id = $this->synced_collection();
		add_filter( 'cortext_sync_tick_seconds', '__return_zero' );

		$this->assertFalse( $this->sync( $id )->get_data()['done'] );
		$this->rate_limited = true;
		$response           = $this->sync( $id );

		$this->assertSame( 429, $response->get_status() );
		$this->assertSame( 30, $response->get_data()['data']['retry_after'] );
		$asked = count( $this->requests );
		$this->assertSame( 429, $this->sync( $id )->get_status() );
		$this->assertCount( $asked, $this->requests, 'The site isn\'t asked again before the time it gave.' );

		$this->rate_limited = false;
		$job                = get_option( 'cortext_sync_job_' . $id );
		$job['not_before']  = 0;
		update_option( 'cortext_sync_job_' . $id, $job, false );
		$this->requests = array();
		$this->sync_until_done( $id );

		$this->assertCount( 60, $this->rows( $id ) );
		$this->assertEmpty( preg_grep( '#[?&]page=1&#', $this->requests ), 'The sync goes on from the page it was on.' );
	}

	public function test_a_listing_without_page_counts_goes_on_until_a_page_isnt_full(): void {
		for ( $id = 1; $id <= 60; $id++ ) {
			$this->post( $id, "Post {$id}" );
		}
		$this->no_counts = true;
		$id              = $this->synced_collection();

		$this->sync_until_done( $id );

		$this->assertCount( 60, $this->rows( $id ) );
	}

	public function test_a_post_deleted_while_a_sync_pages_through_doesnt_trash_the_one_it_skipped(): void {
		for ( $id = 1; $id <= 60; $id++ ) {
			$this->post( $id, "Post {$id}" );
		}
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$skipped = $this->rows( $id )[51];
		$gone    = $this->rows( $id )[3];
		// Post 3 is deleted once the first page is read, so post 51 moves
		// onto it and the second page starts at post 52.
		$this->between_pages = function (): void {
			unset( $this->posts[3] );
		};

		$this->sync_until_done( $id, true );

		$this->assertSame( 'private', get_post_status( $skipped ), 'The listing starts over once, so the post it skipped stays.' );
		$this->assertSame( 'private', get_post_status( $gone ), 'The run saw the deleted post before it went, so the next sync of everything takes it out.' );

		$this->sync_until_done( $id, true );
		$this->assertSame( 'trash', get_post_status( $gone ) );
	}

	public function test_signed_in_a_page_with_posts_the_account_cant_edit_doesnt_end_the_listing(): void {
		$this->connect( self::SITE, self::USERNAME, self::PASSWORD );
		for ( $id = 1; $id <= 60; $id++ ) {
			$this->post( $id, "Post {$id}" );
		}
		$this->not_editable = array( 5 );
		$id                 = $this->synced_collection();

		$this->sync_until_done( $id, true );

		$this->assertCount( 59, $this->rows( $id ), 'The posts on the second page come in too.' );
	}

	public function test_a_post_with_many_tags_brings_them_all(): void {
		$tags = array_map( static fn( int $n ): string => "tag{$n}", range( 1, 12 ) );
		$this->post( 1, 'Tagged', array( 'tags' => $tags ) );
		$id = $this->synced_collection();

		$this->sync_until_done( $id );

		$this->assertSame( $tags, get_post_meta( $this->rows( $id )[1], 'field-' . SyncRunner::source_fields( $id )['tax:post_tag']['id'], false ) );
	}

	/**
	 * Answers requests to example.com like a WordPress site.
	 *
	 * @param mixed  $preempt Earlier answer.
	 * @param array  $args    Request arguments.
	 * @param string $url     Address.
	 * @return mixed
	 */
	public function fake_site( $preempt, array $args, string $url ) {
		if ( ! preg_match( '#^https?://example\.com(/|$)#', $url ) ) {
			return $preempt;
		}
		$this->requests[] = $url;
		$method           = (string) ( $args['method'] ?? 'GET' );
		$path             = (string) wp_parse_url( $url, PHP_URL_PATH );
		parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );

		if ( 'HEAD' === $method ) {
			return self::answer( 200, '', '' === $this->link ? array() : array( 'link' => $this->link ) );
		}
		if ( isset( $query['rest_route'] ) && '/' === rtrim( $path, '/' ) . '/' ) {
			$route = '/' . trim( (string) $query['rest_route'], '/' );
		} elseif ( null !== $this->prefix && str_starts_with( $path, $this->prefix . '/' ) ) {
			$route = '/' . trim( substr( $path, strlen( $this->prefix ) ), '/' );
		} else {
			return self::answer( 404, '<html>Not found</html>' );
		}

		$authorization = (string) ( $args['headers']['Authorization'] ?? '' );
		$signed_in     = false;
		if ( '' !== $authorization ) {
			if ( 'Basic ' . base64_encode( self::USERNAME . ':' . self::PASSWORD ) !== $authorization ) { // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
				return self::answer(
					401,
					array(
						'code'    => 'incorrect_password',
						'message' => 'The provided password is an invalid application password.',
					)
				);
			}
			$signed_in = true;
		}
		if ( $this->private && ! $signed_in ) {
			return self::answer(
				401,
				array(
					'code'    => 'rest_not_logged_in',
					'message' => 'You are not currently logged in.',
				)
			);
		}
		if ( $this->rate_limited ) {
			return self::answer( 429, array( 'code' => 'too_many_requests' ), array( 'retry-after' => '30' ) );
		}

		return match ( $route ) {
			'/'                 => self::answer(
				200,
				array(
					'name'       => 'Ada&#039;s Notes',
					'namespaces' => array( 'oembed/1.0', 'wp/v2' ),
				)
			),
			'/wp/v2/types'      => self::answer( 200, self::types_body() ),
			'/wp/v2/taxonomies' => self::answer(
				200,
				array(
					'category' => array(
						'slug'      => 'category',
						'name'      => 'Categories',
						'rest_base' => 'categories',
					),
					'post_tag' => array(
						'slug'      => 'post_tag',
						'name'      => 'Tags',
						'rest_base' => 'tags',
					),
				)
			),
			'/wp/v2/users/me'   => $signed_in
				? self::answer( 200, array( 'name' => 'Ada Lovelace' ) )
				: self::answer( 401, array( 'code' => 'rest_not_logged_in' ) ),
			'/wp/v2/posts'      => $this->listing( $query, $signed_in ),
			'/wp/v2/tags'       => self::answer(
				200,
				array_map(
					static fn( string $name ): array => array(
						'taxonomy' => 'post_tag',
						'name'     => $name,
					),
					array_slice( $this->posts[ (int) ( $query['post'] ?? 0 ) ]['tags'] ?? array(), 0, (int) ( $query['per_page'] ?? 10 ) )
				)
			),
			default             => self::answer( 404, array( 'code' => 'rest_no_route' ) ),
		};
	}

	/**
	 * A page of posts, like `/wp/v2/posts` answers.
	 *
	 * @param array $query     Query arguments.
	 * @param bool  $signed_in Whether the request carried good credentials.
	 */
	private function listing( array $query, bool $signed_in ): array {
		$edit = 'edit' === ( $query['context'] ?? 'view' );
		$any  = 'any' === ( $query['status'] ?? 'publish' );
		if ( ( $edit || $any ) && ! $signed_in ) {
			return self::answer( 401, array( 'code' => 'rest_forbidden_context' ) );
		}
		$after = isset( $query['modified_after'] ) ? strtotime( (string) $query['modified_after'] ) : 0;
		$posts = array_values(
			array_filter(
				$this->posts,
				static fn( array $post ): bool => ( $any || 'publish' === $post['status'] )
					&& strtotime( $post['modified_gmt'] . 'Z' ) > $after
			)
		);
		usort( $posts, static fn( array $a, array $b ): int => $a['id'] <=> $b['id'] );
		$per_page = (int) ( $query['per_page'] ?? 10 );
		$page     = (int) ( $query['page'] ?? 1 );
		$total    = max( 1, (int) ceil( count( $posts ) / $per_page ) );
		if ( $page > $total ) {
			return self::answer( 400, array( 'code' => 'rest_post_invalid_page_number' ) );
		}

		$items = array();
		foreach ( array_slice( $posts, ( $page - 1 ) * $per_page, $per_page ) as $post ) {
			if ( $edit && in_array( $post['id'], $this->not_editable, true ) ) {
				continue;
			}
			$items[] = array(
				'id'           => $post['id'],
				'date_gmt'     => $post['date_gmt'],
				'modified_gmt' => $post['modified_gmt'],
				'status'       => $post['status'],
				'link'         => 'https://example.com/?p=' . $post['id'],
				// Like WordPress, the rendered title of a private post says
				// so, and signed in there's the title as written too.
				'title'        => array( 'rendered' => ( 'private' === $post['status'] ? 'Private: ' : '' ) . $post['title'] )
					+ ( 'edit' === ( $query['context'] ?? '' ) ? array( 'raw' => $post['title'] ) : array() ),
				'content'      => array(
					'rendered'  => $post['protected'] ? '' : $post['content'],
					'protected' => $post['protected'],
				),
				'_links'       => array(
					'wp:term' => array(
						array(
							'taxonomy' => 'category',
							'href'     => 'https://example.com/wp-json/wp/v2/categories?post=' . $post['id'],
						),
						array(
							'taxonomy' => 'post_tag',
							'href'     => 'https://example.com/wp-json/wp/v2/tags?post=' . $post['id'],
						),
					),
				),
				'_embedded'    => array(
					'author'  => array( array( 'name' => 'Ada Lovelace' ) ),
					'wp:term' => array(
						array_map(
							static fn( string $name ): array => array(
								'taxonomy' => 'category',
								'name'     => $name,
							),
							$post['categories']
						),
						array_map(
							static fn( string $name ): array => array(
								'taxonomy' => 'post_tag',
								'name'     => $name,
							),
							// The REST API embeds 10 terms at most.
							array_slice( $post['tags'], 0, 10 )
						),
					),
				),
			);
		}
		$answer = self::answer(
			200,
			$items,
			$this->no_counts ? array() : array(
				'x-wp-total'      => (string) count( $posts ),
				'x-wp-totalpages' => (string) $total,
			)
		);
		if ( null !== $this->between_pages ) {
			( $this->between_pages )();
			$this->between_pages = null;
		}
		return $answer;
	}

	private static function types_body(): array {
		return array(
			'post'         => array(
				'slug'           => 'post',
				'name'           => 'Posts',
				'rest_base'      => 'posts',
				'rest_namespace' => 'wp/v2',
				'taxonomies'     => array( 'category', 'post_tag' ),
			),
			'page'         => array(
				'slug'           => 'page',
				'name'           => 'Pages',
				'rest_base'      => 'pages',
				'rest_namespace' => 'wp/v2',
				'taxonomies'     => array(),
			),
			'attachment'   => array(
				'slug'           => 'attachment',
				'name'           => 'Media',
				'rest_base'      => 'media',
				'rest_namespace' => 'wp/v2',
				'taxonomies'     => array(),
			),
			'wp_font_face' => array(
				'slug'           => 'wp_font_face',
				'name'           => 'Font Faces',
				'rest_base'      => 'font-families/(?P<font_family_id>[\d]+)/font-faces',
				'rest_namespace' => 'wp/v2',
				'taxonomies'     => array(),
			),
		);
	}

	/**
	 * A canned HTTP answer.
	 *
	 * @param int   $status  Status.
	 * @param mixed $body    Body, encoded as JSON unless it's a string.
	 * @param array $headers Headers.
	 */
	private static function answer( int $status, $body, array $headers = array() ): array {
		return array(
			'headers'  => $headers,
			'body'     => is_string( $body ) ? $body : (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * Puts a post on the site, or changes it.
	 *
	 * @param int    $id    Post id.
	 * @param string $title Rendered title.
	 * @param array  $extra Other attributes.
	 */
	private function post( int $id, string $title, array $extra = array() ): void {
		$this->posts[ $id ] = array_merge(
			array(
				'id'           => $id,
				'title'        => $title,
				'status'       => 'publish',
				'date_gmt'     => '2026-11-01T10:00:00',
				'modified_gmt' => gmdate( 'Y-m-d\TH:i:s', time() - HOUR_IN_SECONDS ),
				'content'      => '<p>Hello.</p>',
				'protected'    => false,
				'categories'   => array(),
				'tags'         => array(),
			),
			$extra
		);
	}

	private function types( string $url ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/wordpress-sites/types' );
		$request->set_param( 'url', $url );
		return rest_do_request( $request );
	}

	private function connect( string $url, string $username, string $password ): WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/wordpress-sites/connection' );
		$request->set_param( 'url', $url );
		$request->set_param( 'username', $username );
		$request->set_param( 'password', $password );
		return rest_do_request( $request );
	}

	private function connection( string $url ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/wordpress-sites/connection' );
		$request->set_param( 'url', $url );
		return rest_do_request( $request );
	}

	private function disconnect( string $url ): WP_REST_Response {
		$request = new WP_REST_Request( 'DELETE', '/cortext/v1/wordpress-sites/connection' );
		$request->set_param( 'url', $url );
		return rest_do_request( $request );
	}

	private function synced_collection(): int {
		$response = $this->create_synced(
			WordPressSite::TYPE,
			array(
				'url'  => self::SITE,
				'type' => 'post',
			)
		);
		$this->assertSame( 201, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['id'];
	}
}
