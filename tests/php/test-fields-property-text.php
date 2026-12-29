<?php
/**
 * Tests for Cortext\Fields\PropertyText and the `cortext/property` bindings source.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Editor\DocumentPropertiesBlock;
use Cortext\Editor\PropertyBindings;
use Cortext\Fields\PropertyText;
use Cortext\Frontend\PropertyRenderer;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\RowsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Block;

final class Test_Fields_Property_Text extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	/**
	 * Cases shared with `tests/js/utils/propertyText.test.js`.
	 *
	 * @return array<string,array{0:array}>
	 */
	public function shared_cases(): array {
		$fixture = json_decode(
			(string) file_get_contents( dirname( __DIR__ ) . '/fixtures/property-text.json' ), // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local fixture file.
			true
		);
		$cases   = array();
		foreach ( $fixture['cases'] as $case ) {
			$cases[ $case['name'] ] = array( $case );
		}
		return $cases;
	}

	/**
	 * Formats each shared case the way the editor does.
	 *
	 * @dataProvider shared_cases
	 *
	 * @param array $test_case Fixture case.
	 */
	public function test_formats_shared_cases( array $test_case ): void {
		if ( ! class_exists( \NumberFormatter::class ) ) {
			$this->markTestSkipped( 'The shared cases expect intl formatting.' );
		}

		$text = PropertyText::format( $test_case['value'], $test_case['config'] );

		$this->assertSame( $test_case['expected'], str_replace( "\u{202F}", ' ', $text ) );
	}

	/**
	 * Markup cases shared with `tests/js/utils/propertyMarkup.test.js`.
	 *
	 * @return array<string,array{0:array}>
	 */
	public function shared_markup_cases(): array {
		$fixture = json_decode(
			(string) file_get_contents( dirname( __DIR__ ) . '/fixtures/property-markup.json' ), // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local fixture file.
			true
		);
		$cases   = array();
		foreach ( $fixture['cases'] as $case ) {
			$cases[ $case['name'] ] = array( $case );
		}
		return $cases;
	}

	/**
	 * Builds each shared case's markup the way the editor does.
	 *
	 * @dataProvider shared_markup_cases
	 *
	 * @param array $test_case Fixture case.
	 */
	public function test_builds_shared_markup_cases( array $test_case ): void {
		$this->assertSame( $test_case['expected'], PropertyText::format_markup( $test_case['value'], $test_case['config'] ) );
	}

	public function test_reads_a_row_property(): void {
		$collection_id = $this->create_collection( 'Books' );
		$field_id      = $this->add_field( $collection_id, 'Pages', 'number', array( 'number_format' => '{"style":"comma"}' ) );
		$row_id        = $this->create_row( $collection_id, 'Dune' );
		update_post_meta( $row_id, "field-{$field_id}", '1200' );

		$this->assertSame( '1,200', $this->property_text()->for_row( $row_id, (string) $field_id ) );
		$this->assertSame( '1200', $this->property_text()->for_row( $row_id, (string) $field_id, true ) );
	}

	public function test_reads_system_properties(): void {
		$collection_id = $this->create_collection( 'Books' );
		$this->add_field( $collection_id, 'Pages', 'number' );
		$row_id = $this->create_row( $collection_id, 'Dune' );
		$author = 'Ada Lovelace';
		wp_update_user(
			array(
				'ID'           => get_current_user_id(),
				'display_name' => $author,
			)
		);

		$this->assertSame( $author, $this->property_text()->for_row( $row_id, 'created_by' ) );
		$this->assertSame( $author, $this->property_text()->for_row( $row_id, 'modified_by' ) );
		if ( class_exists( \NumberFormatter::class ) ) {
			wp_update_post(
				array(
					'ID'            => $row_id,
					'post_date'     => '2026-11-21 15:04:00',
					'post_date_gmt' => '2026-11-21 15:04:00',
				)
			);
			// Same format as the properties panel.
			$this->assertSame(
				'11/21/2026, 03:04 PM',
				str_replace( "\u{202F}", ' ', $this->property_text()->for_row( $row_id, 'created_at' ) )
			);
		}
	}

	public function test_ignores_fields_outside_the_row_collection(): void {
		$collection_id = $this->create_collection( 'Books' );
		$other_id      = $this->create_collection( 'Films' );
		$field_id      = $this->add_field( $other_id, 'Director', 'text' );
		$row_id        = $this->create_row( $collection_id, 'Dune' );
		update_post_meta( $row_id, "field-{$field_id}", 'Villeneuve' );

		$this->assertSame( '', $this->property_text()->for_row( $row_id, (string) $field_id ) );
		$this->assertSame( '', $this->property_text()->for_row( $row_id, 'not-a-field' ) );
	}

	public function test_reads_properties_from_every_collection_of_the_row(): void {
		$books_id   = $this->create_collection( 'Books' );
		$films_id   = $this->create_collection( 'Films' );
		$pages_id   = $this->add_field( $books_id, 'Pages', 'number' );
		$runtime_id = $this->add_field( $films_id, 'Runtime', 'number' );
		$row_id     = $this->create_row( $books_id, 'Dune' );
		wp_set_object_terms( $row_id, TraitTaxonomy::term_id_for_trait( $films_id ), TraitTaxonomy::TAXONOMY, true );
		update_post_meta( $row_id, "field-{$pages_id}", '412' );
		update_post_meta( $row_id, "field-{$runtime_id}", '155' );

		$this->assertSame( '412', $this->property_text()->for_row( $row_id, (string) $pages_id ) );
		$this->assertSame( '155', $this->property_text()->for_row( $row_id, (string) $runtime_id ) );
	}

	public function test_hides_private_rows_of_private_collections_from_visitors(): void {
		$collection_id = $this->create_document( 'Diary', 'private' );
		$field_id      = $this->add_field( $collection_id, 'Mood', 'text' );
		$private_id    = $this->create_row( $collection_id, 'Monday', 'private' );
		$published_id  = $this->create_row( $collection_id, 'Tuesday' );
		update_post_meta( $private_id, "field-{$field_id}", 'Calm' );
		update_post_meta( $published_id, "field-{$field_id}", 'Glad' );

		$this->assertSame( 'Calm', $this->property_text()->for_row( $private_id, (string) $field_id ) );

		wp_set_current_user( 0 );

		$this->assertSame( '', $this->property_text()->for_row( $private_id, (string) $field_id ) );
		// Publishing the row published its values.
		$this->assertSame( 'Glad', $this->property_text()->for_row( $published_id, (string) $field_id ) );
	}

	public function test_returns_nothing_for_pages(): void {
		$page_id = $this->create_document( 'Notes', 'publish' );

		$this->assertSame( '', $this->property_text()->for_row( $page_id, 'created_by' ) );
	}

	public function test_shows_relation_titles_from_a_published_collection_to_visitors(): void {
		[ $row_id, $field_id ] = $this->create_row_with_authors( 'publish' );

		wp_set_current_user( 0 );

		// Rows are private by default; a published collection makes them public.
		$this->assertSame( 'Frank Herbert, Brian Herbert', $this->property_text()->for_row( $row_id, (string) $field_id ) );
	}

	public function test_hides_relation_titles_from_an_unpublished_collection_from_visitors(): void {
		[ $row_id, $field_id ] = $this->create_row_with_authors( 'private' );

		$this->assertSame( 'Frank Herbert, Brian Herbert', $this->property_text()->for_row( $row_id, (string) $field_id ) );

		wp_set_current_user( 0 );

		$this->assertSame( '', $this->property_text()->for_row( $row_id, (string) $field_id ) );
	}

	public function test_bindings_source_fills_attributes(): void {
		$collection_id = $this->create_collection( 'Books' );
		$url_field     = $this->add_field( $collection_id, 'Cover', 'url' );
		$title_field   = $this->add_field( $collection_id, 'Working title', 'text' );
		$row_id        = $this->create_row( $collection_id, 'Dune' );
		update_post_meta( $row_id, "field-{$url_field}", 'https://example.com/dune.jpg?a=1&b=2' );
		update_post_meta( $row_id, "field-{$title_field}", 'Fix <input> focus' );

		// A content attribute read as HTML, like a paragraph's, and a plain one.
		register_block_type(
			'cortext-test/bound',
			array(
				'attributes' => array(
					'content' => array(
						'type'   => 'rich-text',
						'source' => 'rich-text',
					),
					'url'     => array( 'type' => 'string' ),
				),
			)
		);
		$bindings       = new PropertyBindings();
		$block          = new WP_Block(
			array(
				'blockName' => 'cortext-test/bound',
				'attrs'     => array(),
			)
		);
		$block->context = array(
			'postId'   => $row_id,
			'postType' => Document::POST_TYPE,
		);

		try {
			$this->assertSame(
				'https://example.com/dune.jpg?a=1&b=2',
				$bindings->get_value( array( 'key' => (string) $url_field ), $block, 'url' )
			);
			$this->assertSame(
				'Fix &lt;input&gt; focus',
				$bindings->get_value( array( 'key' => (string) $title_field ), $block, 'content' )
			);
			$this->assertNull( $bindings->get_value( array(), $block, 'content' ) );
		} finally {
			unregister_block_type( 'cortext-test/bound' );
		}
	}

	public function test_bindings_source_shows_visitors_only_what_the_rows_page_shows(): void {
		$collection_id = $this->create_collection( 'Books' );
		$shown         = $this->add_field( $collection_id, 'Author', 'text' );
		$hidden        = $this->add_field( $collection_id, 'Internal', 'text' );
		$this->hide_in_detail( $collection_id, $hidden );
		$row_id = $this->create_row( $collection_id, 'Dune' );
		update_post_meta( $row_id, "field-{$shown}", 'Herbert' );
		update_post_meta( $row_id, "field-{$hidden}", 'secret' );
		$block          = new WP_Block(
			array(
				'blockName' => 'core/paragraph',
				'attrs'     => array(),
			)
		);
		$block->context = array(
			'postId'   => $row_id,
			'postType' => Document::POST_TYPE,
		);
		// A new source each time: the formatter keeps each row's values.
		$value = static fn( string $key ): ?string => ( new PropertyBindings() )->get_value( array( 'key' => $key ), $block, 'url' );

		// Whoever can edit the row sees every property.
		$this->assertSame( 'secret', $value( (string) $hidden ) );

		wp_set_current_user( 0 );
		$this->assertSame( 'Herbert', $value( (string) $shown ) );
		$this->assertSame( '', $value( (string) $hidden ) );
		$this->assertSame( '', $value( 'created_by' ) );
		$this->assertNotSame( '', $value( 'created_at' ) );

		wp_update_post(
			array(
				'ID'            => $row_id,
				'post_password' => 'pass',
			)
		);
		$this->assertSame( '', $value( (string) $shown ) );
	}

	public function test_references_in_the_text_show_visitors_what_the_rows_page_shows(): void {
		( new ArchiveCascade() )->register_status();
		$collection_id = $this->create_collection( 'Books' );
		$shown         = $this->add_field( $collection_id, 'Author', 'text' );
		$hidden        = $this->add_field( $collection_id, 'Internal', 'text' );
		$row_id        = $this->create_row( $collection_id, 'Dune' );
		update_post_meta( $row_id, "field-{$shown}", 'Herbert' );
		update_post_meta( $row_id, "field-{$hidden}", 'Reprint soon' );
		$this->hide_in_detail( $collection_id, $hidden );

		$titles = array( 'Open person', 'Draft person', 'Archived person', 'Closed person' );
		$open   = $this->create_document( 'People', 'publish' );
		$closed = $this->create_document( 'Staff', 'private' );
		$people = $this->add_field( $collection_id, 'People', 'relation', array( 'related_collection_id' => (string) $open ) );
		$staff  = $this->add_field( $collection_id, 'Staff', 'relation', array( 'related_collection_id' => (string) $closed ) );
		$names  = $this->add_field(
			$collection_id,
			'Names',
			'rollup',
			array(
				'rollup_relation_field_id' => (string) $people,
				'rollup_target_type'       => 'title',
				'rollup_aggregator'        => 'show_original',
			)
		);
		foreach ( array( 'publish', 'draft', Documents::STATUS_ARCHIVED, 'private' ) as $index => $status ) {
			$related = $this->create_document( $titles[ $index ], $status );
			add_post_meta( $row_id, 'field-' . ( 'private' === $status ? $staff : $people ), (string) $related );
		}

		$renderer = new PropertyRenderer();
		$render   = static function () use ( $renderer, $row_id, $shown, $hidden, $people, $staff, $names ): string {
			$GLOBALS['post'] = get_post( $row_id ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- The renderer reads the current post.
			$content         = '';
			foreach ( array( $shown, $hidden, $people, $staff, $names ) as $field_id ) {
				$content .= "<span class=\"cortext-property\" data-crtxt-property=\"{$field_id}\">Saved</span>";
			}
			$html = $renderer->refresh_properties( $content );
			unset( $GLOBALS['post'] ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- As it was.
			return $html;
		};

		// Whoever can edit the row reads every property.
		$this->assertStringContainsString( 'Reprint soon', $render() );

		wp_set_current_user( 0 );
		$html = $render();
		$this->assertStringContainsString( 'Herbert', $html );
		$this->assertSame( 2, substr_count( $html, 'Open person' ) );
		foreach ( array( 'Reprint soon', 'Draft person', 'Archived person', 'Closed person', 'Saved' ) as $text ) {
			$this->assertStringNotContainsString( $text, $html );
		}

		wp_update_post(
			array(
				'ID'            => $row_id,
				'post_password' => 'secret',
			)
		);
		$this->assertSame( '', ( new PropertyText() )->for_row( $row_id, (string) $shown ) );
	}

	public function test_properties_block_prints_visible_properties_in_detail_layout_order(): void {
		$collection_id = $this->create_collection( 'Books' );
		$author        = $this->add_field( $collection_id, 'Author', 'text' );
		$year          = $this->add_field( $collection_id, 'Year', 'number' );
		$hidden        = $this->add_field( $collection_id, 'Internal', 'text' );
		$this->add_field( $collection_id, 'Empty', 'text' );
		update_post_meta(
			$collection_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => "field-{$year}",
						'visible' => true,
					),
					array(
						'field'   => "field-{$hidden}",
						'visible' => false,
					),
					array(
						'field'   => 'field-999999',
						'visible' => true,
					),
				),
			)
		);
		$row_id = $this->create_row( $collection_id, 'Earthsea' );
		update_post_meta( $row_id, "field-{$author}", 'Le <b>Guin</b>' );
		update_post_meta( $row_id, "field-{$year}", '1968' );
		update_post_meta( $row_id, "field-{$hidden}", 'secret' );
		wp_set_current_user( 0 );

		$html = $this->render_properties_block( $row_id );

		$this->assertStringStartsWith( '<div class="cortext-document-properties wp-block-cortext-document-properties">', $html );
		$this->assertLessThan( strpos( $html, '<span>Author</span>' ), strpos( $html, '<span>Year</span>' ) );
		$this->assertStringContainsString( 'Le &lt;b&gt;Guin&lt;/b&gt;</dd>', $html );
		$this->assertStringNotContainsString( 'secret', $html );
		$this->assertStringNotContainsString( 'Empty', $html );
	}

	public function test_properties_block_draws_each_property_with_its_type_icon(): void {
		$collection_id = $this->create_collection( 'Tasks' );
		$status        = $this->add_field(
			$collection_id,
			'Status',
			'select',
			array(
				'status_groups' => '1',
				'options'       => wp_json_encode(
					array(
						array(
							'value' => 'done',
							'label' => 'Done',
							'group' => 'done',
						),
					)
				),
			)
		);
		$row_id        = $this->create_row( $collection_id, 'Ship it' );
		update_post_meta( $row_id, "field-{$status}", 'done' );
		wp_set_current_user( 0 );

		$html = $this->render_properties_block( $row_id );
		$this->assertStringContainsString( '<span class="cortext-field-type-icon" aria-hidden="true">' . $this->icons()['types']['status'] . '</span><span>Status</span>', $html );
	}

	public function test_properties_block_heads_each_trait_with_its_name_and_icon(): void {
		$books = $this->create_collection( 'Books' );
		update_post_meta( $books, Document::SINGULAR_NAME_META, 'Book' );
		update_post_meta(
			$books,
			DocumentIdentity::META_KEY,
			wp_json_encode(
				array(
					'type'  => 'emoji',
					'value' => '📚',
				),
				JSON_UNESCAPED_UNICODE
			)
		);
		$author  = $this->add_field( $books, 'Author', 'text' );
		$classic = $this->create_collection( 'Classics' );
		$era     = $this->add_field( $classic, 'Era', 'text' );
		$row_id  = $this->create_row( $books, 'Earthsea' );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $classic ) ), TraitTaxonomy::TAXONOMY, true );
		update_post_meta( $row_id, "field-{$author}", 'Le Guin' );
		update_post_meta( $row_id, "field-{$era}", 'Modern' );
		wp_set_current_user( 0 );
		wp_dequeue_script( 'cortext-frontend' );

		$html = $this->render_properties_block( $row_id );

		$this->assertSame( 2, substr_count( $html, '<div class="cortext-property-group">' ) );
		$this->assertStringContainsString( '📚</span></span><span class="cortext-property-group__title">Book</span>', $html );
		// Without an icon of its own, a collection shows the collection glyph,
		// drawn in place so the page loads no script for it.
		$this->assertStringContainsString( $this->icons()['collection'], $html );
		$this->assertFalse( wp_script_is( 'cortext-frontend', 'enqueued' ) );
		$this->assertStringContainsString( '<span class="cortext-property-group__title">Classics</span>', $html );
		$this->assertLessThan( strpos( $html, 'Modern' ), strpos( $html, 'Le Guin' ) );
	}

	public function test_properties_block_leaves_out_a_trait_with_no_values(): void {
		$books   = $this->create_collection( 'Books' );
		$author  = $this->add_field( $books, 'Author', 'text' );
		$classic = $this->create_collection( 'Classics' );
		$this->add_field( $classic, 'Era', 'text' );
		$row_id = $this->create_row( $books, 'Earthsea' );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $classic ) ), TraitTaxonomy::TAXONOMY, true );
		update_post_meta( $row_id, "field-{$author}", 'Le Guin' );
		wp_set_current_user( 0 );

		$html = $this->render_properties_block( $row_id );

		$this->assertSame( 1, substr_count( $html, '<div class="cortext-property-group">' ) );
		$this->assertStringNotContainsString( 'Classics', $html );
	}

	public function test_properties_block_prints_nothing_without_traits_or_values(): void {
		$page_id = $this->create_document( 'Notes', 'publish' );
		$this->assertSame( '', $this->render_properties_block( $page_id ) );

		$collection_id = $this->create_collection( 'Books' );
		$this->add_field( $collection_id, 'Author', 'text' );
		$row_id = $this->create_row( $collection_id, 'Untitled' );
		wp_set_current_user( 0 );

		$this->assertSame( '', $this->render_properties_block( $row_id ) );
	}

	public function test_properties_block_shows_a_published_row_of_a_private_collection(): void {
		$collection_id = $this->create_document( 'Diary', 'private' );
		$field_id      = $this->add_field( $collection_id, 'Mood', 'text' );
		$row_id        = $this->create_row( $collection_id, 'Monday' );
		update_post_meta( $row_id, "field-{$field_id}", 'Calm' );
		wp_set_current_user( 0 );

		$this->assertStringContainsString( 'Calm</dd>', $this->render_properties_block( $row_id ) );
	}

	public function test_properties_block_keeps_private_relation_targets_out(): void {
		[ $row_id ] = $this->create_row_with_authors( 'private' );
		wp_set_current_user( 0 );

		$this->assertStringNotContainsString( 'Herbert', $this->render_properties_block( $row_id ) );
	}

	public function test_properties_block_links_related_documents_readers_can_open(): void {
		[ $row_id, $field_id ] = $this->create_row_with_authors( 'publish' );
		$frank                 = (int) get_post_meta( $row_id, "field-{$field_id}", false )[0];
		wp_update_post(
			array(
				'ID'          => $frank,
				'post_status' => 'publish',
			)
		);
		update_post_meta( $frank, 'cortext_document_icon', wp_slash( '{"type":"emoji","value":"📘"}' ) );
		wp_set_current_user( 0 );

		$html = $this->render_properties_block( $row_id );

		$this->assertStringContainsString( '<a class="cortext-property__relation" href="' . esc_url( get_permalink( $frank ) ) . '"><span class="cortext-relation-icon" aria-hidden="true"><span class="cortext-document-icon cortext-document-icon--emoji" aria-hidden="true">📘</span></span>Frank Herbert</a>', $html );
		// Brian's page is private, so his chip leads nowhere.
		$this->assertStringContainsString( '<span class="cortext-property__relation">Brian Herbert</span>', $html );
	}

	public function test_saved_snapshots_never_link_related_documents(): void {
		[ $row_id, $field_id ] = $this->create_row_with_authors( 'publish' );
		foreach ( get_post_meta( $row_id, "field-{$field_id}", false ) as $author_id ) {
			wp_update_post(
				array(
					'ID'          => (int) $author_id,
					'post_status' => 'publish',
				)
			);
		}

		// Snapshots are saved into documents, where a page's address goes stale.
		$this->assertStringNotContainsString( '<a ', $this->property_text()->snapshot_for_row( $row_id, (string) $field_id )['html'] );
	}

	public function test_properties_block_prints_a_row_outside_the_tree(): void {
		$collection_id = $this->create_collection( 'Books' );
		$field_id      = $this->add_field( $collection_id, 'Author', 'text' );
		$row_id        = $this->create_row( $collection_id, 'Earthsea' );
		DocumentPlacement::place_outside_tree( $row_id );
		update_post_meta( $row_id, "field-{$field_id}", 'Le Guin' );
		wp_set_current_user( 0 );

		$this->assertStringContainsString( 'Le Guin</dd>', $this->render_properties_block( $row_id ) );
	}

	public function test_published_row_of_a_private_collection_shows_its_values_to_visitors(): void {
		$collection_id = $this->create_document( 'Diary', 'private' );
		$field_id      = $this->add_field( $collection_id, 'Mood', 'text' );
		$row_id        = $this->create_row( $collection_id, 'Monday' );
		update_post_meta( $row_id, "field-{$field_id}", 'Calm' );
		wp_set_current_user( 0 );

		$this->assertSame( array( "field-{$field_id}" ), Document::rest_field_meta_keys( get_post( $row_id ), 'view' ) );
		$this->assertSame( 'Calm', ( new RowsController() )->typed_values_for_row( get_post( $row_id ) )['fields'][ $field_id ] );

		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_status' => 'private',
			)
		);

		$this->assertSame( array(), Document::rest_field_meta_keys( get_post( $row_id ), 'view' ) );
		$this->assertNull( ( new RowsController() )->typed_values_for_row( get_post( $row_id ) ) );
	}

	private function icons(): array {
		return json_decode( (string) file_get_contents( dirname( __DIR__, 2 ) . '/includes/Editor/document-properties-icons.json' ), true ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local fixture.
	}

	private function render_properties_block( int $post_id ): string {
		( new DocumentPropertiesBlock() )->register_block();
		try {
			$block = new WP_Block(
				array(
					'blockName'    => DocumentPropertiesBlock::BLOCK_NAME,
					'attrs'        => array(),
					'innerBlocks'  => array(),
					'innerHTML'    => '',
					'innerContent' => array(),
				),
				array(
					'postId'   => $post_id,
					'postType' => Document::POST_TYPE,
				)
			);
			return $block->render();
		} finally {
			unregister_block_type( DocumentPropertiesBlock::BLOCK_NAME );
		}
	}

	/**
	 * Creates a published Dune row related to two private-status authors.
	 *
	 * @param string $authors_status Status of the Authors collection.
	 * @return array{0:int,1:int} Row ID and relation field ID.
	 */
	private function create_row_with_authors( string $authors_status ): array {
		$collection_id = $this->create_collection( 'Books' );
		$authors_id    = $this->create_document( 'Authors', $authors_status );
		$this->add_field( $authors_id, 'Born', 'number' );
		$field_id = $this->add_field( $collection_id, 'Author', 'relation', array( 'related_collection_id' => (string) $authors_id ) );
		$row_id   = $this->create_row( $collection_id, 'Dune' );
		foreach ( array( 'Frank Herbert', 'Brian Herbert' ) as $name ) {
			add_post_meta( $row_id, "field-{$field_id}", $this->create_row( $authors_id, $name, 'private' ) );
		}
		return array( $row_id, $field_id );
	}

	private function property_text(): PropertyText {
		return new PropertyText();
	}

	private function create_document( string $title, string $status = 'private' ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
				'post_author' => get_current_user_id(),
			)
		);
	}

	/**
	 * A document becomes a collection once it lists a field, so callers add
	 * at least one field.
	 *
	 * @param string $title Collection title.
	 */
	private function create_collection( string $title ): int {
		return $this->create_document( $title, 'publish' );
	}

	private function add_field( int $collection_id, string $title, string $type, array $meta = array() ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array_merge( array( 'type' => $type ), $meta ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	private function create_row( int $collection_id, string $title, string $status = 'publish' ): int {
		$row_id  = $this->create_document( $title, $status );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		if ( $term_id > 0 ) {
			wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		}
		return $row_id;
	}

	private function hide_in_detail( int $collection_id, int $field_id ): void {
		update_post_meta(
			$collection_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => "field-{$field_id}",
						'visible' => false,
					),
				),
			)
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
