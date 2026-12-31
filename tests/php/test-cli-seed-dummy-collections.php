<?php
/**
 * Tests for Cortext\CLI\SeedDummyCollections.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\CLI\SeedDummyCollections;
use Cortext\FieldValues\PersonGuests;
use Cortext\Documents;
use Cortext\Notifications\Notifications;
use Cortext\Relations;
use Cortext\Fields\FieldDefaults;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\Template;
use Cortext\Rest\RestoreRevisionController;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\SubItems;
use Cortext\Taxonomy\MentionTaxonomy;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use DateTimeImmutable;
use ReflectionClassConstant;
use ReflectionMethod;
use WorDBless\BaseTestCase;

final class Test_CLI_Seed_Dummy_Collections extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private SeedDummyCollections $seeder;
	private ArchiveCascade $archive_cascade;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		remove_all_actions( 'transition_post_status' );
		remove_all_filters( 'map_meta_cap' );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$this->archive_cascade = new ArchiveCascade();
		$this->archive_cascade->register_status();
		$this->archive_cascade->register_meta();
		$this->archive_cascade->register();
		$this->seeder = new SeedDummyCollections();
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();

		parent::tear_down();
	}

	public function test_person_mention_paragraph_mentions_the_user_by_name(): void {
		$user_id = $this->create_user();
		wp_update_user(
			array(
				'ID'           => $user_id,
				'display_name' => 'Ada Admin',
			)
		);

		$html = $this->invoke_seeder_method( 'person_mention_paragraph', 'Ask %s.', $user_id );

		$this->assertStringContainsString(
			sprintf( '<span class="cortext-person-mention" data-crtxt-user="%d">Ada Admin</span>', $user_id ),
			$html
		);
		$this->assertStringContainsString(
			'Ask the team.',
			$this->invoke_seeder_method( 'person_mention_paragraph', 'Ask %s.', 987654 )
		);
	}

	public function test_seed_page_tree_reuses_archived_page(): void {
		$page_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Archived sample page',
			)
		);

		$result = $this->invoke_seeder_method(
			'seed_page_tree',
			array( 'title' => 'Archived sample page' ),
			0
		);

		$this->assertSame( $page_id, $result );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $page_id ) );
	}

	public function test_seed_collection_reuses_archived_collection_and_row(): void {
		$collection_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Archived sample collection',
				'meta_input'  => array( 'cortext_seed_slug' => 'archived-fixture' ),
			)
		);
		$term_id       = $this->memo_insert_term(
			'Archived sample collection',
			(string) $collection_id,
			TraitTaxonomy::TAXONOMY
		);
		$row_id        = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Archived sample row',
			)
		);
		$this->memo_set_object_terms( $row_id, array( $term_id ) );

		$result = $this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'archived-fixture',
				'title'   => 'Archived sample collection',
				'fields'  => array(),
				'entries' => array( array( 'title' => 'Archived sample row' ) ),
			)
		);

		$this->assertSame( $collection_id, $result );
		$this->assertSame(
			$row_id,
			$this->invoke_seeder_method( 'entry_id_by_title', 'archived-fixture', 'Archived sample row' )
		);
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $collection_id ) );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $row_id ) );
		$this->assertFalse( DocumentPlacement::is_in_tree( $row_id ) );
	}

	public function test_seed_page_tree_writes_icon_and_cover_blocks_with_their_meta(): void {
		$page_id = $this->invoke_seeder_method(
			'seed_page_tree',
			array(
				'title'   => 'Page with identity',
				'icon'    => '📚',
				'cover'   => CORTEXT_PATH . 'seed-assets/covers/library-interior.jpg',
				'content' => '<!-- wp:paragraph --><p>Body</p><!-- /wp:paragraph -->',
			),
			0
		);

		$content = (string) get_post_field( 'post_content', $page_id );
		$this->assertSame(
			array( 'cortext/document-cover', 'cortext/document-icon', 'core/post-title', 'cortext/document-properties', 'core/paragraph' ),
			$this->block_names( $content )
		);
		$this->assertNotSame( '', get_post_meta( $page_id, DocumentIdentity::META_KEY, true ) );
		$this->assertGreaterThan( 0, (int) get_post_meta( $page_id, '_thumbnail_id', true ) );
	}

	public function test_callout_block_parses_with_its_icon_color_and_content(): void {
		$markup = $this->invoke_seeder_method(
			'callout_block',
			'<!-- wp:paragraph --><p>Inside</p><!-- /wp:paragraph -->',
			array(
				'type'  => 'emoji',
				'value' => '💡',
			),
			'gray-tint'
		);

		$blocks = parse_blocks( $markup );
		$this->assertSame( 'cortext/callout', $blocks[0]['blockName'] );
		$this->assertSame(
			array(
				'icon'            => array(
					'type'  => 'emoji',
					'value' => '💡',
				),
				'backgroundColor' => 'gray-tint',
			),
			$blocks[0]['attrs']
		);
		$this->assertSame( 'core/paragraph', $blocks[0]['innerBlocks'][0]['blockName'] );
	}

	public function test_seed_collection_writes_its_icon_and_cover(): void {
		$collection_id = $this->seed_fixture_collection( 'covered', array(), array() );
		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'covered',
				'title'   => 'covered',
				'icon'    => '📚',
				'cover'   => CORTEXT_PATH . 'seed-assets/covers/collection-books.jpg',
				'fields'  => array(),
				'entries' => array(),
			)
		);

		$content = (string) get_post_field( 'post_content', $collection_id );
		$this->assertTrue( has_block( 'cortext/document-icon', $content ) );
		$this->assertTrue( has_block( 'cortext/document-cover', $content ) );
		$this->assertStringContainsString( '📚', (string) get_post_meta( $collection_id, DocumentIdentity::META_KEY, true ) );
		$this->assertGreaterThan( 0, (int) get_post_meta( $collection_id, '_thumbnail_id', true ) );
	}

	public function test_seed_page_tree_leaves_out_blocks_without_meta(): void {
		$page_id = $this->invoke_seeder_method(
			'seed_page_tree',
			array(
				'title' => 'Plain page',
				'cover' => CORTEXT_PATH . 'seed-assets/covers/missing.jpg',
			),
			0
		);

		$content = (string) get_post_field( 'post_content', $page_id );
		$this->assertFalse( has_block( 'cortext/document-icon', $content ) );
		$this->assertFalse( has_block( 'cortext/document-cover', $content ) );
		$this->assertSame( '', get_post_meta( $page_id, '_thumbnail_id', true ) );
	}

	public function test_seed_page_tree_twice_keeps_the_content(): void {
		$node    = array(
			'title'   => 'Reseeded page',
			'icon'    => '🧭',
			'content' => '<!-- wp:paragraph --><p>Body</p><!-- /wp:paragraph -->',
		);
		$page_id = $this->invoke_seeder_method( 'seed_page_tree', $node, 0 );
		$content = (string) get_post_field( 'post_content', $page_id );
		$updates = did_action( 'post_updated' );

		$this->assertSame( $page_id, $this->invoke_seeder_method( 'seed_page_tree', $node, 0 ) );

		$this->assertSame( $updates, did_action( 'post_updated' ) );
		$this->assertSame( $content, (string) get_post_field( 'post_content', $page_id ) );
		$this->assertSame( 1, substr_count( $content, 'wp:cortext/document-icon' ) );
	}

	public function test_seed_page_tree_adds_the_icon_block_an_existing_page_lacks(): void {
		$node    = array(
			'title'   => 'Existing page',
			'content' => '<!-- wp:paragraph --><p>Body</p><!-- /wp:paragraph -->',
		);
		$page_id = $this->invoke_seeder_method( 'seed_page_tree', $node, 0 );

		$node['icon'] = '🧩';
		$this->invoke_seeder_method( 'seed_page_tree', $node, 0 );

		$this->assertSame(
			array( 'cortext/document-icon', 'core/post-title', 'cortext/document-properties', 'core/paragraph' ),
			$this->block_names( (string) get_post_field( 'post_content', $page_id ) )
		);
	}

	public function test_seed_collection_writes_icon_block_only_for_rows_with_a_bundled_icon(): void {
		$collection_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Authors',
				'meta_input'  => array( 'cortext_seed_slug' => 'authors' ),
			)
		);
		$this->memo_insert_term( 'Authors', (string) $collection_id, TraitTaxonomy::TAXONOMY );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'authors',
				'title'   => 'Authors',
				'fields'  => array(),
				'entries' => array(
					array( 'title' => 'Chinua Achebe' ),
					array( 'title' => 'Nobody In The Bundle' ),
				),
			)
		);
		$bundled = $this->invoke_seeder_method( 'entry_id_by_title', 'authors', 'Chinua Achebe' );
		$missing = $this->invoke_seeder_method( 'entry_id_by_title', 'authors', 'Nobody In The Bundle' );

		$bundled_content = (string) get_post_field( 'post_content', $bundled );
		$this->assertNotSame( '', get_post_meta( $bundled, DocumentIdentity::META_KEY, true ) );
		$this->assertSame( 'cortext/document-icon', $this->block_names( $bundled_content )[0] );
		$this->assertSame( 1, substr_count( $bundled_content, 'wp:post-title' ) );

		$this->assertSame( '', get_post_meta( $missing, DocumentIdentity::META_KEY, true ) );
		$this->assertFalse( has_block( 'cortext/document-icon', (string) get_post_field( 'post_content', $missing ) ) );
	}

	public function test_seed_collection_gives_a_row_its_bundled_cover_apart_from_its_icon(): void {
		$collection_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Books',
				'meta_input'  => array( 'cortext_seed_slug' => 'books' ),
			)
		);
		$this->memo_insert_term( 'Books', (string) $collection_id, TraitTaxonomy::TAXONOMY );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'books',
				'title'   => 'Books',
				'fields'  => array(),
				'entries' => array( array( 'title' => 'Emma' ) ),
			)
		);
		$row_id   = $this->invoke_seeder_method( 'entry_id_by_title', 'books', 'Emma' );
		$cover_id = (int) get_post_meta( $row_id, '_thumbnail_id', true );

		$this->assertNotSame( '', get_post_meta( $row_id, DocumentIdentity::META_KEY, true ) );
		$this->assertGreaterThan( 0, $cover_id );
		$this->assertSame(
			filesize( CORTEXT_PATH . 'seed-assets/covers/books-emma.jpg' ),
			filesize( (string) get_attached_file( $cover_id ) )
		);
	}

	public function test_seed_musician_photos_lists_the_portrait_then_the_albums_once(): void {
		$collection_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Musicians',
				'meta_input'  => array( 'cortext_seed_slug' => 'musicians' ),
			)
		);
		$this->memo_insert_term( 'Musicians', (string) $collection_id, TraitTaxonomy::TAXONOMY );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'musicians',
				'title'   => 'Musicians',
				'fields'  => array( 'Photos' => 'files' ),
				'entries' => array(
					array( 'title' => 'Miles Davis' ),
				),
			)
		);
		$this->invoke_seeder_method( 'seed_musician_photos', $collection_id );
		$this->invoke_seeder_method( 'seed_musician_photos', $collection_id );

		$row_id   = $this->invoke_seeder_method( 'entry_id_by_title', 'musicians', 'Miles Davis' );
		$field_id = $this->invoke_seeder_method( 'attached_fields_by_title', $collection_id )['Photos'];
		$titles   = array_map( 'get_the_title', get_post_meta( $row_id, "field-{$field_id}", false ) );

		$this->assertSame(
			array( 'musicians-miles-davis', 'albums-kind-of-blue', 'albums-bitches-brew' ),
			$titles
		);
	}

	public function test_files_preview_field_id_points_at_the_files_property_or_the_cover(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Musicians',
			)
		);
		$field_id      = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_field',
				'post_status' => 'private',
				'post_title'  => 'Photos',
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		$this->assertSame(
			"preview-field-{$field_id}",
			$this->invoke_seeder_method( 'files_preview_field_id', $collection_id, 'Photos' )
		);
		$this->assertSame( 'cover', $this->invoke_seeder_method( 'files_preview_field_id', $collection_id, 'Scans' ) );
	}

	public function test_seed_page_tree_archives_new_child_with_archived_parent(): void {
		$parent_id = $this->create_page( 'Archived parent' );
		$this->archive_cascade->archive( $parent_id );

		$child_id = $this->invoke_seeder_method(
			'seed_page_tree',
			array( 'title' => 'New child' ),
			$parent_id
		);

		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $child_id ) );
		$this->assertSame( 'private', get_post_meta( $child_id, ArchiveCascade::STATUS_META, true ) );
		$this->assertSame( (string) $parent_id, (string) get_post_meta( $child_id, ArchiveCascade::PARENT_MARKER_META, true ) );

		$this->archive_cascade->unarchive( $parent_id );

		$this->assertSame( 'private', get_post_status( $child_id ) );
	}

	public function test_seed_page_tree_links_children_once(): void {
		$this->install_database_slashing();
		$node = array(
			'title'       => 'Guide',
			'child_links' => true,
			'content'     => '<!-- wp:paragraph --><p>Intro</p><!-- /wp:paragraph -->',
			'children'    => array(
				array( 'title' => 'First example' ),
				array( 'title' => 'Second example' ),
			),
		);

		$page_id = $this->invoke_seeder_method( 'seed_page_tree', $node, 0 );
		$this->invoke_seeder_method( 'seed_page_tree', $node, 0 );

		$content   = (string) get_post_field( 'post_content', $page_id );
		$child_ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'post_parent' => $page_id,
				'orderby'     => 'ID',
				'order'       => 'ASC',
				'fields'      => 'ids',
			)
		);
		$this->assertSame( array_map( 'intval', $child_ids ), MentionTaxonomy::extract_target_ids( $content ) );
		$this->assertStringContainsString( '>First example</a></p>', $content );
		$this->assertSame( 1, substr_count( $content, '>Second example</a>' ) );
		$this->assertStringContainsString( '<!-- wp:post-title {"level":1', $content );
	}

	public function test_seed_collection_archives_new_row_with_archived_collection(): void {
		$collection_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Archived fixture',
				'meta_input'  => array( 'cortext_seed_slug' => 'archived-new-row' ),
			)
		);
		$this->memo_insert_term( 'Archived fixture', (string) $collection_id, TraitTaxonomy::TAXONOMY );
		$this->archive_cascade->archive( (int) $collection_id );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'archived-new-row',
				'title'   => 'Archived fixture',
				'fields'  => array(),
				'entries' => array( array( 'title' => 'New archived row' ) ),
			)
		);
		$row_id = $this->invoke_seeder_method( 'entry_id_by_title', 'archived-new-row', 'New archived row' );

		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $row_id ) );
		$this->assertSame( 'private', get_post_meta( $row_id, ArchiveCascade::STATUS_META, true ) );
		$this->assertSame( (string) $collection_id, (string) get_post_meta( $row_id, ArchiveCascade::COLLECTION_MARKER_META, true ) );

		$this->archive_cascade->unarchive( (int) $collection_id );

		$this->assertSame( 'private', get_post_status( $row_id ) );
	}

	public function test_nesting_collection_under_archived_page_archives_collection_and_rows(): void {
		$page_id = $this->create_page( 'Bookshelf' );
		$this->archive_cascade->archive( $page_id );

		$collection_id = $this->create_page( 'Books' );
		$term_id       = $this->memo_insert_term( 'Books', (string) $collection_id, TraitTaxonomy::TAXONOMY );
		$row_id        = $this->create_page( 'Book row' );
		$this->memo_set_object_terms( $row_id, array( $term_id ) );
		DocumentPlacement::place_outside_tree( $row_id );

		$this->invoke_seeder_method( 'nest_collections_under_pages', array( 'books' => $collection_id ) );

		$this->assertSame( $page_id, (int) get_post( $collection_id )->post_parent );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $collection_id ) );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $row_id ) );
		$this->assertSame( (string) $page_id, (string) get_post_meta( $collection_id, ArchiveCascade::PARENT_MARKER_META, true ) );
		$this->assertSame( (string) $collection_id, (string) get_post_meta( $row_id, ArchiveCascade::COLLECTION_MARKER_META, true ) );

		$this->archive_cascade->unarchive( $page_id );

		$this->assertSame( 'private', get_post_status( $collection_id ) );
		$this->assertSame( 'private', get_post_status( $row_id ) );
	}

	public function test_seed_preferences_skip_archived_candidates(): void {
		$user_id           = $this->create_user();
		$workspace_page_id = $this->create_page( 'Welcome' );
		$library_id        = $this->create_page( 'Library' );
		$team_id           = $this->create_page( 'Team Workspace' );
		$this->archive_cascade->archive( $workspace_page_id );
		$this->archive_cascade->archive( $library_id );

		$this->invoke_seeder_method( 'seed_workspace_home', $user_id, $workspace_page_id );
		$this->invoke_seeder_method( 'seed_favorites', $user_id, $workspace_page_id );

		$this->assertSame( '', get_user_meta( $user_id, 'cortext_workspace_home', true ) );
		$this->assertSame(
			array( $team_id ),
			get_user_meta( $user_id, 'cortext_favorites', true )
		);
	}

	public function test_seed_preferences_keep_existing_archived_values(): void {
		$user_id     = $this->create_user();
		$archived_id = $this->create_page( 'Archived preference' );
		$active_id   = $this->create_page( 'Active candidate' );
		$this->archive_cascade->archive( $archived_id );
		update_user_meta( $user_id, 'cortext_workspace_home', $archived_id );
		update_user_meta( $user_id, 'cortext_favorites', array( $archived_id ) );

		$this->invoke_seeder_method( 'seed_workspace_home', $user_id, $active_id );
		$this->invoke_seeder_method( 'seed_favorites', $user_id, $active_id );

		$this->assertSame( $archived_id, get_user_meta( $user_id, 'cortext_workspace_home', true ) );
		$this->assertSame( array( $archived_id ), get_user_meta( $user_id, 'cortext_favorites', true ) );
	}

	public function test_cli_seed_puts_a_teammates_mention_in_the_notifications_once(): void {
		$user_id = $this->create_user();
		$plan_id = $this->create_page( 'Public beta plan' );

		$this->invoke_seeder_method( 'seed_notification_example', $user_id );
		$this->invoke_seeder_method( 'seed_notification_example', $user_id );

		$colleague = get_user_by( 'login', 'cortext-sample-colleague' );
		$this->assertInstanceOf( \WP_User::class, $colleague );
		$this->assertSame( 'Lena Park', $colleague->display_name );
		$this->assertTrue( user_can( $colleague, 'edit_posts' ) );

		$notifications = get_user_meta( $user_id, Notifications::META_KEY, false );
		$this->assertCount( 1, $notifications );
		$this->assertSame( Notifications::TYPE_MENTION, $notifications[0]['type'] );
		$this->assertSame( $plan_id, $notifications[0]['document_id'] );
		$this->assertSame( (int) $colleague->ID, $notifications[0]['actor_id'] );
		$this->assertFalse( $notifications[0]['read'] );
	}

	public function test_sample_content_from_the_app_creates_no_user_and_no_notification(): void {
		$user_id = $this->create_user();
		$this->create_page( 'Public beta plan' );
		wp_set_current_user( $user_id );
		// The full seed doesn't run on WorDBless, so stop it at its first
		// write; the notification step it would reach last is then run by hand on
		// the same seeder.
		$stop = static function () {
			throw new \RuntimeException( 'stop' );
		};
		add_filter( 'wp_insert_post_data', $stop, 1 );
		try {
			$this->seeder->seed_sample_content();
		} catch ( \RuntimeException $exception ) {
			$this->assertSame( 'stop', $exception->getMessage() );
		} finally {
			remove_filter( 'wp_insert_post_data', $stop, 1 );
		}

		$this->invoke_seeder_method( 'seed_notification_example', $user_id );

		$this->assertFalse( get_user_by( 'login', 'cortext-sample-colleague' ) );
		$this->assertSame( array(), get_user_meta( $user_id, Notifications::META_KEY, false ) );
	}

	public function test_compact_seed_keeps_only_the_listed_rows(): void {
		$collections = $this->invoke_seeder_method(
			'compact_collection_entries',
			array(
				array(
					'slug'    => 'tracks',
					'entries' => array( array( 'title' => 'So What' ), array( 'title' => 'Jóga' ) ),
				),
				array(
					'slug'    => 'not-in-the-compact-list',
					'entries' => array( array( 'title' => 'Kept' ) ),
				),
			)
		);

		$this->assertSame( array( array( 'title' => 'So What' ) ), $collections[0]['entries'] );
		$this->assertSame( array( array( 'title' => 'Kept' ) ), $collections[1]['entries'] );
	}

	public function test_compact_titles_match_rows_in_their_collection(): void {
		$compact     = $this->invoke_seeder_method( 'compact_seed_entry_titles' );
		$collections = array_merge(
			$this->invoke_seeder_method( 'literature_collections' ),
			$this->invoke_seeder_method( 'music_collections' ),
			$this->invoke_seeder_method( 'work_collections' )
		);

		$titles_by_slug = array();
		foreach ( $collections as $collection ) {
			$titles_by_slug[ $collection['slug'] ] = array_column( $collection['entries'] ?? array(), 'title' );
		}
		// A shared row also counts as a row of every collection it joins.
		foreach ( $this->invoke_seeder_method( 'shared_trait_rows' ) as $row ) {
			foreach ( array_keys( $row['traits'] ) as $slug ) {
				$titles_by_slug[ $slug ][] = $row['title'];
			}
		}

		foreach ( $compact as $slug => $titles ) {
			$this->assertArrayHasKey( $slug, $titles_by_slug );
			foreach ( $titles as $title ) {
				$this->assertContains( $title, $titles_by_slug[ $slug ], "{$title} is not a row of {$slug}." );
			}
		}
	}

	public function test_compact_tracks_belong_to_compact_albums(): void {
		$compact = $this->invoke_seeder_method( 'compact_seed_entry_titles' );
		$albums  = $this->invoke_seeder_method( 'track_album_relations' );

		$this->assertNotEmpty( $compact['tracks'] );
		foreach ( $compact['tracks'] as $track ) {
			$this->assertArrayHasKey( $track, $albums, "{$track} has no album." );
			$this->assertContains( $albums[ $track ], $compact['albums'], "{$track} points at an album outside the compact set." );
		}
	}

	public function test_seed_shared_traits_adds_the_row_to_its_other_collection_with_values(): void {
		$collection_ids = $this->seed_musicians_and_authors();

		$this->invoke_seeder_method( 'seed_shared_traits', $collection_ids );

		$prince = $this->invoke_seeder_method( 'entry_id_by_title', 'musicians', 'Prince' );
		$fields = $this->invoke_seeder_method( 'attached_fields_by_title', $collection_ids['authors'] );

		$this->assertGreaterThan( 0, $prince );
		$this->assertSame( $prince, $this->invoke_seeder_method( 'entry_id_by_title', 'authors', 'Prince' ) );
		$this->assertSame( '1958', (string) get_post_meta( $prince, "field-{$fields['Born']}", true ) );
		$this->assertSame( array( 'Memoir' ), get_post_meta( $prince, "field-{$fields['Genres']}", false ) );
	}

	public function test_seed_shared_traits_twice_keeps_one_copy_of_each_value(): void {
		$collection_ids = $this->seed_musicians_and_authors();

		$this->invoke_seeder_method( 'seed_shared_traits', $collection_ids );
		$this->invoke_seeder_method( 'seed_shared_traits', $collection_ids );

		$prince = $this->invoke_seeder_method( 'entry_id_by_title', 'musicians', 'Prince' );
		$fields = $this->invoke_seeder_method( 'attached_fields_by_title', $collection_ids['authors'] );

		$this->assertSame( array( 'Memoir' ), get_post_meta( $prince, "field-{$fields['Genres']}", false ) );
		$this->assertEqualsCanonicalizing(
			array_values( $collection_ids ),
			( new Documents() )->membership_ids( $prince )
		);
	}

	public function test_seed_shared_traits_keeps_the_values_of_a_row_that_rejoins(): void {
		$collection_ids = $this->seed_musicians_and_authors();
		$this->invoke_seeder_method( 'seed_shared_traits', $collection_ids );

		$prince = $this->invoke_seeder_method( 'entry_id_by_title', 'musicians', 'Prince' );
		$fields = $this->invoke_seeder_method( 'attached_fields_by_title', $collection_ids['authors'] );
		update_post_meta( $prince, "field-{$fields['Born']}", '1957' );
		( new Documents() )->set_memberships( $prince, array( $collection_ids['musicians'] ) );

		$this->invoke_seeder_method( 'seed_shared_traits', $collection_ids );

		$this->assertContains( $collection_ids['authors'], ( new Documents() )->membership_ids( $prince ) );
		$this->assertSame( '1957', (string) get_post_meta( $prince, "field-{$fields['Born']}", true ) );
		$this->assertSame( array( 'Memoir' ), get_post_meta( $prince, "field-{$fields['Genres']}", false ) );
	}

	public function test_seed_collection_keeps_an_icon_someone_changed(): void {
		$collection_id = $this->seed_fixture_collection( 'iconed', array(), array() );
		update_post_meta( $collection_id, DocumentIdentity::META_KEY, '{"type":"emoji","value":"🎻"}' );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'iconed',
				'title'   => 'iconed',
				'icon'    => '📚',
				'fields'  => array(),
				'entries' => array(),
			)
		);

		$this->assertStringContainsString( '🎻', (string) get_post_meta( $collection_id, DocumentIdentity::META_KEY, true ) );
	}

	public function test_seed_collection_leaves_out_an_icon_someone_removed(): void {
		$collection_id = $this->seed_fixture_collection( 'unset-icon', array(), array() );
		update_post_meta( $collection_id, DocumentIdentity::META_KEY, '' );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => 'unset-icon',
				'title'   => 'unset-icon',
				'icon'    => '📚',
				'fields'  => array(),
				'entries' => array(),
			)
		);

		$this->assertSame( '', get_post_meta( $collection_id, DocumentIdentity::META_KEY, true ) );
		$this->assertFalse( has_block( 'cortext/document-icon', (string) get_post_field( 'post_content', $collection_id ) ) );
	}

	public function test_seed_collection_writes_its_singular_name(): void {
		$collection_id = $this->seed_fixture_collection( 'people', array(), array() );

		$this->assertSame( 'Team member', get_post_meta( $collection_id, Document::SINGULAR_NAME_META, true ) );
	}

	public function test_seed_collection_keeps_a_singular_name_someone_changed(): void {
		$collection_id = $this->seed_fixture_collection( 'people', array(), array() );
		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, 'Teammate' );

		$this->seed_fixture_collection_again( 'people' );

		$this->assertSame( 'Teammate', get_post_meta( $collection_id, Document::SINGULAR_NAME_META, true ) );
	}

	public function test_seed_collection_leaves_out_a_singular_name_someone_removed(): void {
		$collection_id = $this->seed_fixture_collection( 'people', array(), array() );
		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, '' );

		$this->seed_fixture_collection_again( 'people' );

		$this->assertSame( '', get_post_meta( $collection_id, Document::SINGULAR_NAME_META, true ) );
	}

	public function test_every_sample_collection_has_a_singular_name(): void {
		$names = ( new ReflectionClassConstant( SeedDummyCollections::class, 'SINGULAR_NAMES' ) )->getValue();
		$slugs = array();
		foreach ( array( 'literature_collections', 'music_collections', 'work_collections' ) as $method ) {
			foreach ( $this->invoke_seeder_method( $method ) as $spec ) {
				$slugs[] = $spec['slug'];
			}
		}

		$this->assertEqualsCanonicalizing( $slugs, array_keys( $names ) );
	}

	public function test_seed_shared_traits_leaves_an_archived_collection_alone(): void {
		$collection_ids = $this->seed_musicians_and_authors();
		$this->archive_cascade->archive( $collection_ids['authors'] );

		$this->invoke_seeder_method( 'seed_shared_traits', $collection_ids );

		$prince = $this->invoke_seeder_method( 'entry_id_by_title', 'musicians', 'Prince' );

		$this->assertSame( array( $collection_ids['musicians'] ), ( new Documents() )->membership_ids( $prince ) );
		$this->assertSame( 'private', get_post_status( $prince ) );
	}

	public function test_compact_relations_keep_a_shared_row_as_a_target(): void {
		$collection_ids = $this->seed_musicians_and_authors();
		$field_id       = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Author',
				'meta_input'  => array( 'related_collection_id' => $collection_ids['authors'] ),
			)
		);

		$relations = $this->invoke_seeder_method(
			'compact_relation_map',
			'books',
			$field_id,
			$this->invoke_seeder_method( 'book_author_relations' )
		);

		$this->assertSame( 'Prince', $relations['The Beautiful Ones'] ?? null );
		$this->assertSame( 'Miles Davis', $relations['Miles: The Autobiography'] ?? null );
	}

	public function test_compact_seed_shares_only_rows_from_the_compact_set(): void {
		$bug_titles = array();
		foreach ( $this->invoke_seeder_method( 'seeded_shared_trait_rows' ) as $row ) {
			if ( isset( $row['traits']['bugs'] ) ) {
				$bug_titles[] = $row['title'];
			}
		}

		$this->assertSame(
			array( 'Refresh guide pages after edits', 'Review empty date displays' ),
			$bug_titles
		);
	}

	public function test_shared_rows_match_the_collection_specs(): void {
		$specs = array();
		foreach ( array( 'literature_collections', 'music_collections', 'work_collections' ) as $method ) {
			foreach ( $this->invoke_seeder_method( $method ) as $spec ) {
				$specs[ $spec['slug'] ] = $spec;
			}
		}

		foreach ( $this->invoke_seeder_method( 'shared_trait_rows' ) as $row ) {
			$this->assertContains(
				$row['title'],
				array_column( $specs[ $row['slug'] ]['entries'], 'title' ),
				"'{$row['title']}' is not a row of '{$row['slug']}'."
			);

			foreach ( $row['traits'] as $slug => $values ) {
				foreach ( $values as $field_title => $value ) {
					$this->assertArrayHasKey(
						$field_title,
						$specs[ $slug ]['fields'],
						"'{$slug}' has no '{$field_title}' field."
					);

					$config  = $specs[ $slug ]['fields'][ $field_title ];
					$options = is_array( $config ) ? array_column( $config['options'] ?? array(), 'value' ) : array();
					foreach ( $options ? (array) $value : array() as $item ) {
						$this->assertContains(
							$item,
							$options,
							"'{$item}' is not an option of '{$field_title}' in '{$slug}'."
						);
					}
				}
			}
		}
	}

	public function test_seed_status_field_stores_groups(): void {
		$status        = $this->invoke_seeder_method(
			'status_field',
			array(
				'todo'        => array( 'Todo' => 'gray' ),
				'in_progress' => array( 'Doing' => 'yellow' ),
				'done'        => array( 'Done' => 'green' ),
			),
			array( 'Doing' => 'paused' )
		);
		$collection_id = $this->seed_fixture_collection( 'tasks', array( 'Status' => $status ), array() );
		$field_id      = $this->field_id_by_title( $collection_id, 'Status' );

		$this->assertSame( '1', get_post_meta( $field_id, 'status_groups', true ) );
		$this->assertSame(
			array( 'todo', 'in_progress', 'done' ),
			array_column( json_decode( get_post_meta( $field_id, 'options', true ), true ), 'group' )
		);
		$this->assertSame(
			array( 'Doing' => 'paused' ),
			array_column( json_decode( get_post_meta( $field_id, 'options', true ), true ), 'icon', 'value' )
		);
	}

	public function test_seed_kind_of_links_brings_bugs_into_tasks(): void {
		$collection_ids = $this->seed_tasks_and_bugs();

		$this->invoke_seeder_method( 'seed_kind_of_links', $collection_ids );

		$bug = $this->invoke_seeder_method( 'entry_id_by_title', 'bugs', 'Sidebar overlap' );

		$this->assertSame( array( $collection_ids['tasks'] ), TraitHierarchy::parents( $collection_ids['bugs'] ) );
		$this->assertEqualsCanonicalizing(
			array_values( $collection_ids ),
			( new Documents() )->membership_ids( $bug )
		);
		$this->assertSame(
			array( $collection_ids['bugs'] ),
			TraitHierarchy::implied_by( $collection_ids['tasks'], ( new Documents() )->membership_ids( $bug ) )
		);
	}

	public function test_seed_task_sub_items_nests_tasks_and_keeps_one_pair_of_properties(): void {
		$titles   = array( 'Connect catalog records', 'Review author rollups', 'Review album rollups', 'Add guide pages to the tour', 'Refresh guide pages after edits' );
		$tasks_id = $this->seed_fixture_collection( 'tasks', array(), $titles );

		$this->invoke_seeder_method( 'seed_task_sub_items', $tasks_id );
		$field_ids = Document::collection_field_ids( $tasks_id );
		$this->invoke_seeder_method( 'seed_task_sub_items', $tasks_id );

		$this->assertSame( $field_ids, Document::collection_field_ids( $tasks_id ) );
		$this->assertSame(
			array( $this->invoke_seeder_method( 'entry_id_by_title', 'tasks', 'Connect catalog records' ) ),
			Relations::relation_values(
				$this->invoke_seeder_method( 'entry_id_by_title', 'tasks', 'Review author rollups' ),
				SubItems::parent_field_id( $tasks_id )
			)
		);
	}

	public function test_seed_kind_of_links_twice_keeps_one_link(): void {
		$collection_ids = $this->seed_tasks_and_bugs();

		$this->invoke_seeder_method( 'seed_kind_of_links', $collection_ids );
		$this->invoke_seeder_method( 'seed_kind_of_links', $collection_ids );

		$this->assertSame(
			array( $collection_ids['tasks'] ),
			array_map( 'intval', get_post_meta( $collection_ids['bugs'], TraitHierarchy::META_KEY, false ) )
		);
	}

	public function test_seed_kind_of_links_keeps_a_link_someone_changed(): void {
		$collection_ids = $this->seed_tasks_and_bugs();
		$other_id       = $this->seed_fixture_collection( 'other', array(), array() );
		TraitHierarchy::set_parents( $collection_ids['bugs'], array( $other_id ) );

		$this->invoke_seeder_method( 'seed_kind_of_links', $collection_ids );

		$bug = $this->invoke_seeder_method( 'entry_id_by_title', 'bugs', 'Sidebar overlap' );

		$this->assertSame( array( $other_id ), TraitHierarchy::parents( $collection_ids['bugs'] ) );
		$this->assertEqualsCanonicalizing(
			array( $collection_ids['bugs'], $other_id ),
			( new Documents() )->membership_ids( $bug )
		);
	}

	public function test_seed_kind_of_links_leaves_out_an_archived_collection(): void {
		$collection_ids = $this->seed_tasks_and_bugs();
		$this->archive_cascade->archive( $collection_ids['tasks'] );

		$this->invoke_seeder_method( 'seed_kind_of_links', $collection_ids );

		$bug = $this->invoke_seeder_method( 'entry_id_by_title', 'bugs', 'Sidebar overlap' );

		$this->assertSame( array(), TraitHierarchy::parents( $collection_ids['bugs'] ) );
		$this->assertSame( array( $collection_ids['bugs'] ), ( new Documents() )->membership_ids( $bug ) );
	}

	public function test_seed_kind_of_links_leaves_out_a_link_that_would_loop(): void {
		$collection_ids = $this->seed_tasks_and_bugs();
		TraitHierarchy::set_parents( $collection_ids['tasks'], array( $collection_ids['bugs'] ) );

		$this->invoke_seeder_method( 'seed_kind_of_links', $collection_ids );

		$bug = $this->invoke_seeder_method( 'entry_id_by_title', 'bugs', 'Sidebar overlap' );

		$this->assertSame( array(), TraitHierarchy::parents( $collection_ids['bugs'] ) );
		$this->assertSame( array( $collection_ids['bugs'] ), ( new Documents() )->membership_ids( $bug ) );
	}

	public function test_seed_person_value_writes_users_then_guests(): void {
		$user_id  = $this->create_user();
		$entry_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Review author rollups',
			)
		);
		$this->invoke_seeder_method(
			'write_entry_field_values',
			$entry_id,
			array(
				'Reviewer' => array(
					'users'  => array( $user_id ),
					'guests' => array( array( 'name' => 'Rosa Ortega' ) ),
				),
			),
			array( 'Reviewer' => 42 ),
			array( 'Reviewer' => 'person' )
		);

		$this->assertSame( array( $user_id ), array_map( 'intval', get_post_meta( $entry_id, 'field-42', false ) ) );
		$this->assertSame( array( array( 'name' => 'Rosa Ortega' ) ), PersonGuests::read( $entry_id, 42 ) );
	}

	/**
	 * Seeds an empty Tasks collection and a Bugs collection holding one row
	 * that is not a task yet.
	 *
	 * @return array<string,int> Collection IDs keyed by seed slug.
	 */
	private function seed_tasks_and_bugs(): array {
		return array(
			'tasks' => $this->seed_fixture_collection( 'tasks', array(), array() ),
			'bugs'  => $this->seed_fixture_collection( 'bugs', array(), array( 'Sidebar overlap' ) ),
		);
	}

	public function test_seed_page_traits_make_modeling_guide_a_note_once(): void {
		$notes_id = $this->seed_fixture_collection(
			'notes',
			array(
				'Tags'    => array( 'type' => 'multiselect' ),
				'Pinned?' => 'checkbox',
			),
			array()
		);
		$page_id  = $this->create_page( 'Modeling guide' );

		$this->invoke_seeder_method( 'seed_page_traits', array( 'notes' => $notes_id ) );

		$documents = new Documents();
		$this->assertContains( $notes_id, $documents->membership_ids( $page_id ) );
		$this->assertTrue( (bool) get_post_meta( $page_id, 'field-' . $this->field_id_by_title( $notes_id, 'Pinned?' ), true ) );

		$documents->set_memberships( $page_id, array() );
		$this->invoke_seeder_method( 'seed_page_traits', array( 'notes' => $notes_id ) );

		$this->assertSame( array(), $documents->membership_ids( $page_id ) );
	}

	public function test_seed_page_tree_finds_a_moved_seed_page_that_has_a_trait(): void {
		$notes_id = $this->seed_fixture_collection( 'notes', array(), array() );
		$page_id  = $this->create_page( 'Modeling guide' );
		update_post_meta( $page_id, '_cortext_seed_content_version', 'any' );
		( new Documents() )->set_memberships( $page_id, array( $notes_id ) );

		$this->assertSame(
			$page_id,
			$this->invoke_seeder_method( 'find_seed_page_tree_candidate', 'Modeling guide', 12345 )
		);
	}

	public function test_mention_paragraph_links_the_row_it_names(): void {
		$this->seed_fixture_collection( 'notes', array(), array( 'How we write UI copy' ) );
		$note_id = $this->invoke_seeder_method( 'entry_id_by_title', 'notes', 'How we write UI copy' );

		$paragraph = $this->invoke_seeder_method(
			'mention_paragraph',
			'%s is locked.',
			array( array( 'notes', 'How we write UI copy' ) )
		);

		$this->assertSame( array( $note_id ), MentionTaxonomy::extract_target_ids( $paragraph ) );
		$this->assertStringContainsString( '>How we write UI copy</a> is locked.', $paragraph );
	}

	public function test_seed_formula_examples_label_books_by_length(): void {
		$books_id = $this->seed_fixture_collection( 'books', array( 'Pages' => 'number' ), array( 'Beloved', 'Middlemarch' ) );
		$pages    = $this->field_id_by_title( $books_id, 'Pages' );
		update_post_meta( $this->invoke_seeder_method( 'entry_id_by_title', 'books', 'Beloved' ), "field-{$pages}", 324 );
		update_post_meta( $this->invoke_seeder_method( 'entry_id_by_title', 'books', 'Middlemarch' ), "field-{$pages}", 880 );

		$this->invoke_seeder_method( 'seed_formula_examples', array( 'books' => $books_id ) );

		$formula = $this->field_id_by_title( $books_id, 'Reading time' );
		$this->assertSame( 'formula', get_post_meta( $formula, 'type', true ) );
		$this->assertSame( 'Short read', get_post_meta( $this->invoke_seeder_method( 'entry_id_by_title', 'books', 'Beloved' ), "field-{$formula}", true ) );
		$this->assertSame( 'Long read', get_post_meta( $this->invoke_seeder_method( 'entry_id_by_title', 'books', 'Middlemarch' ), "field-{$formula}", true ) );
	}

	public function test_seed_formula_examples_list_author_genres(): void {
		$authors_id = $this->seed_fixture_collection( 'authors', array( 'Genres' => 'multiselect' ), array( 'Ada' ) );
		$genres     = $this->field_id_by_title( $authors_id, 'Genres' );
		$author     = $this->invoke_seeder_method( 'entry_id_by_title', 'authors', 'Ada' );
		add_post_meta( $author, "field-{$genres}", 'Poetry' );
		add_post_meta( $author, "field-{$genres}", 'Essays' );

		$this->invoke_seeder_method( 'seed_formula_examples', array( 'authors' => $authors_id ) );

		$formula = $this->field_id_by_title( $authors_id, 'Writes' );
		$this->assertSame( 'poetry, essays', get_post_meta( $author, "field-{$formula}", true ) );
	}

	public function test_seed_formula_examples_time_meetings_from_their_range(): void {
		$meetings_id = $this->seed_fixture_collection( 'meetings', array( 'Date' => 'datetime' ), array( 'Kickoff' ) );
		$date        = $this->field_id_by_title( $meetings_id, 'Date' );
		$meeting     = $this->invoke_seeder_method( 'entry_id_by_title', 'meetings', 'Kickoff' );
		update_post_meta( $meeting, "field-{$date}", '2026-06-02T10:00:00+00:00/2026-06-02T11:30:00+00:00' );

		$this->invoke_seeder_method( 'seed_formula_examples', array( 'meetings' => $meetings_id ) );

		$formula = $this->field_id_by_title( $meetings_id, 'Length (minutes)' );
		$this->assertSame( 90.0, (float) get_post_meta( $meeting, "field-{$formula}", true ) );
		$starts = $this->field_id_by_title( $meetings_id, 'Starts' );
		$this->assertSame( 'Tue, Jun 2nd at 10:00 AM', get_post_meta( $meeting, "field-{$starts}", true ) );
	}

	public function test_seed_formula_examples_work_out_effort_per_task_from_rollups(): void {
		// Rollups count what the user can read; the seed runs as an admin.
		wp_set_current_user( $this->create_user() );
		$tasks_id    = $this->seed_fixture_collection( 'tasks', array( 'Effort' => 'number' ), array( 'Draft', 'Review' ) );
		$projects_id = $this->seed_fixture_collection( 'projects', array(), array( 'Launch' ) );
		$relation    = $this->invoke_seeder_method( 'ensure_relation_pair', $tasks_id, 'Project', $projects_id, 'Tasks', false, true );
		$effort      = $this->field_id_by_title( $tasks_id, 'Effort' );
		$this->invoke_seeder_method( 'ensure_rollup_field', $projects_id, 'Task count', $relation['reverse_id'], 0, 'count' );
		$this->invoke_seeder_method( 'ensure_rollup_field', $projects_id, 'Task effort', $relation['reverse_id'], $effort, 'sum' );
		$project = $this->invoke_seeder_method( 'entry_id_by_title', 'projects', 'Launch' );
		$tasks   = array(
			$this->invoke_seeder_method( 'entry_id_by_title', 'tasks', 'Draft' ),
			$this->invoke_seeder_method( 'entry_id_by_title', 'tasks', 'Review' ),
		);
		update_post_meta( $tasks[0], "field-{$effort}", 2 );
		update_post_meta( $tasks[1], "field-{$effort}", 5 );
		Relations::set_relation_values( $project, $relation['reverse_id'], $tasks, true );

		$this->invoke_seeder_method( 'seed_formula_examples', array( 'projects' => $projects_id ) );

		$formula = $this->field_id_by_title( $projects_id, 'Effort per task' );
		$this->assertSame( 'number', get_post_meta( $formula, 'formula_result_type', true ) );
		$this->assertSame( 3.5, (float) get_post_meta( $project, "field-{$formula}", true ) );
	}

	public function test_seed_lifecycle_examples_archive_and_lock_once(): void {
		$this->seed_fixture_collection( 'projects', array(), array( 'Collection icon pass' ) );
		$this->seed_fixture_collection( 'notes', array(), array( 'How we write UI copy' ) );
		$project = $this->invoke_seeder_method( 'entry_id_by_title', 'projects', 'Collection icon pass' );
		$note    = $this->invoke_seeder_method( 'entry_id_by_title', 'notes', 'How we write UI copy' );

		$this->invoke_seeder_method( 'seed_lifecycle_examples' );

		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $project ) );
		$this->assertTrue( DocumentFreeze::is_frozen( $note ) );

		$this->archive_cascade->unarchive( $project );
		DocumentFreeze::unfreeze( $note );
		$this->invoke_seeder_method( 'seed_lifecycle_examples' );

		$this->assertNotSame( Documents::STATUS_ARCHIVED, get_post_status( $project ) );
		$this->assertFalse( DocumentFreeze::is_frozen( $note ) );
	}

	public function test_seed_history_examples_give_a_task_earlier_versions_once(): void {
		$tasks_id = $this->seed_fixture_collection(
			'tasks',
			array(
				'Status' => 'text',
				'Effort' => 'number',
				'Notes'  => 'text',
			),
			array( 'Connect catalog records' )
		);
		$task     = $this->invoke_seeder_method( 'entry_id_by_title', 'tasks', 'Connect catalog records' );
		$notes    = 'Keep books, albums, projects, and people linked in a way someone can follow.';
		$keys     = array(
			'status' => 'field-' . $this->field_id_by_title( $tasks_id, 'Status' ),
			'effort' => 'field-' . $this->field_id_by_title( $tasks_id, 'Effort' ),
			'notes'  => 'field-' . $this->field_id_by_title( $tasks_id, 'Notes' ),
		);
		update_post_meta( $task, $keys['status'], 'Doing' );
		update_post_meta( $task, $keys['effort'], 8 );
		update_post_meta( $task, $keys['notes'], $notes );
		wp_update_post(
			array(
				'ID'           => $task,
				'post_content' => "<!-- wp:paragraph --><p>$notes</p><!-- /wp:paragraph -->",
			)
		);
		$before = count( wp_get_post_revisions( $task ) );

		$this->invoke_seeder_method( 'seed_history_examples', array( 'tasks' => $tasks_id ) );

		$revisions = wp_get_post_revisions( $task, array( 'order' => 'ASC' ) );
		$this->assertCount( $before + 4, $revisions );
		$first = array_values(
			array_filter(
				$revisions,
				static fn( $revision ) => str_contains( $revision->post_content, 'authors and artists' )
			)
		);
		// The first version, and the one restored from it.
		$this->assertCount( 2, $first );
		// An earlier version keeps the values it had. Its date moves back with
		// a direct query, which WorDBless has no database to run.
		$this->assertSame( 'Todo', get_post_meta( $first[0]->ID, $keys['status'], true ) );
		// The restore is marked the way a real one is.
		$this->assertSame( $first[0]->ID, (int) get_post_meta( $first[1]->ID, RestoreRevisionController::RESTORED_FROM_META, true ) );
		$seeded = array_slice( array_values( $revisions ), $before );
		$this->assertSame( 1, (int) get_post_meta( $seeded[1]->ID, RestoreRevisionController::BEFORE_RESTORE_META, true ) );
		// The task itself ends as it was.
		$this->assertSame( 'Doing', get_post_meta( $task, $keys['status'], true ) );
		$this->assertSame( $notes, get_post_meta( $task, $keys['notes'], true ) );
		$this->assertStringContainsString( $notes, get_post_field( 'post_content', $task ) );

		$this->invoke_seeder_method( 'seed_history_examples', array( 'tasks' => $tasks_id ) );
		$this->assertCount( $before + 4, wp_get_post_revisions( $task ) );
	}

	public function test_seed_field_defaults_leaves_a_removed_default_alone(): void {
		$tasks_id = $this->seed_fixture_collection(
			'tasks',
			array(
				'Status' => array(
					'type'    => 'select',
					'options' => array(
						array(
							'value' => 'Todo',
							'label' => 'Todo',
						),
					),
				),
			),
			array()
		);
		$status   = $this->field_id_by_title( $tasks_id, 'Status' );

		$this->invoke_seeder_method( 'seed_field_defaults', array( 'tasks' => $tasks_id ) );
		$this->assertSame(
			array(
				'mode'  => 'value',
				'value' => 'Todo',
			),
			FieldDefaults::normalize_for_field( $status )
		);

		delete_post_meta( $status, FieldDefaults::META_KEY );
		$this->invoke_seeder_method( 'seed_field_defaults', array( 'tasks' => $tasks_id ) );

		$this->assertSame( '', get_post_meta( $status, FieldDefaults::META_KEY, true ) );
	}

	public function test_view_with_turns_property_titles_into_field_ids(): void {
		$tasks_id = $this->seed_fixture_collection(
			'tasks',
			array(
				'Status' => 'text',
				'Effort' => 'number',
				'Due'    => 'date',
			),
			array()
		);
		$id       = fn( string $title ): string => 'field-' . $this->field_id_by_title( $tasks_id, $title );

		$view = $this->invoke_seeder_method(
			'view_with',
			$tasks_id,
			array(
				'groupBy'      => 'Status',
				'sort'         => array( 'Due', 'asc' ),
				'filters'      => array( 'Status' => array( 'isNone', array( 'Done' ) ) ),
				'calculations' => array( 'Effort' => 'sum' ),
			)
		);

		$this->assertSame(
			array(
				'groupBy'      => array(
					'field'     => $id( 'Status' ),
					'direction' => 'asc',
				),
				'sort'         => array(
					'field'     => $id( 'Due' ),
					'direction' => 'asc',
				),
				'filters'      => array(
					array(
						'field'    => $id( 'Status' ),
						'operator' => 'isNone',
						'value'    => array( 'Done' ),
					),
				),
				'calculations' => array( $id( 'Effort' ) => 'sum' ),
			),
			$view
		);
	}

	public function test_view_with_builds_a_board_from_property_titles(): void {
		$tasks_id = $this->seed_fixture_collection(
			'tasks',
			array(
				'Status' => 'text',
				'Due'    => 'date',
			),
			array()
		);
		$id       = fn( string $title ): string => 'field-' . $this->field_id_by_title( $tasks_id, $title );

		$view = $this->invoke_seeder_method(
			'view_with',
			$tasks_id,
			array(
				'board' => array(
					'groupBy'       => 'Status',
					'statusColumns' => 'groups',
					'cards'         => array( 'Due' ),
				),
			)
		);

		$this->assertSame(
			array(
				'type'         => 'board',
				'layoutByType' => array(
					'board' => array(
						'groupField'    => $id( 'Status' ),
						'statusColumns' => 'groups',
					),
				),
				'fieldsByType' => array( 'board' => array( $id( 'Due' ) ) ),
			),
			$view
		);
	}

	public function test_data_view_block_keeps_a_board_view(): void {
		$markup = $this->invoke_seeder_method(
			'data_view_block',
			7,
			array(
				'type'         => 'board',
				'layoutByType' => array( 'board' => array( 'groupField' => 'field-3' ) ),
			)
		);
		$view   = parse_blocks( $markup )[0]['attrs']['view_list'][0]['view'];

		$this->assertSame( 'board', $view['type'] );
		$this->assertSame( array( 'groupField' => 'field-3' ), $view['layout'] );
		$this->assertSame( 'cover', $view['mediaField'] );
	}

	public function test_view_with_builds_a_calendar_from_property_titles(): void {
		$meetings_id = $this->seed_fixture_collection(
			'meetings',
			array(
				'Date' => 'datetime',
				'Type' => 'text',
			),
			array()
		);
		$id          = fn( string $title ): string => 'field-' . $this->field_id_by_title( $meetings_id, $title );

		$view = $this->invoke_seeder_method(
			'view_with',
			$meetings_id,
			array(
				'calendar' => array(
					'dateField' => 'Date',
					'scale'     => 'week',
					'cards'     => array( 'Type' ),
				),
			)
		);

		$this->assertSame(
			array(
				'type'         => 'calendar',
				'layoutByType' => array(
					'calendar' => array(
						'dateField' => $id( 'Date' ),
						'scale'     => 'week',
					),
				),
				'fieldsByType' => array( 'calendar' => array( $id( 'Type' ) ) ),
			),
			$view
		);
	}

	public function test_data_view_block_keeps_a_calendar_view(): void {
		$markup = $this->invoke_seeder_method(
			'data_view_block',
			7,
			array(
				'type'         => 'calendar',
				'layoutByType' => array( 'calendar' => array( 'dateField' => 'field-3' ) ),
			)
		);
		$view   = parse_blocks( $markup )[0]['attrs']['view_list'][0]['view'];

		$this->assertSame( 'calendar', $view['type'] );
		$this->assertSame( array( 'dateField' => 'field-3' ), $view['layout'] );
		$this->assertArrayNotHasKey( 'mediaField', $view );
	}

	public function test_sample_dates_move_to_the_current_week(): void {
		$today  = new DateTimeImmutable( wp_date( 'Y-m-d' ) );
		$monday = $today->modify( '-' . ( (int) $today->format( 'N' ) - 1 ) . ' days' );

		$this->assertSame( $monday->format( 'Y-m-d' ), $this->invoke_seeder_method( 'seed_date', '2026-06-15' ) );

		$ends = explode( '/', $this->invoke_seeder_method( 'seed_date', '2026-06-09T09:30:00/2026-06-10T10:00:00' ) );
		$this->assertSame( $monday->modify( '-6 days' )->format( 'Y-m-d' ) . 'T09:30:00', $ends[0] );
		$this->assertSame( $monday->modify( '-5 days' )->format( 'Y-m-d' ) . 'T10:00:00', $ends[1] );
		$this->assertSame( '', $this->invoke_seeder_method( 'seed_date', '' ) );
	}

	private function field_id_by_title( int $collection_id, string $title ): int {
		return (int) ( $this->invoke_seeder_method( 'attached_fields_by_title', $collection_id )[ $title ] ?? 0 );
	}

	public function test_seed_templates_fills_defaults_by_property_title_once(): void {
		$tasks_id = $this->seed_fixture_collection(
			'tasks',
			array(
				'Status' => 'text',
				'Type'   => 'text',
			),
			array()
		);

		$this->invoke_seeder_method( 'seed_templates', array( 'tasks' => $tasks_id ) );
		$this->invoke_seeder_method( 'seed_templates', array( 'tasks' => $tasks_id ) );

		$templates = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
			)
		);
		$titles    = array_map( static fn( $post ) => $post->post_title, $templates );
		sort( $titles );
		$this->assertSame( array( 'Bug report', 'Chore', 'Decision record', 'Feature request', 'Project brief', 'Research spike' ), $titles );

		$bug = current( array_filter( $templates, static fn( $post ) => 'Bug report' === $post->post_title ) );
		$ids = array();
		foreach ( Document::collection_field_ids( $tasks_id ) as $field_id ) {
			$ids[ (string) get_post_field( 'post_title', (int) $field_id ) ] = (int) $field_id;
		}
		$this->assertSame(
			array(
				'field-' . $ids['Type']   => 'Bug',
				'field-' . $ids['Status'] => 'Todo',
			),
			get_post_meta( $bug->ID, Template::META_FIELD_VALUES, true )
		);
		$this->assertSame( $tasks_id, (int) get_post_meta( $bug->ID, Template::META_COLLECTION_ID, true ) );
		$this->assertStringContainsString( 'Steps to reproduce', $bug->post_content );
	}

	public function test_seed_templates_binds_the_bug_report_button_to_the_url_property(): void {
		$tasks_id = $this->seed_fixture_collection(
			'tasks',
			array(
				'Status' => 'text',
				'URL'    => 'url',
			),
			array()
		);

		$this->invoke_seeder_method( 'seed_templates', array( 'tasks' => $tasks_id ) );

		$bug    = current(
			array_filter(
				get_posts(
					array(
						'post_type'   => Template::POST_TYPE,
						'post_status' => 'any',
						'numberposts' => -1,
					)
				),
				static fn( $post ) => 'Bug report' === $post->post_title
			)
		);
		$url_id = 0;
		foreach ( Document::collection_field_ids( $tasks_id ) as $field_id ) {
			if ( 'URL' === get_post_field( 'post_title', (int) $field_id ) ) {
				$url_id = (int) $field_id;
			}
		}
		// WorDBless keeps inserted content slashed.
		$buttons = array_values(
			array_filter(
				parse_blocks( wp_unslash( $bug->post_content ) ),
				static fn( array $block ): bool => 'core/buttons' === $block['blockName']
			)
		);

		$this->assertCount( 1, $buttons );
		$this->assertSame(
			array(
				'url' => array(
					'source' => 'cortext/property',
					'args'   => array( 'key' => (string) $url_id ),
				),
			),
			$buttons[0]['innerBlocks'][0]['attrs']['metadata']['bindings']
		);
		// The property references next to it survive the rewrite.
		$this->assertStringContainsString( 'data-crtxt-property=', $bug->post_content );
	}

	public function test_seed_templates_leaves_the_button_unbound_without_a_url_property(): void {
		$tasks_id = $this->seed_fixture_collection( 'tasks', array( 'Status' => 'text' ), array() );

		$this->invoke_seeder_method( 'seed_templates', array( 'tasks' => $tasks_id ) );

		$bug = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'title'       => 'Bug report',
				'numberposts' => 1,
			)
		)[0];
		$this->assertStringNotContainsString( 'property:', $bug->post_content );
		$this->assertStringNotContainsString( 'cortext/property', $bug->post_content );
		// A plain button, with nothing left over from the binding.
		$this->assertStringContainsString( '<!-- wp:button -->', wp_unslash( $bug->post_content ) );
	}

	public function test_seed_templates_makes_weekly_sync_the_meetings_default(): void {
		$meetings_id = $this->seed_fixture_collection( 'meetings', array( 'Type' => 'text' ), array() );

		$this->invoke_seeder_method( 'seed_templates', array( 'meetings' => $meetings_id ) );

		$defaults = array();
		foreach ( get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
			)
		) as $template ) {
			$defaults[ $template->post_title ] = '1' === get_post_meta( $template->ID, Template::META_IS_DEFAULT, true );
		}
		$this->assertTrue( $defaults['Weekly sync'] );
		$this->assertFalse( $defaults['Project brief'] );
		$this->assertFalse( $defaults['Decision record'] );
	}

	/**
	 * Seeds a Musicians collection holding Prince and an empty Authors
	 * collection, the two ends of one shared row.
	 *
	 * @return array<string,int> Collection IDs keyed by seed slug.
	 */
	private function seed_musicians_and_authors(): array {
		return array(
			'musicians' => $this->seed_fixture_collection( 'musicians', array(), array( 'Prince' ) ),
			'authors'   => $this->seed_fixture_collection(
				'authors',
				array(
					'Born'   => 'number',
					'Genres' => array( 'type' => 'multiselect' ),
				),
				array()
			),
		);
	}

	/**
	 * Seeds a collection under a seed slug. The mirror term is inserted by
	 * hand because the taxonomy hooks that create it are not registered here.
	 *
	 * @param string   $slug         Seed slug.
	 * @param array    $fields       Field specs keyed by title.
	 * @param string[] $entry_titles Row titles.
	 */
	private function seed_fixture_collection( string $slug, array $fields, array $entry_titles ): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $slug,
				'meta_input'  => array( 'cortext_seed_slug' => $slug ),
			)
		);
		$this->memo_insert_term( $slug, (string) $collection_id, TraitTaxonomy::TAXONOMY );

		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => $slug,
				'title'   => $slug,
				'fields'  => $fields,
				'entries' => array_map(
					static fn( string $title ): array => array( 'title' => $title ),
					$entry_titles
				),
			)
		);

		return $collection_id;
	}

	/**
	 * Runs the seeder over a fixture collection that already exists.
	 *
	 * @param string $slug Seed slug of the collection.
	 */
	private function seed_fixture_collection_again( string $slug ): void {
		$this->invoke_seeder_method(
			'seed_collection',
			array(
				'slug'    => $slug,
				'title'   => $slug,
				'fields'  => array(),
				'entries' => array(),
			)
		);
	}

	private function invoke_seeder_method( string $name, ...$arguments ) {
		$method = new ReflectionMethod( $this->seeder, $name );
		$method->setAccessible( true );

		return $method->invoke( $this->seeder, ...$arguments );
	}

	/**
	 * Top-level block names, skipping the whitespace between blocks.
	 *
	 * @param string $content Serialized content.
	 * @return string[]
	 */
	private function block_names( string $content ): array {
		return array_values(
			array_filter(
				array_map(
					static fn( array $block ) => $block['blockName'],
					parse_blocks( $content )
				)
			)
		);
	}

	private function create_page( string $title ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
	}

	private function create_user(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_seed_', false ),
				'user_pass'  => 'password',
				'role'       => 'administrator',
			)
		);
	}
}
