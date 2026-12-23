<?php
/**
 * Integration tests for who the folder belongs to: it holds what its owner
 * can open in Cortext, and its files change only what they could change
 * there.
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
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Templates;
use WP_REST_Request;

final class Test_Folder_Access extends Folder_Test_Case {

	/**
	 * Someone whose role each test picks; they own the folder.
	 *
	 * @var int
	 */
	private int $owner;

	protected function setUp(): void {
		parent::setUp();
		$this->owner = (int) wp_insert_user(
			array(
				'user_login' => 'owner-' . wp_generate_password( 6, false ),
				'user_pass'  => wp_generate_password(),
				'role'       => 'administrator',
			)
		);
	}

	protected function tearDown(): void {
		parent::tearDown();
		require_once ABSPATH . 'wp-admin/includes/user.php';
		wp_delete_user( $this->owner );
	}

	public function test_an_authors_folder_holds_only_what_they_can_open(): void {
		$this->page( 'Private plan', 'Not theirs.' );
		$published = $this->page( 'Public plan', 'For everyone.' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $published, array( 'status' => 'publish' ) );
		$this->own_page( 'Mine', 'Theirs.' );
		$this->start_as( 'author' );

		$this->assertSame( array( 'Mine.md', 'Public plan.md' ), Folder::files() );
	}

	public function test_orders_and_templates_name_nothing_they_cannot_open(): void {
		$ids       = array();
		$ids['b']  = $this->own_page( 'Beta', 'Theirs.' );
		$ids['s']  = $this->page( 'Secret plan', 'Not theirs.' );
		$ids['a']  = $this->own_page( 'Alpha', 'Theirs.' );
		$templates = new Templates();
		$templates->create(
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Secret template',
				'content' => self::paragraph( 'Not theirs.' ),
			)
		);
		foreach ( array( 'a', 's', 'b' ) as $place => $which ) {
			Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $ids[ $which ], array( 'menu_order' => $place ) );
		}
		$this->start_as( 'author' );

		$this->assertSame( array( 'Alpha.md', 'Beta.md' ), Folder::files() );
		foreach ( $this->files() as $path => $text ) {
			$this->assertStringNotContainsString( 'Secret', $path . $text );
			$this->assertStringNotContainsString( (string) get_post_meta( $ids['s'], Identity::META_KEY, true ), $text );
		}

		// What the file says of theirs leaves the other where it was.
		$this->put( Folder::ORDER, get_post_meta( $ids['b'], Identity::META_KEY, true ) . "\n" . get_post_meta( $ids['a'], Identity::META_KEY, true ) . "\n" );
		$this->sync();
		$this->assertNotNull( get_post( $ids['s'] ) );
		$this->assertStringNotContainsString( 'Secret', $this->read( Folder::ORDER ) );
	}

	public function test_a_contributor_has_no_folder(): void {
		$this->own_page( 'Mine', 'Theirs.' );
		$this->start_as( 'administrator' );
		$file = $this->read( 'Mine.md' );
		$this->role( 'contributor' );

		$id = $this->page( 'New', 'Body.' );
		$this->append( 'Mine.md', 'Edited outside.' );
		file_put_contents( $this->root . '/Another.md', "New.\n" );
		$this->ingest( 'Mine.md', 'Another.md' );
		$this->sync();

		// Nothing is written, read or taken away while they can't use Cortext.
		$this->assertSame( $file . "\nEdited outside.\n", $this->read( 'Mine.md' ) );
		$this->assertSame( array( 'Another.md', 'Mine.md' ), Folder::files() );
		$this->assertSame( 0, ( new FolderPaths() )->document( 'Another.md' ) );
		$this->assertStringNotContainsString( 'Edited outside.', $this->content( 'Mine' ) );

		// It goes on once they can again.
		$this->role( 'administrator' );
		$this->sync();
		$this->assertStringContainsString( 'Edited outside.', $this->content( 'Mine' ) );
		$this->assertContains( 'New.md', Folder::files() );
		$this->assertGreaterThan( 0, $id );
	}

	public function test_files_of_documents_that_stop_being_theirs_go(): void {
		$this->page( 'Private plan', 'Not theirs.' );
		$edited = $this->page( 'Edited plan', 'Not theirs either.' );
		$this->own_page( 'Mine', 'Theirs.' );
		$this->start_as( 'administrator' );
		$this->assertCount( 3, Folder::files() );

		$this->role( 'author' );
		$this->append( 'Edited plan.md', 'Edited outside.' );
		$this->sync();

		$this->assertSame( array( 'Mine.md' ), Folder::files() );
		$this->assertFileDoesNotExist( $this->root . '/' . Folder::TRASH . '/Private plan.md' );
		// What they wrote is nowhere else.
		$this->assertStringContainsString( 'Edited outside.', $this->read( Folder::TRASH . '/Edited plan.md' ) );
		$this->assertStringNotContainsString( 'Edited outside.', get_post( $edited )->post_content );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_a_file_cannot_reach_a_document_they_cannot_open(): void {
		$secret = $this->page( 'Secret', 'Not theirs.' );
		$uuid   = (string) get_post_meta( $secret, Identity::META_KEY, true );
		$this->start_as( 'author' );
		file_put_contents( $this->root . '/Trick.md', "---\nid: $uuid\ntitle: Taken\n---\n\nChanged.\n" );
		$this->ingest( 'Trick.md' );
		$this->sync();

		$this->assertSame( 'Secret', get_post( $secret )->post_title );
		$this->assertStringContainsString( 'Not theirs.', get_post( $secret )->post_content );
		$this->assertStringNotContainsString( 'Not theirs.', $this->read( 'Trick.md' ) );
		$this->assertSame( '', get_post_meta( $secret, FolderSync::CONFLICT, true ), 'Not even a conflict.' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_changes_they_may_not_make_wait_in_the_file(): void {
		$id = $this->page( 'Public plan', 'For everyone.' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'status' => 'publish' ) );
		$this->start_as( 'author' );

		$this->append( 'Public plan.md', 'Edited outside.' );
		$this->ingest( 'Public plan.md' );
		$this->sync();
		wp_set_current_user( 1 );
		$this->edit( $id, 'Edited in Cortext.' );

		$this->assertStringNotContainsString( 'Edited outside.', get_post( $id )->post_content );
		$this->assertStringContainsString( 'Edited outside.', $this->read( 'Public plan.md' ) );
		$this->assertSame( array( 'refused' ), array_column( ( new FolderSync() )->conflicts(), 'reason' ) );

		// They can't keep the file's side, but they can let it go.
		wp_set_current_user( $this->owner );
		$request = new WP_REST_Request( 'POST', '/cortext/v1/folder/resolve/' . $id );
		$request->set_param( 'keep', 'file' );
		$this->assertSame( 403, rest_do_request( $request )->get_status() );
		$request->set_param( 'keep', 'cortext' );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$this->assertStringContainsString( 'Edited in Cortext.', $this->read( 'Public plan.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_deleting_the_file_of_a_document_they_may_not_delete_brings_it_back(): void {
		$id = $this->page( 'Public plan', 'For everyone.' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'status' => 'publish' ) );
		$this->start_as( 'author' );

		unlink( $this->root . '/Public plan.md' );
		$this->ingest( 'Public plan.md' );

		$this->assertSame( 'publish', get_post_status( $id ) );
		$this->assertStringContainsString( 'For everyone.', $this->read( 'Public plan.md' ) );
	}

	public function test_a_collection_file_cannot_change_properties_they_may_not(): void {
		$books = $this->collection( 'Books' );
		foreach ( array( 'Year', 'Pages' ) as $title ) {
			Abilities::dispatch(
				'POST',
				'/cortext/v1/collections/' . $books . '/fields',
				array(
					'title' => $title,
					'type'  => 'number',
				)
			);
		}
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'status' => 'publish' ) );
		$fields = Document::collection_field_ids( $books );
		$this->start_as( 'author' );

		// One renamed, and the other put first.
		$file = (string) preg_replace( '/^(  - .*)"Year"(.*)\n(  - .*"Pages".*)$/m', '$3' . "\n" . '$1"Printed"$2', $this->read( 'Books.md' ), 1, $changed );
		$this->assertSame( 1, $changed );
		file_put_contents( $this->root . '/Books.md', $file );
		$this->ingest( 'Books.md' );

		$this->assertSame( $fields, Document::collection_field_ids( $books ) );
		$this->assertSame( 'Year', get_post( $fields[0] )->post_title );
		$this->assertSame( $file, $this->read( 'Books.md' ) );
	}

	public function test_links_they_cannot_see_survive_an_edit_of_the_file(): void {
		$authors = $this->collection( 'Authors' );
		$books   = $this->collection( 'Books' );
		$field   = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $books . '/fields',
			array(
				'title'                 => 'Authors',
				'type'                  => 'relation',
				'related_collection_id' => $authors,
			)
		);
		( new Document() )->register_field_meta();
		$hidden  = $this->row( 'Hidden author', $authors );
		$visible = $this->row( 'Visible author', $authors );
		$book    = $this->row( 'Emma', $books, array( 'field-' . $field['id'] => array( $hidden, $visible ) ) );
		foreach ( array( $books, $authors, $visible, $book ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_author' => $this->owner,
				)
			);
		}
		$this->start_as( 'author' );
		$this->assertStringContainsString( 'Visible author', $this->read( 'Books/Emma.md' ) );
		$this->assertStringNotContainsString( 'Hidden author', $this->read( 'Books/Emma.md' ) );

		$this->append( 'Books/Emma.md', 'Edited outside.' );
		$this->ingest( 'Books/Emma.md' );

		$this->assertStringContainsString( 'Edited outside.', get_post( $book )->post_content );
		$links = Relations::relation_values( $book, (int) $field['id'] );
		sort( $links );
		$this->assertSame( array( $hidden, $visible ), $links );
	}

	public function test_a_link_to_a_document_they_cannot_open_does_not_say_where_it_is(): void {
		$secret = $this->page( 'Secret', 'Not theirs.', $this->page( 'Hidden folder', 'Nor this.' ) );
		$this->own_page( 'Mine', 'See <a class="cortext-mention" data-crtxt-mention="' . $secret . '" href="#">it</a>.' );
		$this->start_as( 'author' );

		$this->assertStringNotContainsString( 'Hidden', $this->read( 'Mine.md' ) );
		$this->assertSame( '', ( new FolderPaths() )->stored( $secret ) );
	}

	public function test_files_do_not_name_a_collection_they_cannot_open(): void {
		$secret = $this->collection( 'Secret deals' );
		$kinds  = $this->collection( 'Hidden kinds' );
		$books  = $this->collection( 'Books' );
		$amount = $this->field( $secret, 'Hidden amount', 'number' );
		$year   = $this->field( $books, 'Year', 'number' );
		$deal   = $this->field(
			$books,
			'Deal',
			'relation',
			array(
				'related_collection_id' => $secret,
				'reverse_title'         => 'Hidden books',
			)
		);
		$this->field(
			$books,
			'Total',
			'rollup',
			array(
				'rollup_relation_field_id' => $deal,
				'rollup_target_field_id'   => $amount,
				'rollup_aggregator'        => 'sum',
			)
		);
		Abilities::dispatch( 'PUT', '/cortext/v1/documents/' . $books . '/kind-of', array( 'collection_ids' => array( $kinds ) ) );
		( new Document() )->register_field_meta();
		$target = $this->row( 'Hidden deal', $secret );
		$row    = $this->row(
			'Only there',
			$secret,
			array( 'field-' . $amount => 41 )
		);
		$both   = $this->row(
			'Emma',
			$books,
			array(
				'field-' . $year => 1815,
				'field-' . $deal => array( $target ),
			),
			array( $books, $kinds )
		);
		Abilities::dispatch( 'PATCH', '/cortext/v1/documents/' . $both . '/traits', array( 'add' => array( $secret ) ) );
		update_post_meta( $both, 'field-' . $amount, 42 );
		$child = $this->page( 'Inside', 'Theirs.', $this->page( 'Hidden page', 'Not theirs.' ) );
		foreach ( array( $books, $row, $both, $child ) as $id ) {
			$this->give( $id );
		}
		$known = array(
			'traits'  => ( new Documents() )->membership_ids( $both ),
			'kind_of' => TraitHierarchy::parents( $books ),
			'deal'    => Relations::relation_values( $both, $deal ),
			'parent'  => wp_get_post_parent_id( $child ),
			'only'    => ( new Documents() )->membership_ids( $row ),
		);

		// First as someone who can open them all, so the names are in the files.
		$this->start_as( 'administrator' );
		$this->assertStringContainsString( 'Hidden amount: 42', $this->read( ( new FolderPaths() )->stored( $both ) ) );
		$this->append( ( new FolderPaths() )->stored( $both ), 'Theirs.' );
		$this->sync();
		$this->role( 'author' );
		$this->sync();

		$this->assertSame( array( 'Books.md', 'Books/Emma.md', 'Inside.md', 'Only there.md' ), Folder::files() );
		$all = implode( "\n", array_map( array( $this, 'read' ), Folder::files() ) );
		$this->assertStringNotContainsStringIgnoringCase( 'secret', $all );
		$this->assertStringNotContainsStringIgnoringCase( 'hidden', $all );
		$this->assertStringContainsString( (string) get_post_meta( $secret, Identity::META_KEY, true ), $this->read( 'Books/Emma.md' ) );
		$this->assertStringContainsString( 'Year: 1815', $this->read( 'Books/Emma.md' ) );

		// Read back, with an edit and even without the line that stands for it.
		foreach ( Folder::files() as $path ) {
			$this->append( $path, 'Edited outside.' );
		}
		$this->sync();
		$file = (string) preg_replace( '/^traits: .*$/m', "traits: ['Books']", $this->read( 'Books/Emma.md' ) );
		file_put_contents( $this->root . '/Books/Emma.md', $file );
		$this->ingest( 'Books/Emma.md' );
		$this->sync();

		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Edited outside.', get_post( $both )->post_content );
		$this->assertStringContainsString( 'Edited outside.', get_post( $child )->post_content );
		$this->assertSame(
			$known,
			array(
				'traits'  => ( new Documents() )->membership_ids( $both ),
				'kind_of' => TraitHierarchy::parents( $books ),
				'deal'    => Relations::relation_values( $both, $deal ),
				'parent'  => wp_get_post_parent_id( $child ),
				'only'    => ( new Documents() )->membership_ids( $row ),
			)
		);
		$this->assertSame( '42', get_post_meta( $both, 'field-' . $amount, true ) );
		$this->assertSame( '41', get_post_meta( $row, 'field-' . $amount, true ) );

		// A rebuild couldn't link it all again.
		$rebuilt = ( new FolderSync() )->rebuild();
		$this->assertInstanceOf( \WP_Error::class, $rebuilt );
		$this->assertSame( 'cortext_folder_hidden', $rebuilt->get_error_code() );
	}

	public function test_a_name_in_a_file_does_not_find_a_collection_they_cannot_open(): void {
		$this->collection( 'Secret deals' );
		$mine = $this->own_page( 'Mine', 'Theirs.' );
		$this->start_as( 'author' );
		file_put_contents( $this->root . '/Mine.md', str_replace( "title: Mine\n", "title: Mine\ntraits: ['Secret deals']\n", $this->read( 'Mine.md' ) ) );
		$this->ingest( 'Mine.md' );
		$as_secret = array( ( new Documents() )->membership_ids( $mine ), ( new FolderSync() )->conflicts() );

		file_put_contents( $this->root . '/Mine.md', str_replace( 'Secret deals', 'No such thing', $this->read( 'Mine.md' ) ) );
		$this->ingest( 'Mine.md' );

		$this->assertSame( array( array(), array() ), $as_secret );
		$this->assertSame( $as_secret, array( ( new Documents() )->membership_ids( $mine ), ( new FolderSync() )->conflicts() ) );
	}

	public function test_unpublishing_a_collection_takes_its_name_out_of_the_files(): void {
		$books = $this->collection( 'Hidden books' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'status' => 'publish' ) );
		$row = $this->row( 'Emma', $books );
		$this->give( $row );
		$this->start_as( 'author' );
		$this->assertSame( array( 'Hidden books.md', 'Hidden books/Emma.md' ), Folder::files() );

		wp_set_current_user( 1 );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'status' => 'private' ) );
		Folder::flush();
		$this->assertSame( array( 'Emma.md' ), Folder::files() );
		$this->assertStringNotContainsString( 'Hidden', $this->read( 'Emma.md' ) );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'status' => 'publish' ) );
		Folder::flush();
		$this->assertSame( array( 'Hidden books.md', 'Hidden books/Emma.md' ), Folder::files() );
		$this->assertSame( array( $books ), ( new Documents() )->membership_ids( $row ) );
	}

	private function field( int $collection, string $title, string $type, array $settings = array() ): int {
		$made = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => $title,
				'type'  => $type,
			) + $settings
		);
		$this->assertIsArray( $made );
		return (int) $made['id'];
	}

	/**
	 * Makes the folder's owner a document's author.
	 *
	 * @param int $id Document ID.
	 */
	private function give( int $id ): void {
		wp_update_post(
			array(
				'ID'          => $id,
				'post_author' => $this->owner,
			)
		);
	}

	private function start_as( string $role ): void {
		$this->role( $role );
		Folder::choose( $this->root, $this->owner );
		( new FolderSync() )->start( true );
	}

	private function role( string $role ): void {
		( new \WP_User( $this->owner ) )->set_role( $role );
	}

	private function own_page( string $title, string $text ): int {
		$id = $this->page( $title, $text );
		wp_update_post(
			array(
				'ID'          => $id,
				'post_author' => $this->owner,
			)
		);
		return $id;
	}

	private function row( string $title, int $collection, array $meta = array(), array $traits = array() ): int {
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'meta'          => $meta,
			)
		);
		$this->assertIsArray( $created );
		$this->assertSame( array() === $traits ? array( $collection ) : $traits, ( new Documents() )->membership_ids( (int) $created['id'] ) );
		return (int) $created['id'];
	}

	private function content( string $title ): string {
		return get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
			)
		)[0]->post_content;
	}
}
