<?php
/**
 * Tests for Cortext\Rest\WorkspacePeopleController and Cortext\Invitations.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Invitations;
use Cortext\PostType\Document;
use Cortext\Rest\WorkspacePeopleController;
use Cortext\Roles;
use WorDBless\BaseTestCase;
use WorDBless\Users;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;
use WP_User;
use WP_User_Query;

final class Test_Rest_Workspace_People_Controller extends BaseTestCase {

	private const ROUTE = '/cortext/v1/workspace/people';

	/**
	 * @var array<int,array<string,mixed>>
	 */
	private array $emails = array();

	private bool $mail_works = true;

	public function set_up(): void {
		parent::set_up();
		Users::init()->clear_all_users();
		( new Document() )->register_post_type();
		add_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10, 2 );
		add_filter( 'pre_wp_mail', array( $this, 'catch_email' ), 10, 2 );
		$this->emails     = array();
		$this->mail_works = true;
		delete_option( 'cortext_invitations' );
		Roles::set_only_added( false );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new WorkspacePeopleController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		remove_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10 );
		remove_filter( 'pre_wp_mail', array( $this, 'catch_email' ), 10 );
		foreach ( array( 'edit_posts', 'create_users' ) as $cap ) {
			get_role( 'subscriber' )->remove_cap( $cap );
			get_role( 'author' )->remove_cap( $cap );
		}
		get_role( 'author' )->add_cap( 'edit_posts' );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_only_people_in_cortext_can_ask_for_the_list(): void {
		$this->assertSame( 401, $this->people()->get_status() );

		foreach ( array( 'subscriber', 'contributor' ) as $blog_role ) {
			$this->sign_in( $this->create_user( $blog_role, 'Outside' ) );
			$this->assertSame( 403, $this->people()->get_status(), $blog_role );
		}

		$refused = $this->create_user( 'editor', 'Refused' );
		Roles::choose( $refused, Roles::NONE );
		$this->sign_in( $refused );
		$this->assertSame( 403, $this->people()->get_status() );
	}

	public function test_an_admin_sees_who_can_get_in_and_where_the_role_comes_from(): void {
		$admin  = $this->create_user( 'administrator', 'Marta' );
		$author = $this->create_user( 'author', 'Pablo' );
		$chosen = $this->create_user( 'subscriber', 'Luis' );
		$gone   = $this->create_user( 'editor', 'Ana' );
		$this->create_user( 'subscriber', 'Zoe' );
		Roles::choose( $chosen, Roles::AUTHOR );
		Roles::choose( $gone, Roles::NONE );
		$this->sign_in( $admin );

		$data = $this->people()->get_data();

		$this->assertSame( array( 'Luis', 'Marta', 'Pablo' ), $this->names( $data ) );
		$this->assertSame( 3, $data['total'] );
		$this->assertSame( 5, $data['siteTotal'] );
		$this->assertSame(
			array(
				'person'    => array(
					'id'    => $chosen->ID,
					'name'  => 'Luis',
					'email' => $chosen->user_email,
				),
				'isYou'     => false,
				'role'      => 'author',
				'source'    => 'chosen',
				'blogRole'  => 'Subscriber',
				'fromBlog'  => 'none',
				'canChange' => true,
			),
			$data['people'][0]
		);
		$this->assertSame( 'site', $data['people'][1]['source'] );
		$this->assertTrue( $data['people'][1]['isYou'] );
		$this->assertFalse( $data['people'][1]['canChange'] );
		$this->assertSame( 'blog', $data['people'][2]['source'] );
		$this->assertSame( $author->ID, $data['people'][2]['person']['id'] );
	}

	public function test_an_administrator_with_a_stored_refusal_stays_on_the_list(): void {
		$admin = $this->create_user( 'administrator', 'Marta' );
		$other = $this->create_user( 'administrator', 'Nora' );
		Roles::choose( $other, Roles::NONE );
		$this->sign_in( $admin );

		$data = $this->people()->get_data();
		$this->assertSame( array( 'Marta', 'Nora' ), $this->names( $data ) );
		$this->assertSame( 'admin', $data['people'][1]['role'] );
		$this->assertSame( 'site', $data['people'][1]['source'] );
	}

	public function test_people_who_do_not_manage_cortext_get_names_and_roles_only(): void {
		$this->create_user( 'administrator', 'Marta' );
		$chosen_author = $this->create_user( 'subscriber', 'Luis' );
		Roles::choose( $chosen_author, Roles::AUTHOR );

		foreach ( array( $this->create_user( 'editor', 'Rosa' ), $this->create_user( 'author', 'Pablo' ), $chosen_author ) as $viewer ) {
			$this->sign_in( $viewer );
			$response = $this->people();
			$this->assertSame( 200, $response->get_status() );
			$data = $response->get_data();
			foreach ( $data['people'] as $item ) {
				$this->assertSame( array( 'person', 'isYou', 'role' ), array_keys( $item ) );
				$this->assertSame( array( 'id', 'name' ), array_keys( $item['person'] ) );
			}
			$this->assertNull( $data['siteTotal'] );
			$this->assertSame(
				array(
					'give'        => array(),
					'seeAccounts' => false,
					'invite'      => false,
				),
				$data['can']
			);
			$this->assertStringNotContainsString( '@', (string) wp_json_encode( $data ) );
		}
	}

	public function test_searching_by_email_needs_permission_to_see_emails(): void {
		$admin = $this->create_user( 'administrator', 'Marta' );
		$rosa  = $this->create_user( 'editor', 'Rosa', 'secret-address@example.com' );

		$this->sign_in( $admin );
		$this->assertSame( array( 'Rosa' ), $this->names( $this->people( array( 'search' => 'secret-address' ) )->get_data() ) );

		$cortext_admin = $this->create_user( 'subscriber', 'Carla' );
		Roles::choose( $cortext_admin, Roles::ADMIN );
		foreach ( array( $rosa, $cortext_admin ) as $viewer ) {
			$this->sign_in( $viewer );
			$data = $this->people( array( 'search' => 'secret-address' ) )->get_data();
			$this->assertSame( array(), $data['people'] );
			$this->assertSame( 0, $data['total'] );
		}
	}

	public function test_only_people_who_can_list_users_see_the_accounts_outside_cortext(): void {
		$admin         = $this->create_user( 'administrator', 'Marta' );
		$cortext_admin = $this->create_user( 'subscriber', 'Carla' );
		$editor        = $this->create_user( 'editor', 'Rosa' );
		$outside       = $this->create_user( 'subscriber', 'Zoe' );
		Roles::choose( $cortext_admin, Roles::ADMIN );

		$this->sign_in( $admin );
		$this->assertContains( 'Zoe', $this->names( $this->people( array( 'access' => 'everyone' ) )->get_data() ) );

		foreach ( array( $cortext_admin, $editor ) as $viewer ) {
			$this->sign_in( $viewer );
			$this->assertSame( 403, $this->people( array( 'access' => 'everyone' ) )->get_status() );
		}

		// Nor by guessing ids: the answer is the one for an id nobody has.
		$this->sign_in( $cortext_admin );
		$hidden  = $this->give( $outside->ID, 'author' );
		$missing = $this->give( 999999, 'author' );
		$this->assertSame( 404, $hidden->get_status() );
		$this->assertSame( $missing->get_data(), $hidden->get_data() );
		$this->assertStringNotContainsString( '@', (string) wp_json_encode( $this->people()->get_data() ) );
	}

	public function test_giving_and_taking_access_leaves_the_blog_role_alone(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$ana  = $this->create_user( 'editor', 'Ana' );
		$luis = $this->create_user( 'subscriber', 'Luis' );

		$response = $this->give( $ana->ID, 'none' );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'none', $response->get_data()['role'] );
		$this->assertFalse( user_can( $ana->ID, 'use_cortext' ) );
		$this->assertSame( array( 'editor' ), get_userdata( $ana->ID )->roles );
		$this->assertTrue( user_can( $ana->ID, 'edit_others_posts' ) );
		$this->assertNotContains( 'Ana', $this->names( $this->people()->get_data() ) );

		$this->assertSame( 200, $this->give( $luis->ID, 'author' )->get_status() );
		$this->assertTrue( user_can( $luis->ID, 'publish_cortext_documents' ) );
		$this->assertSame( array( 'subscriber' ), get_userdata( $luis->ID )->roles );
		foreach ( array( 'edit_posts', 'publish_posts', 'upload_files', 'list_users' ) as $cap ) {
			$this->assertFalse( user_can( $luis->ID, $cap ), $cap );
		}

		$response = $this->give( $ana->ID, 'blog' );
		$this->assertSame( 'editor', $response->get_data()['role'] );
		$this->assertSame( 'blog', $response->get_data()['source'] );
	}

	public function test_nobody_changes_their_own_role(): void {
		$cortext_admin = $this->create_user( 'subscriber', 'Carla' );
		Roles::choose( $cortext_admin, Roles::ADMIN );
		$others = array(
			$this->create_user( 'administrator', 'Marta' ),
			$this->create_user( 'editor', 'Rosa' ),
			$this->create_user( 'author', 'Pablo' ),
			$cortext_admin,
		);
		foreach ( $others as $user ) {
			$before = Roles::of( $user );
			$this->sign_in( $user );
			foreach ( array( 'admin', 'editor', 'author', 'none', 'blog' ) as $role ) {
				$this->assertSame( 403, $this->give( $user->ID, $role )->get_status(), "$user->display_name: $role" );
			}
			$this->assertSame( $before, Roles::of( get_userdata( $user->ID ) ) );
		}
	}

	public function test_nobody_blocks_or_lowers_an_administrator_of_the_site(): void {
		$target        = $this->create_user( 'administrator', 'Marta' );
		$cortext_admin = $this->create_user( 'subscriber', 'Carla' );
		Roles::choose( $cortext_admin, Roles::ADMIN );

		foreach ( array( $this->create_user( 'administrator', 'Nora' ), $cortext_admin ) as $viewer ) {
			$this->sign_in( $viewer );
			foreach ( array( 'none', 'author', 'editor', 'blog' ) as $role ) {
				$this->assertSame( 403, $this->give( $target->ID, $role )->get_status(), $role );
			}
		}
		$this->assertNull( Roles::chosen( get_userdata( $target->ID ) ) );
	}

	public function test_only_admins_of_cortext_give_roles(): void {
		$target = $this->create_user( 'author', 'Pablo' );
		foreach ( array( 'editor', 'author', 'contributor', 'subscriber' ) as $blog_role ) {
			$this->sign_in( $this->create_user( $blog_role, 'Viewer' ) );
			foreach ( array( 'admin', 'editor', 'none', 'blog' ) as $role ) {
				$this->assertSame( 403, $this->give( $target->ID, $role )->get_status(), "$blog_role: $role" );
			}
			$this->assertSame( 403, $this->invite( 'new@example.com', 'author' )->get_status(), $blog_role );
		}
		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->give( $target->ID, 'admin' )->get_status() );
		$this->assertSame( 401, $this->invite( 'new@example.com', 'author' )->get_status() );
		$this->assertNull( Roles::chosen( get_userdata( $target->ID ) ) );
	}

	public function test_a_manager_cannot_give_or_take_roles_that_do_more_than_theirs(): void {
		$manager = $this->create_user( 'author', 'Mo' );
		$manager->add_cap( 'manage_cortext' );
		$editor = $this->create_user( 'editor', 'Rosa' );
		$author = $this->create_user( 'author', 'Pablo' );
		$this->sign_in( $manager );

		$this->assertSame( 403, $this->give( $author->ID, 'editor' )->get_status() );
		$this->assertSame( 403, $this->give( $author->ID, 'admin' )->get_status() );
		$this->assertSame( 403, $this->give( $editor->ID, 'none' )->get_status() );
		$this->assertSame( 200, $this->give( $author->ID, 'none' )->get_status() );

		// Going back to the blog role can't raise someone past that either.
		$lowered = $this->create_user( 'editor', 'Lena' );
		Roles::choose( $lowered, Roles::AUTHOR );
		$this->assertSame( 403, $this->give( $lowered->ID, 'blog' )->get_status() );
		$this->assertSame( Roles::AUTHOR, Roles::of( get_userdata( $lowered->ID ) ) );
	}

	public function test_unknown_roles_are_refused(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$target = $this->create_user( 'author', 'Pablo' );
		foreach ( array( 'administrator', 'owner', '' ) as $role ) {
			$this->assertSame( 400, $this->give( $target->ID, $role )->get_status(), $role );
		}
		$this->assertSame( 400, $this->invite( 'new@example.com', 'none' )->get_status() );
		$this->assertSame( 400, $this->invite( 'not an email', 'author' )->get_status() );
	}

	public function test_an_invitation_creates_an_account_that_only_uses_cortext(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );

		$response = $this->invite( 'Luis.Gomez+work@example.com', 'editor' );

		$this->assertSame( 201, $response->get_status() );
		$data = $response->get_data();
		$this->assertTrue( $data['emailSent'] );
		$this->assertSame( 'editor', $data['role'] );
		$user = get_userdata( $data['person']['id'] );
		$this->assertSame( array( 'subscriber' ), $user->roles );
		$this->assertSame( 'luisgomez', $user->user_login );
		$this->assertStringNotContainsString( '@', $user->display_name );
		$this->assertTrue( user_can( $user->ID, 'edit_others_cortext_documents' ) );
		foreach ( array( 'edit_posts', 'upload_files', 'list_users', 'manage_options', 'manage_cortext' ) as $cap ) {
			$this->assertFalse( user_can( $user->ID, $cap ), $cap );
		}

		$this->assertCount( 1, $this->emails );
		$this->assertSame( 'Luis.Gomez+work@example.com', $this->emails[0]['to'] );
		$this->assertStringContainsString( 'action=rp', $this->emails[0]['message'] );
	}

	public function test_inviting_needs_wordpress_permission_to_create_users(): void {
		$cortext_admin = $this->create_user( 'subscriber', 'Carla' );
		Roles::choose( $cortext_admin, Roles::ADMIN );
		$this->sign_in( $cortext_admin );

		$this->assertFalse( $this->people()->get_data()['can']['invite'] );
		$this->assertSame( 403, $this->invite( 'new@example.com', 'author' )->get_status() );
		$this->assertSame( array(), $this->emails );
		$this->assertFalse( email_exists( 'new@example.com' ) );
	}

	public function test_no_invitations_when_new_accounts_could_write_on_the_blog(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		get_role( 'subscriber' )->add_cap( 'edit_posts' );

		$this->assertFalse( $this->people()->get_data()['can']['invite'] );
		$this->assertSame( 403, $this->invite( 'new@example.com', 'author' )->get_status() );
	}

	public function test_an_email_with_an_account_is_only_told_to_people_who_list_users(): void {
		$admin = $this->create_user( 'administrator', 'Marta' );
		$taken = $this->create_user( 'subscriber', 'Zoe', 'zoe@example.com' );
		$this->sign_in( $admin );
		$response = $this->invite( 'zoe@example.com', 'editor' );
		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_person_exists', $response->get_data()['code'] );

		$inviter = $this->create_user( 'subscriber', 'Carla' );
		Roles::choose( $inviter, Roles::ADMIN );
		$inviter->add_cap( 'create_users' );
		$this->sign_in( $inviter );
		$response = $this->invite( 'zoe@example.com', 'editor' );
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_cannot_invite', $response->get_data()['code'] );
		$this->assertStringNotContainsString( 'account', $response->get_data()['message'] );

		// An invitation never changes someone who was already here.
		$this->assertNull( Roles::chosen( get_userdata( $taken->ID ) ) );
		$this->assertSame( array(), $this->emails );
	}

	public function test_invitations_stop_at_the_daily_limit_and_come_back(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		update_option( 'cortext_invitations', array_fill( 0, Invitations::MAX_PER_DAY - 1, time() ) );

		$this->assertSame( 201, $this->invite( 'last@example.com', 'author' )->get_status() );
		$response = $this->invite( 'onemore@example.com', 'author' );
		$this->assertSame( 429, $response->get_status() );
		$this->assertCount( 1, $this->emails );
		$this->assertFalse( email_exists( 'onemore@example.com' ) );

		update_option( 'cortext_invitations', array_fill( 0, Invitations::MAX_PER_DAY, time() - DAY_IN_SECONDS - 1 ) );
		$this->assertSame( 201, $this->invite( 'onemore@example.com', 'author' )->get_status() );
	}

	public function test_failed_attempts_count_towards_the_limit(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta', 'marta@example.com' ) );
		$this->invite( 'marta@example.com', 'author' );
		$this->assertCount( 1, get_option( 'cortext_invitations' ) );
	}

	public function test_only_one_invitation_goes_out_at_a_time(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		update_option( 'cortext_invitations_lock', time() );
		$this->assertSame( 429, $this->invite( 'new@example.com', 'author' )->get_status() );

		delete_option( 'cortext_invitations_lock' );
		$this->assertSame( 201, $this->invite( 'new@example.com', 'author' )->get_status() );
		$this->assertFalse( get_option( 'cortext_invitations_lock' ) );
	}

	public function test_says_when_the_email_could_not_be_sent(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$this->mail_works = false;

		$response = $this->invite( 'new@example.com', 'author' );
		$this->assertSame( 201, $response->get_status() );
		$this->assertFalse( $response->get_data()['emailSent'] );
	}

	public function test_people_with_similar_emails_get_their_own_username(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$logins = array();
		foreach ( array( 'luis@example.com', 'luis@example.net', 'al@example.com', '2024@example.com' ) as $email ) {
			$logins[] = get_userdata( $this->invite( $email, 'author' )->get_data()['person']['id'] )->user_login;
		}
		$this->assertSame( array( 'luis', 'luis2', 'useral', 'user2024' ), $logins );
	}

	public function test_only_people_who_manage_everyones_role_change_who_can_open(): void {
		$editor  = $this->create_user( 'editor', 'Rosa' );
		$author  = $this->create_user( 'author', 'Pablo' );
		$refused = $this->create_user( 'editor', 'Ana' );
		Roles::choose( $refused, Roles::NONE );
		$cortext_admin = $this->create_user( 'subscriber', 'Carla' );
		Roles::choose( $cortext_admin, Roles::ADMIN );
		$manager = $this->create_user( 'author', 'Ivan' );
		$manager->add_cap( 'manage_cortext' );
		$manager->add_cap( 'list_users' );

		foreach ( array( $editor, $author, $refused, $cortext_admin, $manager ) as $user ) {
			$this->sign_in( $user );
			$this->assertSame( 403, $this->access( 'GET' )->get_status(), $user->display_name );
			$this->assertSame( 403, $this->only_added( true, false )->get_status(), $user->display_name );
		}
		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->only_added( true, false )->get_status() );
		$this->assertFalse( Roles::only_added() );

		$this->sign_in( $cortext_admin );
		$this->assertNull( $this->people()->get_data()['onlyAdded'] );

		$cortext_admin->add_cap( 'list_users' );
		$this->sign_in( get_userdata( $cortext_admin->ID ) );
		$this->assertFalse( $this->people()->get_data()['onlyAdded'] );
		$this->assertSame( 200, $this->only_added( true, false )->get_status() );
		$this->assertTrue( Roles::only_added() );
	}

	public function test_says_who_would_be_left_out_and_never_does_it_silently(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$this->create_user( 'editor', 'Rosa' );
		$this->create_user( 'author', 'Pablo' );
		$this->create_user( 'contributor', 'Carla' );
		Roles::choose( $this->create_user( 'subscriber', 'Luis' ), Roles::AUTHOR );
		Roles::choose( $this->create_user( 'editor', 'Ana' ), Roles::NONE );

		$data = $this->access( 'GET' )->get_data();
		$this->assertFalse( $data['onlyAdded'] );
		$this->assertSame( 2, $data['total'] );
		$this->assertSame( array( 'Pablo', 'Rosa' ), $this->names( $data ) );
		$this->assertSame( array( 'author', 'editor' ), array_column( $data['people'], 'role' ) );

		$response = $this->only_added( true );
		$this->assertSame( 409, $response->get_status() );
		$this->assertFalse( Roles::only_added() );
	}

	public function test_keeps_everyone_with_the_role_they_have(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$rosa  = $this->create_user( 'editor', 'Rosa' );
		$pablo = $this->create_user( 'author', 'Pablo' );
		$carla = $this->create_user( 'contributor', 'Carla' );
		$ana   = $this->create_user( 'editor', 'Ana' );
		Roles::choose( $ana, Roles::NONE );

		$this->assertSame( 200, $this->only_added( true, true )->get_status() );
		$this->assertSame( Roles::EDITOR, Roles::chosen( get_userdata( $rosa->ID ) ) );
		$this->assertSame( Roles::AUTHOR, Roles::chosen( get_userdata( $pablo->ID ) ) );
		$this->assertNull( Roles::chosen( get_userdata( $carla->ID ) ) );
		$this->assertSame( Roles::NONE, Roles::chosen( get_userdata( $ana->ID ) ) );
		$this->assertSame( array( 'Marta', 'Pablo', 'Rosa' ), $this->names( $this->people()->get_data() ) );

		// Someone who joins the blog later.
		$late = $this->create_user( 'editor', 'Late' );
		$this->assertFalse( user_can( $late->ID, 'use_cortext' ) );
	}

	public function test_leaves_them_out_and_opening_again_lets_them_in(): void {
		$this->sign_in( $this->create_user( 'administrator', 'Marta' ) );
		$rosa = $this->create_user( 'editor', 'Rosa' );
		$ana  = $this->create_user( 'editor', 'Ana' );
		Roles::choose( $ana, Roles::NONE );

		$this->assertSame( 200, $this->only_added( true, false )->get_status() );
		$this->assertNull( Roles::chosen( get_userdata( $rosa->ID ) ) );
		$this->assertSame( array( 'Marta' ), $this->names( $this->people()->get_data() ) );
		$item = $this->people( array( 'access' => 'everyone', 'search' => 'Rosa' ) )->get_data()['people'][0];
		$this->assertSame( array( 'none', 'none' ), array( $item['role'], $item['fromBlog'] ) );

		$data = $this->access( 'GET' )->get_data();
		$this->assertTrue( $data['onlyAdded'] );
		$this->assertSame( array( 'Rosa' ), $this->names( $data ) );
		$this->assertSame( 'editor', $data['people'][0]['role'] );

		$this->assertSame( 200, $this->only_added( false )->get_status() );
		$this->assertSame( array( 'Marta', 'Rosa' ), $this->names( $this->people()->get_data() ) );
	}

	public function test_whoever_closes_it_stays_in(): void {
		$user = $this->create_user( 'editor', 'Nora' );
		$user->add_cap( 'manage_cortext' );
		$user->add_cap( 'list_users' );
		$this->sign_in( get_userdata( $user->ID ) );
		$this->assertSame( 0, $this->access( 'GET' )->get_data()['total'], 'They are not asked about themselves.' );
		$this->assertSame( 200, $this->only_added( true, false )->get_status() );
		$this->assertSame( Roles::ADMIN, Roles::chosen( get_userdata( $user->ID ) ) );
	}

	/**
	 * WorDBless can't run user queries, so answer them from its users. The
	 * conditions on the stored capabilities are applied to the same text
	 * WordPress stores.
	 *
	 * @param array|null    $results Results so far.
	 * @param WP_User_Query $query   The query.
	 * @return int[] User ids, the shape the query reads for `fields => all`.
	 */
	public function answer_user_query( $results, WP_User_Query $query ): array {
		$vars    = $query->query_vars;
		$needle  = strtolower( trim( (string) ( $vars['search'] ?? '' ), '*' ) );
		$columns = $vars['search_columns'] ?? array();
		$users   = array();
		foreach ( array_keys( Users::init()->users ) as $id ) {
			$user = get_userdata( (int) $id );
			if ( in_array( $user->ID, array_map( 'intval', (array) ( $vars['exclude'] ?? array() ) ), true ) ) {
				continue;
			}
			if ( ! empty( $vars['role__in'] ) && ! array_intersect( array_keys( $user->caps ), $vars['role__in'] ) ) {
				continue;
			}
			if ( ! empty( $vars['meta_query'] ) && ! $this->meets( $vars['meta_query'], serialize( $user->caps ) ) ) { // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize
				continue;
			}
			if ( '' !== $needle && ! str_contains( strtolower( implode( ' ', array_map( static fn( $column ) => (string) $user->$column, $columns ) ) ), $needle ) ) {
				continue;
			}
			$users[] = $user;
		}
		usort( $users, static fn( WP_User $a, WP_User $b ) => strcmp( $a->display_name, $b->display_name ) );

		$query->total_users = count( $users );
		return array_map(
			static fn( WP_User $user ): int => $user->ID,
			array_slice( $users, ( max( 1, (int) $vars['paged'] ) - 1 ) * (int) $vars['number'], (int) $vars['number'] > 0 ? (int) $vars['number'] : null )
		);
	}

	/**
	 * @param array<int|string,mixed> $clause A meta query, or one of its conditions.
	 * @param string                  $stored The capabilities as stored.
	 */
	private function meets( array $clause, string $stored ): bool {
		if ( isset( $clause['compare'] ) ) {
			return str_contains( $stored, $clause['value'] ) === ( 'LIKE' === $clause['compare'] );
		}
		$results = array();
		foreach ( $clause as $key => $inner ) {
			if ( 'relation' !== $key ) {
				$results[] = $this->meets( $inner, $stored );
			}
		}
		return 'OR' === $clause['relation'] ? in_array( true, $results, true ) : ! in_array( false, $results, true );
	}

	/**
	 * @param bool|null           $sent Result so far.
	 * @param array<string,mixed> $mail The email.
	 */
	public function catch_email( $sent, array $mail ): bool {
		if ( ! $this->mail_works ) {
			do_action( 'wp_mail_failed', new \WP_Error( 'wp_mail_failed', 'No mail server.' ) );
			return false;
		}
		$this->emails[] = $mail;
		return true;
	}

	private function sign_in( WP_User $user ): void {
		wp_set_current_user( 0 );
		wp_set_current_user( $user->ID );
	}

	private function people( array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', self::ROUTE );
		$request->set_query_params( $params );
		return rest_do_request( $request );
	}

	private function give( int $user_id, string $role ): WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', self::ROUTE . '/' . $user_id );
		$request->set_body_params( array( 'role' => $role ) );
		return rest_do_request( $request );
	}

	private function access( string $method, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( $method, '/cortext/v1/workspace/access' );
		$request->set_body_params( $params );
		return rest_do_request( $request );
	}

	private function only_added( bool $only_added, ?bool $keep = null ): WP_REST_Response {
		return $this->access( 'PUT', array( 'onlyAdded' => $only_added ) + ( null === $keep ? array() : array( 'keep' => $keep ) ) );
	}

	private function invite( string $email, string $role ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', self::ROUTE . '/invitations' );
		$request->set_body_params(
			array(
				'email' => $email,
				'role'  => $role,
			)
		);
		return rest_do_request( $request );
	}

	/**
	 * @param array<string,mixed> $data Response data.
	 * @return string[]
	 */
	private function names( array $data ): array {
		return array_map( static fn( array $item ): string => $item['person']['name'], $data['people'] );
	}

	private function create_user( string $role, string $name, string $email = '' ): WP_User {
		$login = uniqid( 'cortext_', false );
		return get_userdata(
			wp_insert_user(
				array(
					'user_login'   => $login,
					'user_pass'    => 'password',
					'user_email'   => '' !== $email ? $email : "$login@example.com",
					'role'         => $role,
					'display_name' => $name,
				)
			)
		);
	}
}
