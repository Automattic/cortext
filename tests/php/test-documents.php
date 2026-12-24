<?php
/**
 * Tests for Cortext\Documents.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\Template as TemplatePostType;
use Cortext\PostType\TrashCascade;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Query;

final class Test_Documents extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private Documents $documents;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		// Wire the meta listeners directly; `TraitTaxonomy::register()`
		// would queue them on `init`, which has already fired in the
		// test harness.
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();
		( new ArchiveCascade() )->register_status();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$this->documents = new Documents();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_get_document_post_types_includes_pages_rows_and_collections(): void {
		$this->create_collection( 'projects', 'Projects' );

		$post_types = $this->documents->get_document_post_types();

		$this->assertContains( Document::POST_TYPE, $post_types );
		$this->assertNotContains( Field::POST_TYPE, $post_types );
	}

	public function test_find_returns_page_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$icon    = wp_json_encode(
			array(
				'type' => 'wp',
				'name' => 'home',
			)
		);
		$page_id = $this->create_page(
			array(
				'post_title' => 'About us',
				'post_name'  => 'about-us',
				'meta_input' => array(
					DocumentIdentity::META_KEY => $icon,
				),
			)
		);

		$document = $this->documents->find( $page_id );

		$this->assertNotNull( $document );
		$this->assertSame( $page_id, $document['id'] );
		$this->assertSame( 'About us', $document['title'] );
		$this->assertSame( "about-us-{$page_id}", $document['path'] );
		$this->assertSame( $icon, $document['icon'] );
		$this->assertArrayNotHasKey( 'collection', $document );
		$this->assertArrayNotHasKey( 'excerpt', $document );
	}

	public function test_find_returns_row_document_with_collection_summary(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$row_id        = $this->create_row( $collection_id, 'Ship the thing' );

		$document = $this->documents->find( $row_id );

		$this->assertNotNull( $document );
		$this->assertSame( $row_id, $document['id'] );
		$this->assertSame( 'Ship the thing', $document['title'] );
		$this->assertSame( "ship-the-thing-{$row_id}", $document['path'] );
		$this->assertSame( $collection_id, $document['collection']['id'] );
		$this->assertSame( 'Projects', $document['collection']['title'] );
		$this->assertSame( "projects-{$collection_id}", $document['collection']['path'] );
		$this->assertArrayNotHasKey( 'icon', $document );
	}

	public function test_row_collection_label_skips_a_collection_the_user_cannot_read(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $admin_id );
		// The admin's private collection is a kind of the author's, so it comes first.
		$private_id  = $this->create_collection( 'reviews', 'Reviews' );
		$readable_id = $this->create_collection( 'notes', 'Notes', $author_id );
		add_post_meta( $private_id, TraitHierarchy::META_KEY, $readable_id );
		$row_id = $this->create_row( $private_id, 'Shared row', $author_id );
		$this->documents->set_memberships( $row_id, array( $private_id, $readable_id ) );
		$this->assertSame( array( $private_id, $readable_id ), $this->documents->membership_ids( $row_id ) );

		wp_set_current_user( $author_id );
		$target   = $this->documents->format_target( $row_id );
		$document = $this->documents->find( $row_id );

		$this->assertIsArray( $target );
		$this->assertSame( $readable_id, $target['collection']['id'] );
		$this->assertSame( 'Notes', $target['collection']['title'] );
		$this->assertNotNull( $document );
		$this->assertSame( $readable_id, $document['collection']['id'] );
		$this->assertSame( 'Notes', $document['collection']['title'] );
	}

	public function test_row_collection_label_is_left_out_when_no_collection_is_readable(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $admin_id );
		$private_id = $this->create_collection( 'reviews', 'Reviews' );
		$row_id     = $this->create_row( $private_id, 'Hidden source', $author_id );

		wp_set_current_user( $author_id );
		$document = $this->documents->find( $row_id );

		$this->assertNotNull( $document );
		$this->assertSame( $row_id, $document['id'] );
		$this->assertArrayNotHasKey( 'collection', $document );
	}

	public function test_collection_summary_carries_the_singular_name(): void {
		$collection_id = $this->create_collection( 'authors', 'Authors' );
		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, 'Author' );

		$summary = $this->documents->format_collection_summary( get_post( $collection_id ) );

		$this->assertSame( 'Authors', $summary['title'] );
		$this->assertSame( 'Author', $summary['singular_name'] );
	}

	public function test_collection_summary_leaves_out_a_missing_singular_name(): void {
		$collection_id = $this->create_collection( 'musicians', 'Musicians' );

		$summary = $this->documents->format_collection_summary( get_post( $collection_id ) );

		$this->assertSame( 'Musicians', $summary['title'] );
		$this->assertArrayNotHasKey( 'singular_name', $summary );
	}

	public function test_find_returns_row_icon_when_set(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$icon          = wp_json_encode(
			array(
				'type' => 'wp',
				'name' => 'people',
			)
		);
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$row_id        = $this->create_row( $collection_id, 'Ada Lovelace' );
		update_post_meta( $row_id, DocumentIdentity::META_KEY, $icon );

		$document = $this->documents->find( $row_id );

		$this->assertSame( $icon, $document['icon'] );
	}

	public function test_find_reports_a_membership_as_shared_row_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_a = $this->create_collection( 'projects', 'Projects' );
		$collection_b = $this->create_collection( 'people', 'People' );
		$row_id       = $this->create_row( $collection_a, 'Ada Lovelace' );
		$this->documents->set_memberships( $row_id, array( $collection_a, $collection_b ) );

		$document = $this->documents->find( $row_id );

		$this->assertNotNull( $document );
		$this->assertContains(
			$document['collection']['id'],
			array( $collection_a, $collection_b ),
			'A shared row reports one of its memberships as its collection.'
		);
	}

	public function test_shared_row_uses_active_collection_as_legacy_source(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$trashed_collection = $this->create_collection( 'archived-projects', 'Archived projects' );
		$active_collection  = $this->create_collection( 'people', 'People' );
		$row_id             = $this->create_row( $trashed_collection, 'Ada Lovelace' );
		$this->documents->set_memberships( $row_id, array( $trashed_collection, $active_collection ) );
		$this->assertSame(
			$trashed_collection,
			$this->documents->find_trait_for_document( get_post( $row_id ) )->ID,
			'The fixture primes the legacy source cache with the collection that will be trashed.'
		);
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => Documents::STATUS_TRASH,
			)
		);

		$row          = get_post( $row_id );
		$all_ids      = array_map(
			static fn( \WP_Post $collection ): int => (int) $collection->ID,
			$this->documents->find_traits_for_document( $row )
		);
		$active_ids   = array_map(
			static fn( \WP_Post $collection ): int => (int) $collection->ID,
			$this->documents->find_live_traits_for_document( $row )
		);
		$legacy_trait = $this->documents->find_trait_for_document( $row );
		$target       = $this->documents->format_target( $row_id );

		$this->assertContains( $trashed_collection, $all_ids );
		$this->assertContains( $active_collection, $all_ids );
		$this->assertSame( array( $active_collection ), $active_ids );
		$this->assertSame( $active_collection, $legacy_trait->ID );
		$this->assertIsArray( $target );
		$this->assertSame( $active_collection, $target['collection']['id'] );
	}

	public function test_set_memberships_replaces_the_full_set(): void {
		$collection_a = $this->create_collection( 'projects', 'Projects' );
		$collection_b = $this->create_collection( 'people', 'People' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );

		$result = $this->documents->set_memberships(
			$row_id,
			array( $collection_a, $collection_b, $collection_a )
		);

		$this->assertIsArray( $result );
		sort( $result );
		$expected = array( $collection_a, $collection_b );
		sort( $expected );
		$this->assertSame( $expected, $result, 'Duplicate ids collapse to a unique set.' );
		$this->assertCount( 2, $this->documents->membership_ids( $row_id ) );

		// Narrowing back to a single membership drops the other term.
		$this->documents->set_memberships( $row_id, array( $collection_b ) );
		$this->assertSame( array( $collection_b ), $this->documents->membership_ids( $row_id ) );
	}

	public function test_set_memberships_rejects_unknown_collection_and_keeps_current(): void {
		$collection_a = $this->create_collection( 'projects', 'Projects' );
		$row_id       = $this->create_row( $collection_a, 'Ada' );

		$result = $this->documents->set_memberships( $row_id, array( $collection_a, 999999 ) );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_trait_not_found', $result->get_error_code() );
		$this->assertSame(
			array( $collection_a ),
			$this->documents->membership_ids( $row_id ),
			'A rejected membership write leaves the existing memberships untouched.'
		);
	}

	public function test_set_memberships_rejects_trashed_collection_and_keeps_current(): void {
		$active_collection  = $this->create_collection( 'projects', 'Projects' );
		$trashed_collection = $this->create_collection( 'archived', 'Archived' );
		$row_id             = $this->create_row( $active_collection, 'Ada' );
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => Documents::STATUS_TRASH,
			)
		);

		$result = $this->documents->set_memberships(
			$row_id,
			array( $active_collection, $trashed_collection )
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_trait_not_found', $result->get_error_code() );
		$this->assertSame( array( $active_collection ), $this->documents->membership_ids( $row_id ) );
	}

	public function test_set_memberships_brings_every_collection_the_given_one_is_a_kind_of(): void {
		$people    = $this->create_collection( 'people', 'People' );
		$authors   = $this->create_collection( 'authors', 'Authors' );
		$novelists = $this->create_collection( 'novelists', 'Novelists' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		add_post_meta( $novelists, TraitHierarchy::META_KEY, $authors );
		$row_id = $this->create_row( $this->create_collection( 'notes', 'Notes' ), 'Ursula' );

		$result = $this->documents->set_memberships( $row_id, array( $novelists ) );

		$this->assertSame( array( $novelists, $authors, $people ), $result );
		$this->assertSame( array( $novelists, $authors, $people ), $this->documents->membership_ids( $row_id ) );
	}

	public function test_set_memberships_skips_a_link_to_something_that_is_no_longer_a_collection(): void {
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, 999_999 );
		$row_id = $this->create_row( $this->create_collection( 'notes', 'Notes' ), 'Ursula' );

		$result = $this->documents->set_memberships( $row_id, array( $authors ) );

		$this->assertSame( array( $authors ), $result );
		$this->assertSame( array( $authors ), $this->documents->membership_ids( $row_id ) );
	}

	public function test_set_memberships_brings_an_archived_ancestor_and_keeps_it_hidden(): void {
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		wp_update_post(
			array(
				'ID'          => $people,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		$row_id = $this->create_row( $this->create_collection( 'notes', 'Notes' ), 'Ursula' );

		$result = $this->documents->set_memberships( $row_id, array( $authors ) );

		$this->assertSame( array( $authors, $people ), $result );
		$this->assertSame(
			array( $authors ),
			array_map(
				static fn( \WP_Post $collection ): int => (int) $collection->ID,
				$this->documents->find_visible_traits_for_document( get_post( $row_id ) )
			),
			'The archived collection stays out of sight until it comes back.'
		);
	}

	public function test_save_with_a_trait_brings_the_collections_it_is_a_kind_of(): void {
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );

		$row_id = $this->documents->save(
			array(
				'title' => 'Ursula K. Le Guin',
				'trait' => $authors,
			)
		);

		$this->assertSame( array( $authors, $people ), $this->documents->membership_ids( $row_id ) );
	}

	public function test_save_with_a_trait_fills_in_the_formulas_of_every_collection_it_joins(): void {
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$age      = $this->create_collection_field( $people, 'Age', 'number' );
		$formula  = $this->create_collection_field( $people, 'Double age', 'formula' );
		$compiled = ( new \Cortext\Formula\Compiler() )->compile( 'field("Age") * 2', $people, $formula );
		update_post_meta( $formula, 'formula_ast', wp_json_encode( $compiled['ast'] ) );
		update_post_meta( $formula, 'formula_dep_field_ids', wp_json_encode( $compiled['deps'] ) );

		$row_id = $this->documents->save(
			array(
				'title' => 'Ursula',
				'trait' => $authors,
				'meta'  => array( "field-{$age}" => '40' ),
			)
		);

		$this->assertSame( 80.0, (float) get_post_meta( $row_id, "field-{$formula}", true ) );
	}

	public function test_a_document_shows_under_its_most_specific_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$people  = $this->create_collection( 'people', 'People' );
		$authors = $this->create_collection( 'authors', 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $people, 'Ursula K. Le Guin' );
		$this->documents->set_memberships( $row_id, array( $people, $authors ) );

		$this->assertSame( array( $authors, $people ), $this->documents->membership_ids( $row_id ) );
		$this->assertSame( $authors, $this->documents->find( $row_id )['collection']['id'] );
	}

	public function test_close_memberships_brings_documents_a_batch_at_a_time_whatever_their_status(): void {
		$people   = $this->create_collection( 'people', 'People' );
		$authors  = $this->create_collection( 'authors', 'Authors' );
		$live     = $this->create_row( $authors, 'Ursula' );
		$trashed  = $this->create_row( $authors, 'Octavia' );
		$archived = $this->create_row( $authors, 'Samuel' );
		wp_update_post(
			array(
				'ID'          => $trashed,
				'post_status' => Documents::STATUS_TRASH,
			)
		);
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );

		$this->assertSame( 3, $this->documents->close_memberships( $authors, 0 ), 'A limit of 0 only counts.' );
		$this->assertSame( 2, $this->documents->close_memberships( $authors, 1 ) );
		$this->assertSame( 0, $this->documents->close_memberships( $authors, 5 ) );
		foreach ( array( $live, $trashed, $archived ) as $row_id ) {
			$this->assertSame( array( $authors, $people ), $this->documents->membership_ids( $row_id ) );
		}
	}

	public function test_find_returns_full_page_collection_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'tasks', 'Tasks' );

		$document = $this->documents->find( $collection_id );

		$this->assertNotNull( $document );
		$this->assertSame( $collection_id, $document['id'] );
		$this->assertSame( 'Tasks', $document['title'] );
		$this->assertSame( "tasks-{$collection_id}", $document['path'] );
		$this->assertArrayNotHasKey(
			'owner',
			$document,
			'Collections do not carry an owner in the universal-document model.'
		);
	}

	public function test_find_row_without_slug_falls_back_to_bare_id(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$row_id        = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => '',
				'post_name'   => '',
			)
		);
		$term_id       = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );

		$document = $this->documents->find( $row_id );

		$this->assertNotNull( $document );
		$this->assertSame( (string) $row_id, $document['path'] );
	}

	public function test_find_returns_null_for_non_document_post_type(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Regular post',
			)
		);

		$this->assertNull( $this->documents->find( $post_id ) );
	}

	public function test_find_returns_null_for_unknown_id(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$this->assertNull( $this->documents->find( 999999 ) );
	}

	public function test_find_excludes_trashed_documents_by_default(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_page();
		wp_trash_post( $page_id );

		$this->assertNull( $this->documents->find( $page_id ) );

		$document = $this->documents->find( $page_id, array( 'allow_trash' => true ) );
		$this->assertNotNull( $document );
	}

	public function test_find_returns_null_when_user_cannot_edit(): void {
		$owner_id = $this->create_user( 'administrator' );
		wp_set_current_user( $owner_id );
		$page_id = $this->create_page(
			array(
				'post_author' => $owner_id,
				'post_status' => 'private',
			)
		);

		wp_set_current_user( $this->create_user( 'author' ) );

		$this->assertNull( $this->documents->find( $page_id ) );
	}

	public function test_find_can_include_excerpt(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_page(
			array(
				'post_content' => "<!-- wp:paragraph -->\n<p>The quick brown fox jumps over the lazy dog.</p>\n<!-- /wp:paragraph -->",
			)
		);

		$document = $this->documents->find( $page_id, array( 'include_excerpt' => true ) );

		$this->assertNotNull( $document );
		$this->assertArrayHasKey( 'excerpt', $document );
		$this->assertStringContainsString( 'quick brown fox', $document['excerpt'] );
		$this->assertStringNotContainsString( '<p>', $document['excerpt'] );
		$this->assertStringNotContainsString( 'wp:paragraph', $document['excerpt'] );
	}

	public function test_template_excerpt_reads_inline_tokens_as_they_are_now(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$target_id = $this->create_page( array( 'post_title' => 'Launch plan' ) );
		$field_id  = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Writer',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		// Saved while the page was "Old plan" and the property was "Author".
		$template_id = $this->create_template(
			sprintf(
				"<!-- wp:paragraph -->\n<p>See <a data-crtxt-mention=\"%d\" class=\"cortext-mention\" href=\"old\">Old plan</a> by <span class=\"cortext-property\" data-crtxt-property=\"%d\" data-crtxt-empty=\"true\">Author</span>.</p>\n<!-- /wp:paragraph -->",
				$target_id,
				$field_id
			)
		);

		$html = Documents::build_template_excerpt( get_post( $template_id ) );

		$this->assertSame( 'See Launch plan by Writer.', wp_strip_all_tags( $html ) );
		// The tokens stay, as spans, so the list draws them as chips.
		$this->assertStringContainsString( 'data-crtxt-mention="' . $target_id . '"', $html );
		$this->assertStringContainsString( 'data-crtxt-property="' . $field_id . '"', $html );
		$this->assertStringNotContainsString( '<a', $html );
		$this->assertStringNotContainsString( 'href', $html );
	}

	public function test_template_excerpt_names_only_real_properties(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$secret_id   = $this->create_page( array( 'post_title' => 'Secret plan' ) );
		$template_id = $this->create_template(
			sprintf(
				'<p><span class="cortext-property" data-crtxt-property="%d" data-crtxt-empty="true">Saved</span> <span class="cortext-property" data-crtxt-property="nope" data-crtxt-empty="true">Other</span></p>',
				$secret_id
			)
		);

		$html = Documents::build_template_excerpt( get_post( $template_id ) );

		// A key that isn't a property keeps what was saved, never another
		// post's title.
		$this->assertSame( 'Saved Other', wp_strip_all_tags( $html ) );
	}

	public function test_template_excerpt_keeps_only_spans_and_trims_by_words(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$target_id   = $this->create_page( array( 'post_title' => 'Launch plan' ) );
		$template_id = $this->create_template(
			sprintf(
				"<!-- wp:paragraph -->\n<p><strong>Bold</strong> <script>alert(1)</script><em>words</em> <a data-crtxt-mention=\"%d\" class=\"cortext-mention\">x</a> %s</p>\n<!-- /wp:paragraph -->",
				$target_id,
				implode( ' ', array_fill( 0, 40, 'more' ) )
			)
		);

		$html = Documents::build_template_excerpt( get_post( $template_id ) );

		$this->assertStringNotContainsString( '<strong', $html );
		$this->assertStringNotContainsString( '<em', $html );
		$this->assertStringNotContainsString( 'alert', $html );
		$this->assertStringContainsString( '>Launch plan</span>', $html );
		$this->assertStringEndsWith( '…', $html );
		// 30 words: Bold, words, the mention's two and 26 of the rest.
		$this->assertSame( 30, str_word_count( wp_strip_all_tags( rtrim( $html, '…' ) ) ) );
	}

	public function test_template_excerpt_closes_a_token_it_cuts_and_drops_one_it_would_open_empty(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$long_id  = $this->create_page( array( 'post_title' => implode( ' ', array_fill( 0, 40, 'long' ) ) ) );
		$short_id = $this->create_page( array( 'post_title' => 'Launch plan' ) );
		$mention  = '<a data-crtxt-mention="%d" class="cortext-mention">x</a>';

		$cut = Documents::build_template_excerpt( get_post( $this->create_template( '<p>' . sprintf( $mention, $long_id ) . '</p>' ) ) );
		$this->assertStringEndsWith( '</span>…', $cut );
		$this->assertSame( 30, substr_count( wp_strip_all_tags( $cut ), 'long' ) );

		$after = Documents::build_template_excerpt(
			get_post( $this->create_template( '<p>' . implode( ' ', array_fill( 0, 30, 'word' ) ) . ' ' . sprintf( $mention, $short_id ) . '</p>' ) )
		);
		$this->assertStringEndsWith( 'word…', $after );
		$this->assertStringNotContainsString( 'cortext-mention', $after );
	}

	public function test_template_excerpt_keeps_the_svg_icons_mentions_draw(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$target_id = $this->create_page( array( 'post_title' => 'Launch plan' ) );
		update_post_meta( $target_id, DocumentIdentity::META_KEY, '{"type":"svg","viewBox":"0 0 20 20","paths":[{"d":"M1 1h2v2z"}]}' );
		// A saved style can't bring its own image; the mention's icon can.
		$template_id = $this->create_template(
			sprintf(
				'<p><span style="background: url(&quot;data:image/svg+xml,%%3Csvg%%3E&quot;)">Saved</span> <a data-crtxt-mention="%d" class="cortext-mention">x</a></p>',
				$target_id
			)
		);

		$html = Documents::build_template_excerpt( get_post( $template_id ) );

		$this->assertSame( 1, substr_count( $html, 'data:image/svg+xml' ) );
		$this->assertStringContainsString( '--cortext-mention-icon-mask', $html );
	}

	public function test_list_returns_pages_and_rows_mixed(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$page_id       = $this->create_page( array( 'post_title' => 'Welcome' ) );
		$row_id        = $this->create_row( $collection_id, 'Launch plan' );

		$result = $this->documents->list();

		$this->assertGreaterThanOrEqual( 2, $result['total'] );
		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $page_id, $ids );
		$this->assertContains( $row_id, $ids );
	}

	public function test_list_matches_search_against_title_and_content(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$matching_title_id   = $this->create_page( array( 'post_title' => 'Quarterly report' ) );
		$matching_content_id = $this->create_page(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Quarterly review notes for the team.',
			)
		);
		$unrelated_id        = $this->create_page( array( 'post_title' => 'Unrelated' ) );

		$result = $this->documents->list( array( 'search' => 'quarterly' ) );

		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $matching_title_id, $ids );
		$this->assertContains( $matching_content_id, $ids );
		$this->assertNotContains( $unrelated_id, $ids );
	}

	public function test_list_and_targets_carry_the_tables_a_document_shows(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$other_id      = $this->create_collection( 'people', 'People' );
		wp_update_post(
			array(
				'ID'           => $collection_id,
				'post_content' => '<!-- wp:cortext/data-view {"collectionId":' . $collection_id . ',"view_list":[{"slug":"default","title":"Table","view":{"type":"table"}}]} /-->',
			)
		);
		$page_id  = $this->create_page(
			array(
				'post_title'   => 'Roadmap',
				'post_content' => '<!-- wp:paragraph --><p>Plan</p><!-- /wp:paragraph -->'
					. '<!-- wp:group --><div class="wp-block-group"><!-- wp:cortext/data-view {"collectionId":' . $other_id . '} /--></div><!-- /wp:group -->'
					. '<!-- wp:cortext/data-view {"collectionId":' . $other_id . ',"view":{"type":"board"},"align":"wide"} /-->'
					. '<!-- wp:cortext/data-view {"collectionId":' . $collection_id . '} /-->'
					. '<!-- wp:cortext/data-view {"collectionId":' . $other_id . '} /-->',
			)
		);
		$plain_id = $this->create_page( array( 'post_title' => 'Plain' ) );

		// A collection's own table keeps its views with the collection; a
		// table on another document brings the views its block keeps. Only
		// the first two at the top level count.
		$this->assertSame(
			array( array( 'collectionId' => $collection_id ) ),
			$this->documents->format_target( $collection_id, array( 'include_tables' => true ) )['tables']
		);
		$this->assertSame(
			array(
				array(
					'collectionId' => $other_id,
					'view'         => array( 'type' => 'board' ),
				),
				array( 'collectionId' => $collection_id ),
			),
			$this->documents->format_target( $page_id, array( 'include_tables' => true ) )['tables']
		);
		$this->assertArrayNotHasKey( 'tables', $this->documents->format_target( $plain_id, array( 'include_tables' => true ) ) );
		$this->assertArrayNotHasKey( 'tables', $this->documents->format_target( $page_id ) );

		$listed = array_column(
			$this->documents->list( array( 'include_tables' => true ) )['documents'],
			null,
			'id'
		);
		$this->assertCount( 2, $listed[ $page_id ]['tables'] );
		$this->assertArrayNotHasKey( 'tables', $listed[ $plain_id ] );
	}

	public function test_list_paginates(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		for ( $i = 0; $i < 5; $i++ ) {
			$this->create_page( array( 'post_title' => "Page {$i}" ) );
		}

		$page_one = $this->documents->list( array( 'per_page' => 2 ) );
		$page_two = $this->documents->list(
			array(
				'per_page' => 2,
				'page'     => 2,
			)
		);

		$this->assertCount( 2, $page_one['documents'] );
		$this->assertCount( 2, $page_two['documents'] );
		$this->assertGreaterThanOrEqual( 5, $page_one['total'] );

		$ids_one = array_map( static fn ( array $doc ): int => $doc['id'], $page_one['documents'] );
		$ids_two = array_map( static fn ( array $doc ): int => $doc['id'], $page_two['documents'] );
		$this->assertSame( array(), array_intersect( $ids_one, $ids_two ) );
	}

	public function test_list_paginates_after_permission_filtering(): void {
		$owner_id  = $this->create_user( 'administrator' );
		$viewer_id = $this->create_user( 'author' );

		wp_set_current_user( $owner_id );
		$this->create_page( array( 'post_author' => $owner_id ) );
		$this->create_page( array( 'post_author' => $owner_id ) );
		$editable_ids = array(
			$this->create_page( array( 'post_author' => $viewer_id ) ),
			$this->create_page( array( 'post_author' => $viewer_id ) ),
			$this->create_page( array( 'post_author' => $viewer_id ) ),
		);

		wp_set_current_user( $viewer_id );

		$page_one = $this->documents->list( array( 'per_page' => 2 ) );
		$page_two = $this->documents->list(
			array(
				'per_page' => 2,
				'page'     => 2,
			)
		);

		$this->assertSame( 3, $page_one['total'] );
		$this->assertSame( 3, $page_two['total'] );
		$this->assertCount( 2, $page_one['documents'] );
		$this->assertCount( 1, $page_two['documents'] );
		$listed_ids = array_map(
			static fn ( array $doc ): int => $doc['id'],
			array_merge( $page_one['documents'], $page_two['documents'] )
		);
		sort( $listed_ids );
		$this->assertSame( $editable_ids, $listed_ids );
	}

	public function test_list_search_pages_never_overlap_when_dates_tie(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$date = '2025-01-01 00:00:00';
		$ids  = array();
		for ( $i = 0; $i < 5; $i++ ) {
			$ids[] = $this->create_page(
				array(
					'post_title'    => "Meeting {$i}",
					'post_date'     => $date,
					'post_date_gmt' => $date,
				)
			);
		}

		$orders  = array();
		$capture = static function ( $pre, WP_Query $query ) use ( &$orders ) {
			// Only the search query ranks by a CASE.
			if ( str_contains( (string) $query->request, 'CASE' ) ) {
				$orders[] = substr( (string) $query->request, (int) strrpos( (string) $query->request, 'END)' ) );
			}
			return $pre;
		};
		add_filter( 'posts_pre_query', $capture, 1, 2 );
		$listed = array();
		for ( $page = 1; $page <= 3; $page++ ) {
			$result = $this->documents->list(
				array(
					'search'   => 'meeting',
					'per_page' => 2,
					'page'     => $page,
				)
			);
			$listed = array_merge( $listed, array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] ) );
		}
		remove_filter( 'posts_pre_query', $capture, 1 );

		global $wpdb;
		$this->assertCount( 3, $orders );
		$this->assertStringStartsWith( "END), {$wpdb->posts}.post_date DESC, {$wpdb->posts}.ID DESC", $orders[0] );
		$this->assertSame( array_reverse( $ids ), $listed );
	}

	public function test_list_skips_per_document_checks_for_users_who_edit_everything(): void {
		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		for ( $i = 0; $i < 3; $i++ ) {
			$this->create_page( array( 'post_author' => $owner_id ) );
		}
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$checks = 0;
		$count  = static function ( array $caps, string $cap ) use ( &$checks ): array {
			if ( 'edit_post' === $cap ) {
				++$checks;
			}
			return $caps;
		};
		add_filter( 'map_meta_cap', $count, 10, 2 );
		$result = $this->documents->list( array( 'per_page' => 2 ) );
		remove_filter( 'map_meta_cap', $count, 10 );

		$this->assertSame( 0, $checks );
		$this->assertSame( 3, $result['total'] );
		$this->assertCount( 2, $result['documents'] );
	}

	public function test_list_filters_documents_a_user_cannot_edit_before_paging(): void {
		$owner_id  = $this->create_user( 'administrator' );
		$viewer_id = $this->create_user( 'editor' );
		get_userdata( $viewer_id )->add_cap( 'edit_private_posts', false );

		wp_set_current_user( $owner_id );
		$this->create_page(
			array(
				'post_author' => $owner_id,
				'post_status' => 'private',
			)
		);
		$editable_ids = array(
			$this->create_page(
				array(
					'post_author' => $owner_id,
					'post_status' => 'draft',
				)
			),
			$this->create_page(
				array(
					'post_author' => $viewer_id,
					'post_status' => 'private',
				)
			),
		);

		wp_set_current_user( $viewer_id );
		$result = $this->documents->list( array( 'per_page' => 1 ) );

		$this->assertSame( 2, $result['total'] );
		$this->assertCount( 1, $result['documents'] );
		$this->assertContains( $result['documents'][0]['id'], $editable_ids );
	}

	public function test_list_attaches_parent_collection_to_each_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'cachedalbums', 'Cached albums' );
		$this->create_row( $collection_id, 'First' );
		$this->create_row( $collection_id, 'Second' );

		$documents = new Documents();
		$result    = $documents->list();

		$rows = array_values(
			array_filter(
				$result['documents'],
				static fn ( array $doc ): bool => isset( $doc['collection'] )
			)
		);
		$this->assertCount( 2, $rows );
		foreach ( $rows as $document ) {
			$this->assertSame( $collection_id, $document['collection']['id'] );
		}
	}

	public function test_list_with_status_trash_returns_trashed_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live    = $this->create_page( array( 'post_title' => 'Live' ) );
		$trashed = $this->create_page( array( 'post_title' => 'Going away' ) );
		wp_trash_post( $trashed );

		$result = $this->documents->list( array( 'status' => Documents::STATUS_TRASH ) );

		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $trashed, $ids );
		$this->assertNotContains( $live, $ids );

		$by_id = array_column( $result['documents'], null, 'id' );
		$this->assertArrayHasKey( 'meta', $by_id[ $trashed ] );
		$this->assertArrayHasKey( TrashCascade::PARENT_MARKER_META, $by_id[ $trashed ]['meta'] );
	}

	public function test_format_target_hides_archived_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_page( array( 'post_status' => Documents::STATUS_ARCHIVED ) );

		$result = $this->documents->format_target( $page_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_document_target_hidden', $result->get_error_code() );
		$this->assertSame( 404, $result->get_error_data()['status'] );
	}

	public function test_format_target_hides_row_when_its_collection_is_archived(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'archived-projects', 'Archived projects' );
		$row_id        = $this->create_row( $collection_id, 'Still active' );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->documents->format_target( $row_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_document_target_hidden', $result->get_error_code() );
	}

	public function test_tree_page_with_a_trait_reads_as_a_page_even_when_its_collection_is_archived(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'archived-projects', 'Archived projects' );
		$page_id       = $this->documents->save(
			array(
				'title'  => 'Reading list',
				'status' => 'private',
			)
		);
		wp_set_object_terms( $page_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$document = $this->documents->find( $page_id, array( 'include_trait_flags' => true ) );
		$target   = $this->documents->format_target( $page_id );

		$this->assertIsArray( $document );
		$this->assertArrayNotHasKey( 'collection', $document );
		$this->assertTrue( $document['cortext_in_tree'] );
		$this->assertIsArray( $target );
		$this->assertSame( $page_id, $target['id'] );
	}

	public function test_tree_page_hides_a_retired_collection_it_still_carries(): void {
		$archived_id = $this->create_collection( 'archived-projects', 'Archived projects' );
		$page_id     = $this->documents->save( array( 'title' => 'Reading list' ) );
		wp_set_object_terms( $page_id, array( TraitTaxonomy::term_id_for_trait( $archived_id ) ), TraitTaxonomy::TAXONOMY );
		$row_id = $this->create_row( $archived_id, 'Retired with it' );
		wp_update_post(
			array(
				'ID'          => $archived_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$this->assertSame( array(), $this->documents->find_visible_traits_for_document( get_post( $page_id ) ) );
		$this->assertSame( array( $archived_id ), $this->documents->membership_ids( $page_id ), 'The page keeps the trait for a later unarchive.' );
		$this->assertSame(
			array( $archived_id ),
			array_map( static fn( $collection ): int => (int) $collection->ID, $this->documents->find_visible_traits_for_document( get_post( $row_id ) ) ),
			'A row retired with its collection still shows it.'
		);
	}

	public function test_trait_flags_report_a_row_outside_the_tree(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'books', 'Books' );
		$row_id        = $this->create_row( $collection_id, 'Dune' );

		$document = $this->documents->find( $row_id, array( 'include_trait_flags' => true ) );

		$this->assertFalse( $document['cortext_in_tree'] );
		$this->assertSame( $collection_id, $document['collection']['id'] );
	}

	public function test_shared_row_with_an_archived_collection_targets_its_live_one(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$archived_collection = $this->create_collection( 'archived-projects', 'Archived projects' );
		$live_collection     = $this->create_collection( 'people', 'People' );
		$row_id              = $this->create_row( $archived_collection, 'Ada' );
		$this->documents->set_memberships( $row_id, array( $archived_collection, $live_collection ) );
		wp_update_post(
			array(
				'ID'          => $archived_collection,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$target      = $this->documents->format_target( $row_id );
		$memberships = array_column( $this->documents->get_memberships( $row_id ), 'active', 'id' );

		$this->assertIsArray( $target );
		$this->assertSame( $live_collection, $target['collection']['id'] );
		$this->assertTrue( $memberships[ $live_collection ] );
		$this->assertFalse( $memberships[ $archived_collection ] );
	}

	public function test_archive_listing_keeps_the_collection_of_an_archived_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'archived-projects', 'Archived projects' );
		$row_id        = $this->create_row( $collection_id, 'Archived with it' );
		foreach ( array( $collection_id, $row_id ) as $post_id ) {
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_status' => Documents::STATUS_ARCHIVED,
				)
			);
		}

		$document = $this->documents->format_document( get_post( $row_id ), array( 'include_archive_meta' => true ) );

		$this->assertIsArray( $document );
		$this->assertSame( $collection_id, $document['collection']['id'] );
	}

	public function test_archive_listing_labels_a_row_with_a_collection_the_user_can_read(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $admin_id );
		// The admin's private collection is a kind of the author's, so it comes first.
		$private_id  = $this->create_collection( 'reviews', 'Reviews' );
		$readable_id = $this->create_collection( 'notes', 'Notes', $author_id );
		add_post_meta( $private_id, TraitHierarchy::META_KEY, $readable_id );
		$row_id = $this->create_row( $private_id, 'Archived with both', $author_id );
		$this->documents->set_memberships( $row_id, array( $private_id, $readable_id ) );
		foreach ( array( $private_id, $readable_id, $row_id ) as $post_id ) {
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_status' => Documents::STATUS_ARCHIVED,
				)
			);
		}
		$this->assertSame( array(), $this->documents->find_live_traits_for_document( get_post( $row_id ) ) );

		wp_set_current_user( $author_id );
		$document = $this->documents->format_document( get_post( $row_id ), array( 'include_archive_meta' => true ) );

		$this->assertIsArray( $document );
		$this->assertSame( $readable_id, $document['collection']['id'] );
	}

	public function test_list_excludes_trashed_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live_id    = $this->create_page( array( 'post_title' => 'Live page' ) );
		$trashed_id = $this->create_page( array( 'post_title' => 'Will trash' ) );
		wp_trash_post( $trashed_id );

		$result = $this->documents->list();

		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $live_id, $ids );
		$this->assertNotContains( $trashed_id, $ids );
	}

	public function test_list_search_matches_row_by_text_field(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$status_field  = $this->create_collection_field( $collection_id, 'Status', 'text' );

		$matching_id  = $this->create_row( $collection_id, 'First row' );
		$unrelated_id = $this->create_row( $collection_id, 'Second row' );
		update_post_meta( $matching_id, "field-{$status_field}", 'shipping today' );
		update_post_meta( $unrelated_id, "field-{$status_field}", 'parked' );

		$result = $this->documents->list( array( 'search' => 'shipping' ) );

		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $matching_id, $ids );
		$this->assertNotContains( $unrelated_id, $ids );
	}

	public function test_list_search_matches_row_by_email_and_url_fields(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'contacts', 'Contacts' );
		$email_field   = $this->create_collection_field( $collection_id, 'Email', 'email' );
		$url_field     = $this->create_collection_field( $collection_id, 'Site', 'url' );

		$email_match_id = $this->create_row( $collection_id, 'Alice' );
		$url_match_id   = $this->create_row( $collection_id, 'Bob' );
		$unrelated_id   = $this->create_row( $collection_id, 'Carol' );
		update_post_meta( $email_match_id, "field-{$email_field}", 'alice@example.org' );
		update_post_meta( $url_match_id, "field-{$url_field}", 'https://acme.test/blog' );

		$by_email = $this->documents->list( array( 'search' => 'example.org' ) );
		$by_url   = $this->documents->list( array( 'search' => 'acme.test' ) );

		$email_ids = array_map( static fn ( array $doc ): int => $doc['id'], $by_email['documents'] );
		$url_ids   = array_map( static fn ( array $doc ): int => $doc['id'], $by_url['documents'] );

		$this->assertContains( $email_match_id, $email_ids );
		$this->assertNotContains( $unrelated_id, $email_ids );
		$this->assertContains( $url_match_id, $url_ids );
		$this->assertNotContains( $unrelated_id, $url_ids );
	}

	public function test_list_search_ignores_non_text_field_values(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$count_field   = $this->create_collection_field( $collection_id, 'Count', 'number' );
		$pick_field    = $this->create_collection_field( $collection_id, 'Pick', 'select' );

		$number_row_id = $this->create_row( $collection_id, 'Numbers' );
		$select_row_id = $this->create_row( $collection_id, 'Selects' );
		update_post_meta( $number_row_id, "field-{$count_field}", '12345' );
		update_post_meta( $select_row_id, "field-{$pick_field}", 'shipping' );

		$result = $this->documents->list( array( 'search' => '12345' ) );
		$ids    = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertNotContains( $number_row_id, $ids );

		$result = $this->documents->list( array( 'search' => 'shipping' ) );
		$ids    = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertNotContains( $select_row_id, $ids );
	}

	public function test_list_search_ranks_title_matches_above_body_matches(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		// Older page with the term in its title.
		$title_match = $this->create_page(
			array(
				'post_title'        => 'Quarterly report',
				'post_modified'     => '2025-01-01 00:00:00',
				'post_modified_gmt' => '2025-01-01 00:00:00',
			)
		);
		// Newer page whose title misses the term but body matches.
		$body_match = $this->create_page(
			array(
				'post_title'        => 'Notes',
				'post_content'      => 'Quarterly review notes for the team.',
				'post_modified'     => '2025-06-01 00:00:00',
				'post_modified_gmt' => '2025-06-01 00:00:00',
			)
		);

		$result = $this->documents->list( array( 'search' => 'quarterly' ) );
		$ids    = array_map(
			static fn ( array $doc ): int => $doc['id'],
			$result['documents']
		);

		$title_pos = array_search( $title_match, $ids, true );
		$body_pos  = array_search( $body_match, $ids, true );

		$this->assertNotFalse( $title_pos );
		$this->assertNotFalse( $body_pos );
		$this->assertLessThan(
			$body_pos,
			$title_pos,
			'Title match should rank above body-only match even when the body-match document is newer.'
		);
	}

	public function test_list_search_ranks_title_prefix_above_title_substring(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		// Page whose title CONTAINS the term but does not start with it,
		// and that has been modified more recently.
		$substring_match = $this->create_page(
			array(
				'post_title'        => 'Meeting notes',
				'post_modified'     => '2025-06-01 00:00:00',
				'post_modified_gmt' => '2025-06-01 00:00:00',
			)
		);
		// Page whose title STARTS with the term, older.
		$prefix_match = $this->create_page(
			array(
				'post_title'        => 'Terry Pratchett',
				'post_modified'     => '2025-01-01 00:00:00',
				'post_modified_gmt' => '2025-01-01 00:00:00',
			)
		);

		$result = $this->documents->list( array( 'search' => 'te' ) );
		$ids    = array_map(
			static fn ( array $doc ): int => $doc['id'],
			$result['documents']
		);

		$prefix_pos    = array_search( $prefix_match, $ids, true );
		$substring_pos = array_search( $substring_match, $ids, true );

		$this->assertNotFalse( $prefix_pos );
		$this->assertNotFalse( $substring_pos );
		$this->assertLessThan(
			$substring_pos,
			$prefix_pos,
			'Title prefix match should rank above title substring match regardless of modified date.'
		);
	}

	public function test_list_search_returns_pages_and_rows_in_one_pass(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$status_field  = $this->create_collection_field( $collection_id, 'Status', 'text' );

		$page_id = $this->create_page(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Discussing the alpha launch this week.',
			)
		);
		$row_id  = $this->create_row( $collection_id, 'Mobile rollout' );
		update_post_meta( $row_id, "field-{$status_field}", 'alpha pilot' );

		$result = $this->documents->list( array( 'search' => 'alpha' ) );

		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $page_id, $ids );
		$this->assertContains( $row_id, $ids );
	}

	public function test_list_search_requires_all_terms_to_match_somewhere(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		$status_field  = $this->create_collection_field( $collection_id, 'Status', 'text' );

		$row_one = $this->create_row( $collection_id, 'Apollo' );
		update_post_meta( $row_one, "field-{$status_field}", 'pilot' );

		$row_two = $this->create_row( $collection_id, 'Apollo' );
		update_post_meta( $row_two, "field-{$status_field}", 'frozen' );

		$result = $this->documents->list( array( 'search' => 'apollo pilot' ) );
		$ids    = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );

		$this->assertContains( $row_one, $ids );
		$this->assertNotContains( $row_two, $ids );
	}

	public function test_ancestor_ids_climb_parents_and_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$top_id        = $this->create_page();
		$collection_id = $this->create_collection( 'projects', 'Projects' );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_parent' => $top_id,
			)
		);
		$row_id = $this->create_row( $collection_id, 'Ship it' );
		// A page can sit under a row.
		$page_id = $this->create_page( array( 'post_parent' => $row_id ) );
		$this->create_page( array( 'post_parent' => $top_id ) );

		$this->assertSame( array( $row_id, $collection_id, $top_id ), $this->documents->ancestor_ids( $page_id ) );
		$this->assertSame( array(), $this->documents->ancestor_ids( $top_id ) );
		$this->assertSame( array(), $this->documents->ancestor_ids( 0 ) );
	}

	public function test_ancestor_ids_leave_out_the_collections_of_a_page_in_the_tree(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id     = $this->create_page();
		$collection_id = $this->create_collection( 'books', 'Books' );
		$page_id       = $this->create_page( array( 'post_parent' => $parent_id ) );
		wp_set_object_terms( $page_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );

		$this->assertSame( array( $parent_id ), $this->documents->ancestor_ids( $page_id ) );
	}

	public function test_ancestor_ids_stop_at_a_document_the_user_does_not_get_in_lists(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		$top_id    = $this->create_page( array( 'post_author' => $author_id ) );
		$hidden_id = $this->create_page(
			array(
				'post_author' => $admin_id,
				'post_status' => 'publish',
				'post_parent' => $top_id,
			)
		);
		$near_id   = $this->create_page(
			array(
				'post_author' => $author_id,
				'post_parent' => $hidden_id,
			)
		);
		$page_id   = $this->create_page(
			array(
				'post_author' => $author_id,
				'post_parent' => $near_id,
			)
		);

		wp_set_current_user( $author_id );
		$this->assertSame( array( $near_id ), $this->documents->ancestor_ids( $page_id ) );
		$this->assertSame( array(), $this->documents->ancestor_ids( $hidden_id ) );

		wp_set_current_user( $admin_id );
		$this->assertSame( array( $near_id, $hidden_id, $top_id ), $this->documents->ancestor_ids( $page_id ) );
	}

	public function test_trash_brings_the_live_pages_above_each_document(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		$top_id    = $this->create_page(
			array(
				'post_author' => $admin_id,
				'post_title'  => 'Company',
			)
		);
		$parent_id = $this->create_page(
			array(
				'post_author' => $author_id,
				'post_title'  => 'Research notes',
				'post_parent' => $top_id,
			)
		);
		$page_id   = $this->create_page(
			array(
				'post_author' => $author_id,
				'post_status' => Documents::STATUS_TRASH,
				'post_parent' => $parent_id,
			)
		);
		$parent    = array(
			'id'     => $parent_id,
			'parent' => $top_id,
			'title'  => 'Research notes',
		);
		$args      = array(
			'status'            => Documents::STATUS_TRASH,
			'include_ancestors' => true,
		);

		wp_set_current_user( $admin_id );
		$documents = array_column( $this->documents->list( $args )['documents'], null, 'id' );
		$this->assertSame(
			array(
				$parent,
				array(
					'id'     => $top_id,
					'parent' => 0,
					'title'  => 'Company',
				),
			),
			$documents[ $page_id ]['ancestors']
		);

		wp_set_current_user( $author_id );
		$documents = array_column( $this->documents->list( $args )['documents'], null, 'id' );
		$this->assertSame( array( $parent ), $documents[ $page_id ]['ancestors'] );
	}

	public function test_list_trash_still_finds_row_by_title(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id  = $this->create_collection( 'projects', 'Projects' );
		$kept_row_id    = $this->create_row( $collection_id, 'Keeper' );
		$trashed_row_id = $this->create_row( $collection_id, 'Spaceship' );
		wp_trash_post( $trashed_row_id );

		$result = $this->documents->list(
			array(
				'status' => Documents::STATUS_TRASH,
				'search' => 'spaceship',
			)
		);

		$ids = array_map( static fn ( array $doc ): int => $doc['id'], $result['documents'] );
		$this->assertContains( $trashed_row_id, $ids );
		$this->assertNotContains( $kept_row_id, $ids );
	}

	public function test_format_document_returns_null_for_non_document_post_type(): void {
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Regular post',
			)
		);
		$post    = get_post( $post_id );

		$this->assertNull( $this->documents->format_document( $post ) );
	}

	public function test_format_document_with_trash_meta_exposes_collection_and_row_shape(): void {
		// The sidebar Trash panel reads `cortext_defines_trait` and `crtxt_trait`
		// from the formatted payload to distinguish collections from rows and to
		// keep the type-to-confirm guard on collection deletes. Pages define no
		// trait; collections define one; rows carry a term.
		$page_id = (int) wp_insert_post(
			array(
				'post_type'   => \Cortext\PostType\Document::POST_TYPE,
				'post_status' => 'trash',
				'post_title'  => 'A trashed page',
			)
		);

		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => \Cortext\PostType\Document::POST_TYPE,
				'post_status' => 'trash',
				'post_title'  => 'A trashed collection',
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', '42' );

		$row_id  = (int) wp_insert_post(
			array(
				'post_type'   => \Cortext\PostType\Document::POST_TYPE,
				'post_status' => 'trash',
				'post_title'  => 'A trashed row',
			)
		);
		$term_id = \Cortext\Taxonomy\TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $term_id ), \Cortext\Taxonomy\TraitTaxonomy::TAXONOMY );

		$page       = $this->documents->format_document(
			get_post( $page_id ),
			array( 'include_trash_meta' => true )
		);
		$collection = $this->documents->format_document(
			get_post( $collection_id ),
			array( 'include_trash_meta' => true )
		);
		$row        = $this->documents->format_document(
			get_post( $row_id ),
			array( 'include_trash_meta' => true )
		);

		$this->assertSame( array(), $page['meta']['cortext_fields'] );
		$this->assertSame( array(), $page['crtxt_trait'] );

		$this->assertSame( array( 42 ), $collection['meta']['cortext_fields'] );
		$this->assertSame( array(), $collection['crtxt_trait'] );

		$this->assertSame( array(), $row['meta']['cortext_fields'] );
		$this->assertSame( array( $term_id ), $row['crtxt_trait'] );

		// `definesTrait()` on the client reads `cortext_defines_trait`; without
		// it a trashed collection reads as a page and loses its delete guard.
		$this->assertFalse( $page['cortext_defines_trait'] );
		$this->assertTrue( $collection['cortext_defines_trait'] );
		$this->assertFalse( $row['cortext_defines_trait'] );
	}

	public function test_save_creates_page_when_no_fields_or_collection(): void {
		$id = $this->documents->save(
			array(
				'title'  => 'About',
				'status' => 'private',
			)
		);

		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );
		$this->assertSame( 'About', get_post( $id )->post_title );
		$this->assertSame( 'private', get_post( $id )->post_status );
		$this->assertFalse( Document::is_collection( $id ) );
		$this->assertSame( array(), wp_get_object_terms( $id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) ) );
	}

	public function test_save_creates_collection_from_fields(): void {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Author',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);

		$collection_id = $this->documents->save(
			array(
				'title'  => 'Books',
				'fields' => array( $field_id ),
			)
		);

		$this->assertIsInt( $collection_id );
		$this->assertTrue( Document::is_collection( $collection_id ) );
		$this->assertSame(
			array( (string) $field_id ),
			get_post_meta( $collection_id, 'cortext_fields', false )
		);
		// The mirror term is created by the meta sync hook.
		$this->assertGreaterThan( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );
	}

	public function test_save_creates_empty_collection_when_fields_key_is_empty(): void {
		// A brand-new collection has only the implicit title and zero custom
		// fields. The `fields` key (even empty) designates it a collection, so
		// it must still get a mirror term and read as a collection.
		$collection_id = $this->documents->save(
			array(
				'title'  => 'Empty Books',
				'fields' => array(),
			)
		);

		$this->assertIsInt( $collection_id );
		$this->assertTrue(
			Document::is_collection( $collection_id ),
			'A collection with no custom fields is still a collection.'
		);
		$this->assertGreaterThan(
			0,
			TraitTaxonomy::term_id_for_trait( $collection_id )
		);
		$this->assertSame(
			array(),
			Document::collection_field_ids( $collection_id )
		);
	}

	public function test_save_without_fields_key_stays_a_page(): void {
		$page_id = $this->documents->save( array( 'title' => 'Just a page' ) );

		$this->assertIsInt( $page_id );
		$this->assertFalse( Document::is_collection( $page_id ) );
		$this->assertSame( 0, TraitTaxonomy::term_id_for_trait( $page_id ) );
	}

	public function test_save_creates_row_when_trait_passed(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );

		$row_id = $this->documents->save(
			array(
				'title' => 'The Left Hand of Darkness',
				'trait' => $collection_id,
			)
		);

		$this->assertIsInt( $row_id );
		$row = get_post( $row_id );
		$this->assertNotNull( $this->documents->find_trait_for_document( $row ) );
		$this->assertSame(
			$collection_id,
			(int) $this->documents->find_trait_for_document( $row )->ID
		);
	}

	public function test_save_returns_error_for_unknown_trait(): void {
		$result = $this->documents->save(
			array(
				'title' => 'Orphan row',
				'trait' => 999_999,
			)
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_trait_not_found', $result->get_error_code() );
	}


	public function test_save_returns_error_for_unknown_id_on_update(): void {
		$result = $this->documents->save(
			array(
				'id'    => 999_999,
				'title' => 'Ghost',
			)
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_document_not_found', $result->get_error_code() );
	}

	public function test_save_updates_existing_document(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );
		$row_id        = $this->create_row( $collection_id, 'Old title' );

		$result = $this->documents->save(
			array(
				'id'    => $row_id,
				'title' => 'New title',
				// Unregistered meta key acts as a breadcrumb (mirrors the
				// pattern used by the Notion importer).
				'meta'  => array( 'cortext_notion_page_id' => 'abc-123' ),
			)
		);

		$this->assertSame( $row_id, $result );
		$this->assertSame( 'New title', get_post( $row_id )->post_title );
		$this->assertSame( 'abc-123', get_post_meta( $row_id, 'cortext_notion_page_id', true ) );
	}

	public function test_save_replaces_collection_fields_on_update(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );
		$first_field   = (int) get_post_meta( $collection_id, 'cortext_fields', false )[0];
		$second_field  = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Year',
				'meta_input'  => array( 'type' => 'number' ),
			)
		);

		$this->documents->save(
			array(
				'id'     => $collection_id,
				'fields' => array( $second_field ),
			)
		);

		$this->assertSame(
			array( (string) $second_field ),
			get_post_meta( $collection_id, 'cortext_fields', false )
		);
		unset( $first_field );
	}

	public function test_save_rejects_a_trait_on_update_and_keeps_every_membership(): void {
		$books  = $this->create_collection( 'books', 'Books' );
		$novels = $this->create_collection( 'novels', 'Novels' );
		$row_id = $this->create_row( $books, 'The Dispossessed' );
		$this->documents->set_memberships( $row_id, array( $books, $novels ) );
		$before = $this->documents->membership_ids( $row_id );

		$result = $this->documents->save(
			array(
				'id'    => $row_id,
				'title' => 'Renamed',
				'trait' => $novels,
			)
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_trait_on_update', $result->get_error_code() );
		$this->assertSame( 'The Dispossessed', get_post( $row_id )->post_title );
		$this->assertCount( 2, $before );
		$this->assertSame( $before, ( new Documents() )->membership_ids( $row_id ) );
	}

	public function test_save_rejects_a_trait_on_update_for_a_tree_page(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );
		$page_id       = $this->documents->save( array( 'title' => 'Reading list' ) );
		$this->documents->set_memberships( $page_id, array( $collection_id ) );

		$result = $this->documents->save(
			array(
				'id'    => $page_id,
				'trait' => 0,
			)
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_trait_on_update', $result->get_error_code() );
		$this->assertSame( array( $collection_id ), ( new Documents() )->membership_ids( $page_id ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $page_id ) );
	}

	public function test_save_creates_a_row_outside_the_tree(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );

		$row_id = $this->documents->save(
			array(
				'title' => 'Dune',
				'trait' => $collection_id,
			)
		);

		$this->assertFalse( DocumentPlacement::is_in_tree( $row_id ) );
		$this->assertSame( Documents::KIND_ROW, Documents::kind_for_document( get_post( $row_id ) ) );
	}

	public function test_save_refuses_a_parent_for_a_row(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );
		$page_id       = $this->documents->save( array( 'title' => 'Shelf' ) );
		$row_id        = $this->create_row( $collection_id, 'Dune' );

		$created = $this->documents->save(
			array(
				'title'  => 'Emma',
				'trait'  => $collection_id,
				'parent' => $page_id,
			)
		);
		$moved   = $this->documents->save(
			array(
				'id'     => $row_id,
				'parent' => $page_id,
			)
		);

		$this->assertSame( 'cortext_parent_outside_tree', $created->get_error_code() );
		$this->assertSame( 'cortext_parent_outside_tree', $moved->get_error_code() );
		$this->assertSame( 0, get_post( $row_id )->post_parent );
	}

	public function test_kind_follows_the_place_not_the_traits(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );
		$page_id       = $this->documents->save( array( 'title' => 'Reading list' ) );
		wp_set_object_terms( $page_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );

		$this->assertSame( Documents::KIND_PAGE, Documents::kind_for_document( get_post( $page_id ) ) );
		$this->assertSame( Documents::KIND_COLLECTION, Documents::kind_for_document( get_post( $collection_id ) ) );
	}

	public function test_set_memberships_keeps_a_rows_last_trait(): void {
		$collection_id = $this->create_collection( 'books', 'Books' );
		$row_id        = $this->create_row( $collection_id, 'Dune' );
		$page_id       = $this->documents->save( array( 'title' => 'Reading list' ) );
		wp_set_object_terms( $page_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );

		$row_result  = $this->documents->set_memberships( $row_id, array() );
		$page_result = $this->documents->set_memberships( $page_id, array() );

		$this->assertSame( 'cortext_membership_empty', $row_result->get_error_code() );
		$this->assertSame( array( $collection_id ), $this->documents->membership_ids( $row_id ) );
		$this->assertSame( array(), $page_result );
		$this->assertSame( array(), $this->documents->membership_ids( $page_id ) );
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

	private function create_template( string $content ): int {
		return (int) wp_insert_post(
			array(
				'post_type'    => TemplatePostType::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Template',
				'post_content' => $content,
			)
		);
	}

	private function create_page( array $args = array() ): int {
		$defaults = array(
			'post_type'   => Document::POST_TYPE,
			'post_status' => 'private',
			'post_title'  => 'Test page ' . wp_generate_uuid4(),
		);

		$id = wp_insert_post( array_merge( $defaults, $args ) );
		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );
		return (int) $id;
	}

	/**
	 * Creates a collection document with one default field so the
	 * `cortext_fields` meta is non-empty and the universal-model helpers
	 * treat the post as a collection.
	 *
	 * @param string $slug      Cosmetic legacy slug used as `post_name`.
	 * @param string $title     Collection title.
	 * @param int    $author_id Owner; defaults to the current user.
	 */
	private function create_collection( string $slug, string $title = 'Collection', int $author_id = 0 ): int {
		$id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_name'   => $slug,
				'post_author' => $author_id > 0 ? $author_id : get_current_user_id(),
			)
		);
		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $id, 'cortext_fields', (string) $field_id );

		return (int) $id;
	}

	private function create_row( int $collection_id, string $title, int $author_id = 0 ): int {
		$id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_author' => $author_id > 0 ? $author_id : get_current_user_id(),
			)
		);
		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( (int) $id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( (int) $id );

		return (int) $id;
	}

	private function create_collection_field( int $collection_id, string $title, string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		return $field_id;
	}
}
