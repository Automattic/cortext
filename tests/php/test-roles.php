<?php
/**
 * Tests for Cortext\Roles, and for what each role can do through Capabilities.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Capabilities;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Roles;
use WorDBless\BaseTestCase;
use WP_User;

final class Test_Roles extends BaseTestCase {

	private const BLOG_ROLES = array( 'administrator', 'editor', 'author', 'contributor', 'subscriber' );

	private const OWN_CAPS = array(
		'use_cortext',
		'edit_cortext_documents',
		'edit_published_cortext_documents',
		'publish_cortext_documents',
		'delete_cortext_documents',
		'delete_published_cortext_documents',
	);

	private const OTHERS_CAPS = array(
		'edit_others_cortext_documents',
		'edit_private_cortext_documents',
		'read_private_cortext_documents',
		'delete_others_cortext_documents',
		'delete_private_cortext_documents',
	);

	private const BLOG_CAPS = array(
		'read',
		'edit_posts',
		'edit_others_posts',
		'edit_pages',
		'publish_posts',
		'read_private_posts',
		'delete_others_posts',
		'upload_files',
		'manage_options',
		'list_users',
		'create_users',
		'promote_users',
		'edit_users',
		'install_plugins',
	);

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		( new Template() )->register_post_type();
	}

	public function tear_down(): void {
		Roles::set_only_added( false );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	/**
	 * @return array<string,array{string,string[]}>
	 */
	public static function chosen_roles(): array {
		return array(
			'admin'     => array( Roles::ADMIN, array_merge( self::OWN_CAPS, self::OTHERS_CAPS, array( 'manage_cortext' ) ) ),
			'editor'    => array( Roles::EDITOR, array_merge( self::OWN_CAPS, self::OTHERS_CAPS ) ),
			'author'    => array( Roles::AUTHOR, self::OWN_CAPS ),
			'no access' => array( Roles::NONE, array() ),
		);
	}

	/**
	 * @dataProvider chosen_roles
	 * @param string   $role    Role chosen in Cortext.
	 * @param string[] $allowed The Cortext capabilities it gives.
	 */
	public function test_a_chosen_role_decides_every_cortext_capability_whatever_the_blog_role( string $role, array $allowed ): void {
		foreach ( array( 'editor', 'author', 'contributor', 'subscriber', '' ) as $blog_role ) {
			$user = $this->create_user( $blog_role );
			Roles::choose( $user, $role );
			foreach ( array_merge( self::OWN_CAPS, self::OTHERS_CAPS, array( 'manage_cortext' ) ) as $cap ) {
				$this->assertSame( in_array( $cap, $allowed, true ), user_can( $user->ID, $cap ), "$role on blog role '$blog_role': $cap" );
			}
			$this->assertSame( $role, Roles::of( get_userdata( $user->ID ) ) );
			$this->assertSame( $role, Roles::chosen( get_userdata( $user->ID ) ) );
		}
	}

	public function test_blog_capabilities_and_roles_never_change(): void {
		foreach ( self::BLOG_ROLES as $blog_role ) {
			$user   = $this->create_user( $blog_role );
			$before = $this->blog_caps( $user->ID );
			foreach ( array( Roles::ADMIN, Roles::EDITOR, Roles::AUTHOR, Roles::NONE ) as $role ) {
				Roles::choose( $user, $role );
				$this->assertSame( $before, $this->blog_caps( $user->ID ), "$blog_role given $role" );
				$this->assertSame( array( $blog_role ), get_userdata( $user->ID )->roles );
			}
			Roles::reset( $user );
			$this->assertSame( array( $blog_role => true ), get_userdata( $user->ID )->caps );
		}
	}

	public function test_an_administrator_of_the_site_cannot_be_blocked(): void {
		$user = $this->create_user( 'administrator' );
		Roles::choose( $user, Roles::NONE );
		$user->add_cap( 'use_cortext', false );
		$user->add_cap( 'manage_cortext', false );

		foreach ( array_merge( self::OWN_CAPS, self::OTHERS_CAPS, array( 'manage_cortext' ) ) as $cap ) {
			$this->assertTrue( user_can( $user->ID, $cap ), $cap );
		}
		$this->assertSame( Roles::ADMIN, Roles::of( get_userdata( $user->ID ) ) );
	}

	public function test_someone_made_administrator_after_losing_access_gets_in(): void {
		$user = $this->create_user( 'editor' );
		Roles::choose( $user, Roles::NONE );
		get_userdata( $user->ID )->set_role( 'administrator' );
		$this->assertTrue( user_can( $user->ID, 'manage_cortext' ) );

		// Back to the role someone chose for them once they step down.
		get_userdata( $user->ID )->set_role( 'editor' );
		$this->assertFalse( user_can( $user->ID, 'use_cortext' ) );
	}

	public function test_blog_role_decides_until_someone_chooses_and_again_after_a_reset(): void {
		$expected = array(
			'administrator' => Roles::ADMIN,
			'editor'        => Roles::EDITOR,
			'author'        => Roles::AUTHOR,
			'contributor'   => Roles::NONE,
			'subscriber'    => Roles::NONE,
		);
		foreach ( $expected as $blog_role => $role ) {
			$user = $this->create_user( $blog_role );
			$this->assertNull( Roles::chosen( $user ), $blog_role );
			$this->assertSame( $role, Roles::of( $user ), $blog_role );

			Roles::choose( $user, Roles::EDITOR );
			Roles::reset( $user );
			$this->assertSame( $role, Roles::of( get_userdata( $user->ID ) ), $blog_role );
		}
	}

	public function test_a_chosen_role_survives_a_change_of_blog_role(): void {
		$user = $this->create_user( 'subscriber' );
		Roles::choose( $user, Roles::AUTHOR );
		get_userdata( $user->ID )->set_role( 'editor' );

		$this->assertSame( Roles::AUTHOR, Roles::of( get_userdata( $user->ID ) ) );
		$this->assertFalse( user_can( $user->ID, 'edit_others_cortext_documents' ) );
	}

	public function test_leaving_the_site_forgets_the_role(): void {
		$user = $this->create_user( 'subscriber' );
		Roles::choose( $user, Roles::ADMIN );
		// What `remove_user_from_blog()` does to the user.
		get_userdata( $user->ID )->remove_all_caps();
		get_userdata( $user->ID )->set_role( 'subscriber' );

		$this->assertNull( Roles::chosen( get_userdata( $user->ID ) ) );
		$this->assertFalse( user_can( $user->ID, 'use_cortext' ) );
	}

	public function test_two_stored_roles_count_as_the_lower_one(): void {
		$user = $this->create_user( 'editor' );
		$user->add_cap( 'cortext_role_admin' );
		$user->add_cap( 'cortext_role_author' );

		$this->assertSame( Roles::AUTHOR, Roles::of( get_userdata( $user->ID ) ) );
	}

	public function test_a_wordpress_role_cannot_carry_a_chosen_role(): void {
		add_role(
			'cortext_test_role',
			'Test role',
			array(
				'read'               => true,
				'cortext_role_admin' => true,
			)
		);
		$user = $this->create_user( 'cortext_test_role' );
		$can  = user_can( $user->ID, 'manage_cortext' );
		remove_role( 'cortext_test_role' );

		$this->assertFalse( $can );
		$this->assertNull( Roles::chosen( $user ) );
	}

	public function test_with_the_plugin_off_a_chosen_role_gives_nothing(): void {
		$editor     = $this->create_user( 'editor' );
		$subscriber = $this->create_user( 'subscriber' );
		$before     = $this->blog_caps( $subscriber->ID );
		Roles::choose( $editor, Roles::NONE );
		Roles::choose( $subscriber, Roles::ADMIN );

		$filters = $GLOBALS['wp_filter'];
		remove_all_filters( 'user_has_cap' );
		remove_all_filters( 'map_meta_cap' );
		$off                  = array(
			'cortext' => array_filter( array_merge( self::OWN_CAPS, self::OTHERS_CAPS, array( 'manage_cortext' ) ), static fn( $cap ) => user_can( $subscriber->ID, $cap ) ),
			'blog'    => $this->blog_caps( $subscriber->ID ),
			'editor'  => user_can( $editor->ID, 'edit_others_posts' ),
		);
		$GLOBALS['wp_filter'] = $filters; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited

		$this->assertSame( array(), $off['cortext'] );
		$this->assertSame( $before, $off['blog'] );
		$this->assertTrue( $off['editor'] );
	}

	public function test_no_access_closes_their_own_documents_too(): void {
		$user      = $this->create_user( 'author' );
		$private   = $this->create_document( $user->ID, 'private' );
		$draft     = $this->create_document( $user->ID, 'draft' );
		$published = $this->create_document( $user->ID, 'publish' );
		$this->assertTrue( user_can( $user->ID, 'read_post', $private ) );

		Roles::choose( $user, Roles::NONE );

		foreach ( array( $private, $draft, $published ) as $document ) {
			foreach ( array( 'edit_post', 'delete_post', 'publish_post' ) as $cap ) {
				$this->assertFalse( user_can( $user->ID, $cap, $document ), $cap . ' ' . get_post_status( $document ) );
			}
		}
		$this->assertFalse( user_can( $user->ID, 'read_post', $private ) );
		$this->assertFalse( user_can( $user->ID, 'read_post', $draft ) );
		// Anyone on the web reads this one.
		$this->assertTrue( user_can( $user->ID, 'read_post', $published ) );
	}

	public function test_no_access_leaves_their_posts_alone(): void {
		$user = $this->create_user( 'author' );
		$post = (int) wp_insert_post(
			array(
				'post_status' => 'private',
				'post_title'  => 'Post',
				'post_author' => $user->ID,
			)
		);
		Roles::choose( $user, Roles::NONE );

		$this->assertTrue( user_can( $user->ID, 'read_post', $post ) );
		$this->assertTrue( user_can( $user->ID, 'edit_post', $post ) );
	}

	public function test_an_author_reaches_only_their_own_documents(): void {
		$owner = $this->create_user( 'administrator' );
		$user  = $this->create_user( 'editor' );
		Roles::choose( $user, Roles::AUTHOR );
		$others = $this->create_document( $owner->ID, 'private' );
		$own    = $this->create_document( $user->ID, 'private' );

		$this->assertFalse( user_can( $user->ID, 'read_post', $others ) );
		$this->assertFalse( user_can( $user->ID, 'edit_post', $others ) );
		$this->assertTrue( user_can( $user->ID, 'edit_post', $own ) );
	}

	public function test_a_role_can_be_given_by_whoever_can_do_all_it_does(): void {
		$site_admin    = $this->create_user( 'administrator' );
		$cortext_admin = $this->create_user( 'subscriber' );
		Roles::choose( $cortext_admin, Roles::ADMIN );
		$manager = $this->create_user( 'author' );
		$manager->add_cap( 'manage_cortext' );
		$editor = $this->create_user( 'editor' );

		foreach ( array( Roles::ADMIN, Roles::EDITOR, Roles::AUTHOR, Roles::NONE ) as $role ) {
			$this->assertTrue( Roles::can_give( $site_admin, $role ), $role );
			$this->assertTrue( Roles::can_give( get_userdata( $cortext_admin->ID ), $role ), $role );
			$this->assertFalse( Roles::can_give( $editor, $role ), $role );
			$this->assertSame(
				in_array( $role, array( Roles::AUTHOR, Roles::NONE ), true ),
				Roles::can_give( get_userdata( $manager->ID ), $role ),
				$role
			);
		}
	}

	public function test_user_query_adds_people_chosen_and_leaves_out_people_refused(): void {
		$args = Capabilities::user_query_args( 'use_cortext' );

		$this->assertContains( 'cortext_role_author', $args['role__in'] );
		$this->assertContains( 'cortext_role_admin', $args['role__in'] );
		$this->assertNotContains( 'cortext_role_none', $args['role__in'] );
		$this->assertStringContainsString( 'cortext_role_none', (string) wp_json_encode( $args['meta_query'] ) );
		$this->assertStringContainsString( 'administrator', (string) wp_json_encode( $args['meta_query'] ) );
	}

	public function test_the_profile_screen_does_not_list_the_chosen_role(): void {
		$user = $this->create_user( 'subscriber' );
		Roles::choose( $user, Roles::AUTHOR );
		$this->assertFalse( apply_filters( 'additional_capabilities_display', true, $user ) );

		// Other capabilities given to the person still show.
		$user->add_cap( 'edit_theme_options' );
		$this->assertTrue( apply_filters( 'additional_capabilities_display', true, $user ) );
	}

	public function test_with_only_added_people_the_blog_role_gives_nothing(): void {
		Roles::set_only_added( true );
		$all = array_merge( self::OWN_CAPS, self::OTHERS_CAPS, array( 'manage_cortext' ) );
		foreach ( array( 'editor', 'author', 'contributor', 'subscriber' ) as $blog_role ) {
			$user   = $this->create_user( $blog_role );
			$before = $this->blog_caps( $user->ID );
			$this->assertSame( array(), array_filter( $all, static fn( $cap ) => user_can( $user->ID, $cap ) ), $blog_role );
			$this->assertSame( Roles::NONE, Roles::of( $user ) );
			$this->assertFalse( user_can( $user->ID, 'read_post', $this->create_document( $user->ID, 'private' ) ) );

			Roles::choose( $user, Roles::AUTHOR );
			$this->assertSame( self::OWN_CAPS, array_values( array_filter( $all, static fn( $cap ) => user_can( $user->ID, $cap ) ) ), $blog_role );
			Roles::reset( $user );
			$this->assertFalse( user_can( $user->ID, 'use_cortext' ) );
			$this->assertSame( $before, $this->blog_caps( $user->ID ) );
		}
		$this->assertTrue( user_can( $this->create_user( 'administrator' )->ID, 'manage_cortext' ) );
	}

	public function test_with_only_added_people_a_capability_set_by_a_role_editor_does_not_count(): void {
		$user = $this->create_user( 'author' );
		$user->add_cap( 'use_cortext' );
		$this->assertTrue( user_can( $user->ID, 'use_cortext' ) );
		Roles::set_only_added( true );
		$this->assertFalse( user_can( $user->ID, 'use_cortext' ) );
	}

	public function test_opening_again_brings_back_the_blog_role_but_not_people_taken_out(): void {
		$author  = $this->create_user( 'author' );
		$refused = $this->create_user( 'editor' );
		Roles::choose( $refused, Roles::NONE );
		$this->assertFalse( Roles::only_added() );
		Roles::set_only_added( true );
		$this->assertTrue( Roles::only_added() );
		$this->assertSame( Roles::AUTHOR, Roles::if_open( static fn() => Roles::of( $author ) ) );
		$this->assertSame( Roles::NONE, Roles::of( $author ) );
		Roles::set_only_added( false );
		$this->assertSame( Roles::AUTHOR, Roles::of( $author ) );
		$this->assertSame( Roles::NONE, Roles::of( $refused ) );
	}

	public function test_user_query_with_only_added_people_has_no_blog_roles(): void {
		Roles::set_only_added( true );
		$this->assertSame(
			array( 'administrator', 'cortext_role_author', 'cortext_role_editor', 'cortext_role_admin', 'manage_options' ),
			Capabilities::user_query_args( 'use_cortext' )['role__in']
		);
	}

	/**
	 * @param int $user_id User.
	 * @return array<string,bool>
	 */
	private function blog_caps( int $user_id ): array {
		$caps = array();
		foreach ( self::BLOG_CAPS as $cap ) {
			$caps[ $cap ] = user_can( $user_id, $cap );
		}
		return $caps;
	}

	private function create_document( int $author, string $status ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Plan',
				'post_author' => $author,
			)
		);
	}

	private function create_user( string $role ): WP_User {
		return get_userdata(
			wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_', false ),
					'user_pass'  => 'password',
					'role'       => $role,
				)
			)
		);
	}
}
