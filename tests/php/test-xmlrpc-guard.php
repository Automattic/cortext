<?php
/**
 * Tests for Cortext\Compat\XmlRpcGuard.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Compat\XmlRpcGuard;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use WorDBless\BaseTestCase;

final class Test_XmlRpc_Guard extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		( new Template() )->register_post_type();
	}

	public function tear_down(): void {
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_cortext_posts_cannot_be_edited_published_or_deleted(): void {
		$guard = new XmlRpcGuard();
		add_filter( 'map_meta_cap', array( $guard, 'refuse_writes' ), PHP_INT_MAX, 4 );
		// Properties follow their collection's caps; the guard still wins.
		$fields = new Field();
		add_filter( 'map_meta_cap', array( $fields, 'map_field_caps_to_collection' ), 10, 4 );

		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_admin_', false ),
					'user_pass'  => 'password',
					'role'       => 'administrator',
				)
			)
		);
		$document_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Notes',
			)
		);
		$field_id    = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Status',
				'post_parent' => $document_id,
			)
		);
		$template_id = (int) wp_insert_post(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Weekly notes',
			)
		);
		$post_id     = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'draft',
				'post_title'  => 'Blog draft',
			)
		);

		foreach ( array( 'edit_post', 'delete_post', 'publish_post' ) as $cap ) {
			$this->assertFalse( current_user_can( $cap, $document_id ), "{$cap} on a document" );
			$this->assertFalse( current_user_can( $cap, $field_id ), "{$cap} on a property" );
			$this->assertFalse( current_user_can( $cap, $template_id ), "{$cap} on a template" );
			$this->assertTrue( current_user_can( $cap, $post_id ), "{$cap} on a blog post" );
		}
		$this->assertTrue( current_user_can( 'read_post', $document_id ) );

		remove_filter( 'map_meta_cap', array( $guard, 'refuse_writes' ), PHP_INT_MAX );
		remove_filter( 'map_meta_cap', array( $fields, 'map_field_caps_to_collection' ), 10 );
	}

	public function test_only_new_cortext_posts_are_refused(): void {
		$creds = array( 1, 'user', 'password' );

		$this->assertTrue( XmlRpcGuard::creates_cortext_post( 'wp.newPost', array( ...$creds, array( 'post_type' => Document::POST_TYPE ) ) ) );
		$this->assertTrue( XmlRpcGuard::creates_cortext_post( 'wp.newPost', array( ...$creds, array( 'post_type' => Field::POST_TYPE ) ) ) );
		$this->assertTrue( XmlRpcGuard::creates_cortext_post( 'wp.newPost', array( ...$creds, array( 'post_type' => Template::POST_TYPE ) ) ) );
		$this->assertFalse( XmlRpcGuard::creates_cortext_post( 'wp.newPost', array( ...$creds, array( 'post_type' => 'post' ) ) ) );
		$this->assertFalse( XmlRpcGuard::creates_cortext_post( 'wp.newPost', array( ...$creds, array() ) ) );
		$this->assertFalse( XmlRpcGuard::creates_cortext_post( 'wp.getPost', array( ...$creds, 12 ) ) );
	}

	public function test_hooks_stay_out_of_other_requests(): void {
		$guard = new XmlRpcGuard();
		$guard->register();

		$this->assertFalse( has_filter( 'map_meta_cap', array( $guard, 'refuse_writes' ) ) );
		$this->assertFalse( has_action( 'xmlrpc_call', array( $guard, 'refuse_new_posts' ) ) );
	}
}
