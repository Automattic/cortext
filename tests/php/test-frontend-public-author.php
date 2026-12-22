<?php
/**
 * Tests for Cortext\Frontend\PublicAuthor.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\PublicAuthor;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;
use WP_Query;

final class Test_Frontend_Public_Author extends BaseTestCase {

	/**
	 * Globals the tests swap, to restore them afterwards.
	 *
	 * @var array<string,mixed>
	 */
	private array $previous_globals = array();

	public function set_up(): void {
		parent::set_up();
		foreach ( array( 'wp_query', 'post', 'authordata' ) as $name ) {
			$this->previous_globals[ $name ] = $GLOBALS[ $name ] ?? null;
		}
		( new Document() )->register_post_type();
		( new PublicAuthor() )->register();
		update_option( 'blogname', 'Studio notes' );
	}

	public function tear_down(): void {
		foreach ( array( 'the_author', 'get_the_author_user_url', 'request' ) as $hook ) {
			remove_all_filters( $hook );
		}
		foreach ( $this->previous_globals as $name => $value ) {
			$GLOBALS[ $name ] = $value;
		}
		set_current_screen( 'front' );
		parent::tear_down();
	}

	public function test_feeds_name_the_site_as_the_author_of_a_document(): void {
		$this->start_feed_item( Document::POST_TYPE );

		$this->assertSame( 'Studio notes', get_the_author() );
		$this->assertSame( '', get_the_author_meta( 'url' ) );
	}

	public function test_feeds_keep_the_author_of_other_posts(): void {
		$this->start_feed_item( 'post' );

		$this->assertSame( 'Ada Writer', get_the_author() );
		$this->assertSame( 'https://ada.example', get_the_author_meta( 'url' ) );
	}

	public function test_public_queries_for_documents_ignore_the_author(): void {
		$author = array(
			'author'      => '1',
			'author_name' => 'ada',
		);

		foreach ( array( Document::POST_TYPE, array( 'post', Document::POST_TYPE ) ) as $post_type ) {
			$this->assertSame(
				array( 'post_type' => $post_type ),
				apply_filters( 'request', array( 'post_type' => $post_type ) + $author )
			);
		}
		$this->assertSame( $author, apply_filters( 'request', $author ) );

		set_current_screen( 'edit-' . Document::POST_TYPE );
		$in_admin = array( 'post_type' => Document::POST_TYPE ) + $author;
		$this->assertSame( $in_admin, apply_filters( 'request', $in_admin ) );
	}

	private function start_feed_item( string $post_type ): void {
		$user_id = wp_insert_user(
			array(
				'user_login'   => 'ada-' . wp_generate_uuid4(),
				'user_pass'    => 'password',
				'display_name' => 'Ada Writer',
				'user_url'     => 'https://ada.example',
			)
		);
		$this->assertIsInt( $user_id );
		$post_id = wp_insert_post(
			array(
				'post_type'   => $post_type,
				'post_status' => 'publish',
				'post_title'  => 'Launch',
				'post_author' => $user_id,
			)
		);

		// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited -- The state a feed template reads inside its loop.
		$GLOBALS['wp_query']          = new WP_Query();
		$GLOBALS['wp_query']->is_feed = true;
		$GLOBALS['post']              = get_post( $post_id );
		$GLOBALS['authordata']        = get_userdata( $user_id );
		// phpcs:enable WordPress.WP.GlobalVariablesOverride.Prohibited
	}
}
