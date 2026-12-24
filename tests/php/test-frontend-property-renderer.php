<?php
/**
 * Tests for Cortext\Frontend\PropertyRenderer.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\PropertyRenderer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Taxonomy\MentionTaxonomy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Query;

final class Test_Frontend_Property_Renderer extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private PropertyRenderer $renderer;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->renderer = new PropertyRenderer();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		unset( $GLOBALS['post'] ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Clean up the current post set by `render_for()`.
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_searching_others_documents_leaves_the_saved_text_out(): void {
		$this->renderer->register();
		$author = $this->create_user( 'author' );
		$editor = $this->create_user( 'editor' );
		$row_id = $this->create_row_with_field( 'Ada' )[0];
		$reads  = static fn( array $args ): bool => str_contains(
			( new WP_Query( $args + array( 's' => 'saved words' ) ) )->request,
			'post_content'
		);

		$documents = array( 'post_type' => Document::POST_TYPE );
		foreach ( array(
			array( 0, false ),
			array( $author, false ),
			array( $editor, true ),
		) as [ $user_id, $expected ] ) {
			wp_set_current_user( $user_id );
			$this->assertSame( $expected, $reads( $documents ) );
			$this->assertSame( $expected, $reads( $documents + array( 'search_columns' => array( 'post_content' ) ) ) );
			$this->assertSame( $expected, $reads( array( 'p' => $row_id ) ) );
			$this->assertTrue( $reads( array( 'post_type' => 'post' ) ) );
		}

		// People search everything they wrote themselves.
		wp_set_current_user( $author );
		$this->assertTrue( $reads( $documents + array( 'author' => $author ) ) );
		$this->assertTrue( $reads( $documents + array( 'author__in' => array( $author ) ) ) );
		$this->assertFalse( $reads( $documents + array( 'author' => $editor ) ) );
	}

	public function test_replaces_the_snapshot_with_the_current_value(): void {
		[ $row_id, $field_id ] = $this->create_row_with_field( 'Ada' );

		$rendered = $this->render_for( $row_id, $this->reference( $field_id, 'Old value' ) );

		$this->assertSame(
			'<p>By <span class="cortext-property" data-crtxt-property="' . $field_id . '">Ada</span> </p>',
			$rendered
		);
	}

	public function test_draws_options_as_colored_chips(): void {
		[ $row_id, $field_id ] = $this->create_row_with_field( 'night' );
		update_post_meta( $field_id, 'type', 'select' );
		update_post_meta(
			$field_id,
			'options',
			wp_json_encode(
				array(
					array(
						'value' => 'night',
						'label' => 'Nocturnal',
						'color' => 'purple',
					),
				)
			)
		);

		// The editor saves the chip markup too; it must be replaced whole.
		$saved    = sprintf(
			'<p>Mood: <span class="cortext-property" data-crtxt-property="%d"><span class="cortext-chip cortext-chip--gray">Old</span> <span class="cortext-chip cortext-chip--red">Older</span></span> today.</p>',
			$field_id
		);
		$rendered = $this->render_for( $row_id, $saved );

		$this->assertSame(
			sprintf(
				'<p>Mood: <span class="cortext-property" data-crtxt-property="%d"><span class="cortext-chip cortext-chip--purple">Nocturnal</span></span> today.</p>',
				$field_id
			),
			$rendered
		);
	}

	public function test_replaces_a_saved_check_or_link_whole(): void {
		[ $row_id, $field_id ] = $this->create_row_with_field( 'Ada' );
		$saved                 = sprintf(
			'<p><span class="cortext-property" data-crtxt-property="%1$d"><span class="cortext-property__check is-checked"><span class="cortext-property__hidden">Yes</span></span></span> and <span class="cortext-property" data-crtxt-property="%1$d"><a class="cortext-property__link" href="https://old.example">https://old.example</a></span>.</p>',
			$field_id
		);

		$this->assertSame(
			sprintf(
				'<p><span class="cortext-property" data-crtxt-property="%1$d">Ada</span> and <span class="cortext-property" data-crtxt-property="%1$d">Ada</span>.</p>',
				$field_id
			),
			$this->render_for( $row_id, $saved )
		);
	}

	public function test_renders_nothing_for_an_empty_property(): void {
		[ $row_id, $field_id ] = $this->create_row_with_field( '' );

		$rendered = $this->render_for( $row_id, $this->reference( $field_id, 'Author', true ) );

		$this->assertStringContainsString( '"></span>', $rendered );
		$this->assertStringNotContainsString( 'Author', $rendered );
		$this->assertStringNotContainsString( 'data-crtxt-empty', $rendered );
	}

	public function test_drops_the_missing_flag_and_the_stale_value(): void {
		[ $row_id ] = $this->create_row_with_field( 'Ada' );

		$rendered = $this->render_for(
			$row_id,
			'<p><span class="cortext-property" data-crtxt-property="999" data-crtxt-missing="true">Old value</span></p>'
		);

		$this->assertSame( '<p><span class="cortext-property" data-crtxt-property="999"></span></p>', $rendered );
	}

	public function test_hides_values_of_properties_the_row_does_not_have(): void {
		[ $row_id ] = $this->create_row_with_field( 'Ada' );

		$rendered = $this->render_for( $row_id, $this->reference( 999, 'Stale snapshot' ) );

		$this->assertStringNotContainsString( 'Stale snapshot', $rendered );
	}

	public function test_empties_references_outside_a_row(): void {
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Blog post',
			)
		);

		$rendered = $this->render_for( $post_id, $this->reference( 5, 'Pasted value' ) );

		$this->assertStringNotContainsString( 'Pasted value', $rendered );
		$this->assertStringContainsString( 'data-crtxt-property="5"></span>', $rendered );
	}

	public function test_backlinks_ignore_property_references(): void {
		$this->assertSame( array(), MentionTaxonomy::extract_target_ids( $this->reference( 5, 'Ada' ) ) );
	}

	public function test_saves_a_rows_values_into_its_references(): void {
		[ $row_id, $field_id ] = $this->create_row_with_field( 'Ada' );

		$this->assertSame(
			$this->reference( $field_id, 'Ada' ),
			$this->renderer->with_row_snapshots( $this->reference( $field_id, 'Author', true ), $row_id )
		);
	}

	public function test_saves_the_property_name_for_an_empty_value(): void {
		[ $row_id, $field_id ] = $this->create_row_with_field( '' );

		$this->assertSame(
			$this->reference( $field_id, 'Author', true ),
			$this->renderer->with_row_snapshots( $this->reference( $field_id, 'Old value' ), $row_id )
		);
	}

	public function test_saves_system_properties(): void {
		[ $row_id ] = $this->create_row_with_field( 'Ada' );
		$reference  = static fn( string $key ): string => '<span class="cortext-property" data-crtxt-property="' . $key . '">Old</span>';

		// No one is logged in, so the row has no author: its name stands in.
		$this->assertSame(
			'<span class="cortext-property" data-crtxt-property="created_by" data-crtxt-empty="true">Created by</span>',
			$this->renderer->with_row_snapshots( $reference( 'created_by' ), $row_id )
		);

		$created = $this->renderer->with_row_snapshots( $reference( 'created_at' ), $row_id );
		$this->assertStringNotContainsString( 'data-crtxt-empty', $created );
		$this->assertStringNotContainsString( '>Old<', $created );
		$this->assertMatchesRegularExpression( '#>[^<]*\d{4}[^<]*</span>$#', $created );
	}

	public function test_keeps_a_reference_to_a_property_the_row_does_not_have(): void {
		[ $row_id ] = $this->create_row_with_field( 'Ada' );
		$reference  = $this->reference( 999999, 'Gone', true );

		$this->assertSame( $reference, $this->renderer->with_row_snapshots( $reference, $row_id ) );
	}

	private function render_for( int $post_id, string $html ): string {
		$GLOBALS['post'] = get_post( $post_id ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- `get_the_ID()` reads the current post.
		return $this->renderer->refresh_properties( $html );
	}

	private function reference( int $field_id, string $text, bool $is_empty = false ): string {
		return sprintf(
			'<p>By <span class="cortext-property" data-crtxt-property="%d"%s>%s</span> </p>',
			$field_id,
			$is_empty ? ' data-crtxt-empty="true"' : '',
			$text
		);
	}

	/**
	 * Creates a public row in a public collection with one text field.
	 *
	 * @param string $value Field value.
	 * @return array{0:int,1:int} Row and field IDs.
	 */
	private function create_row_with_field( string $value ): array {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Books',
			)
		);
		$field_id      = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Author',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Dune',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		update_post_meta( $row_id, "field-{$field_id}", $value );
		return array( $row_id, $field_id );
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
