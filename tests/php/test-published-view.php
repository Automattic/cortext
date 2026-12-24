<?php
/**
 * Tests for Cortext\Block\PublishedView.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublishedView;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use WorDBless\BaseTestCase;

final class Test_Published_View extends BaseTestCase {

	use DatabaseSlashing;

	private const COLLECTION_ID = 501;

	private const VIEW = array(
		'type'    => 'table',
		'fields'  => array( 'title', 'field-1' ),
		'filters' => array(
			array(
				'field'    => 'field-2',
				'operator' => 'is',
				'value'    => 'needle',
			),
		),
	);

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$this->install_final_post_storage();
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		wp_set_current_user( 0 );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );
		unset( $GLOBALS['current_screen'] );

		parent::tear_down();
	}

	public function test_a_token_names_the_view_it_was_made_for_without_saying_anything_about_it(): void {
		$page_id = $this->create_page( self::VIEW );
		$signed  = $this->sign( $page_id );

		$this->assertSame( array( 'title', 'field-1' ), array_keys( $signed['keys'] ) );
		$published = PublishedView::read( $signed['token'], self::COLLECTION_ID );
		$this->assertSame( self::VIEW, $published['view'] );
		$this->assertSame( $signed['keys'], $published['keys'] );
		$this->assertSame( $page_id, $published['source'] );

		// The same for every visitor, so caches can share the rows.
		$this->assertSame( $signed['token'], $this->sign( $page_id )['token'] );
		$this->assertMatchesRegularExpression( '/^[A-Za-z0-9_-]+$/', $signed['token'] );
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Reads the token as anyone can.
		$this->assertDoesNotMatchRegularExpression( '/needle|field-2|collection/', (string) base64_decode( strtr( $signed['token'], '-_', '+/' ) ) );
	}

	public function test_a_token_only_works_unchanged_and_for_its_collection(): void {
		$token = $this->sign( $this->create_page( self::VIEW ) )['token'];

		$this->assertNull( PublishedView::read( $token, self::COLLECTION_ID + 1 ) );
		$this->assertNull( PublishedView::read( substr( $token, 0, -3 ), self::COLLECTION_ID ) );
		foreach ( array( 0, 40, strlen( $token ) - 5 ) as $at ) {
			$edited        = $token;
			$edited[ $at ] = 'A' === $token[ $at ] ? 'B' : 'A';
			$this->assertNull( PublishedView::read( $edited, self::COLLECTION_ID ) );
		}
		foreach ( array( '', 'x', '%%%', str_repeat( 'A', 200 ) ) as $junk ) {
			$this->assertNull( PublishedView::read( $junk, self::COLLECTION_ID ) );
		}
	}

	/**
	 * What a page no longer shows stops at once.
	 *
	 * @dataProvider changes_to_the_page
	 *
	 * @param array $change   Post fields to change.
	 * @param bool  $new_view Whether the page's view changes too.
	 */
	public function test_a_token_stops_when_its_page_changes( array $change, bool $new_view = false ): void {
		$page_id = $this->create_page( self::VIEW );
		$token   = $this->sign( $page_id )['token'];

		if ( $new_view ) {
			$change['post_content'] = $this->block( array( 'filters' => array() ) + self::VIEW );
		}
		wp_update_post( array( 'ID' => $page_id ) + $change );

		$this->assertNull( PublishedView::read( $token, self::COLLECTION_ID ) );
	}

	public static function changes_to_the_page(): array {
		return array(
			'unpublished'       => array( array( 'post_status' => 'private' ) ),
			'draft'             => array( array( 'post_status' => 'draft' ) ),
			'trashed'           => array( array( 'post_status' => 'trash' ) ),
			'password'          => array( array( 'post_password' => 'secret' ) ),
			'view removed'      => array( array( 'post_content' => '' ) ),
			'view with changes' => array( array(), true ),
		);
	}

	public function test_a_token_stops_when_its_page_is_deleted(): void {
		$page_id = $this->create_page( self::VIEW );
		$token   = $this->sign( $page_id )['token'];
		wp_delete_post( $page_id, true );

		$this->assertNull( PublishedView::read( $token, self::COLLECTION_ID ) );
	}

	public function test_other_changes_to_the_page_keep_the_token(): void {
		$page_id = $this->create_page( self::VIEW );
		$token   = $this->sign( $page_id )['token'];
		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_title'   => 'Renamed',
				'post_content' => '<!-- wp:paragraph --><p>Hi</p><!-- /wp:paragraph -->' . $this->block( self::VIEW ),
			)
		);

		$this->assertNotNull( PublishedView::read( $token, self::COLLECTION_ID ) );
	}

	public function test_a_view_outside_the_pages_content_shows_titles_and_what_the_page_shows(): void {
		$page_id  = $this->create_page( self::VIEW );
		$template = array( 'fields' => array( 'field-1', 'field-2', 'created_by' ) );

		$signed = PublishedView::for_views( self::COLLECTION_ID, $page_id, array( $template ) )[0];
		$this->assertSame( array( 'title', 'field-1' ), array_keys( $signed['keys'] ) );
		$published = PublishedView::read( $signed['token'], self::COLLECTION_ID );
		$this->assertSame( $template, $published['view'] );
		$this->assertSame( $signed['keys'], $published['keys'] );

		// A widget on a page that shows nothing of the collection.
		$signed = PublishedView::for_views( self::COLLECTION_ID, 0, array( $template ) )[0];
		$this->assertSame( array( 'title' ), array_keys( PublishedView::read( $signed['token'], self::COLLECTION_ID )['keys'] ) );
	}

	public function test_a_block_hidden_in_the_editor_lends_no_properties(): void {
		$hidden  = array(
			'collectionId' => self::COLLECTION_ID,
			'view'         => self::VIEW,
			'metadata'     => array( 'blockVisibility' => false ),
		);
		$page_id = $this->create_document( $this->block( array(), $hidden ) );

		$this->assertSame( array( 'title' ), array_keys( $this->sign( $page_id )['keys'] ) );
	}

	public function test_a_password_protected_page_shows_its_view_only_with_the_password(): void {
		$page_id = $this->create_page( self::VIEW, 'publish', 'secret' );
		$this->assertSame( array( 'title' ), array_keys( $this->sign( $page_id )['keys'] ) );

		require_once ABSPATH . WPINC . '/class-phpass.php';
		$_COOKIE[ 'wp-postpass_' . COOKIEHASH ] = ( new \PasswordHash( 8, true ) )->HashPassword( 'secret' );
		$signed                                 = $this->sign( $page_id );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );

		// Rows requests carry no cookies: the token is enough.
		$this->assertSame( array( 'title', 'field-1' ), array_keys( PublishedView::read( $signed['token'], self::COLLECTION_ID )['keys'] ) );
	}

	/**
	 * Someone who can write a draft but not read the collection could try
	 * filters on it one by one.
	 */
	public function test_people_without_cortext_cannot_try_views_out_in_the_editor(): void {
		$contributor = $this->create_user( 'contributor' );
		$draft_id    = $this->create_page( self::VIEW, 'draft', '', $contributor );
		wp_set_current_user( $contributor );

		$this->assertNotSame( '', $this->sign( $draft_id )['token'] );
		set_current_screen( 'edit-post' );
		$this->assertSame( '', $this->sign( $draft_id )['token'] );
		$this->assertSame( array( 'title' ), array_keys( $this->sign( $draft_id )['keys'] ) );
	}

	public function test_an_author_previews_a_draft_with_a_collection_they_can_read(): void {
		$author   = $this->create_user( 'author' );
		$public   = $this->create_document( '' );
		$private  = $this->create_document( '', 'private', '', $this->create_user( 'editor' ) );
		$draft_id = $this->create_document( $this->block( self::VIEW, array( 'collectionId' => $public ) ) . $this->block( self::VIEW, array( 'collectionId' => $private ) ), 'draft', '', $author );
		wp_set_current_user( $author );

		$this->assertSame( array( 'title', 'field-1' ), array_keys( PublishedView::for_views( $public, $draft_id, array( self::VIEW ) )[0]['keys'] ) );
		$this->assertSame( array( 'title' ), array_keys( PublishedView::for_views( $private, $draft_id, array( self::VIEW ) )[0]['keys'] ) );
	}

	private function sign( int $page_id ): array {
		return PublishedView::for_views( self::COLLECTION_ID, $page_id, array( self::VIEW ) )[0];
	}

	private function block( array $view, array $attributes = array() ): string {
		return serialize_block(
			array(
				'blockName'    => DataView::BLOCK_NAME,
				'attrs'        => $attributes + array(
					'collectionId' => self::COLLECTION_ID,
					'view'         => $view,
				),
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			)
		);
	}

	private function create_page( array $view, string $status = 'publish', string $password = '', int $author_id = 0 ): int {
		return $this->create_document( $this->block( $view ), $status, $password, $author_id );
	}

	private function create_document( string $content, string $status = 'publish', string $password = '', int $author_id = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'     => Document::POST_TYPE,
				'post_status'   => $status,
				'post_author'   => $author_id,
				'post_password' => $password,
				'post_title'    => 'Page',
				'post_content'  => $content,
			)
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => "{$role}-" . wp_generate_password( 6, false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
