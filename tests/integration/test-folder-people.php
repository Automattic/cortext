<?php
/**
 * Integration tests for people in the folder's files: they go by login, and
 * nobody ever takes someone else's place.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Frontend\MentionRenderer;
use Cortext\Markdown\DocumentMarkdown;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Runtime\Features;
use Cortext\Templates;

final class Test_Folder_People extends Folder_Move_Test_Case {

	private int $tasks = 0;

	private int $who = 0;

	private int $row = 0;

	/**
	 * A row with people, in a folder.
	 *
	 * @param int[]               $people User IDs.
	 * @param array<string,mixed> $more   Settings of the property.
	 */
	private function with_people( array $people, array $more = array() ): void {
		$this->tasks = $this->collection( 'Tasks' );
		$this->who   = $this->field( $this->tasks, 'Who', 'person', $more );
		$this->row   = $this->row( $this->tasks, 'Paint' );
		$this->save( $this->row, array( 'field-' . $this->who => $people ) );
		$this->start();
	}

	/**
	 * Who a row has.
	 *
	 * @param int $row Row, or 0 for the one of the test.
	 * @return int[]
	 */
	private function people( int $row = 0 ): array {
		return array_map( 'intval', get_post_meta( $row > 0 ? $row : $this->row, 'field-' . $this->who, false ) );
	}

	private function file_of_row(): string {
		return $this->read( 'Tasks/Paint.md' );
	}

	/**
	 * Changes the lines of the property in the row's file.
	 *
	 * @param string $lines Lines.
	 */
	private function type( string $lines ): void {
		$this->put( 'Tasks/Paint.md', (string) preg_replace( '/^Who:.*\n(?:  - .*\n)*/m', $lines . "\n", $this->file_of_row() ) );
		$this->sync();
	}

	private function assert_no_conflicts(): void {
		foreach ( $this->documents() as $id ) {
			$this->assertSame( '', (string) get_post_meta( $id, FolderSync::CONFLICT, true ), get_the_title( $id ) );
		}
	}

	private static function mention( string|int $who, string $name = 'Ana' ): string {
		return 'Ask <span class="cortext-person-mention" data-crtxt-user="' . $who . '">' . $name . '</span> about it.';
	}

	public function test_a_property_has_everyone_by_login(): void {
		$ana  = $this->user( 'ana', 'Ana Ruiz' );
		$luis = $this->user( 'luis', 'Luis Gil' );
		$this->with_people( array( $luis, $ana ) );
		$this->assertStringContainsString( "Who: [\"luis\",\"ana\"]\n", $this->file_of_row() );

		$this->type( 'Who: ["ana", "luis"]' );
		$this->assertSame( array( $ana, $luis ), $this->people() );
		$this->type( 'Who: ana' );
		$this->assertSame( array( $ana ), $this->people() );
		$this->assertStringContainsString( "Who: ana\n", $this->file_of_row() );
		$this->assert_no_conflicts();
	}

	public function test_a_property_for_one_person_takes_one(): void {
		$ana  = $this->user( 'ana' );
		$luis = $this->user( 'luis' );
		$this->with_people( array( $ana ), array( 'person_single' => true ) );
		$this->assertStringContainsString( "Who: ana\n", $this->file_of_row() );

		$this->type( 'Who: luis' );
		$this->assertSame( array( $luis ), $this->people() );
		// One too many stays in the file, and takes nothing else down with it.
		$this->type( 'Who: ["ana", "luis"]' );
		$this->append( 'Tasks/Paint.md', 'More text.' );
		$this->sync();
		$this->assertSame( array( $luis ), $this->people() );
		$this->assertStringContainsString( "Who: [\"ana\", \"luis\"]\n", $this->file_of_row() );
		$this->assertStringContainsString( 'More text.', get_post( $this->row )->post_content );
		$this->assert_no_conflicts();
	}

	/** Nobody takes the place of a login that isn't here, and it isn't lost. */
	public function test_a_login_that_is_not_here_stays_as_typed(): void {
		$ana  = $this->user( 'ana', 'bob' );
		$luis = $this->user( 'luis', 'Bob' );
		$this->user( 'jose', 'Jose' );
		$this->with_people( array( $ana ) );
		$this->type( 'Who: ["bob", "ana", "José", "bob@example.org"]' );
		$this->assertSame( array( $ana ), $this->people() );
		$this->assertStringContainsString( "Who: [\"bob\", \"ana\", \"José\", \"bob@example.org\"]\n", $this->file_of_row() );

		// Edited in Cortext: the property itself, and then something else.
		$this->save( $this->row, array( 'field-' . $this->who => array( $luis ) ) );
		$this->assertStringContainsString( "Who: [\"luis\",\"bob\",\"José\",\"bob@example.org\"]\n", $this->file_of_row() );
		$this->save( $this->row, array( 'field-' . $this->who => array() ) );
		$this->edit( $this->row, 'Other text.' );
		$this->assertStringContainsString( "Who: [\"bob\",\"José\",\"bob@example.org\"]\n", $this->file_of_row() );
		// The file is gone, and comes back whole.
		unlink( $this->root . '/Tasks/Paint.md' );
		( new FolderSync() )->write( $this->row );
		$this->assertStringContainsString( '["bob","José"', $this->file_of_row() );

		// Taken out of the file, it goes.
		$this->type( 'Who: ["ana", "bob"]' );
		$this->edit( $this->row, 'Yet another.' );
		$this->assertStringContainsString( "Who: [\"ana\", \"bob\"]\n", $this->file_of_row() );
		$this->assertStringNotContainsString( 'José', $this->file_of_row() );
		$this->assert_no_conflicts();
	}

	public function test_someone_who_arrives_later_is_found(): void {
		$ana = $this->user( 'ana' );
		$this->with_people( array( $ana ) );
		$this->type( 'Who: ["bob", "ana"]' );
		$page = $this->page( 'Plan', self::mention( $ana ) );
		Folder::flush();
		$this->put( 'Plan.md', str_replace( 'data-crtxt-user="ana"', 'data-crtxt-user="bob"', $this->read( 'Plan.md' ) ) );
		$this->sync();
		$this->assertStringContainsString( 'data-crtxt-user="missing-bob"', get_post( $page )->post_content );
		$files = $this->files();

		$bob = $this->user( 'bob' );
		$this->sync();
		$this->assertSame( array( $bob, $ana ), $this->people() );
		$this->assertStringContainsString( 'data-crtxt-user="' . $bob . '"', get_post( $page )->post_content );
		$this->assertSame( $files, $this->files() );
		$this->assert_no_conflicts();
	}

	/** Someone who can't open the document doesn't hold back the rest of the file. */
	public function test_someone_who_cannot_open_it_stays_in_the_file(): void {
		$ana = $this->user( 'ana' );
		$this->user( 'eva', 'Eva', 'subscriber' );
		$this->with_people( array( $ana ) );
		$this->type( 'Who: ["eva", "ana"]' );
		$this->append( 'Tasks/Paint.md', 'More text.' );
		$this->sync();
		$this->assertSame( array( $ana ), $this->people() );
		$this->assertStringContainsString( 'More text.', get_post( $this->row )->post_content );
		$this->assertStringContainsString( "Who: [\"eva\", \"ana\"]\n", $this->file_of_row() );
		$this->assert_no_conflicts();
	}

	/**
	 * Leaves files with numbers, as they were before.
	 *
	 * @param array<string,string> $swap What to put for what.
	 */
	private function as_before( array $swap ): void {
		foreach ( $this->files() as $path => $text ) {
			$old = strtr( $text, $swap );
			if ( $old !== $text ) {
				$this->put( $path, $old );
			}
		}
		foreach ( $this->documents() as $id ) {
			update_post_meta( $id, FolderSync::FILE_HASH, sha1( $this->read( ( new FolderPaths() )->stored( $id ) ) ) );
			update_post_meta( $id, FolderSync::DB_HASH, ( new DocumentMarkdown() )->fingerprint( get_post( $id ), 4 ) );
		}
		update_option( 'cortext_markdown_folder_format', 4, false );
		delete_option( 'cortext_markdown_folder_logins' );
		wp_cache_flush();
	}

	/** On the computer that wrote them, numbers turn into logins by themselves. */
	public function test_numbers_from_before_become_logins_at_home(): void {
		$ana  = $this->user( 'ana' );
		$luis = $this->user( 'luis' );
		$this->with_people( array( $ana, $luis ) );
		$page  = $this->page( 'Plan', self::mention( $ana ) );
		$other = $this->row( $this->tasks, 'Sweep' );
		$this->save( $other, array( 'field-' . $this->who => array( $luis ) ) );
		$this->template( array( $ana ), self::mention( $luis, 'Luis' ) );
		$files = $this->files();
		$this->assertStringContainsString( "Who: [\"ana\"]\n", $files['Tasks/.templates/Chore.md'] );
		$this->assertStringContainsString( 'data-crtxt-user="luis"', $files['Tasks/.templates/Chore.md'] );
		$this->as_before(
			array(
				"Who: [\"ana\", \"luis\"]\n" => 'Who: "' . $ana . "\"\n",
				"Who: [\"luis\"]\n"          => 'Who: "' . $luis . "\"\n",
				"Who: [\"ana\"]\n"           => 'Who: ["' . $ana . "\"]\n",
				'data-crtxt-user="ana"'      => 'data-crtxt-user="' . $ana . '"',
				'data-crtxt-user="luis"'     => 'data-crtxt-user="' . $luis . '"',
			)
		);
		// One was also edited while Cortext was closed.
		$this->append( 'Tasks/Sweep.md', 'More text.' );
		$this->append( 'Plan.md', 'More plans.' );

		$this->sync();
		$this->assertSame( $files['Tasks/Paint.md'], $this->read( 'Tasks/Paint.md' ) );
		$this->assertStringContainsString( 'data-crtxt-user="ana"', $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( "Who: [\"luis\"]\n", $this->read( 'Tasks/Sweep.md' ) );
		$this->assertStringContainsString( 'More text.', get_post( $other )->post_content );
		$this->assertStringContainsString( 'More plans.', get_post( $page )->post_content );
		$this->assertStringContainsString( 'data-crtxt-user="' . $ana . '"', get_post( $page )->post_content );
		$this->assertSame( array( $ana, $luis ), $this->people() );
		$this->assertSame( array( $luis ), array_map( 'intval', get_post_meta( $other, 'field-' . $this->who, false ) ) );
		$this->assertSame( $files['Tasks/.templates/Chore.md'], $this->read( 'Tasks/.templates/Chore.md' ) );
		$this->assert_no_conflicts();
	}

	/** On another computer a number is nobody, whoever has it there. */
	public function test_a_number_is_nobody_on_another_computer(): void {
		$ana = $this->user( 'ana' );
		$this->with_people( array( $ana ) );
		$this->page( 'Plan', self::mention( $ana ) );
		$this->template( array( $ana ), self::mention( $ana ) );
		$this->as_before(
			array(
				"Who: [\"ana\"]\n"      => "Who: \"1\"\n",
				'data-crtxt-user="ana"' => 'data-crtxt-user="1"',
			)
		);
		$files = $this->files();

		$this->move();
		$this->row = $this->id( 'Paint' );
		$this->who = $this->property();
		$this->assertSame( array(), $this->people() );
		$this->assertStringNotContainsString( 'data-crtxt-user="1"', get_post( $this->id( 'Plan' ) )->post_content );
		$this->assertSame( $files, $this->files() );

		// Not after someone with that number is added there, either.
		$this->save( $this->row, array( 'field-' . $this->who => array( 1 ) ) );
		$this->edit( $this->id( 'Plan' ), self::mention( 'missing-1' ) . self::mention( 1, 'Admin' ) );
		$login = get_userdata( 1 )->user_login;
		$this->assertStringContainsString( "Who: [\"$login\",\"1\"]\n", $this->file_of_row() );
		$this->append( 'Tasks/Paint.md', 'More.' );
		$this->append( 'Plan.md', 'More.' );
		$this->sync();
		$this->assertSame( array( 1 ), $this->people() );
		$this->assertStringContainsString( "Who: [\"$login\",\"1\"]\n", $this->file_of_row() );
		$this->assertStringContainsString( 'data-crtxt-user="1"', $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( 'data-crtxt-user="missing-1"', get_post( $this->id( 'Plan' ) )->post_content );
		$template = get_post( $this->id_of_template() );
		$this->assertStringContainsString( 'data-crtxt-user="missing-1"', $template->post_content );
		$this->assertSame( array(), array_filter( (array) ( get_post_meta( $template->ID, Template::META_FIELD_VALUES, true )[ 'field-' . $this->who ] ?? array() ) ) );
		$this->assert_no_conflicts();
	}

	/** By login, everyone is found on another computer whatever their number. */
	public function test_people_are_found_on_another_computer(): void {
		$ana = $this->user( 'ana' );
		$this->with_people( array( 1, $ana ) );
		$this->page( 'Plan', self::mention( $ana ) );
		$this->template( array( $ana ), self::mention( $ana ) );
		$files = $this->files();
		require_once ABSPATH . 'wp-admin/includes/user.php';
		Folder::paused( static fn() => wp_delete_user( $ana, 1 ) );
		delete_option( 'cortext_markdown_folder_logins' );
		$this->user( 'zoe' );
		$new = $this->user( 'ana' );
		$this->assertNotSame( $ana, $new );

		$this->move();
		$this->who = $this->property();
		$this->assertSame( array( 1, $new ), $this->people( $this->id( 'Paint' ) ) );
		$this->assertStringContainsString( 'data-crtxt-user="' . $new . '"', get_post( $this->id( 'Plan' ) )->post_content );
		$template = get_post( $this->id_of_template() );
		$this->assertStringContainsString( 'data-crtxt-user="' . $new . '"', $template->post_content );
		$this->assertSame( array( $new ), array_map( 'intval', get_post_meta( $template->ID, Template::META_FIELD_VALUES, true )[ 'field-' . $this->who ] ) );
		$this->assertSame( $files, $this->files() );
	}

	/** Some plugins change logins, straight in the database. */
	public function test_a_login_that_changed_is_written_again(): void {
		global $wpdb;
		$ana = $this->user( 'ana' );
		$this->with_people( array( $ana ) );
		$page = $this->page( 'Plan', self::mention( $ana ) );
		wp_update_post(
			array(
				'ID'          => $page,
				'post_author' => $ana,
			)
		);
		$this->template( array( $ana ), self::mention( $ana ) );
		$this->assertStringContainsString( "author: ana\n", $this->read( 'Plan.md' ) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- As they do.
		$wpdb->update( $wpdb->users, array( 'user_login' => 'ana.ruiz' ), array( 'ID' => $ana ) );
		clean_user_cache( $ana );
		// Edited while Cortext was closed, still with the former one.
		$this->append( 'Plan.md', 'More plans.' );
		$this->append( 'Tasks/Paint.md', 'More text.' );

		$this->sync();
		$this->assertSame( array( $ana ), $this->people() );
		$this->assertStringContainsString( "Who: [\"ana.ruiz\"]\n", $this->file_of_row() );
		$this->assertStringContainsString( 'data-crtxt-user="ana.ruiz"', $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( "author: ana.ruiz\n", $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( 'data-crtxt-user="' . $ana . '"', get_post( $page )->post_content );
		$this->assertStringContainsString( 'More plans.', get_post( $page )->post_content );
		$this->assertSame( $ana, (int) get_post( $page )->post_author );
		$this->assertStringContainsString( "Who: [\"ana.ruiz\"]\n", $this->read( 'Tasks/.templates/Chore.md' ) );
		$this->assert_no_conflicts();
	}

	/** Whoever gets the login of someone deleted doesn't get their place. */
	public function test_a_deleted_person_keeps_their_place(): void {
		require_once ABSPATH . 'wp-admin/includes/user.php';
		$ana = $this->user( 'ana' );
		$this->with_people( array( $ana ) );
		$page = $this->page( 'Plan', self::mention( $ana ) );
		Folder::flush();
		wp_delete_user( $ana, 1 );
		$this->edit( $this->row, 'Other text.' );
		$this->assertStringContainsString( "Who: [\"ana\"]\n", $this->file_of_row() );

		$new = $this->user( 'ana' );
		$this->append( 'Tasks/Paint.md', 'More text.' );
		$this->append( 'Plan.md', 'More plans.' );
		$this->sync();
		$this->assertSame( array( $ana ), $this->people() );
		$this->assertStringContainsString( 'data-crtxt-user="' . $ana . '"', get_post( $page )->post_content );
		$this->assertStringContainsString( "Who: [\"ana\"]\n", $this->file_of_row() );

		// With both, each is still who they were.
		$this->save( $this->row, array( 'field-' . $this->who => array( $new ) ) );
		$this->append( 'Tasks/Paint.md', 'And more.' );
		$this->sync();
		$this->assertSame( array( $new ), $this->people() );
		$this->assert_no_conflicts();
	}

	/** Someone deleted before the folder knew them has no login to write. */
	public function test_someone_without_a_login_stays_in_cortext(): void {
		require_once ABSPATH . 'wp-admin/includes/user.php';
		$ana  = $this->user( 'ana' );
		$luis = $this->user( 'luis' );
		$this->with_people( array() );
		Folder::paused( fn() => $this->save( $this->row, array( 'field-' . $this->who => array( $ana, $luis ) ) ) );
		wp_delete_user( $ana, 1 );
		delete_option( 'cortext_markdown_folder_logins' );
		$this->edit( $this->row, 'Other text.' );
		$this->assertStringContainsString( "Who: [\"luis\"]\n", $this->file_of_row() );
		$this->append( 'Tasks/Paint.md', 'More text.' );
		$this->sync();
		$this->assertSame( array( $luis, $ana ), $this->people() );
		$this->assert_no_conflicts();
	}

	/** A login can be a number, and then it can't be taken for a user's. */
	public function test_a_login_that_is_a_number(): void {
		$user = $this->user( '1' );
		$this->with_people( array( $user ) );
		$page = $this->page( 'Plan', self::mention( $user ) );
		Folder::flush();
		$this->assertStringContainsString( 'login:1', $this->file_of_row() );
		$this->append( 'Tasks/Paint.md', 'More text.' );
		$this->append( 'Plan.md', 'More plans.' );
		$this->sync();
		$this->assertSame( array( $user ), $this->people() );
		$this->assertStringContainsString( 'data-crtxt-user="' . $user . '"', get_post( $page )->post_content );
	}

	public function test_a_mention_goes_by_login(): void {
		$ana  = $this->user( 'ana' );
		$page = $this->page( 'Plan', self::mention( $ana ) );
		$this->start();
		$this->assertStringContainsString( 'data-crtxt-user="ana"', $this->read( 'Plan.md' ) );

		$this->put( 'Plan.md', str_replace( 'data-crtxt-user="ana">Ana', 'data-crtxt-user="Bob B">Bob', $this->read( 'Plan.md' ) ) );
		$this->sync();
		$content = get_post( $page )->post_content;
		$this->assertStringContainsString( '>Bob</span>', $content );
		$this->set_content( $page, $content . self::paragraph( 'More.' ) );
		$this->assertStringContainsString( 'data-crtxt-user="Bob B">Bob', $this->read( 'Plan.md' ) );
		$this->assert_no_conflicts();
	}

	/** In a caption, and in what a block has among its settings. */
	public function test_mentions_elsewhere_go_by_login(): void {
		$ana     = $this->user( 'ana' );
		$mention = self::mention( $ana );
		$content = str_replace( '</figure>', '<figcaption class="wp-element-caption">' . $mention . '</figcaption></figure>', self::block() )
			. '<!-- wp:group {"metadata":{"name":' . str_replace( array( '<', '>', '\"' ), array( '\u003c', '\u003e', '\u0022' ), (string) wp_json_encode( $mention ) ) . '}} --><div class="wp-block-group">' . self::paragraph( 'In.' ) . '</div><!-- /wp:group -->';
		$page    = $this->with( 'Plan', $content, $this->image( 'tram.png' ) );
		$before  = get_post( $page )->post_content;
		$this->start();
		$this->assertSame( 2, substr_count( $this->read( 'Plan.md' ), 'u0022ana' ), $this->read( 'Plan.md' ) );
		$this->append( 'Plan.md', 'More plans.' );
		$this->sync();
		$this->assertStringContainsString( 'More plans.', get_post( $page )->post_content );
		$this->assertSame( substr_count( $before, (string) $ana . '\u0022' ), substr_count( get_post( $page )->post_content, (string) $ana . '\u0022' ) );
		$this->assertStringContainsString( 'data-crtxt-user="' . $ana . '"', get_post( $page )->post_content );
	}

	/**
	 * Ways to show mentions on published pages.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function modes(): array {
		return array(
			'avatar' => array( Features::PERSON_MENTIONS_AVATAR ),
			'name'   => array( Features::PERSON_MENTIONS_NAME ),
			'text'   => array( Features::PERSON_MENTIONS_TEXT ),
		);
	}

	/**
	 * Visitors never get a login.
	 *
	 * @dataProvider modes
	 *
	 * @param string $mode How mentions are shown.
	 */
	public function test_published_pages_have_no_logins( string $mode ): void {
		$ana  = $this->user( 'ana.secret', 'Ana' );
		$page = $this->page( 'Plan', self::mention( $ana ) );
		$this->start();
		$this->put( 'Plan.md', $this->read( 'Plan.md' ) . "\n```block\n" . self::paragraph( self::mention( 'bob.secret', 'Bob' ) ) . "\n```\n" );
		$this->sync();
		$this->assertStringContainsString( 'bob.secret', get_post( $page )->post_content );
		$filter = static fn(): string => $mode;
		add_filter( 'cortext_public_person_mentions', $filter );
		wp_set_current_user( 0 );
		$html = ( new MentionRenderer() )->refresh_mentions( do_blocks( get_post( $page )->post_content ) );
		remove_filter( 'cortext_public_person_mentions', $filter );
		$this->assertStringNotContainsString( 'secret', $html );
		$this->assertStringContainsString( 'Bob', $html );
		$this->assertStringContainsString( 'Ana', $html );
	}

	/** What a template has that isn't here stays too. */
	public function test_a_template_keeps_a_login_that_is_not_here(): void {
		$ana  = $this->user( 'ana' );
		$luis = $this->user( 'luis' );
		$this->with_people( array( $ana ) );
		$id   = $this->template( array( $ana ), self::mention( $ana ) );
		$path = 'Tasks/.templates/Chore.md';
		$this->put( $path, str_replace( "Who: [\"ana\"]\n", "Who: [\"bob\", \"ana\"]\n", $this->read( $path ) ) );
		$this->sync();
		$this->assertStringContainsString( "Who: [\"bob\", \"ana\"]\n", $this->read( $path ) );
		$values = get_post_meta( $id, Template::META_FIELD_VALUES, true );
		$this->assertSame( array( $ana ), array_map( 'intval', $values[ 'field-' . $this->who ] ) );

		( new Templates() )->update( $id, array( 'field_values' => array( 'field-' . $this->who => array( $luis ) ) ) );
		Folder::flush();
		$this->assertStringContainsString( "Who: [\"luis\",\"bob\"]\n", $this->read( $path ) );
	}

	/**
	 * A template with someone in it.
	 *
	 * @param int[]  $people User IDs.
	 * @param string $text   Text.
	 */
	private function template( array $people, string $text ): int {
		$made = ( new Templates() )->create(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $this->tasks,
				'title'         => 'Chore',
				'content'       => self::paragraph( $text ),
				'field_values'  => array( 'field-' . $this->who => $people ),
			)
		);
		$this->assertIsArray( $made );
		Folder::flush();
		return (int) $made['id'];
	}

	private function id_of_template(): int {
		return (int) get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'fields'      => 'ids',
			)
		)[0];
	}

	private function property(): int {
		return (int) get_posts(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'any',
				'title'       => 'Who',
				'fields'      => 'ids',
			)
		)[0];
	}
}
