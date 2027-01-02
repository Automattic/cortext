<?php
/**
 * Tests for importing Markdown files once: the upload, what's shown before
 * importing, the documents made, and what happens when requests die, come
 * twice or bring files that were made to cause harm.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Editor\RevisionThrottle;
use Cortext\Import\Markdown\Importer;
use Cortext\Import\Markdown\MarkdownUpload;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Rest\DocumentsController;
use Cortext\Rest\FieldsController;
use Cortext\Rest\MarkdownImportController;
use Cortext\Rest\RowsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;
use ZipArchive;

final class Test_Rest_Markdown_Import extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use InMemoryLock;
	use FakeNotionFiles;
	use DatabaseSlashing;

	private const ROUTE = '/cortext/v1/markdown/imports';

	private const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

	/**
	 * Files the tests wrote, removed afterwards.
	 *
	 * @var string[]
	 */
	private array $temporary = array();

	/**
	 * Seconds each request works for.
	 *
	 * @var float
	 */
	private float $seconds = 8;

	public function set_up(): void {
		parent::set_up();
		delete_option( ReportStore::OPTION );

		$document = new Document();
		$document->register_post_type();
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $document, 'assign_trait_from_request' ), 10, 3 );
		add_filter( 'wp_insert_post_data', array( new DocumentIdentity(), 'prepend_header_blocks' ), 10, 2 );
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_in_memory_lock();
		$this->install_fake_notion_files();
		$this->install_final_post_storage();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new MarkdownImportController() )->register();
		( new DocumentsController() )->register();
		( new FieldsController() )->register();
		do_action( 'rest_api_init' );
		add_filter( 'cortext_markdown_import_seconds', fn(): float => $this->seconds );

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		foreach ( $this->temporary as $path ) {
			wp_delete_file( $path );
		}
		$this->remove_tree( $this->uploads_dir . '/cortext-imports' );
		remove_all_filters( 'cortext_markdown_import_seconds' );
		remove_all_filters( 'cortext_markdown_import_max_bytes' );
		$this->uninstall_database_slashing();
		$this->uninstall_fake_notion_files();
		$this->uninstall_in_memory_lock();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_says_what_is_coming_before_making_anything(): void {
		$ready = $this->upload(
			array(
				'Vault/Trips.md'            => "---\ntags: [travel]\n---\n![](https://example.com/a.png)",
				'Vault/Trips/Lisbon.md'     => 'Hello',
				'Vault/Trips/map.png'       => base64_decode( self::PIXEL ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
				'Vault/Recipes/Bread.md'    => 'Flour',
				'Vault/Broken.md'           => "\x00\x01B",
				'Vault/.obsidian/app.json'  => '{}',
				'__MACOSX/Vault/._Trips.md' => 'x',
			)
		);

		$this->assertSame( 'ready', $ready['status'] );
		$this->assertSame(
			array(
				'title'           => 'Export',
				'documents'       => 3,
				'pages'           => 1,
				'collections'     => 0,
				'files'           => 1,
				'dated'           => 0,
				'properties'      => array( 'tags' ),
				'with_properties' => 1,
				'collection'      => 'Export properties',
				'remote_images'   => 1,
				'unreadable'      => array(
					array(
						'path' => 'Vault/Broken.md',
						'why'  => 'not_text',
					),
				),
				'skipped'         => array(),
			),
			$ready['summary']
		);
		$this->assertSame( array(), $this->documents() );
	}

	public function test_brings_in_the_tree_private_with_links_files_and_properties(): void {
		$done = $this->import( $this->vault() );

		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( 'Export', $done['progress']['title'] );
		$this->assertSame(
			array(
				'Export' => array(
					'Properties' => array(),
					'Recipes'    => array( 'Bread' => array() ),
					'Trips'      => array( 'Lisbon' => array() ),
				),
			),
			$this->tree()
		);
		foreach ( $this->documents() as $post ) {
			$this->assertSame( 'private', $post->post_status, $post->post_title );
		}

		$lisbon = $this->document( 'Lisbon' );
		$text   = $this->content( $lisbon );
		$this->assertStringContainsString( 'data-crtxt-mention="' . $this->document( 'Bread' ) . '"', $text );
		$images = $this->attachments();
		$this->assertCount( 1, $images );
		$this->assertStringContainsString( '"id":' . $images[0], $text );
		$this->assertStringContainsString( '[[Nowhere]]', $text );
		$this->assertStringNotContainsString( '<h1', $text );
		$this->assertSame( '2024-05-06 07:08:09', get_post( $lisbon )->post_date_gmt );
		$this->assertStringContainsString( '🧳', (string) get_post_meta( $lisbon, DocumentIdentity::META_KEY, true ) );

		$collection = $this->document( 'Properties' );
		$this->assertSame( 'Export properties', get_post( $collection )->post_title );
		$this->assertSame( array( $collection ), ( new Documents() )->membership_ids( $lisbon ) );
		$this->assertSame( array( $collection ), ( new Documents() )->membership_ids( $this->document( 'Bread' ) ) );
		$this->assertSame( array( 'reading', 'travel' ), $this->property( $lisbon, $collection, 'tags' ) );
		$this->assertSame( '4', (string) $this->property( $lisbon, $collection, 'stars' )[0] );
		$this->assertLeftNothingBehind( $done['id'] );
	}

	public function test_says_what_did_not_come_in(): void {
		$files                     = $this->vault();
		$files['Trips/Broken.md']  = "\x00\x01";
		$files['Trips/script.svg'] = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
		$files['Trips/fake.png']   = '<?php echo 1;';
		$files['Trips/Files.md']   = "---\nplace:\n  city: Lisbon\n---\n![](script.svg)\n\n![](fake.png)\n\n![](gone.png)";
		$files['Trips/unused.png'] = $this->pixel() . 'other';
		$this->import( $files );

		$report = $this->report();
		$this->assertContains( 'Trips/Broken.md', $report[ Report::UNREADABLE ] );
		$this->assertEqualsCanonicalizing( array( 'script.svg', 'fake.png', 'Trips/unused.png' ), $report[ Report::FILE_NOT_COPIED ] );
		$this->assertEqualsCanonicalizing( array( 'Nowhere', 'gone.png' ), $report[ Report::LINK_NOT_IMPORTED ] );
		$this->assertSame( array( 'place' ), $report[ Report::PROPERTY_NOT_IMPORTED ] );
		$this->assertSame( 0, $this->document( 'Broken' ) );
		$this->assertCount( 1, $this->attachments() );
	}

	public function test_what_a_file_says_about_a_book_comes_in(): void {
		$this->import(
			array(
				'Hobbit.md' => "---\nauthor: Tolkien\npublished: 1937\naliases: [There and back]\n---\nText",
				'Other.md'  => 'Text',
			)
		);

		$book       = $this->document( 'Hobbit' );
		$collection = $this->document( 'Properties' );
		$this->assertSame( array( 'Tolkien' ), $this->property( $book, $collection, 'author' ) );
		$this->assertSame( '1937', (string) $this->property( $book, $collection, 'published' )[0] );
		$this->assertSame( array( 'There and back' ), $this->property( $book, $collection, 'aliases' ) );
		$this->assertArrayNotHasKey( Report::PROPERTY_NOT_IMPORTED, $this->report() );
	}

	public function test_mem_collections_get_the_documents_they_list(): void {
		$this->import(
			array(
				'notes/First idea.md'       => "# First idea\n\nHello",
				'notes/Second.md'           => 'See [First](<First idea.md>)',
				'notes/Loose.md'            => 'Alone',
				'collections/Ideas.md'      => "# Ideas\n\nWhat I think about.\n\n- [First idea](<../notes/First idea.md>)\n- [Second](../notes/Second.md)\n",
				'collections/Only words.md' => 'Nothing in it',
				'export-report.md'          => 'Exported 3 notes',
			)
		);

		$ideas = $this->document( 'Ideas' );
		$this->assertTrue( Document::is_collection( $ideas ) );
		$this->assertFalse( Document::is_collection( $this->document( 'Only words' ) ) );
		$this->assertStringContainsString( 'What I think about.', $this->content( $ideas ) );
		$this->assertStringNotContainsString( 'cortext-mention', $this->content( $ideas ) );
		$this->assertSame( array( $ideas ), ( new Documents() )->membership_ids( $this->document( 'First idea' ) ) );
		$this->assertSame( array( $ideas ), ( new Documents() )->membership_ids( $this->document( 'Second' ) ) );
		$this->assertSame( array(), ( new Documents() )->membership_ids( $this->document( 'Loose' ) ) );
		$this->assertSame( $this->document( 'Export' ), (int) get_post( $this->document( 'First idea' ) )->post_parent );
	}

	/**
	 * Dates in a file, the site's time zone, and what the document gets.
	 *
	 * @dataProvider data_dates
	 * @param string      $entries  Front matter.
	 * @param string      $zone     Site time zone.
	 * @param string      $created  Created, in UTC.
	 * @param string|null $edited   Last edited, in UTC, when it isn't the same.
	 * @param array       $left     Properties it still has.
	 * @param string[]    $reported Dates the result says weren't used.
	 */
	public function test_dates_in_a_file_are_the_documents( string $entries, string $zone, string $created, ?string $edited, array $left = array(), array $reported = array() ): void {
		update_option( 'timezone_string', $zone );
		$upload = $this->upload( array( 'Idea.md' => "---\n$entries\n---\nHello", 'Other.md' => 'Hello' ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$this->assertSame( 1, $upload['summary']['dated'] );
		$this->assertSame( array_keys( $left ), $upload['summary']['properties'] );
		$this->run_import( $upload['id'] );

		$id   = $this->document( 'Idea' );
		$post = get_post( $id );
		$this->assertSame( '1', get_post_meta( $id, Document::CREATED_BEFORE_IMPORT_META, true ) );
		$this->assertSame( array( $created, $edited ?? $created ), array( $post->post_date_gmt, $post->post_modified_gmt ) );
		$this->assertSame( array( get_date_from_gmt( $created ), get_date_from_gmt( $edited ?? $created ) ), array( $post->post_date, $post->post_modified ) );
		$this->assertSame( 'private', $post->post_status );
		$collection = $this->document( 'Properties' );
		$this->assertSame( array() === $left, 0 === $collection, 'No properties, no collection.' );
		foreach ( $left as $name => $value ) {
			$this->assertStringStartsWith( $value, (string) $this->property( $id, $collection, $name )[0] );
		}
		$this->assertSame( $reported, $this->report()[ Report::DATE_NOT_USED ] ?? array() );
	}

	public function data_dates(): array {
		$madrid = 'Europe/Madrid';
		return array(
			'Mem'                    => array( "created_at: 2026-05-02T09:12:00Z\nupdated_at: 2026-06-11T18:40:00.123Z", $madrid, '2026-05-02 09:12:00', '2026-06-11 18:40:00' ),
			'Joplin'                 => array( "created: 2019-05-01 16:54:00Z\nupdated: 2019-05-02 16:54:00Z", $madrid, '2019-05-01 16:54:00', '2019-05-02 16:54:00' ),
			'another time zone'      => array( "created: 2026-05-02T09:12:00+09:00\nmodified: '2026-05-02T09:12:00-0330'", $madrid, '2026-05-02 00:12:00', '2026-05-02 12:42:00' ),
			'the site clock'         => array( "created: 2026-01-02 09:12\nmodified: 2026-07-02T09:12:30", $madrid, '2026-01-02 08:12:00', '2026-07-02 07:12:30' ),
			'only a day'             => array( "created: 2026-07-02\nmodified: 2026-07-03", 'America/New_York', '2026-07-02 04:00:00', '2026-07-03 04:00:00' ),
			'Linter'                 => array( "date created: Saturday, May 2nd 2026, 9:12:00 am\ndate modified: Sunday, May 3rd 2026, 9:12:00 pm", $madrid, '2026-05-02 07:12:00', '2026-05-03 19:12:00' ),
			'only created'           => array( 'Created-At: 2026-05-02T09:12:00Z', 'UTC', '2026-05-02 09:12:00', null ),
			'only edited'            => array( 'updated_at: 2026-05-02T09:12:00Z', 'UTC', '2026-05-02 09:12:00', null ),
			'edited before created'  => array( "created: 2026-05-02T09:12:00Z\nupdated: 2026-04-02T09:12:00Z", 'UTC', '2026-05-02 09:12:00', null ),
			'two names, same date'   => array( "created_at: 2026-05-02T11:12:00+02:00\ncreated: 2026-05-02T09:12:00Z", 'UTC', '2026-05-02 09:12:00', null ),
			'two names, two dates'   => array( "created_at: 2025-01-01T00:00:00Z\ncreated: 2026-05-02T09:12:00Z", 'UTC', '2026-05-02 09:12:00', null, array( 'created_at' => '2025-01-01' ) ),
			'one that is not a date' => array( "created: 2026-05-02T09:12:00Z\nupdated: last spring", 'UTC', '2026-05-02 09:12:00', null, array( 'updated' => 'last spring' ), array( 'updated' ) ),
			'a day that is not'      => array( "created: 2026-05-02T09:12:00Z\nupdated: '2026-02-30'", 'UTC', '2026-05-02 09:12:00', null, array( 'updated' => '2026-02-30' ), array( 'updated' ) ),
			'one still to come'      => array( "created: 2026-05-02T09:12:00Z\nupdated: 2999-01-01", 'UTC', '2026-05-02 09:12:00', null, array( 'updated' => '2999-01-01' ), array( 'updated' ) ),
			'the day of something'   => array( "created: 2026-05-02T09:12:00Z\ndate: 2026-05-09", 'UTC', '2026-05-02 09:12:00', null, array( 'date' => '2026-05-09' ) ),
		);
	}

	public function test_a_clock_hours_ahead_of_the_site_means_now(): void {
		$today = gmdate( 'Y-m-d' );
		$ahead = gmdate( 'Y-m-d H:i:s', time() + 5 * HOUR_IN_SECONDS );
		$later = gmdate( 'Y-m-d H:i:s', time() + 2 * DAY_IN_SECONDS );
		$this->import(
			array(
				'Ahead.md' => "---\ncreated: $ahead\nupdated: $ahead\n---\nHello",
				'Later.md' => "---\ncreated: $today\nupdated: $later\n---\nHello",
				'Zoned.md' => "---\ncreated: $today\nupdated: {$ahead}Z\n---\nHello",
			)
		);

		$post = get_post( $this->document( 'Ahead' ) );
		$this->assertSame( 'private', $post->post_status );
		$this->assertSame( '1', get_post_meta( $post->ID, Document::CREATED_BEFORE_IMPORT_META, true ) );
		$this->assertEqualsWithDelta( time(), strtotime( $post->post_date_gmt . ' UTC' ), 60 );
		$this->assertEqualsWithDelta( time(), strtotime( $post->post_modified_gmt . ' UTC' ), 60 );
		$this->assertSame( array( 'updated', 'updated' ), $this->report()[ Report::DATE_NOT_USED ] );
		$this->assertSame( array(), $this->property( $post->ID, $this->document( 'Properties' ), 'updated' ) );
		foreach ( array( 'Later', 'Zoned' ) as $title ) {
			$this->assertCount( 1, $this->property( $this->document( $title ), $this->document( 'Properties' ), 'updated' ), $title );
		}
	}

	public function test_history_starts_with_the_document_as_it_came(): void {
		$throttle = new RevisionThrottle();
		$throttle->register();
		$versions = array();
		$note     = function ( int $version, int $id ) use ( &$versions ): void {
			$versions[ get_post( $id )->post_title ][] = array( get_post( $version )->post_content, $this->property( $id, $this->document( 'Properties' ), 'tags' ) );
		};
		add_action( '_wp_put_post_revision', $note, 10, 2 );
		try {
			$this->import( $this->vault() );
			$this->import( $this->vault() );
		} finally {
			remove_action( '_wp_put_post_revision', $note );
			remove_filter( 'wp_save_post_revision_post_has_changed', array( $throttle, 'throttle_revision' ), 10 );
			remove_filter( 'wp_save_post_revision_post_has_changed', array( $throttle, 'meta_changed' ), 10 );
			add_filter( 'wp_save_post_revision_post_has_changed', 'wp_check_revisioned_meta_fields_have_changed', 10, 3 );
			remove_filter( 'wp_revisions_to_keep', array( $throttle, 'cap_revisions' ), 10 );
			remove_filter( 'wp_insert_post_data', array( $throttle, 'keep_revision_start' ), 10 );
			remove_action( '_wp_put_post_revision', array( $throttle, 'settle_revision' ), 20 );
			remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $throttle, 'before_editor_save' ), 100 );
			remove_action( 'rest_after_insert_' . Document::POST_TYPE, array( $throttle, 'keep_new_document' ), 100 );
		}

		$this->assertSame( array( 1, 1 ), array( count( $versions['Lisbon'] ), count( $versions['Bread'] ) ) );
		$this->assertCount( 2, $versions, 'The pages that hold them have nothing of their own to keep.' );
		list( $text, $tags ) = $versions['Lisbon'][0];
		$this->assertStringContainsString( 'Eat', $text );
		$this->assertSame( array( 'reading', 'travel' ), $tags, 'With its properties.' );
	}

	public function test_a_date_that_cannot_be_used_is_reported_without_properties_too(): void {
		$this->import( array( 'Idea.md' => "---\ncreated: someday\n---\nHello", 'Other.md' => 'x' ), false ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound

		$this->assertSame( array( 'created' ), $this->report()[ Report::DATE_NOT_USED ] );
		$this->assertEqualsWithDelta( time(), strtotime( get_post( $this->document( 'Idea' ) )->post_date_gmt . ' UTC' ), 60 );
		$this->assertSame( '', get_post_meta( $this->document( 'Idea' ), Document::CREATED_BEFORE_IMPORT_META, true ) );
	}

	public function test_only_people_who_edit_an_imported_document_see_when_that_was(): void {
		$this->import( $this->vault() );
		$lisbon = $this->document( 'Lisbon' );
		$made   = (int) wp_insert_post( array( 'post_type' => Document::POST_TYPE, 'post_title' => 'Made here', 'post_status' => 'private' ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$read   = static function ( int $id, string $context ): array {
			$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents/' . $id );
			$request->set_param( 'context', $context );
			$response = new WP_REST_Response( array() );
			return ( new RowsController() )->filter_rest_prepare_row( $response, get_post( $id ), $request )->get_data();
		};

		$this->assertEqualsWithDelta( time(), strtotime( $read( $lisbon, 'edit' )['imported_at'] ), 60 );
		$this->assertStringStartsWith( '2024-05-06T07:08:09', $read( $lisbon, 'edit' )['created_at'] );
		$this->assertTrue( $read( $lisbon, 'edit' )['created_before_import'] );
		$this->assertFalse( $read( $this->document( 'Bread' ), 'edit' )['created_before_import'] );
		$this->assertArrayNotHasKey( 'created_before_import', $read( $lisbon, 'view' ) );
		$this->assertArrayNotHasKey( 'imported_at', $read( $lisbon, 'view' ) );
		$this->assertArrayNotHasKey( 'imported_at', $read( $made, 'edit' ) );
		foreach ( array( 'Export', 'Trips', 'Properties' ) as $holder ) {
			$this->assertEqualsWithDelta( time(), strtotime( $read( $this->document( $holder ), 'edit' )['imported_at'] ), 60, $holder );
			$this->assertFalse( $read( $this->document( $holder ), 'edit' )['created_before_import'], $holder );
		}
	}

	public function test_importing_again_leaves_every_date_as_it_was(): void {
		$files              = $this->vault();
		$files['Dated.md']  = "---\ncreated_at: 2025-01-01T00:00:00Z\nupdated_at: 2025-02-01T00:00:00Z\ntags: [a]\n---\nText";
		$files['Edited.md'] = $files['Dated.md'];
		$this->import( $files, false );
		$dated  = $this->document( 'Dated' );
		$edited = $this->document( 'Edited' );
		foreach ( array( $dated, $edited ) as $id ) {
			update_post_meta( $id, Document::IMPORTED_META, '2026-01-01 10:00:00' );
		}
		wp_update_post( array( 'ID' => $edited, 'post_content' => 'Mine' ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$now = get_post( $edited )->post_modified_gmt;
		$this->assertEqualsWithDelta( time(), strtotime( $now . ' UTC' ), 60, 'An edit moves it.' );

		// The second one adds the properties to them; the third, nothing.
		$this->import( $files );
		$this->import( $files );

		$this->assertSame( array( '2025-01-01 00:00:00', '2025-02-01 00:00:00' ), array( get_post( $dated )->post_date_gmt, get_post( $dated )->post_modified_gmt ) );
		$this->assertSame( $now, get_post( $edited )->post_modified_gmt );
		$this->assertSame( array( $this->document( 'Properties' ) ), ( new Documents() )->membership_ids( $dated ) );
		foreach ( array( $dated, $edited ) as $id ) {
			$this->assertSame( '2026-01-01 10:00:00', get_post_meta( $id, Document::IMPORTED_META, true ) );
		}
	}

	public function test_importing_sends_nothing(): void {
		$sent = 0;
		$note = static function () use ( &$sent ): bool {
			++$sent;
			return true;
		};
		add_filter( 'pre_wp_mail', $note );
		$this->import( $this->vault() );
		remove_filter( 'pre_wp_mail', $note );

		$this->assertSame( 0, $sent );
	}

	public function test_collections_a_document_goes_in_are_not_a_property(): void {
		$files = array(
			'notes/Both.md'        => "---\ncollections: [Ideas, Lost]\n---\nHello",
			'notes/In.md'          => "---\ncollections:\n  - ideas\n---\nHello",
			'notes/Nowhere.md'     => "---\ncollections: [Lost]\n---\nHello",
			'collections/Ideas.md' => "# Ideas\n\n- [In](../notes/In.md)\n",
			'export-report.md'     => 'Exported 3 notes',
		);
		$this->import( $files );

		$ideas      = $this->document( 'Ideas' );
		$properties = $this->document( 'Properties' );
		$this->assertSame( array( $ideas ), ( new Documents() )->membership_ids( $this->document( 'In' ) ) );
		$this->assertEqualsCanonicalizing( array( $ideas, $properties ), ( new Documents() )->membership_ids( $this->document( 'Both' ) ), 'It names the collection, even if the collection doesn’t name it.' );
		$this->assertSame( array( 'Lost' ), $this->property( $this->document( 'Both' ), $properties, 'collections' ) );
		$this->assertSame( array( 'Lost' ), $this->property( $this->document( 'Nowhere' ), $properties, 'collections' ) );

		$this->start_over();
		unset( $files['notes/Both.md'], $files['notes/Nowhere.md'] );
		$this->import( $files );
		$this->assertSame( 0, $this->document( 'Properties' ) );
	}

	public function test_a_collection_that_cannot_be_read_stays_as_a_property(): void {
		$this->import(
			array(
				'notes/In.md'          => "---\ncollections: [Ideas]\n---\nHello",
				'notes/Two.md'         => 'Hello',
				'collections/Ideas.md' => "\x00\x01B",
				'collections/Good.md'  => "# Good\n\n- [Two](../notes/Two.md)\n",
				'export-report.md'     => 'Exported 2 notes',
			)
		);
		$this->assertSame( array( 'Ideas' ), $this->property( $this->document( 'In' ), $this->document( 'Properties' ), 'collections' ) );
	}

	public function test_importing_again_makes_nothing_twice_and_keeps_edits(): void {
		$this->import( $this->vault() );
		$before = array_values( $this->ids() );
		$lisbon = $this->document( 'Lisbon' );
		wp_update_post(
			array(
				'ID'           => $lisbon,
				'post_title'   => 'Lisboa',
				'post_content' => '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->',
			)
		);

		$again = $this->import( $this->vault() );

		$this->assertSame( $before, array_values( $this->ids() ) );
		$this->assertSame( 0, $again['progress']['created'] );
		$this->assertSame( 'Lisboa', get_post( $lisbon )->post_title );
		$this->assertStringContainsString( 'Mine', $this->content( $lisbon ) );
		$this->assertCount( 1, $this->attachments() );
	}

	public function test_importing_again_brings_in_what_changed_next_to_what_was_there(): void {
		$files = $this->vault() + array( 'Porto.md' => 'Port', 'Rome.md' => 'Pasta' ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$this->import( $files );
		$before                    = $this->ids();
		$files['Recipes/Bread.md'] = 'Rye';
		$files['Recipes/Soup.md']  = 'Water';

		$again = $this->import( $files );

		$this->assertSame( 2, $again['progress']['created'] );
		$this->assertCount( count( $before ) + 2, $this->ids() );
		$this->assertSame( array(), array_diff( $before, $this->ids() ) );
		$this->assertSame( get_post( $before['Bread'] )->post_parent, get_post( $this->document( 'Soup' ) )->post_parent );
	}

	/**
	 * Something in common isn't the same export.
	 *
	 * @dataProvider data_in_common
	 * @param string $text Text of the file that's in both.
	 */
	public function test_an_import_with_little_in_common_with_another_stands_alone( string $text ): void {
		$this->import( array( 'Untitled.md' => $text, 'Recipes/Soup.md' => 'Water' ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$before = $this->ids();

		$other = $this->import( array( 'Untitled.md' => $text, 'Plans.md' => 'Plans', 'Team.md' => 'Team' ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound

		$this->assertSame( 3, $other['progress']['created'] );
		$this->assertSame( 0, $other['progress']['already'] );
		$this->assertSame( array(), array_diff( $before, $this->ids() ) );
		$this->assertSame( array( 'Plans' => array(), 'Team' => array(), 'Untitled' => array() ), $this->tree( get_post( $this->document( 'Plans' ) )->post_parent ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
	}

	public function data_in_common(): array {
		return array(
			'an empty file' => array( '' ),
			'blank lines'   => array( "\n\n" ),
			'a license'     => array( 'Do what you want with this.' ),
		);
	}

	public function test_empty_files_do_not_count_as_something_in_common(): void {
		$empty = array( 'A.md' => '', 'B.md' => '', 'C.md' => '' ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$this->import( $empty + array( 'Soup.md' => 'Water' ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound

		$this->assertSame( 4, $this->import( $empty + array( 'Plans.md' => 'Plans' ) )['progress']['created'] ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$this->start_over();
		$this->import( $empty );
		$this->assertSame( 3, $this->import( $empty )['progress']['already'], 'With nothing else to go by, they do.' );
	}

	public function test_documents_someone_cannot_edit_are_not_theirs_to_reuse(): void {
		$this->import( $this->vault() );
		$idea = array( 'Idea.md' => 'Hello' );
		$this->run_import( $this->upload_loose( $idea )['id'] );
		$before = $this->ids();
		wp_set_current_user( $this->create_user( 'author' ) );

		$theirs = $this->import( $this->vault(), false )['progress'];

		$this->assertSame( array( 4, 0, false ), array( $theirs['created'], $theirs['already'], $theirs['by_others'] ) );
		$alone = $this->run_import( $this->upload_loose( $idea )['id'] )['progress'];
		$this->assertSame( array( 1, 0 ), array( $alone['created'], $alone['already'] ), 'Nor one without a page that holds it.' );
		$this->assertSame( array(), array_diff( $before, $this->ids() ) );
	}

	public function test_says_when_someone_else_imported_everything_before(): void {
		$this->import( $this->vault() );
		$this->assertFalse( $this->import( $this->vault() )['progress']['by_others'] );
		wp_set_current_user( $this->create_user( 'editor' ) );

		$again = $this->import( $this->vault() )['progress'];

		$this->assertSame( array( 0, 4, true ), array( $again['created'], $again['already'], $again['by_others'] ) );
	}

	public function test_a_page_in_the_trash_is_not_used_again(): void {
		$this->import( $this->vault() );
		$first = $this->ids();
		foreach ( $first as $id ) {
			wp_trash_post( $id );
		}

		$this->import( $this->vault() );

		$this->assertSame( array(), array_intersect( $first, $this->ids() ) );
		$this->assertCount( count( $first ), $this->ids() );
	}

	/**
	 * A request can die anywhere. Whatever it was doing, the next one has to
	 * end up with the same documents: none missing, none twice.
	 */
	public function test_a_request_that_dies_anywhere_loses_and_repeats_nothing(): void {
		$this->assertGreaterThan( 50, $this->die_everywhere( static function (): void {} ) );
	}

	public function test_a_request_that_dies_while_adding_what_was_left_out_loses_nothing(): void {
		$deaths = $this->die_everywhere(
			function (): void {
				$this->import( $this->vault(), false );
			}
		);
		$this->assertGreaterThan( 10, $deaths );
	}

	public function test_a_request_that_dies_loses_no_date_and_no_collection(): void {
		$files = array(
			'notes/In.md'          => "---\ncreated_at: 2024-01-01T00:00:00Z\nupdated_at: 2024-02-01T00:00:00Z\ncollections: [Ideas, Lost]\n---\nHello",
			'collections/Ideas.md' => "# Ideas\n\nNothing listed.\n",
			'collections/More.md'  => "# More\n\n- [In](../notes/In.md)\n",
			'export-report.md'     => 'Exported 1 note',
		);
		$this->assertGreaterThan( 30, $this->die_everywhere( static function (): void {}, $files ) );
		$this->assertStringContainsString( '"2024-01-01 00:00:00 2024-02-01 00:00:00"', $this->snapshot() );
		$this->assertCount( 3, ( new Documents() )->membership_ids( $this->document( 'In' ) ) );
	}

	/**
	 * Imports the vault with a request that dies at every step it can, and
	 * checks that the next one ends up with what an import with no trouble
	 * makes.
	 *
	 * @param callable   $prepare Leaves the site as it is before the import.
	 * @param array|null $files   Files to import instead of the vault.
	 * @return int Times it died.
	 */
	private function die_everywhere( callable $prepare, ?array $files = null ): int {
		$files ??= $this->vault();
		$prepare();
		$this->import( $files );
		$whole = $this->snapshot();
		$hooks = array( 'wp_insert_post', 'updated_option', 'add_attachment', 'added_post_meta', 'updated_post_meta', 'deleted_post_meta', 'set_object_terms' );

		for ( $at = 1; $at < 2000; $at++ ) {
			$this->start_over();
			$prepare();
			$upload = $this->upload( $files );
			$left   = $at;
			$die    = static function () use ( &$left ): void {
				if ( 0 === --$left ) {
					throw new \RuntimeException( 'Died' );
				}
			};
			foreach ( $hooks as $hook ) {
				add_action( $hook, $die, 99, 0 );
			}
			$died = false;
			try {
				$this->run_import( $upload['id'] );
			} catch ( \RuntimeException $error ) {
				$died = true;
			}
			foreach ( $hooks as $hook ) {
				remove_action( $hook, $die, 99 );
			}
			if ( ! $died ) {
				break;
			}
			// Every request starts by registering the properties there are.
			foreach ( Document::collection_field_ids( $this->document( 'Properties' ) ) as $field ) {
				Document::register_meta_of_field( $field );
			}
			$done = $this->run_import( $upload['id'] );
			$this->assertSame( 'done', $done['status'], "Died at $at" );
			$this->assertSame( $whole, $this->snapshot(), "Died at $at" );
			$this->assertLeftNothingBehind( $done['id'] );
		}
		return $at - 1;
	}

	public function test_what_the_files_say_at_their_top_can_be_left_out(): void {
		$done = $this->import( $this->vault(), false );

		$this->assertSame(
			array(
				'Export' => array(
					'Recipes' => array( 'Bread' => array() ),
					'Trips'   => array( 'Lisbon' => array() ),
				),
			),
			$this->tree()
		);
		$lisbon = $this->document( 'Lisbon' );
		$this->assertSame( array(), ( new Documents() )->membership_ids( $lisbon ) );
		$this->assertStringContainsString( '🧳', (string) get_post_meta( $lisbon, DocumentIdentity::META_KEY, true ), 'What isn’t a property still comes in.' );
		$this->assertSame(
			array(
				'names'    => array( 'tags', 'stars' ),
				'left_out' => 2,
				'kept'     => 0,
				'added'    => 0,
			),
			$done['progress']['properties']
		);
		$this->assertArrayNotHasKey( Report::PROPERTY_NOT_IMPORTED, $this->report() );
	}

	public function test_collections_come_in_without_the_properties(): void {
		$books = $this->club();

		$this->import(
			array(
				'notes/Idea.md'        => "---\ntags: [x]\n---\nHello",
				'notes/Read.md'        => "---\ntraits: [Club]\n---\nHello",
				'collections/Ideas.md' => "# Ideas\n\n- [Idea](../notes/Idea.md)\n",
				'export-report.md'     => 'Exported 2 notes',
			),
			false
		);

		$this->assertSame( array( $this->document( 'Ideas' ) ), ( new Documents() )->membership_ids( $this->document( 'Idea' ) ) );
		$this->assertSame( array( $books ), ( new Documents() )->membership_ids( $this->document( 'Read' ) ) );
	}

	public function test_importing_again_adds_what_was_left_out_and_keeps_edits(): void {
		$this->import( $this->vault(), false );
		$before = $this->ids();
		$lisbon = $this->document( 'Lisbon' );
		wp_update_post(
			array(
				'ID'           => $lisbon,
				'post_title'   => 'Lisboa',
				'post_content' => '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->',
			)
		);

		$again = $this->import( $this->vault() );

		$this->assertSame( 0, $again['progress']['created'] );
		$this->assertSame( 2, $again['progress']['properties']['added'] );
		$this->assertCount( count( $before ) + 1, $this->ids(), 'Only the collection is new.' );
		$this->assertSame( 'Lisboa', get_post( $lisbon )->post_title );
		$this->assertStringContainsString( 'Mine', $this->content( $lisbon ) );
		$this->assertSame( array( 'reading', 'travel' ), $this->property( $lisbon, $this->document( 'Properties' ), 'tags' ) );
		$this->assertLeftNothingBehind( $again['id'] );

		// What someone does with them after that is theirs.
		$collection = $this->document( 'Properties' );
		foreach ( Document::collection_field_ids( $collection ) as $field ) {
			delete_post_meta( $lisbon, 'field-' . $field );
		}
		$third = $this->import( $this->vault() );
		$this->assertSame( 0, $third['progress']['properties']['added'] );
		$this->assertSame( array(), $this->property( $lisbon, $collection, 'tags' ) );
	}

	public function test_what_came_in_with_properties_keeps_them(): void {
		$this->import( $this->vault() );
		$before = $this->snapshot();
		$files  = $this->vault();
		$again  = $this->import( $files, false );
		$this->assertSame( $before, $this->snapshot() );
		$this->assertSame( 2, $again['progress']['properties']['kept'] );
		$this->assertSame( 0, $again['progress']['properties']['left_out'] );

		$files['Recipes/Soup.md'] = "---\ntags: [food]\n---\nWater";
		$mixed                    = $this->import( $files, false );
		$this->assertSame( 2, $mixed['progress']['properties']['kept'] );
		$this->assertSame( 1, $mixed['progress']['properties']['left_out'] );
		$this->assertSame( array(), ( new Documents() )->membership_ids( $this->document( 'Soup' ) ) );
	}

	public function test_an_import_goes_on_with_the_choice_it_started_with(): void {
		$this->seconds = 0;
		$upload        = $this->upload( $this->vault() );
		$this->request( 'POST', '/' . $upload['id'] . '/import', array( 'properties' => false ) );

		$done = $this->run_import( $upload['id'] );

		$this->assertSame( 2, $done['progress']['properties']['left_out'] );
		$this->assertSame( 0, $this->document( 'Properties' ) );
	}

	public function test_loose_files_name_their_collection_too(): void {
		$one = $this->upload_loose( array( 'Idea.md' => "---\ntags: [x]\n---\nHello" ) );
		$this->assertSame( 'Markdown files properties', $one['summary']['collection'] );
		$this->run_import( $one['id'] );
		$this->assertSame( array( $this->document( 'Properties' ) ), ( new Documents() )->membership_ids( $this->document( 'Idea' ) ) );
	}

	public function test_a_file_that_always_ends_the_request_is_left_out_and_reported(): void {
		$upload = $this->upload( $this->vault() );
		$die    = static function ( array $file ): array {
			throw new \RuntimeException( 'Died on ' . esc_html( $file['name'] ) );
		};
		add_filter( 'wp_handle_sideload_prefilter', $die );
		$deaths = 0;
		for ( $i = 0; $i < 10; $i++ ) {
			try {
				$done = $this->run_import( $upload['id'] );
				break;
			} catch ( \RuntimeException $error ) {
				++$deaths;
			}
		}
		remove_filter( 'wp_handle_sideload_prefilter', $die );

		$this->assertSame( 2, $deaths );
		$this->assertSame( 'done', $done['status'] );
		$this->assertContains( 'map.png', $this->report()[ Report::FILE_NOT_COPIED ] );
		$this->assertStringContainsString( 'data-crtxt-mention', $this->content( $this->document( 'Lisbon' ) ) );
	}

	public function test_a_file_that_always_ends_the_reading_is_left_out_and_reported(): void {
		$club   = $this->club();
		$files  = array(
			'First.md'  => "---\ntags: [one]\n---\nHello",
			'Middle.md' => "---\ntraits: [Club]\n---\nHello",
			'Then.md'   => "---\ntags: [two]\n---\nHello",
		);
		$deaths = 0;
		$die    = static function ( array $caps, string $cap, int $user, array $args ) use ( $club, &$deaths ): array {
			if ( ( $args[0] ?? 0 ) === $club ) {
				++$deaths;
				throw new \RuntimeException( 'Died' );
			}
			return $caps;
		};
		add_filter( 'map_meta_cap', $die, 10, 4 );
		$ready = null;
		for ( $i = 0; null === $ready && $i < 10; $i++ ) {
			try {
				$ready = 0 === $i ? $this->upload( $files ) : $this->unpack( $this->request( 'GET', '/current' )->get_data()['id'] )->get_data();
			} catch ( \RuntimeException $error ) {
				continue;
			}
		}
		remove_filter( 'map_meta_cap', $die, 10 );

		$this->assertSame( 2, $deaths );
		$this->assertSame( 'ready', $ready['status'] );
		$this->assertSame(
			array(
				array(
					'path' => 'Middle.md',
					'why'  => 'not_finished',
				),
			),
			$ready['summary']['unreadable']
		);
		$this->assertSame( 2, $ready['summary']['documents'] );
		$this->assertSame( 2, $ready['summary']['with_properties'] );

		$this->assertSame( 'done', $this->run_import( $ready['id'] )['status'] );
		$this->assertSame( array( 'Middle.md' ), $this->report()[ Report::UNREADABLE ] );
		$this->assertSame( 'not_finished', $this->causes( Report::UNREADABLE )['Middle.md'] );
		$this->assertSame( 0, $this->document( 'Middle' ) );
		$this->assertGreaterThan( 0, $this->document( 'Then' ) );
	}

	public function test_a_file_that_ends_the_request_when_read_again_is_reported(): void {
		$upload = $this->upload(
			array(
				'Idea.md'  => 'Hello',
				'Other.md' => 'Hello',
			)
		);
		$option = 'cortext_markdown_import_' . $upload['id'];
		$deaths = 0;
		// Dies between reading the file and converting its text.
		$die = function ( array $caps, string $cap, int $user, array $args ) use ( $option, &$deaths ): array {
			$phase = get_option( $option )['import']['phase'] ?? '';
			if ( 'edit_post' === $cap && 'write' === $phase && 'Idea' === get_post( $args[0] )->post_title ) {
				++$deaths;
				throw new \RuntimeException( 'Died' );
			}
			return $caps;
		};
		add_filter( 'map_meta_cap', $die, 10, 4 );
		$done = null;
		for ( $i = 0; null === $done && $i < 10; $i++ ) {
			try {
				$done = $this->run_import( $upload['id'] );
			} catch ( \RuntimeException $error ) {
				continue;
			}
		}
		remove_filter( 'map_meta_cap', $die, 10 );

		$this->assertSame( 2, $deaths );
		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( array( 'Idea.md' ), $this->report()[ Report::SAVE_FAILED ] );
		$this->assertStringContainsString( 'Hello', get_post( $this->document( 'Other' ) )->post_content );
	}

	public function test_a_closed_tab_picks_up_where_it_was(): void {
		$this->seconds = 0;
		$upload        = $this->upload( $this->vault() );
		for ( $i = 0; $i < 4; $i++ ) {
			$this->request( 'POST', '/' . $upload['id'] . '/import' );
		}

		$current = $this->request( 'GET', '/current' )->get_data();

		$this->assertSame( $upload['id'], $current['id'] );
		$this->assertSame( 'importing', $current['status'] );
		$this->assertSame( 'done', $this->run_import( $current['id'] )['status'] );
	}

	public function test_what_someone_writes_while_it_runs_is_kept(): void {
		$this->seconds = 0;
		$upload        = $this->upload( $this->vault() );
		do {
			$now = $this->request( 'POST', '/' . $upload['id'] . '/import' )->get_data();
		} while ( 'write' !== $now['progress']['phase'] );
		$mine = $this->document( 'Lisbon' );
		wp_update_post(
			array(
				'ID'           => $mine,
				'post_content' => '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->',
			)
		);

		$this->run_import( $upload['id'] );

		$this->assertStringContainsString( 'Mine', $this->content( $mine ) );
		foreach ( array( Importer::META_SOURCE, Importer::META_ROOT, Importer::META_PENDING, Document::IMPORTED_META ) as $mark ) {
			$this->assertFalse( metadata_exists( 'post', $mine, $mark ), $mark );
		}
		$titled = array_filter( $this->documents(), static fn( $post ): bool => 'Lisbon' === $post->post_title );
		$this->assertCount( 2, $titled );
	}

	public function test_dropping_an_import_halfway_says_so(): void {
		$this->seconds = 0;
		$upload        = $this->upload( $this->vault() );
		for ( $i = 0; $i < 4; $i++ ) {
			$this->request( 'POST', '/' . $upload['id'] . '/import' );
		}
		$made = $this->ids();

		$this->assertSame( 204, $this->request( 'DELETE', '/' . $upload['id'] )->get_status() );

		$this->assertSame( $made, $this->ids() );
		$this->assertNull( $this->request( 'GET', '/current' )->get_data() );
		$reports = get_option( ReportStore::OPTION );
		$this->assertCount( 1, $reports );
		$this->assertSame( 'error', reset( $reports )['status'] );

		// All but the page that holds them, whether or not their text is in.
		$halfway = count( array_filter( $made, static fn( int $id ): bool => '' !== get_post_meta( $id, Importer::META_PENDING, true ) ) );
		$again   = $this->import( $this->vault() );
		$this->assertGreaterThan( 0, $halfway );
		$this->assertSame( count( $made ) - 1 - $halfway, $again['progress']['already'], 'Finishing one counts as bringing it in.' );
		$this->assertSame( array(), array_diff( $made, $this->ids() ) );
		$this->assertCount( 6, $this->ids() );
	}

	public function test_loose_files_make_the_same_documents_as_a_zip(): void {
		$this->import( $this->vault() );
		$zipped = $this->snapshot();
		$this->start_over();

		$upload = $this->upload_loose( $this->vault() );
		$this->run_import( $upload['id'] );

		$this->assertSame( $zipped, $this->snapshot( 'Markdown files' ) );
	}

	public function test_a_single_file_comes_in_by_itself(): void {
		$upload = $this->upload_loose( array( 'Idea.md' => "# Idea\n\nHello" ) );
		$this->run_import( $upload['id'] );

		$this->assertSame( array( 'Idea' => array() ), $this->tree() );
		$this->assertStringContainsString( 'Hello', $this->content( $this->document( 'Idea' ) ) );

		$imports = get_option( ReportStore::OPTION );
		$this->assertSame( $this->document( 'Idea' ), reset( $imports )['document_id'] );
	}

	public function test_an_empty_file_makes_an_empty_document(): void {
		$upload = $this->upload_loose( array( 'Empty.md' => '' ) );
		$done   = $this->run_import( $upload['id'] );

		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( '', $done['progress']['title'] );
		$this->assertSame( array( 'Empty' => array() ), $this->tree() );
	}

	/**
	 * Whoever can post any HTML didn't write these files.
	 *
	 * @dataProvider data_roles
	 * @param string $role Role.
	 */
	public function test_names_and_values_come_in_as_text( string $role ): void {
		wp_set_current_user( $this->create_user( $role ) );
		$bad = '<img src=x onerror=alert(1)>';
		$this->import(
			array(
				"$bad folder/$bad file.md" => "---\n\"$bad kind\": \"$bad value\"\ntags: [\"$bad tag\"]\ncortext_traits: [\"$bad trait\"]\n---\nText [[Html]] ![$bad alt]($bad.png)",
				"$bad folder/$bad.png"     => $this->pixel(),
				'Html.md'                  => "---\ntitle: Using <div> & \"quotes\" in HTML\n---\nText",
				'Script.md'                => "---\ntitle: \"<script>alert(2)</script>Hi\"\n---\nText",
			)
		);

		$titles = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			$titles[] = $post->post_title;
			$this->assertDoesNotMatchRegularExpression( '/<(?:img|script|div)/i', $post->post_title . $post->post_excerpt, $post->post_type );
			$html = (string) preg_replace( '/<!--.*?-->/s', '', $post->post_content );
			$this->assertDoesNotMatchRegularExpression( '/<[^>]+\son\w+\s*=|<script/i', $html );
			$this->assertStringNotContainsString( '&amp;lt;', $html );
		}
		$this->assertContains( 'Using &lt;div&gt; &amp; "quotes" in HTML', $titles );
		$this->assertContains( '&lt;script&gt;alert(2)&lt;/script&gt;Hi', $titles );
		$document = $this->document( '&lt;img src=x onerror=alert(1)&gt; file' );
		$this->assertGreaterThan( 0, $document );
		$this->assertSame( array( "$bad value" ), $this->property( $document, $this->document( 'Properties' ), 'kind' ), 'The value of a property whose name is cleaned.' );
	}

	public function data_roles(): array {
		return array(
			'administrator' => array( 'administrator' ),
			'editor'        => array( 'editor' ),
			'author'        => array( 'author' ),
		);
	}

	public function test_files_that_can_carry_a_script_stay_out_where_the_site_takes_them(): void {
		$allow = static fn( array $types ): array => $types + array( 'svg' => 'image/svg+xml', 'html' => 'text/html' ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		add_filter( 'upload_mimes', $allow );
		$this->import(
			array(
				'A.md'      => '![](pic.svg) [page](page.html) ![](map.png)',
				'pic.svg'   => '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
				'page.html' => '<script>alert(1)</script>',
				'map.png'   => $this->pixel(),
			)
		);
		remove_filter( 'upload_mimes', $allow );

		$this->assertCount( 1, $this->attachments() );
		$this->assertSame( array( 'pic.svg', 'page.html' ), $this->report()[ Report::FILE_NOT_COPIED ] );
	}

	public function test_what_a_photo_says_about_itself_is_cleaned(): void {
		$says = static fn(): array => array( 'title' => 'Sea', 'alt' => '', 'caption' => 'Sea <script>alert(1)</script><b onclick="alert(2)">view</b>' ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		add_filter( 'wp_read_image_metadata', $says );
		add_filter( 'pre_wp_read_image_metadata', $says );
		$this->import( array( 'A.md' => '![](map.png)', 'map.png' => $this->pixel() ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		remove_filter( 'wp_read_image_metadata', $says );
		remove_filter( 'pre_wp_read_image_metadata', $says );

		$photo = get_post( $this->attachments()[0] );
		$this->assertStringContainsString( 'view', $photo->post_content );
		$this->assertDoesNotMatchRegularExpression( '/<script|onclick/', $photo->post_content );
	}

	public function test_scripts_do_not_come_in(): void {
		$this->import(
			array(
				'Bad.md'  => "<script>alert(1)</script>\n\n<img src=\"x\" onerror=\"alert(2)\">\n\n[link](javascript:alert(3))\n\nText <b onclick=\"alert(4)\">bold</b>\n\n```block\n<!-- wp:html --><p onmouseover=\"alert(5)\">Box</p><script>alert(6)</script><!-- /wp:html -->\n```",
				'Good.md' => 'Fine',
			)
		);

		$text = $this->content( $this->document( 'Bad' ) );
		$this->assertStringContainsString( 'bold', $text );
		$this->assertStringNotContainsString( '<script', $text );
		// A comment may hold how the file wrote it, encoded.
		$html = (string) preg_replace( '/<!--.*?-->/s', '', $text );
		$this->assertDoesNotMatchRegularExpression( '/<[^>]+\son\w+\s*=/i', $html );
		$this->assertDoesNotMatchRegularExpression( '/href="\s*javascript:/i', $text );
	}

	public function test_asks_the_network_for_nothing(): void {
		$asked = array();
		$note  = static function ( $answer, $args, $url ) use ( &$asked ) {
			$asked[] = $url;
			return new \WP_Error( 'no_network' );
		};
		add_filter( 'pre_http_request', $note, 1, 3 );

		$this->import(
			array(
				'A.md' => "---\ncover: https://example.com/cover.png\n---\n![](https://example.com/a.png)\n\nhttps://example.com/page",
				'B.md' => '<img src="//example.com/b.png">',
			)
		);
		remove_filter( 'pre_http_request', $note, 1 );

		$this->assertSame( array(), $asked );
		$this->assertSame( array(), $this->attachments() );
	}

	public function test_paths_that_leave_the_folder_write_nothing_outside(): void {
		$ready = $this->upload(
			array(
				'../../outside.md'    => 'Out',
				'/etc/absolute.md'    => 'Out',
				'..\\..\\windows.md'  => 'Out',
				'Fine/../../Sneak.md' => 'Out',
				'Fine/Good.md'        => 'In ![](../../../wp-config.php)',
			)
		);
		$this->run_import( $ready['id'] );

		$this->assertSame( array( '../../outside.md', '/etc/absolute.md', '..\\..\\windows.md', 'Fine/../../Sneak.md' ), $this->report()[ Report::UNREADABLE ] );
		$found = new \RecursiveIteratorIterator( new \RecursiveDirectoryIterator( $this->uploads_dir, \FilesystemIterator::SKIP_DOTS ) );
		foreach ( $found as $file ) {
			$this->assertDoesNotMatchRegularExpression( '/outside|absolute|windows|Sneak|wp-config/', (string) $file );
		}
		$this->assertGreaterThan( 0, $this->document( 'Good' ) );
	}

	/**
	 * Every file comes in when a ZIP file has the same path more than once,
	 * however many requests it takes to unpack.
	 *
	 * @testWith [1000]
	 *           [0]
	 *
	 * @param int $seconds How long each request works for.
	 */
	public function test_files_with_the_same_path_all_come_in( int $seconds ): void {
		$budget = static fn() => $seconds;
		add_filter( 'cortext_markdown_import_seconds', $budget );
		try {
			$path  = $this->archive(
				array(
					'Notes/Day.md'   => 'First',
					'Notes/Da1.md'   => 'Second',
					'Notes/Da2.md'   => 'Third',
					'Notes/Day 2.md' => 'Named so by its owner',
					'Notes/Go.md'    => '[Day](Day.md) and [2](Day%202.md)',
				)
			);
			$bytes = (string) file_get_contents( $path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
			file_put_contents( $path, str_replace( array( 'Notes/Da1.md', 'Notes/Da2.md' ), 'Notes/Day.md', $bytes ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
			$ready = $this->send_zip( $path );
			$this->run_import( $ready['id'] );
		} finally {
			remove_filter( 'cortext_markdown_import_seconds', $budget );
		}

		if ( ! method_exists( ZipArchive::class, 'getStreamIndex' ) ) {
			// Before PHP 8.2 only the first can be read. The others are named.
			$this->assertSame( 3, $ready['summary']['documents'] );
			$this->assertSame( array( 'Notes/Day 3.md', 'Notes/Day 4.md' ), array_column( $ready['summary']['skipped'], 'path' ) );
			$this->assertStringContainsString( 'First', $this->content( $this->document( 'Day' ) ) );
			$this->assertStringContainsString( 'Named so', $this->content( $this->document( 'Day 2' ) ) );
			return;
		}

		$this->assertSame( 5, $ready['summary']['documents'] );
		$this->assertSame( array( 'Day', 'Day 2', 'Day 3', 'Day 4', 'Go' ), array_keys( $this->tree()['Export'] ?? $this->tree() ) );
		$this->assertStringContainsString( 'First', $this->content( $this->document( 'Day' ) ) );
		$this->assertStringContainsString( 'Named so', $this->content( $this->document( 'Day 2' ) ) );
		$this->assertStringContainsString( 'Second', $this->content( $this->document( 'Day 3' ) ) );
		$this->assertStringContainsString( 'Third', $this->content( $this->document( 'Day 4' ) ) );
		$this->assertStringContainsString( 'data-crtxt-mention="' . $this->document( 'Day' ) . '"', $this->content( $this->document( 'Go' ) ) );
	}

	public function test_loose_files_with_the_same_path_all_come_in(): void {
		$list     = array(
			array(
				'path' => 'Day.md',
				'size' => 5,
			),
			array(
				'path' => 'Day.md',
				'size' => 6,
			),
		);
		$response = $this->send( 'FirstSecond', array( 'files' => $list ) );
		$this->run_import( $response->get_data()['id'] );

		$this->assertStringContainsString( 'First', $this->content( $this->document( 'Day' ) ) );
		$this->assertStringContainsString( 'Second', $this->content( $this->document( 'Day 2' ) ) );
	}

	public function test_characters_nobody_sees_in_a_name_do_not_lose_the_file(): void {
		$ready = $this->upload_loose(
			array(
				"A\nB.md"        => 'Two lines',
				"Nul\0.md"       => 'Nul',
				"Folder/Icon\r"  => 'macOS',
				'Folder/Icon.md' => 'Written',
			)
		);
		$this->run_import( $ready['id'] );

		$this->assertSame( 3, $ready['summary']['documents'] );
		$this->assertSame( 0, $ready['summary']['files'] );
		$this->assertStringContainsString( 'Two lines', $this->content( $this->document( 'A B' ) ) );
		$this->assertGreaterThan( 0, $this->document( 'Nul' ) );
	}

	public function test_symbolic_links_and_locked_files_are_left_out_and_said(): void {
		$path = $this->archive(
			array(
				'Good.md'   => 'In',
				'link.md'   => '/etc/passwd',
				'secret.md' => 'Locked',
			)
		);
		$zip  = new ZipArchive();
		$zip->open( $path );
		$zip->setExternalAttributesName( 'link.md', ZipArchive::OPSYS_UNIX, 0120777 << 16 );
		$zip->setEncryptionName( 'secret.md', ZipArchive::EM_AES_256, 'password' );
		$zip->close();

		$ready = $this->send_zip( $path );
		$this->run_import( $ready['id'] );

		$this->assertSame( array( 'link', 'locked' ), array_column( $ready['summary']['skipped'], 'why' ) );
		$this->assertEqualsCanonicalizing( array( 'link.md', 'secret.md' ), $this->report()[ Report::UNREADABLE ] );
		$this->assertSame( 0, $this->document( 'link' ) );
	}

	public function test_a_file_in_another_encoding_says_so(): void {
		$files = array(
			'Good.md'    => 'Hello',
			'Latin.md'   => "---\ntags: [x]\n---\nUn caf\xE9",
			'Little.md'  => "\xFF\xFEH\0i\0",
			'Big.md'     => "\xFE\xFF\0H\0i",
			'Picture.md' => $this->pixel(),
			'Cut.md'     => "caf\xC3\x01",
		);
		$ready = $this->upload( $files );

		$expected = array(
			'Big.md'     => 'encoding',
			'Cut.md'     => 'not_text',
			'Latin.md'   => 'encoding',
			'Little.md'  => 'encoding',
			'Picture.md' => 'not_text',
		);
		$this->assertEquals( $expected, array_column( $ready['summary']['unreadable'], 'why', 'path' ) );
		$this->run_import( $ready['id'] );
		$this->assertEquals( $expected, $this->causes( Report::UNREADABLE ) );
	}

	public function test_a_damaged_file_does_not_stop_the_rest(): void {
		$path  = $this->archive(
			array(
				'Bad.md'  => 'UNIQUE-TEXT-TO-DAMAGE',
				'Good.md' => 'In',
			),
			ZipArchive::CM_STORE
		);
		$bytes = (string) file_get_contents( $path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		file_put_contents( $path, str_replace( 'UNIQUE-TEXT', 'unique-text', $bytes ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents

		$ready = $this->send_zip( $path );
		$this->run_import( $ready['id'] );

		$this->assertSame( array( 'Bad.md' ), $this->report()[ Report::UNREADABLE ] );
		$this->assertGreaterThan( 0, $this->document( 'Good' ) );
		$this->assertSame( 0, $this->document( 'Bad' ) );
	}

	public function test_a_zip_that_unpacks_into_too_much_is_turned_down(): void {
		add_filter( 'cortext_markdown_import_max_bytes', static fn(): int => 20000 );
		$path = $this->archive( array( 'Bomb.md' => str_repeat( 'a', 200000 ) ) );

		$response = $this->send_zip_response( $path );

		$this->assertSame( 400, $response->get_status() );
		$this->assertStringContainsString( 'too much room', $response->get_data()['message'] );
		$this->assertNull( $this->request( 'GET', '/current' )->get_data() );
		$this->assertSame( array(), glob( $this->uploads_dir . '/cortext-imports/*', GLOB_ONLYDIR ) );
	}

	public function test_a_huge_markdown_file_is_said_and_skipped(): void {
		$done = $this->import(
			array(
				'Huge.md' => str_repeat( "line\n", (int) ( MarkdownUpload::MAX_FILE_BYTES / 5 ) + 1 ),
				'Good.md' => 'In',
			)
		);

		$this->assertSame( 1, $done['progress']['lost'] );
		$this->assertSame( array( 'Huge.md' ), $this->report()[ Report::UNREADABLE ] );
	}

	/**
	 * What has nothing to import says why.
	 *
	 * @dataProvider data_turned_down
	 *
	 * @param array  $files   Files in the ZIP.
	 * @param string $message Part of the message.
	 */
	public function test_turns_down_what_it_cannot_import( array $files, string $message ): void {
		$response = $this->send_zip_response( $this->archive( $files ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertStringContainsString( $message, $response->get_data()['message'] );
	}

	/**
	 * ZIP files with nothing to import here.
	 */
	public function data_turned_down(): array {
		return array(
			'no Markdown'       => array( array( 'a.txt' => 'Hello' ), 'no Markdown files' ),
			'Notion’s Markdown' => array( array( 'Page 0123456789abcdef0123456789abcdef.md' => 'Hello' ), 'come from Notion' ),
		);
	}

	public function test_something_that_is_not_a_zip_is_turned_down(): void {
		$path              = wp_tempnam( 'not-a-zip' );
		$this->temporary[] = $path;
		file_put_contents( $path, 'Hello' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents

		$this->assertSame( 400, $this->send_zip_response( $path )->get_status() );
	}

	public function test_more_than_the_site_takes_is_turned_down_before_sending(): void {
		add_filter( 'cortext_markdown_import_max_bytes', static fn(): int => 100 );

		$this->assertSame( 413, $this->request( 'POST', '', array( 'size' => 101 ) )->get_status() );
		$this->assertSame(
			413,
			$this->request(
				'POST',
				'',
				array(
					'files' => array(
						array(
							'path' => 'a.md',
							'size' => 101,
						),
					),
				)
			)->get_status()
		);
	}

	public function test_only_its_owner_and_only_someone_who_can_upload_gets_in(): void {
		$upload = $this->upload( $this->vault() );
		wp_set_current_user( $this->create_user( 'administrator' ) );
		foreach ( array( '/unpack', '/import' ) as $path ) {
			$this->assertSame( 404, $this->request( 'POST', '/' . $upload['id'] . $path )->get_status() );
		}
		$this->assertSame( 404, $this->request( 'DELETE', '/' . $upload['id'] )->get_status() );
		$this->assertNull( $this->request( 'GET', '/current' )->get_data() );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->request( 'POST', '', array( 'size' => 10 ) )->get_status() );
		$this->assertSame( 403, $this->request( 'GET', '/current' )->get_status() );
	}

	public function test_two_requests_do_not_work_at_once(): void {
		$upload = $this->upload( $this->vault() );
		add_option( 'cortext_markdown_import_' . $upload['id'] . '_lock', (string) ( time() + 30 ) );

		$response = $this->request( 'POST', '/' . $upload['id'] . '/import' );

		$this->assertSame( 429, $response->get_status() );
		$this->assertSame( array(), $this->documents() );
	}

	private function pixel(): string {
		return (string) base64_decode( self::PIXEL ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
	}

	/**
	 * Files shaped like someone's folder of documents.
	 *
	 * @return array<string,string>
	 */
	private function vault(): array {
		return array(
			'Trips/Lisbon.md'  => "---\nicon: 🧳\ncreated: 2024-05-06T07:08:09Z\ntags: [travel, reading]\nstars: 4\n---\n# Lisbon\n\nEat [[Bread]] in [[Nowhere]].\n\n![Map](map.png)\n",
			'Trips/map.png'    => $this->pixel(),
			'Recipes/Bread.md' => "---\ntags: [food]\n---\nFlour and *water*. Back to [the trip](../Trips/Lisbon.md).\n\n![[map.png]]\n",
		);
	}

	/**
	 * A collection this site has, called Club.
	 */
	private function club(): int {
		$club  = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Club',
				'post_status' => 'private',
			)
		);
		$field = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_title'  => 'Author',
				'post_status' => 'private',
			)
		);
		update_post_meta( $field, 'type', 'text' );
		add_post_meta( $club, 'cortext_fields', (string) $field );
		return $club;
	}

	private function request( string $method, string $path, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( $method, self::ROUTE . $path );
		foreach ( $params as $name => $value ) {
			$request->set_param( $name, $value );
		}
		return rest_do_request( $request );
	}

	private function archive( array $files, int $how = ZipArchive::CM_DEFAULT ): string {
		$path              = wp_tempnam( 'markdown' );
		$this->temporary[] = $path;
		$zip               = new ZipArchive();
		$zip->open( $path, ZipArchive::CREATE | ZipArchive::OVERWRITE );
		foreach ( $files as $name => $contents ) {
			$zip->addFromString( $name, $contents );
			$zip->setCompressionName( $name, $how );
		}
		$zip->close();
		return $path;
	}

	private function upload( array $files ): array {
		return $this->send_zip( $this->archive( $files ) );
	}

	private function send_zip( string $path ): array {
		$response = $this->send_zip_response( $path );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return $response->get_data();
	}

	private function send_zip_response( string $path ): WP_REST_Response {
		$bytes = (string) file_get_contents( $path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		return $this->send(
			$bytes,
			array(
				'name' => 'Export.zip',
				'size' => strlen( $bytes ),
			)
		);
	}

	private function upload_loose( array $files ): array {
		$list = array();
		foreach ( $files as $path => $contents ) {
			$list[] = array(
				'path' => $path,
				'size' => strlen( $contents ),
			);
		}
		$response = $this->send( implode( '', $files ), array( 'files' => $list ) );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return $response->get_data();
	}

	/**
	 * Sends bytes in two chunks, the first one twice, and unpacks them.
	 *
	 * @param string $bytes  What to send.
	 * @param array  $params What starts the upload.
	 */
	private function send( string $bytes, array $params ): WP_REST_Response {
		$started = $this->request( 'POST', '', $params );
		$this->assertSame( 201, $started->get_status(), (string) wp_json_encode( $started->get_data() ) );
		$id   = $started->get_data()['id'];
		$half = intdiv( strlen( $bytes ), 2 );
		foreach ( '' === $bytes ? array() : array( array( 0, $half ), array( 0, $half ), array( $half, strlen( $bytes ) ) ) as list( $from, $to ) ) {
			$path              = wp_tempnam( 'chunk' );
			$this->temporary[] = $path;
			file_put_contents( $path, substr( $bytes, $from, $to - $from ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
			$request = new WP_REST_Request( 'POST', self::ROUTE . '/' . $id . '/chunks' );
			$request->set_param( 'offset', $from );
			$request->set_file_params(
				array(
					'chunk' => array(
						'name'     => 'blob',
						'tmp_name' => $path,
						'size'     => $to - $from,
						'error'    => UPLOAD_ERR_OK,
					),
				)
			);
			$this->assertSame( 200, rest_do_request( $request )->get_status() );
		}
		return $this->unpack( $id );
	}

	private function unpack( string $id ): WP_REST_Response {
		for ( $i = 0; $i < 200; $i++ ) {
			$response = $this->request( 'POST', '/' . $id . '/unpack' );
			if ( 200 !== $response->get_status() || 'ready' === $response->get_data()['status'] ) {
				break;
			}
		}
		return $response;
	}

	private function import( array $files, bool $with_properties = true ): array {
		return $this->run_import( $this->upload( $files )['id'], $with_properties );
	}

	private function run_import( string $id, bool $with_properties = true ): array {
		for ( $i = 0; $i < 500; $i++ ) {
			$response = $this->request( 'POST', '/' . $id . '/import', array( 'properties' => $with_properties ) );
			$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
			if ( 'done' === $response->get_data()['status'] ) {
				break;
			}
		}
		return $response->get_data();
	}

	/**
	 * Forgets every document and file, as if nothing was ever imported.
	 */
	private function start_over(): void {
		\WorDBless\Posts::init()->clear_all_posts();
		\WorDBless\PostMeta::init()->clear_all_meta();
		$this->uninstall_in_memory_term_store();
		$this->install_in_memory_term_store();
		wp_cache_flush();
	}

	/**
	 * Documents outside the trash, by ID.
	 *
	 * @return array<int,object>
	 */
	private function documents(): array {
		$found = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( Document::POST_TYPE === $post->post_type && 'trash' !== $post->post_status ) {
				$found[ (int) $post->ID ] = $post;
			}
		}
		ksort( $found );
		return $found;
	}

	/**
	 * A document's title. The collection for the properties is named after
	 * what was imported, so here it's `Properties`.
	 *
	 * @param object $post Document.
	 */
	private function title_of( object $post ): string {
		return in_array( $post->post_title, array( 'Export properties', 'Markdown files properties' ), true ) ? 'Properties' : $post->post_title;
	}

	/**
	 * Document IDs by title; the last one, when a title repeats, and the
	 * others by their number.
	 */
	private function ids(): array {
		$ids = array();
		foreach ( $this->documents() as $id => $post ) {
			$title = $this->title_of( $post );

			$ids[ isset( $ids[ $title ] ) ? $title . ' ' . $id : $title ] = $id;
		}
		return $ids;
	}

	private function document( string $title ): int {
		return $this->ids()[ $title ] ?? 0;
	}

	private function content( int $id ): string {
		return (string) get_post_field( 'post_content', $id );
	}

	private function tree( int $parent_id = 0 ): array {
		$tree = array();
		foreach ( $this->documents() as $id => $post ) {
			if ( (int) $post->post_parent === $parent_id ) {
				$tree[ $this->title_of( $post ) ] = $this->tree( $id );
			}
		}
		ksort( $tree );
		return $tree;
	}

	private function attachments(): array {
		$found = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( 'attachment' === $post->post_type ) {
				$found[] = (int) $post->ID;
			}
		}
		return $found;
	}

	private function property( int $id, int $collection, string $name ): array {
		foreach ( Document::collection_field_ids( $collection ) as $field ) {
			if ( get_post( $field )->post_title === $name ) {
				$values = get_post_meta( $id, 'field-' . $field, false );
				sort( $values );
				return $values;
			}
		}
		return array();
	}

	/**
	 * Everything an import made, without what changes from one to the next.
	 *
	 * @param string $root Title of the page that holds it all.
	 */
	private function snapshot( string $root = 'Export' ): string {
		$ids = $this->ids();
		$ids = array( 'Export' => $ids[ $root ] ?? 0 ) + array_diff_key( $ids, array( $root => 0 ) );

		$names = array_flip( $ids );
		$all   = array();
		foreach ( $ids as $title => $id ) {
			$text          = (string) preg_replace( array( '/data-crtxt-mention="\d+"/', '/crtxt_document=[^\/"]+/' ), '#', $this->content( $id ) );
			$text          = (string) preg_replace( array( '/"id":\d+/', '/wp-image-\d+/', '/map(?:-\d+)?\.png/', '/"(?:collectionId|collection|viewId)":"?[\w-]+"?/', '/"[0-9a-f-]{36}"/', '/field-\d+/' ), '#', $text );
			$all[ $title ] = array(
				'in'     => $names[ get_post( $id )->post_parent ] ?? '',
				'text'   => $text,
				'date'   => get_post( $id )->post_date_gmt < '2026' ? get_post( $id )->post_date_gmt . ' ' . get_post( $id )->post_modified_gmt : '',
				'import' => '' !== get_post_meta( $id, Document::IMPORTED_META, true ),
				'member' => array_map( static fn( int $one ): string => $names[ $one ] ?? '?', ( new Documents() )->membership_ids( $id ) ),
				'tags'   => $this->property( $id, $this->document( 'Properties' ), 'tags' ),
				'stars'  => $this->property( $id, $this->document( 'Properties' ), 'stars' ),
			);
		}
		ksort( $all );
		return (string) wp_json_encode( array( $all, count( $this->attachments() ) ), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}

	/**
	 * Labels in the last import's report, by reason.
	 *
	 * @return array<string,string[]>
	 */
	private function report(): array {
		$reports = get_option( ReportStore::OPTION );
		$found   = array();
		foreach ( reset( $reports )['skipped'] as $reason => $entry ) {
			$found[ $reason ] = array_merge( ...array_column( $entry['documents'], 'labels' ) );
		}
		return $found;
	}

	/**
	 * Why each thing of a reason was lost: the detail of its cause, by its
	 * name.
	 *
	 * @param string $reason Reason.
	 * @return array<string,string>
	 */
	private function causes( string $reason ): array {
		$reports = get_option( ReportStore::OPTION );
		$causes  = array_merge( ...array_column( reset( $reports )['skipped'][ $reason ]['documents'], 'causes' ) );
		return array_column( $causes, 'detail', 'label' );
	}

	/**
	 * Checks that a finished import left no files and no marks.
	 *
	 * @param string $id Import id.
	 */
	private function assertLeftNothingBehind( string $id ): void {
		$this->assertDirectoryDoesNotExist( $this->uploads_dir . '/cortext-imports/' . $id );
		foreach ( array_keys( $this->documents() ) as $document_id ) {
			$this->assertSame( '', get_post_meta( $document_id, Importer::META_PENDING, true ) );
		}
	}

	private function remove_tree( string $directory ): void {
		foreach ( glob( $directory . '/{,.}[!.]*', GLOB_BRACE ) as $path ) {
			is_dir( $path ) ? $this->remove_tree( $path ) : wp_delete_file( $path );
		}
		if ( is_dir( $directory ) ) {
			rmdir( $directory ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
		}
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_markdown_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
