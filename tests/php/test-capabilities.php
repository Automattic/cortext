<?php
/**
 * Tests for Cortext\Capabilities.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Capabilities;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use WorDBless\BaseTestCase;

final class Test_Capabilities extends BaseTestCase {

	private const ROLES = array( 'administrator', 'editor', 'author', 'contributor', 'subscriber' );

	private const CUSTOM_ROLE = 'cortext_test_role';

	/**
	 * Each Cortext capability and the WordPress one it follows.
	 */
	private const PAIRS = array(
		'use_cortext'                        => 'publish_posts',
		'manage_cortext'                     => 'manage_options',
		'edit_cortext_documents'             => 'edit_posts',
		'edit_others_cortext_documents'      => 'edit_others_posts',
		'edit_private_cortext_documents'     => 'edit_private_posts',
		'edit_published_cortext_documents'   => 'edit_published_posts',
		'publish_cortext_documents'          => 'publish_posts',
		'read_private_cortext_documents'     => 'read_private_posts',
		'delete_cortext_documents'           => 'delete_posts',
		'delete_others_cortext_documents'    => 'delete_others_posts',
		'delete_private_cortext_documents'   => 'delete_private_posts',
		'delete_published_cortext_documents' => 'delete_published_posts',
	);

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		( new Template() )->register_post_type();
	}

	public function tear_down(): void {
		// Roles live on in memory from one test to the next.
		remove_role( self::CUSTOM_ROLE );
		get_role( 'editor' )->add_cap( 'edit_others_posts' );
		get_role( 'author' )->remove_cap( 'use_cortext' );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_post_types_use_cortext_capabilities(): void {
		foreach ( array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE ) as $post_type ) {
			$cap = get_post_type_object( $post_type )->cap;
			$this->assertSame( 'edit_others_cortext_documents', $cap->edit_others_posts, $post_type );
			$this->assertSame( 'read_private_cortext_documents', $cap->read_private_posts, $post_type );
			// Creating and editing need the publish capability.
			$this->assertSame( 'publish_cortext_documents', $cap->edit_posts, $post_type );
			$this->assertSame( 'publish_cortext_documents', $cap->create_posts, $post_type );
			$this->assertSame( 'read', $cap->read, $post_type );
		}
	}

	public function test_built_in_roles_get_what_the_wordpress_capability_gives(): void {
		foreach ( self::ROLES as $role ) {
			$user_id = $this->create_user( $role );
			foreach ( self::PAIRS as $cortext_cap => $wordpress_cap ) {
				$this->assertSame( user_can( $user_id, $wordpress_cap ), user_can( $user_id, $cortext_cap ), "$role: $cortext_cap" );
			}
		}
	}

	public function test_signed_out_visitors_have_none(): void {
		foreach ( array_keys( self::PAIRS ) as $cortext_cap ) {
			$this->assertFalse( current_user_can( $cortext_cap ), $cortext_cap );
		}
	}

	public function test_defaults_follow_changes_to_the_role(): void {
		get_role( 'editor' )->remove_cap( 'edit_others_posts' );
		$user_id = $this->create_user( 'editor' );

		$this->assertFalse( user_can( $user_id, 'edit_others_cortext_documents' ) );
		$this->assertTrue( user_can( $user_id, 'publish_cortext_documents' ) );
	}

	public function test_a_role_that_sets_a_cortext_capability_keeps_it(): void {
		add_role(
			self::CUSTOM_ROLE,
			'Test role',
			array(
				'read'                          => true,
				'publish_posts'                 => true,
				'read_private_posts'            => true,
				'use_cortext'                   => false,
				'edit_others_cortext_documents' => true,
			)
		);
		$user_id = $this->create_user( self::CUSTOM_ROLE );

		$this->assertTrue( user_can( $user_id, 'publish_posts' ) );
		$this->assertFalse( user_can( $user_id, 'use_cortext' ) );
		$this->assertFalse( user_can( $user_id, 'edit_others_posts' ) );
		$this->assertTrue( user_can( $user_id, 'edit_others_cortext_documents' ) );
		// Not set on the role, so it still follows WordPress.
		$this->assertTrue( user_can( $user_id, 'read_private_cortext_documents' ) );
	}

	public function test_a_capability_set_on_the_user_wins_over_the_role(): void {
		$editor_id = $this->create_user( 'editor' );
		get_userdata( $editor_id )->add_cap( 'use_cortext', false );
		$subscriber_id = $this->create_user( 'subscriber' );
		get_userdata( $subscriber_id )->add_cap( 'manage_cortext' );

		$this->assertFalse( user_can( $editor_id, 'use_cortext' ) );
		$this->assertTrue( user_can( $editor_id, 'publish_cortext_documents' ) );
		$this->assertTrue( user_can( $subscriber_id, 'manage_cortext' ) );
		$this->assertFalse( user_can( $subscriber_id, 'manage_options' ) );
	}

	public function test_a_wordpress_capability_set_on_the_user_carries_over(): void {
		$subscriber_id = $this->create_user( 'subscriber' );
		get_userdata( $subscriber_id )->add_cap( 'publish_posts' );
		$editor_id = $this->create_user( 'editor' );
		get_userdata( $editor_id )->add_cap( 'publish_posts', false );

		$this->assertTrue( user_can( $subscriber_id, 'use_cortext' ) );
		$this->assertFalse( user_can( $editor_id, 'use_cortext' ) );
		$this->assertFalse( user_can( $editor_id, 'publish_cortext_documents' ) );
	}

	public function test_defaults_count_filters_on_the_wordpress_capability(): void {
		$user_id = $this->create_user( 'subscriber' );
		$grant   = static function ( array $allcaps, array $caps ): array {
			if ( in_array( 'publish_posts', $caps, true ) ) {
				$allcaps['publish_posts'] = true;
			}
			return $allcaps;
		};
		add_filter( 'user_has_cap', $grant, 10, 2 );

		$this->assertTrue( user_can( $user_id, 'use_cortext' ) );
		$this->assertTrue( user_can( $user_id, 'publish_cortext_documents' ) );
		$this->assertFalse( user_can( $user_id, 'manage_cortext' ) );
	}

	public function test_editing_documents_follows_the_role(): void {
		$owner_id    = $this->create_user( 'author' );
		$document_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Plan',
				'post_author' => $owner_id,
			)
		);

		$this->assertTrue( user_can( $owner_id, 'edit_post', $document_id ) );
		$this->assertTrue( user_can( $this->create_user( 'editor' ), 'edit_post', $document_id ) );
		$this->assertFalse( user_can( $this->create_user( 'author' ), 'edit_post', $document_id ) );
		$this->assertFalse( user_can( $this->create_user( 'author' ), 'read_post', $document_id ) );
	}

	public function test_user_query_finds_roles_with_the_capability(): void {
		add_role(
			self::CUSTOM_ROLE,
			'Test role',
			array(
				'publish_posts' => true,
				'use_cortext'   => false,
			)
		);

		$others = array( 'cortext_role_author', 'cortext_role_editor', 'cortext_role_admin', 'use_cortext', 'publish_posts', 'manage_options' );
		$this->assertSame(
			array( 'administrator', 'editor', 'author', ...$others ),
			Capabilities::user_query_args( 'use_cortext' )['role__in']
		);

		get_role( self::CUSTOM_ROLE )->add_cap( 'use_cortext' );
		get_role( 'author' )->add_cap( 'use_cortext', false );

		$this->assertSame(
			array( 'administrator', 'editor', self::CUSTOM_ROLE, ...$others ),
			Capabilities::user_query_args( 'use_cortext' )['role__in']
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
