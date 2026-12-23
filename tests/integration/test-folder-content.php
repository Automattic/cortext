<?php
/**
 * What a rebuild has to bring back: nothing a document holds may be lost, or
 * end up pointing at another document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Sync\Identity;

final class Test_Folder_Content extends Folder_Test_Case {

	public function test_pages_inside_an_archived_page_keep_their_text(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->page( 'Deep', 'Deep text.', $inner );
		$public = $this->page( 'Public', 'Public text.', $outer );
		wp_update_post(
			array(
				'ID'          => $public,
				'post_status' => 'publish',
			)
		);
		$this->ask( 'POST', '/cortext/v1/documents/' . $outer . '/archive' );
		$this->start();

		$this->rebuild();
		foreach ( array( 'Outer', 'Inner', 'Deep', 'Public' ) as $title ) {
			$post = $this->find( $title );
			$this->assertStringContainsString( $title . ' text.', $post->post_content );
			$this->assertSame( Documents::STATUS_ARCHIVED, $post->post_status, $title );
		}

		$this->ask( 'POST', '/cortext/v1/documents/' . $this->find( 'Outer' )->ID . '/unarchive' );
		$this->assertSame( array( 'private', 'private', 'private', 'publish' ), array_map( fn( string $title ): string => $this->find( $title )->post_status, array( 'Outer', 'Inner', 'Deep', 'Public' ) ) );
	}

	public function test_rows_of_an_archived_collection_keep_what_they_hold(): void {
		$books   = $this->collection( 'Books' );
		$classic = $this->collection( 'Classics' );
		$year    = $this->field( $books, 'Year', 'number' );
		$era     = $this->field( $classic, 'Era', 'text' );
		$emma    = $this->row( $books, 'Emma', array( 'field-' . $year => 1815 ) );
		$this->ask( 'PATCH', '/cortext/v1/documents/' . $emma . '/traits', array( 'add' => array( $classic ) ) );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $emma, array( 'meta' => array( 'field-' . $era => 'Regency' ) ) );
		$this->ask( 'POST', '/cortext/v1/documents/' . $books . '/archive' );
		$this->ask( 'POST', '/cortext/v1/documents/' . $classic . '/archive' );
		$this->start();
		$this->assertStringContainsString( 'archived: true', $this->read( 'Books/Emma.md' ) );

		$this->rebuild();
		$emma = $this->find( 'Emma' );
		$this->assertSame( Documents::STATUS_ARCHIVED, $emma->post_status );
		$this->assertStringContainsString( 'About Emma.', $emma->post_content );
		$this->assertEquals( 1815, get_post_meta( $emma->ID, 'field-' . $this->field_of( 'Books', 'Year' ), true ) );
		$this->assertSame( 'Regency', get_post_meta( $emma->ID, 'field-' . $this->field_of( 'Classics', 'Era' ), true ) );
	}

	public function test_an_archived_documents_file_can_be_edited(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->ask( 'POST', '/cortext/v1/documents/' . $outer . '/archive' );
		$this->start();

		$this->append( 'Outer/Inner.md', 'Edited outside.' );
		$this->sync();
		$this->assertStringContainsString( 'Edited outside.', get_post( $inner )->post_content );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $inner ) );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $outer ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );

		// In the app it still has to be unarchived first.
		$this->assertInstanceOf( \WP_Error::class, Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $inner, array( 'title' => 'No' ) ) );
	}

	public function test_what_an_archived_file_says_of_its_status_is_what_it_goes_back_to(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->ask( 'POST', '/cortext/v1/documents/' . $outer . '/archive' );
		$this->start();

		$file = $this->read( 'Outer/Inner.md' );
		file_put_contents( $this->root . '/Outer/Inner.md', str_replace( 'archived: true', "archived: true\npublished: true", $file ) );
		$this->sync();
		$this->assertSame( 'publish', get_post_meta( $inner, ArchiveCascade::STATUS_META, true ) );

		// It can't come out while the page it's in stays archived: someone decides.
		file_put_contents( $this->root . '/Outer/Inner.md', str_replace( "archived: true\n", '', $this->read( 'Outer/Inner.md' ) ) );
		$this->sync();
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $inner ) );
		$this->assertCount( 1, ( new FolderSync() )->conflicts() );
		$this->assertStringNotContainsString( 'archived: true', $this->read( 'Outer/Inner.md' ) );

		file_put_contents( $this->root . '/Outer.md', str_replace( "archived: true\n", '', $this->read( 'Outer.md' ) ) );
		$this->sync();
		$this->assertSame( 'private', get_post_status( $outer ) );
		$this->assertSame( 'publish', get_post_status( $inner ) );
	}

	public function test_drafts_and_scheduled_documents_stay_as_they_were(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$later = gmdate( 'Y-m-d H:i:s', time() + WEEK_IN_SECONDS );
		foreach (
			array(
				'Draft'     => 'draft',
				'Scheduled' => 'future',
				'Public'    => 'publish',
			) as $title => $status
		) {
			$id = $this->page( $title, $title . ' text.', $outer );
			wp_update_post(
				array(
					'ID'            => $id,
					'post_status'   => $status,
					'edit_date'     => true,
					'post_date'     => 'future' === $status ? get_date_from_gmt( $later ) : get_post( $id )->post_date,
					'post_date_gmt' => 'future' === $status ? $later : get_post( $id )->post_date_gmt,
				)
			);
			$this->assertSame( $status, get_post_status( $id ) );
		}
		$made = $this->find( 'Draft' )->post_date_gmt;
		$this->start();

		// An edit outside doesn't change it either.
		$this->append( 'Outer/Scheduled.md', 'Edited outside.' );
		$this->sync();
		$this->assertSame( 'future', $this->find( 'Scheduled' )->post_status );

		$this->rebuild();
		$this->assertSame( array( 'draft', 'future', 'publish' ), array_map( fn( string $title ): string => $this->find( $title )->post_status, array( 'Draft', 'Scheduled', 'Public' ) ) );
		$this->assertSame( $later, $this->find( 'Scheduled' )->post_date_gmt );
		$this->assertSame( $made, $this->find( 'Draft' )->post_date_gmt );
		$this->assertStringContainsString( 'Draft text.', $this->find( 'Draft' )->post_content );
	}

	public function test_a_mention_of_a_trashed_document_never_points_at_another(): void {
		$gone = $this->page( 'Gone', 'Bye.' );
		$from = $this->page( 'From', self::mention( $gone, 'Gone' ) );
		$this->start();
		$this->assertStringContainsString( '(Gone.md)', $this->read( 'From.md' ) );

		// As in a document from before they had one.
		delete_post_meta( $gone, Identity::META_KEY );
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $gone );
		Folder::flush();
		$uuid = (string) get_post_meta( $gone, Identity::META_KEY, true );
		$file = $this->read( 'From.md' );
		$this->assertNotSame( '', $uuid );
		$this->assertStringContainsString( 'data-crtxt-mention="' . $uuid . '"', $file );
		$this->assertStringNotContainsString( '(Gone.md)', $file );

		// Another one takes its name, and its place in the folder.
		$this->page( 'Gone', 'Not the same.' );
		Folder::flush();
		$this->rebuild( true );
		$this->assertSame( array( $gone ), self::mentioned( $this->find( 'From' )->post_content ) );

		// Where the trashed one isn't, as on another computer, it's no one.
		Folder::paused( static fn() => wp_delete_post( $gone, true ) );
		$this->rebuild( true );
		$this->assertSame( array(), self::mentioned( $this->find( 'From' )->post_content ) );
		$this->append( 'From.md', 'Edited outside.' );
		$this->sync();
		$this->edit_title( $this->find( 'From' )->ID, 'From here' );
		$this->assertStringContainsString( 'data-crtxt-mention="' . $uuid . '"', $this->read( 'From here.md' ), 'It still says which one it was.' );
		unset( $from );
	}

	public function test_a_mention_of_a_deleted_document_never_points_at_another(): void {
		$gone = $this->page( 'Gone', 'Bye.' );
		$this->page( 'From', self::mention( $gone, 'Gone' ) );
		wp_delete_post( $gone, true );
		$this->start();
		$this->assertStringNotContainsString( 'data-crtxt-mention="' . $gone . '"', $this->read( 'From.md' ) );
		$this->rebuild();
		$this->assertSame( array(), self::mentioned( $this->find( 'From' )->post_content ) );
	}

	public function test_a_property_named_in_the_text_stays_the_same_one(): void {
		$books = $this->collection( 'Books' );
		$this->field( $books, 'Pages', 'number' );
		$year = $this->field( $books, 'Year', 'number' );
		$emma = $this->row( $books, 'Emma', array( 'field-' . $year => 1815 ) );
		$this->edit( $emma, 'From <span class="cortext-property" data-crtxt-property="' . $year . '">1815</span>.' );
		$this->start();
		$this->assertStringNotContainsString( 'data-crtxt-property="' . $year . '"', $this->read( 'Books/Emma.md' ) );

		$this->rebuild();
		$this->assertStringContainsString( 'data-crtxt-property="' . $this->field_of( 'Books', 'Year' ) . '"', $this->find( 'Emma' )->post_content );
	}

	public function test_properties_made_from_others_on_both_sides_of_a_relation_come_back(): void {
		$projects = $this->collection( 'Projects' );
		$tasks    = $this->collection( 'Tasks' );
		$budget   = $this->field( $projects, 'Budget', 'number' );
		$points   = $this->field( $tasks, 'Points', 'number' );
		$project  = $this->field(
			$tasks,
			'Project',
			'relation',
			array(
				'related_collection_id' => $projects,
				'reverse_title'         => 'Tasks',
			)
		);
		$back     = (int) get_post_meta( $project, 'relation_reverse_field_id', true );
		$this->field(
			$tasks,
			'Project budget',
			'rollup',
			array(
				'rollup_relation_field_id' => $project,
				'rollup_target_field_id'   => $budget,
				'rollup_aggregator'        => 'sum',
			)
		);
		$this->field(
			$projects,
			'Total points',
			'rollup',
			array(
				'rollup_relation_field_id' => $back,
				'rollup_target_field_id'   => $points,
				'rollup_aggregator'        => 'sum',
			)
		);
		$rocket = $this->row( $projects, 'Rocket', array( 'field-' . $budget => 100 ) );
		$this->row(
			$tasks,
			'Paint',
			array(
				'field-' . $points  => 5,
				'field-' . $project => array( $rocket ),
			)
		);
		$this->start();
		$files = array( $this->read( 'Projects.md' ), $this->read( 'Tasks.md' ), $this->read( 'Projects/Rocket.md' ) );
		$this->assertStringContainsString( 'Total points', $files[0] );

		$this->rebuild();
		$this->assertSame( $files, array( $this->read( 'Projects.md' ), $this->read( 'Tasks.md' ), $this->read( 'Projects/Rocket.md' ) ) );
		foreach ( array(
			'Projects' => 3,
			'Tasks'    => 3,
		) as $title => $count ) {
			$this->assertCount( $count, Document::collection_field_ids( $this->find( $title )->ID ) );
		}
	}

	public function test_a_view_keeps_its_columns_and_their_widths(): void {
		$books = $this->collection( 'Books' );
		$this->field( $books, 'Pages', 'number' );
		$year = $this->field( $books, 'Year', 'number' );
		$page = $this->page( 'Shelf', '' );
		$view = static fn( int $collection, int $field ): string => '"collectionId":' . $collection . ',"view":{"type":"table","fields":["field-' . $field . '"],"layout":{"styles":{"field-' . $field . '":{"width":"200px"}}}},"view_list":[{"slug":"new","title":"New","view":{"type":"table","fields":["field-' . $field . '"],"calculations":{"field-' . $field . '":"sum"}}}]';
		wp_update_post(
			array(
				'ID'           => $page,
				'post_content' => wp_slash( '<!-- wp:cortext/data-view {' . $view( $books, $year ) . '} /-->' ),
			)
		);
		$this->start();
		$this->assertStringNotContainsString( 'field-' . $year, $this->read( 'Shelf.md' ) );

		$this->rebuild();
		$this->assertStringContainsString( $view( $this->find( 'Books' )->ID, $this->field_of( 'Books', 'Year' ) ), $this->find( 'Shelf' )->post_content );
	}

	/**
	 * A document in the trash is still linked, and says so when it's back.
	 *
	 * @dataProvider relation_kinds
	 *
	 * @param bool $multiple Whether the relation holds several documents.
	 */
	public function test_a_related_document_in_the_trash_keeps_its_link( bool $multiple ): void {
		$tasks    = $this->collection( 'Tasks' );
		$projects = $this->collection( 'Projects' );
		$field    = $this->ask(
			'POST',
			'/cortext/v1/collections/' . $projects . '/fields',
			array(
				'title'                 => 'Tasks',
				'type'                  => 'relation',
				'related_collection_id' => $tasks,
				'relation_multiple'     => $multiple,
				'reverse_title'         => 'Project',
			)
		)['id'];
		( new Document() )->register_field_meta();
		$old    = $this->row( $tasks, 'Paint' );
		$links  = $multiple ? array( $old, $this->row( $tasks, 'Clean' ) ) : array( $old );
		$rocket = $this->row( $projects, 'Rocket', array( 'field-' . $field => $links ) );
		$this->start();
		$this->assertStringContainsString( 'Paint', $this->read( 'Projects/Rocket.md' ) );

		// Another one takes its name.
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $old );
		$this->row( $tasks, 'Paint' );
		Folder::flush();
		$this->assertStringNotContainsString( 'Paint', $this->read( 'Projects/Rocket.md' ) );

		$this->append( 'Projects/Rocket.md', 'Edited outside.' );
		$this->sync();
		$this->assertStringContainsString( 'Edited outside.', get_post( $rocket )->post_content );
		$this->assertEqualsCanonicalizing( $links, Relations::relation_values( $rocket, $field ) );

		$this->ask( 'POST', '/cortext/v1/documents/' . $old . '/restore' );
		Folder::flush();
		$this->assertStringContainsString( 'Paint', $this->read( 'Projects/Rocket.md' ) );
		$this->assertEqualsCanonicalizing( $links, Relations::relation_values( $rocket, $field ) );
	}

	public static function relation_kinds(): array {
		return array(
			'one'     => array( false ),
			'several' => array( true ),
		);
	}

	public function test_one_link_that_finds_nothing_does_not_lose_the_others(): void {
		file_put_contents( $this->root . '/Tasks.md', "---\nproperties:\n  - {\"name\":\"Project\",\"type\":\"relation\",\"collection\":\"Projects\",\"reverse\":\"Tasks\"}\n---\n" );
		file_put_contents( $this->root . '/Projects.md', "---\nproperties:\n  - {\"name\":\"Tasks\",\"type\":\"relation\",\"collection\":\"Tasks\",\"reverse\":\"Project\"}\n---\n" );
		mkdir( $this->root . '/Tasks' );
		mkdir( $this->root . '/Projects' );
		file_put_contents( $this->root . '/Tasks/Paint.md', "---\ntraits: [Tasks]\n---\n" );
		file_put_contents( $this->root . '/Projects/Rocket.md', "---\ntraits: [Projects]\nTasks:\n  - \"[Paint](../Tasks/Paint.md)\"\n  - \"[Clean](../Tasks/Clean.md)\"\n---\n" );
		$this->start();

		$this->assertSame( array( $this->find( 'Paint' )->ID ), Relations::relation_values( $this->find( 'Rocket' )->ID, $this->field_of( 'Projects', 'Tasks' ) ) );
		$this->edit( $this->find( 'Rocket' )->ID, 'Fast.' );
		$this->assertStringContainsString( '[Clean](../Tasks/Clean.md)', $this->read( 'Projects/Rocket.md' ) );
	}

	/** A property would tell it from a page, but it has none. */
	public function test_a_rebuild_keeps_a_collection_without_properties_and_its_rows(): void {
		$books = $this->collection( 'Books' );
		$row   = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => 'Dune',
				'status'        => 'private',
				'cortext_trait' => $books,
			)
		);
		$this->assertIsArray( $row );
		$this->page( 'Plain', 'Text.' );
		$this->start();
		$this->assertStringContainsString( "\nproperties: []\n", $this->read( 'Books.md' ) );
		$this->assertStringNotContainsString( 'properties', $this->read( 'Plain.md' ) );
		$files = $this->files();

		$this->assertIsArray( ( new FolderSync() )->rebuild() );

		$paths = new FolderPaths();
		$again = $paths->document( 'Books.md' );
		$this->assertTrue( Document::is_collection( $again ) );
		$this->assertFalse( Document::is_collection( $paths->document( 'Plain.md' ) ) );
		$this->assertSame( array( $again ), ( new Documents() )->membership_ids( $paths->document( 'Books/Dune.md' ) ) );
		$this->assertSame( $files, $this->files() );
		$this->sync();
		$this->assertSame( $files, $this->files() );
	}

	public function test_a_rebuild_refuses_to_leave_the_trash_without_its_place(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->start();
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $inner );
		Folder::flush();
		$this->assertInstanceOf( \WP_Error::class, ( new FolderSync() )->rebuild() );
		$this->assertSame( $outer, wp_get_post_parent_id( $inner ) );
		wp_delete_post( $inner, true );

		$loose = $this->page( 'Loose', self::mention( $outer, 'Outer' ) );
		Folder::flush();
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $loose );
		Folder::flush();
		$this->assertInstanceOf( \WP_Error::class, ( new FolderSync() )->rebuild() );
		wp_delete_post( $loose, true );
		$this->assertIsArray( ( new FolderSync() )->rebuild() );
	}

	/**
	 * A request that has to work.
	 *
	 * @param string              $method HTTP method.
	 * @param string              $route  REST route.
	 * @param array<string,mixed> $params Parameters.
	 * @return array<string,mixed>
	 */
	private function ask( string $method, string $route, array $params = array() ): array {
		$answer = Abilities::dispatch( $method, $route, $params );
		$this->assertIsArray( $answer, is_wp_error( $answer ) ? $answer->get_error_message() : '' );
		return $answer;
	}

	private function rebuild( bool $force = false ): void {
		wp_cache_flush();
		$log = ( new FolderSync() )->rebuild( $force );
		$this->assertIsArray( $log, is_wp_error( $log ) ? $log->get_error_message() : '' );
		$this->assertSame( array(), array_filter( $log, static fn( string $what ): bool => str_starts_with( $what, 'failed' ) ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		wp_cache_flush();
	}

	private function edit_title( int $id, string $title ): void {
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'title' => $title ) );
		Folder::flush();
	}

	private function field( int $collection, string $title, string $type, array $settings = array() ): int {
		$id = (int) $this->ask(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => $title,
				'type'  => $type,
			) + $settings
		)['id'];
		( new Document() )->register_field_meta();
		return $id;
	}

	private function row( int $collection, string $title, array $meta = array() ): int {
		return (int) $this->ask(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'content'       => self::paragraph( 'About ' . $title . '.' ),
				'meta'          => $meta,
			)
		)['id'];
	}

	private function find( string $title ): \WP_Post {
		$found = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'numberposts' => 1,
			)
		);
		$this->assertCount( 1, $found, $title );
		return $found[0];
	}

	private function field_of( string $collection, string $name ): int {
		foreach ( Document::collection_field_ids( $this->find( $collection )->ID ) as $id ) {
			if ( get_post( $id )->post_title === $name ) {
				return (int) $id;
			}
		}
		$this->fail( $name );
	}

	private static function mention( int $id, string $text ): string {
		return 'See <a class="cortext-mention" data-crtxt-mention="' . $id . '" href="#">' . $text . '</a>.';
	}

	/**
	 * The documents a text mentions.
	 *
	 * @param string $content Serialized blocks.
	 * @return int[]
	 */
	private static function mentioned( string $content ): array {
		return \Cortext\Taxonomy\MentionTaxonomy::extract_target_ids( $content );
	}

	/**
	 * People who edit, whether or not they can post any HTML.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function editors(): array {
		return array(
			'an administrator' => array( 'administrator' ),
			'an author'        => array( 'author' ),
		);
	}

	/**
	 * Comments in every kind of place, in the folder's own files.
	 *
	 * @dataProvider editors
	 *
	 * @param string $role Role.
	 */
	public function test_comments_typed_in_a_file_stay_after_edits_in_cortext( string $role ): void {
		wp_set_current_user( self::factory_user( $role ) );
		$this->page( 'Plan', 'Text.' );
		$id = $this->page( 'Trip', 'Text.' );
		Folder::choose( $this->root, get_current_user_id() );
		( new FolderSync() )->start( true );
		Folder::flush();

		$body = "One <!-- ask & <b>check</b> --> two <!-- wp:list -->\n\n<!-- on its own -->\n\n- a <!-- in a list -->\n\n![Tram](https://example.com/a.png) <!-- by the image -->\n";
		$this->put( 'Trip.md', (string) preg_replace( '/(\n---\n).*$/s', '$1' . "\n" . $body . "\nSee [Plan <!-- the plan -->](Plan.md).\n", $this->read( 'Trip.md' ) ) );
		$this->ingest( 'Trip.md' );
		$content = get_post( $id )->post_content;
		$this->assertStringContainsString( '<!-- on its own -->', $content );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'content' => str_replace( 'One ', 'Three ', $content ) ) );
		Folder::flush();
		$file = $this->read( 'Trip.md' );
		$this->assertStringContainsString( str_replace( 'One ', 'Three ', $body ), $file );
		$this->assertStringContainsString( '[Plan](Plan.md)<!-- the plan -->', str_replace( '[Plan ]', '[Plan]', $file ) );
		$this->assertStringNotContainsString( '```', $file );

		$before = $file;
		$this->sync();
		$this->assertSame( $before, $this->read( 'Trip.md' ) );

		( new FolderSync() )->rebuild( true );
		Folder::flush();
		$this->assertSame( $before, $this->read( 'Trip.md' ) );
		$this->assertStringContainsString( '<!-- in a list -->', $this->find( 'Trip' )->post_content );
	}

	/**
	 * A user with a role.
	 *
	 * @param string $role Role.
	 */
	private static function factory_user( string $role ): int {
		$name = 'editor-' . wp_generate_password( 6, false );
		return (int) wp_insert_user(
			array(
				'user_login' => $name,
				'user_pass'  => wp_generate_password(),
				'role'       => $role,
			)
		);
	}
}
