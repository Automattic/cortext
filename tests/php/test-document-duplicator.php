<?php
/**
 * Tests for Cortext\Documents\DocumentDuplicator.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\AiReach;
use Cortext\Documents;
use Cortext\Collections\ViewConfig;
use Cortext\Documents\DocumentDuplicator;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\PersonGuests;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Error;
use WP_Post;

final class Test_Document_Duplicator extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private Documents $documents;
	private DocumentDuplicator $duplicator;
	private Document $document_type;

	public function set_up(): void {
		parent::set_up();

		$this->document_type = new Document();
		$this->document_type->register_post_type();
		( new ArchiveCascade() )->register_status();
		( new DocumentIdentity() )->register();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$this->documents  = new Documents();
		$this->duplicator = new DocumentDuplicator( $this->documents );
	}

	public function test_copy_of_a_hidden_document_is_hidden_from_the_start(): void {
		$this->sign_in( 'administrator' );
		$source_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Salaries',
			)
		);
		update_post_meta( $source_id, AiReach::HIDDEN_META, 1 );
		$marks = array();
		add_action(
			'save_post_' . Document::POST_TYPE,
			static function ( int $id ) use ( &$marks ): void {
				$marks[] = get_post_meta( $id, AiReach::HIDDEN_META, true );
			}
		);

		$this->duplicator->duplicate( get_post( $source_id ) );

		$this->assertNotEmpty( $marks );
		$this->assertNotContains( '', $marks );
	}

	/**
	 * Signs in a new user with a role.
	 *
	 * @param string $role Role.
	 * @return int User ID.
	 */
	private function sign_in( string $role ): int {
		$user_id = (int) wp_insert_user(
			array(
				'user_login' => uniqid( "duplicator_{$role}_", false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
		wp_set_current_user( $user_id );
		return $user_id;
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		remove_filter( 'wp_insert_post_data', array( $this->document_type, 'strip_foreign_root_data_views' ), 10 );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_duplicate_rejects_non_document_post_type(): void {
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Foreign post',
			)
		);
		$post    = get_post( $post_id );

		$result = $this->duplicator->duplicate( $post );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_duplicate_invalid_post_type', $result->get_error_code() );
	}

	public function test_duplicate_returns_expected_result_shape(): void {
		$source_id = $this->create_page( 'Source' );
		$source    = get_post( $source_id );

		$result = $this->duplicator->duplicate( $source );

		$this->assertIsArray( $result );
		$this->assertArrayHasKey( 'document', $result );
		$this->assertArrayHasKey( 'collection_id', $result );
		$this->assertArrayHasKey( 'skipped_fields', $result );
		$this->assertInstanceOf( WP_Post::class, $result['document'] );
		$this->assertSame( 0, $result['collection_id'] );
		$this->assertSame( array(), $result['skipped_fields'] );
	}

	public function test_duplicate_page_prefixes_copy_of_to_title(): void {
		$source_id = $this->create_page( 'Welcome' );
		$source    = get_post( $source_id );

		$result = $this->duplicator->duplicate( $source );

		$this->assertIsArray( $result );
		$this->assertSame( 'Copy of Welcome', $result['document']->post_title );
	}

	public function test_duplicate_page_leaves_an_untitled_copy_untitled(): void {
		$source_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => '',
			)
		);
		$source    = get_post( $source_id );

		$result = $this->duplicator->duplicate( $source );

		$this->assertIsArray( $result );
		$this->assertSame( '', $result['document']->post_title );
	}

	public function test_duplicate_page_copies_content_excerpt_status_and_parent(): void {
		$parent_id = $this->create_page( 'Parent' );
		$source_id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'publish',
				'post_title'   => 'Source',
				'post_content' => 'Hello body',
				'post_excerpt' => 'Hello excerpt',
				'post_parent'  => $parent_id,
			)
		);
		$source    = get_post( $source_id );

		$result = $this->duplicator->duplicate( $source );

		$this->assertIsArray( $result );
		$document = $result['document'];
		// Trim because `post_content` may be slashed in the WorDBless mock.
		$this->assertSame( 'Hello body', wp_unslash( (string) $document->post_content ) );
		$this->assertSame( 'Hello excerpt', wp_unslash( (string) $document->post_excerpt ) );
		$this->assertSame( 'publish', $document->post_status );
		$this->assertSame( $parent_id, (int) $document->post_parent );
	}

	public function test_duplicate_archived_page_is_private(): void {
		$source_id = $this->create_page( 'Archived source' );
		wp_update_post(
			array(
				'ID'          => $source_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $source_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( 'private', $result['document']->post_status );
	}

	public function test_duplicate_rejects_document_under_archived_parent(): void {
		$parent_id = $this->create_page( 'Archived parent' );
		$source_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Child',
				'post_parent' => $parent_id,
			)
		);
		wp_update_post(
			array(
				'ID'          => $parent_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $source_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_duplicate_archived_container', $result->get_error_code() );
		$this->assertSame( 409, $result->get_error_data()['status'] );
	}

	public function test_duplicate_keeps_the_place_of_the_source(): void {
		$collection_id = $this->create_collection_with_fields( array() );
		$row_id        = $this->create_row( $collection_id, 'Row' );
		$page_id       = $this->create_page( 'Page' );

		$row_copy  = $this->duplicator->duplicate( get_post( $row_id ) );
		$page_copy = $this->duplicator->duplicate( get_post( $page_id ) );

		$this->assertFalse( DocumentPlacement::is_in_tree( (int) $row_copy['document']->ID ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( (int) $page_copy['document']->ID ) );
	}

	public function test_duplicate_rejects_row_in_archived_collection(): void {
		$collection_id = $this->create_collection_with_fields( array() );
		$row_id        = $this->create_row( $collection_id, 'Active row' );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_duplicate_archived_container', $result->get_error_code() );
	}

	public function test_duplicate_allows_a_tree_page_whose_collection_is_archived(): void {
		$collection_id = $this->create_collection_with_fields( array() );
		$page_id       = $this->create_page( 'Reading list' );
		wp_set_object_terms( $page_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $page_id ) );

		$this->assertIsArray( $result );
		$this->assertTrue( DocumentPlacement::is_in_tree( (int) $result['document']->ID ) );
		$this->assertSame( array(), ( new Documents() )->membership_ids( (int) $result['document']->ID ) );
	}

	public function test_duplicate_allows_independently_archived_row_in_active_collection(): void {
		$collection_id = $this->create_collection_with_fields( array() );
		$row_id        = $this->create_row( $collection_id, 'Archived row' );
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( 'private', $result['document']->post_status );
		$this->assertSame( $collection_id, $result['collection_id'] );
	}

	public function test_duplicate_collection_clones_schema_with_new_field_posts(): void {
		$collection_id = $this->create_collection_with_fields(
			array(
				array( 'Owner', 'text' ),
				array( 'Date', 'date' ),
			)
		);

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$cloned_field_ids = $this->stored_collection_field_ids( (int) $result['document']->ID );
		$this->assertCount( 2, $cloned_field_ids );

		$titles = array_map(
			static fn ( int $id ): string => (string) get_post( $id )->post_title,
			array_map( 'intval', $cloned_field_ids )
		);
		$this->assertSame( array( 'Copy of Owner', 'Copy of Date' ), $titles );
		// New field posts have new IDs that are different from the source.
		$source_field_ids = Document::collection_field_ids( $collection_id );
		foreach ( $cloned_field_ids as $cloned_id ) {
			$this->assertNotContains( (int) $cloned_id, $source_field_ids );
		}
	}

	public function test_duplicate_collection_copies_its_views_pointed_at_the_cloned_fields(): void {
		$collection_id = $this->create_collection_with_fields( array( array( 'Owner', 'text' ) ) );
		$source_field  = 'field-' . Document::collection_field_ids( $collection_id )[0];
		ViewConfig::save(
			$collection_id,
			ViewConfig::normalize(
				array(
					'view_list' => array(
						array(
							'slug'  => 'default',
							'title' => 'Everything',
							'view'  => array( 'fields' => array( 'title', $source_field ) ),
						),
						array(
							'slug'  => 'view-1',
							'title' => 'By owner',
							'view'  => array(
								'sort' => array(
									'field'     => $source_field,
									'direction' => 'asc',
								),
							),
						),
					),
				),
				true
			)
		);

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$copy_id     = (int) $result['document']->ID;
		$clone_field = 'field-' . $this->stored_collection_field_ids( $copy_id )[0];
		$views       = ViewConfig::saved( $copy_id );
		$this->assertSame( array( 'Everything', 'By owner' ), array_column( $views['view_list'], 'title' ) );
		$this->assertSame( array( 'title', $clone_field ), $views['view_list'][0]['view']['fields'] );
		$this->assertSame( $clone_field, $views['view_list'][1]['view']['sort']['field'] );
	}

	public function test_duplicate_collection_reports_relation_fields_as_skipped(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Links',
			)
		);
		$relation_id   = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Linked',
				'meta_input'  => array( 'type' => 'relation' ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $relation_id );
		$scalar_id = $this->attach_field( $collection_id, 'Label', 'text' );
		unset( $scalar_id );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$this->assertCount( 1, $result['skipped_fields'] );
		$this->assertSame( $relation_id, $result['skipped_fields'][0]['id'] );
		$this->assertSame( 'relation_unsupported', $result['skipped_fields'][0]['reason'] );

		$cloned_field_ids = $this->stored_collection_field_ids( (int) $result['document']->ID );
		// Only the scalar field is copied.
		$this->assertCount( 1, $cloned_field_ids );
	}

	public function test_duplicate_collection_leaves_out_formulas_that_read_a_relation(): void {
		$collection_id = $this->create_collection_with_fields( array( array( 'Label', 'text' ) ) );
		$tasks_id      = $this->create_collection_with_fields( array() );
		$relation_id   = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Tasks',
				'meta_input'  => array(
					'type'                  => 'relation',
					'related_collection_id' => (string) $tasks_id,
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $relation_id );
		$count_id   = $this->attach_formula_field( $collection_id, 'Task count', 'prop("Tasks").length()' );
		$doubled_id = $this->attach_formula_field( $collection_id, 'Doubled', 'prop("Task count") * 2' );
		$this->attach_formula_field( $collection_id, 'Shout', 'upper(prop("Label"))' );
		// Task count moved after Doubled, which reads it, as when a formula
		// is edited to read one added later.
		delete_post_meta( $collection_id, 'cortext_fields', (string) $count_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $count_id );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertSame(
			array(
				$relation_id => 'relation_unsupported',
				$doubled_id  => 'formula_reads_relation',
				$count_id    => 'formula_reads_relation',
			),
			array_column( $result['skipped_fields'], 'reason', 'id' ),
			'A formula reading a relation, or reading one that does, has nothing to read in the copy.'
		);
		$this->assertSame(
			array( 'Copy of Label', 'Copy of Shout' ),
			array_map( static fn( int $id ): string => (string) get_post_field( 'post_title', $id ), $this->stored_collection_field_ids( (int) $result['document']->ID ) )
		);
	}

	public function test_duplicate_collection_remaps_rollup_references_to_new_field_ids(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Metrics',
			)
		);
		$target_id     = $this->attach_field( $collection_id, 'Score', 'number' );
		$relation_id   = $this->attach_field( $collection_id, 'Relation', 'relation' );
		// `clone_schema` skips relation fields but rollups still copy and need
		// their pointers remapped.
		$rollup_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Total',
				'meta_input'  => array(
					'type'                     => 'rollup',
					'rollup_relation_field_id' => (string) $relation_id,
					'rollup_target_field_id'   => (string) $target_id,
					'rollup_aggregator'        => 'sum',
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $rollup_id );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$cloned_field_ids = array_map( 'intval', $this->stored_collection_field_ids( (int) $result['document']->ID ) );
		// Two fields cloned: the target and the rollup (relation is skipped).
		$this->assertCount( 2, $cloned_field_ids );
		$cloned_target = $cloned_field_ids[0];
		$cloned_rollup = $cloned_field_ids[1];

		$this->assertSame(
			(string) $cloned_target,
			(string) get_post_meta( $cloned_rollup, 'rollup_target_field_id', true )
		);
		// The relation pointer pointed at a skipped field so it should be left
		// at the source's id (no entry in the map → no remap).
		$this->assertSame(
			(string) $relation_id,
			(string) get_post_meta( $cloned_rollup, 'rollup_relation_field_id', true )
		);
	}

	public function test_duplicate_collection_keeps_a_flagged_rollup_flagged(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Metrics',
			)
		);
		$rollup_id     = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Total',
				'meta_input'  => array(
					'type'               => 'rollup',
					'rollup_aggregator'  => 'sum',
					'rollup_target_type' => 'text',
					'rollup_invalid'     => 'target_must_be_number',
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $rollup_id );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$cloned_field_ids = array_map( 'intval', $this->stored_collection_field_ids( (int) $result['document']->ID ) );
		$this->assertCount( 1, $cloned_field_ids );
		$this->assertSame( 'target_must_be_number', get_post_meta( $cloned_field_ids[0], 'rollup_invalid', true ) );
	}

	public function test_duplicate_row_keeps_trait_and_copies_field_values(): void {
		$collection_id = $this->create_collection_with_fields(
			array( array( 'Status', 'text' ) )
		);
		$field_id      = Document::collection_field_ids( $collection_id )[0];
		$row_id        = $this->create_row( $collection_id, 'First' );
		update_post_meta( $row_id, "field-{$field_id}", 'shipping' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( $collection_id, $result['collection_id'] );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame(
			'shipping',
			(string) get_post_meta( $new_row_id, "field-{$field_id}", true )
		);

		// New row carries the same trait term as the source.
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		$this->assertTrue( has_term( $term_id, TraitTaxonomy::TAXONOMY, $new_row_id ) );
	}

	public function test_duplicate_row_copies_a_places_coordinates(): void {
		$collection_id = $this->create_collection_with_fields(
			array( array( 'Office', PlaceValue::TYPE ) )
		);
		$field_id      = Document::collection_field_ids( $collection_id )[0];
		$row_id        = $this->create_row( $collection_id, 'First' );
		update_post_meta( $row_id, "field-{$field_id}", 'Madrid' );
		update_post_meta( $row_id, PlaceValue::coords_key( $field_id ), '40.4168,-3.7038' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( 'Madrid', get_post_meta( $new_row_id, "field-{$field_id}", true ) );
		$this->assertSame( '40.4168,-3.7038', get_post_meta( $new_row_id, PlaceValue::coords_key( $field_id ), true ) );
	}

	public function test_duplicate_row_copies_its_guests(): void {
		$collection_id = $this->create_collection_with_fields(
			array( array( 'Reviewer', 'person' ) )
		);
		$field_id      = Document::collection_field_ids( $collection_id )[0];
		$row_id        = $this->create_row( $collection_id, 'First' );
		$guests        = PersonGuests::normalize( array( array( 'name' => 'Rosa' ) ) );
		update_post_meta( $row_id, PersonGuests::key( $field_id ), wp_slash( $guests ) );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertSame( $guests, get_post_meta( (int) $result['document']->ID, PersonGuests::key( $field_id ), true ) );
	}

	public function test_duplicate_row_copies_multiselect_values_as_multi_meta(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Picks',
			)
		);
		$field_id      = $this->attach_field( $collection_id, 'Tags', 'multiselect' );
		$row_id        = $this->create_row( $collection_id, 'Pick' );
		add_post_meta( $row_id, "field-{$field_id}", 'red' );
		add_post_meta( $row_id, "field-{$field_id}", 'blue' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$values     = array_map( 'strval', get_post_meta( $new_row_id, "field-{$field_id}", false ) );
		sort( $values );
		$this->assertSame( array( 'blue', 'red' ), $values );
	}

	public function test_duplicate_row_keeps_backslashes_in_field_values(): void {
		$this->install_database_slashing();

		$collection_id = $this->create_collection_with_fields( array( array( 'Path', 'text' ) ) );
		$text_id       = Document::collection_field_ids( $collection_id )[0];
		$tags_id       = $this->attach_field( $collection_id, 'Tags', 'multiselect' );
		$row_id        = $this->create_row( $collection_id, 'Row' );
		update_post_meta( $row_id, "field-{$text_id}", wp_slash( 'C:\Notes' ) );
		add_post_meta( $row_id, "field-{$tags_id}", wp_slash( 'a\b' ) );
		$this->assertSame( 'C:\Notes', get_post_meta( $row_id, "field-{$text_id}", true ) );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( 'C:\Notes', get_post_meta( $new_row_id, "field-{$text_id}", true ) );
		$this->assertSame( array( 'a\b' ), get_post_meta( $new_row_id, "field-{$tags_id}", false ) );
	}

	public function test_duplicate_row_preserves_all_memberships_and_each_collections_values(): void {
		$collection_a = $this->create_collection_with_fields( array( array( 'Status', 'text' ) ) );
		$collection_b = $this->create_collection_with_fields( array( array( 'Score', 'number' ) ) );
		$field_a      = Document::collection_field_ids( $collection_a )[0];
		$field_b      = Document::collection_field_ids( $collection_b )[0];
		$row_id       = $this->create_row( $collection_a, 'Shared row' );
		$this->add_membership( $row_id, $collection_b );
		update_post_meta( $row_id, Relations::meta_key( $field_a ), 'active' );
		update_post_meta( $row_id, Relations::meta_key( $field_b ), '42' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id  = (int) $result['document']->ID;
		$memberships = wp_get_object_terms( $new_row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'slugs' ) );
		$memberships = is_array( $memberships ) ? array_map( 'intval', $memberships ) : array();
		sort( $memberships );
		$expected = array( $collection_a, $collection_b );
		sort( $expected );
		$this->assertSame( $expected, $memberships );
		$this->assertSame( 'active', (string) get_post_meta( $new_row_id, Relations::meta_key( $field_a ), true ) );
		$this->assertSame( '42', (string) get_post_meta( $new_row_id, Relations::meta_key( $field_b ), true ) );
	}

	public function test_duplicate_row_joins_only_the_collections_the_source_lives_in(): void {
		$trashed_collection  = $this->create_collection_with_fields( array() );
		$archived_collection = $this->create_collection_with_fields( array() );
		$live_collection     = $this->create_collection_with_fields( array() );
		$row_id              = $this->create_row( $trashed_collection, 'Shared row' );
		$this->add_membership( $row_id, $archived_collection );
		$this->add_membership( $row_id, $live_collection );
		wp_trash_post( $trashed_collection );
		wp_update_post(
			array(
				'ID'          => $archived_collection,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( $live_collection, $result['collection_id'] );
		$memberships = wp_get_object_terms(
			(int) $result['document']->ID,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'slugs' )
		);
		$memberships = is_array( $memberships ) ? array_map( 'intval', $memberships ) : array();
		$this->assertSame( array( $live_collection ), $memberships );
	}

	public function test_duplicate_row_keeps_an_archived_collection_its_trait_is_a_kind_of(): void {
		$people   = $this->create_collection_with_fields( array() );
		$authors  = $this->create_collection_with_fields( array() );
		$email_id = $this->attach_field( $people, 'Email', 'text' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $authors, 'Ursula' );
		$this->add_membership( $row_id, $people );
		update_post_meta( $row_id, Relations::meta_key( $email_id ), 'ursula@example.com' );
		wp_update_post(
			array(
				'ID'          => $people,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$copy_id = (int) $result['document']->ID;
		$this->assertSame( array( $authors, $people ), ( new Documents() )->membership_ids( $copy_id ) );
		$this->assertSame( 'ursula@example.com', get_post_meta( $copy_id, Relations::meta_key( $email_id ), true ) );
	}

	public function test_duplicate_row_copies_a_field_shared_by_two_schemas_only_once(): void {
		$collection_a = $this->create_collection_with_fields( array( array( 'Tags', 'multiselect' ) ) );
		$collection_b = $this->create_collection_with_fields( array() );
		$field_id     = Document::collection_field_ids( $collection_a )[0];
		add_post_meta( $collection_b, 'cortext_fields', (string) $field_id );

		$row_id = $this->create_row( $collection_a, 'Shared schema row' );
		$this->add_membership( $row_id, $collection_b );
		add_post_meta( $row_id, Relations::meta_key( $field_id ), 'red' );
		add_post_meta( $row_id, Relations::meta_key( $field_id ), 'blue' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$values = array_map(
			'strval',
			get_post_meta( (int) $result['document']->ID, Relations::meta_key( $field_id ), false )
		);
		sort( $values );
		$this->assertSame( array( 'blue', 'red' ), $values );
	}

	public function test_duplicate_row_copies_relation_values_from_a_secondary_membership(): void {
		$this->sign_in( 'administrator' );
		$collection_a      = $this->create_collection_with_fields( array() );
		$collection_b      = $this->create_collection_with_fields( array() );
		$target_collection = $this->create_collection_with_fields( array() );
		$forward_field     = $this->attach_field( $collection_b, 'Related', 'relation' );
		$reverse_field     = $this->attach_field( $target_collection, 'Backlinks', 'relation' );
		update_post_meta( $forward_field, 'relation_multiple', '1' );
		update_post_meta( $forward_field, 'related_collection_id', (string) $target_collection );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_multiple', '1' );
		update_post_meta( $reverse_field, 'related_collection_id', (string) $collection_b );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );

		$row_id    = $this->create_row( $collection_a, 'Shared relation row' );
		$target_id = $this->create_row( $target_collection, 'Target' );
		$this->add_membership( $row_id, $collection_b );
		add_post_meta( $row_id, Relations::meta_key( $forward_field ), (string) $target_id );
		add_post_meta( $target_id, Relations::meta_key( $reverse_field ), (string) $row_id );

		// The production query uses `post_status => any`; the WorDBless query shim
		// treats that literal as a status, so normalize it to the fixture's status.
		$normalize_status = static function ( \WP_Query $query ): void {
			if ( 'any' === $query->get( 'post_status' ) ) {
				$query->set( 'post_status', array( 'private' ) );
			}
		};
		add_action( 'pre_get_posts', $normalize_status );
		try {
			$result = $this->duplicator->duplicate( get_post( $row_id ) );
		} finally {
			remove_action( 'pre_get_posts', $normalize_status );
		}

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( array( $target_id ), Relations::relation_values( $new_row_id, $forward_field ) );
	}

	public function test_duplicate_row_leaves_out_relation_targets_in_trash(): void {
		$this->sign_in( 'administrator' );
		$collection        = $this->create_collection_with_fields( array() );
		$target_collection = $this->create_collection_with_fields( array() );
		$forward_field     = $this->attach_field( $collection, 'Related', 'relation' );
		$reverse_field     = $this->attach_field( $target_collection, 'Backlinks', 'relation' );
		update_post_meta( $forward_field, 'relation_multiple', '1' );
		update_post_meta( $forward_field, 'related_collection_id', (string) $target_collection );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_multiple', '1' );
		update_post_meta( $reverse_field, 'related_collection_id', (string) $collection );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );

		$row_id  = $this->create_row( $collection, 'Row with a target in Trash' );
		$trashed = $this->create_row( $target_collection, 'Trashed target' );
		$kept    = $this->create_row( $target_collection, 'Kept target' );
		foreach ( array( $trashed, $kept ) as $target_id ) {
			add_post_meta( $row_id, Relations::meta_key( $forward_field ), (string) $target_id );
			add_post_meta( $target_id, Relations::meta_key( $reverse_field ), (string) $row_id );
		}
		wp_trash_post( $trashed );

		// The production query uses `post_status => any`; the WorDBless query shim
		// treats that literal as a status, so normalize it to the fixture's status.
		$normalize_status = static function ( \WP_Query $query ): void {
			if ( 'any' === $query->get( 'post_status' ) ) {
				$query->set( 'post_status', array( 'private' ) );
			}
		};
		add_action( 'pre_get_posts', $normalize_status );
		try {
			$result = $this->duplicator->duplicate( get_post( $row_id ) );
		} finally {
			remove_action( 'pre_get_posts', $normalize_status );
		}

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( array( $kept ), Relations::relation_values( $new_row_id, $forward_field ) );
		$this->assertSame( array( $row_id ), Relations::relation_values( $trashed, $reverse_field ) );
	}

	public function test_duplicate_row_leaves_out_links_into_a_collection_the_user_cannot_read(): void {
		$admin_id          = $this->sign_in( 'administrator' );
		$target_collection = $this->create_collection_with_fields( array() );
		$this->sign_in( 'author' );
		$collection    = $this->create_collection_with_fields( array( array( 'Notes', 'text' ) ) );
		$notes_field   = Document::collection_field_ids( $collection )[0];
		$forward_field = $this->attach_field( $collection, 'Related', 'relation' );
		$reverse_field = $this->attach_field( $target_collection, 'Backlinks', 'relation' );
		update_post_meta( $forward_field, 'relation_multiple', '1' );
		update_post_meta( $forward_field, 'related_collection_id', (string) $target_collection );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_multiple', '1' );
		update_post_meta( $reverse_field, 'related_collection_id', (string) $collection );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );
		$row_id = $this->create_row( $collection, 'Row linked to a private row' );
		update_post_meta( $row_id, Relations::meta_key( $notes_field ), 'Keep me' );
		$hidden = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Private target',
				'post_author' => $admin_id,
			)
		);
		add_post_meta( $row_id, Relations::meta_key( $forward_field ), (string) $hidden );
		add_post_meta( $hidden, Relations::meta_key( $reverse_field ), (string) $row_id );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( array(), Relations::relation_values( $new_row_id, $forward_field ) );
		$this->assertSame( array( $row_id ), Relations::relation_values( $hidden, $reverse_field ) );
		$this->assertSame( 'Keep me', get_post_meta( $new_row_id, Relations::meta_key( $notes_field ), true ) );
		$this->assertSame(
			array(
				array(
					'id'     => $forward_field,
					'title'  => 'Related',
					'reason' => 'hidden_collection',
				),
			),
			$result['skipped_fields']
		);
	}

	public function test_duplicate_row_recomputes_formula_values_in_a_secondary_membership(): void {
		$collection_a  = $this->create_collection_with_fields( array() );
		$collection_b  = $this->create_collection_with_fields( array( array( 'Score', 'number' ) ) );
		$score_field   = Document::collection_field_ids( $collection_b )[0];
		$formula_field = $this->attach_formula_field( $collection_b, 'Double score', 'field("Score") * 2' );
		$row_id        = $this->create_row( $collection_a, 'Formula row' );
		$this->add_membership( $row_id, $collection_b );
		update_post_meta( $row_id, Relations::meta_key( $score_field ), '4' );
		update_post_meta( $row_id, Relations::meta_key( $formula_field ), '999' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( '4', (string) get_post_meta( $new_row_id, Relations::meta_key( $score_field ), true ) );
		$this->assertSame( 8.0, (float) get_post_meta( $new_row_id, Relations::meta_key( $formula_field ), true ) );
	}

	public function test_duplicate_row_skips_relation_when_reverse_is_not_multiple(): void {
		$collection_id = $this->create_collection_with_fields( array() );
		$other_id      = $this->create_collection_with_fields( array() );

		$forward_field = $this->attach_field( $collection_id, 'Links', 'relation' );
		update_post_meta( $forward_field, 'relation_multiple', '1' );
		update_post_meta( $forward_field, 'related_collection_id', (string) $other_id );

		$reverse_field = $this->attach_field( $other_id, 'Backlinks', 'relation' );
		update_post_meta( $reverse_field, 'relation_multiple', '0' );
		update_post_meta( $reverse_field, 'related_collection_id', (string) $collection_id );

		// Wire reverse pointer.
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );

		$row_id    = $this->create_row( $collection_id, 'Has links' );
		$target_id = $this->create_row( $other_id, 'Target' );
		add_post_meta( $row_id, "field-{$forward_field}", (string) $target_id );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$copied     = get_post_meta( $new_row_id, "field-{$forward_field}", false );
		$this->assertSame(
			array(),
			$copied,
			'Relation values must not propagate when the reverse field rejects multiple owners.'
		);
	}

	public function test_duplicate_row_skips_rollup_field_values(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Rollup parent',
			)
		);
		$target_id     = $this->attach_field( $collection_id, 'Score', 'number' );
		$rollup_id     = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Sum',
				'meta_input'  => array(
					'type'                   => 'rollup',
					'rollup_target_field_id' => (string) $target_id,
					'rollup_aggregator'      => 'sum',
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $rollup_id );

		$row_id = $this->create_row( $collection_id, 'A row' );
		update_post_meta( $row_id, "field-{$target_id}", '5' );
		// A stale cached rollup value sitting on the source.
		update_post_meta( $row_id, "field-{$rollup_id}", '99' );

		$result = $this->duplicator->duplicate( get_post( $row_id ) );

		$this->assertIsArray( $result );
		$new_row_id = (int) $result['document']->ID;
		$this->assertSame( '5', (string) get_post_meta( $new_row_id, "field-{$target_id}", true ) );
		$this->assertSame( '', (string) get_post_meta( $new_row_id, "field-{$rollup_id}", true ) );
	}

	public function test_duplicate_row_gets_its_own_id(): void {
		$numbering     = new UniqueIdField();
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Tickets',
			)
		);
		$field_id      = $this->attach_field( $collection_id, 'ID', UniqueIdField::TYPE );
		$numbering->register();

		try {
			$row_id = $this->create_row( $collection_id, 'A ticket' );
			$result = $this->duplicator->duplicate( get_post( $row_id ) );
		} finally {
			remove_action( 'set_object_terms', array( $numbering, 'number_new_members' ), 20 );
		}

		$this->assertIsArray( $result );
		$this->assertSame( '1', (string) get_post_meta( $row_id, "field-{$field_id}", true ) );
		$this->assertSame( '2', (string) get_post_meta( (int) $result['document']->ID, "field-{$field_id}", true ) );
	}

	public function test_duplicate_hybrid_document_clones_schema_and_keeps_membership(): void {
		// A document that's BOTH a collection (has cortext_fields) and a row
		// (carries a trait term of some OTHER collection). This is an edge
		// case the data model permits even if no UX path exposes it.
		$parent_collection_id = $this->create_collection_with_fields(
			array( array( 'Owner', 'text' ) )
		);
		$parent_field_id      = Document::collection_field_ids( $parent_collection_id )[0];

		$hybrid_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Hybrid',
			)
		);
		// Hybrid is itself a collection.
		$self_field_id = $this->attach_field( $hybrid_id, 'Self schema', 'text' );
		unset( $self_field_id );
		// Hybrid is also a row of the parent collection.
		$parent_term_id = TraitTaxonomy::term_id_for_trait( $parent_collection_id );
		wp_set_object_terms( $hybrid_id, array( $parent_term_id ), TraitTaxonomy::TAXONOMY, false );
		update_post_meta( $hybrid_id, "field-{$parent_field_id}", 'me' );

		$result = $this->duplicator->duplicate( get_post( $hybrid_id ) );

		$this->assertIsArray( $result );
		$new_id = (int) $result['document']->ID;
		// Schema was cloned.
		$cloned_field_ids = $this->stored_collection_field_ids( $new_id );
		$this->assertCount( 1, $cloned_field_ids );
		$this->assertSame( 'Copy of Self schema', (string) get_post( (int) $cloned_field_ids[0] )->post_title );
		// Membership was preserved.
		$this->assertSame( $parent_collection_id, $result['collection_id'] );
		$this->assertTrue( has_term( $parent_term_id, TraitTaxonomy::TAXONOMY, $new_id ) );
		// Field value from the parent collection was copied.
		$this->assertSame(
			'me',
			(string) get_post_meta( $new_id, "field-{$parent_field_id}", true )
		);
	}

	public function test_duplicate_collection_copies_field_description_and_default(): void {
		$collection_id = $this->create_collection_with_fields( array( array( 'Status', 'text' ) ) );
		$field_id      = Document::collection_field_ids( $collection_id )[0];
		update_post_meta( $field_id, 'description', 'Ships from the warehouse' );
		update_post_meta(
			$field_id,
			'default_value',
			(string) wp_json_encode(
				array(
					'mode'  => 'value',
					'value' => 'pending',
				)
			)
		);

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$cloned_field_id = (int) $this->stored_collection_field_ids( (int) $result['document']->ID )[0];
		$this->assertSame( 'Ships from the warehouse', get_post_meta( $cloned_field_id, 'description', true ) );
		$this->assertStringContainsString( 'pending', (string) get_post_meta( $cloned_field_id, 'default_value', true ) );
	}

	public function test_duplicate_collection_keeps_a_status_a_status(): void {
		$collection_id = $this->create_collection_with_fields( array( array( 'Stage', 'select' ) ) );
		$field_id      = Document::collection_field_ids( $collection_id )[0];
		update_post_meta( $field_id, 'status_groups', '1' );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$cloned_field_id = (int) $this->stored_collection_field_ids( (int) $result['document']->ID )[0];
		$this->assertSame( '1', get_post_meta( $cloned_field_id, 'status_groups', true ) );
	}

	public function test_duplicate_collection_keeps_what_it_is_a_kind_of(): void {
		$people  = $this->create_collection_with_fields( array( array( 'Email', 'email' ) ) );
		$authors = $this->create_collection_with_fields( array( array( 'Pen name', 'text' ) ) );
		TraitHierarchy::set_parents( $authors, array( $people ) );

		$result = $this->duplicator->duplicate( get_post( $authors ) );

		$this->assertIsArray( $result );
		$copy_id = (int) $result['document']->ID;
		$this->assertSame( array( $people ), TraitHierarchy::parents( $copy_id ) );

		$document_id = $this->create_page( 'Ursula' );
		$joined      = $this->documents->set_memberships( $document_id, array( $copy_id ) );
		$this->assertIsArray( $joined );
		$this->assertEqualsCanonicalizing( array( $copy_id, $people ), $joined );
	}

	public function test_duplicate_collection_keeps_its_singular_name(): void {
		$collection_id = $this->create_collection_with_fields( array( array( 'Email', 'email' ) ) );
		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, 'Person' );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( 'Person', get_post_meta( (int) $result['document']->ID, Document::SINGULAR_NAME_META, true ) );
	}

	public function test_duplicate_collection_keeps_backslashes_in_property_and_singular_names(): void {
		$this->install_database_slashing();

		$collection_id = $this->create_collection_with_fields( array( array( wp_slash( 'Ruta C:\\' ), 'text' ) ) );
		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, wp_slash( 'C:\\Persona' ) );
		$this->assertSame( 'Ruta C:\\', get_post( Document::collection_field_ids( $collection_id )[0] )->post_title );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$copy_id  = (int) $result['document']->ID;
		$field_id = (int) $this->stored_collection_field_ids( $copy_id )[0];
		$this->assertSame( 'Copy of Ruta C:\\', get_post( $field_id )->post_title );
		$this->assertSame( 'C:\\Persona', get_post_meta( $copy_id, Document::SINGULAR_NAME_META, true ) );
	}

	public function test_duplicate_keeps_an_icon_with_escaped_characters(): void {
		$this->install_database_slashing();

		$source_id = $this->create_page( 'Quoted icon' );
		$icon      = (string) wp_json_encode(
			array(
				'type'  => 'emoji',
				'value' => '"\\',
			),
			JSON_UNESCAPED_UNICODE
		);
		update_post_meta( $source_id, DocumentIdentity::META_KEY, wp_slash( $icon ) );
		$this->assertSame( $icon, get_post_meta( $source_id, DocumentIdentity::META_KEY, true ) );

		$result = $this->duplicator->duplicate( get_post( $source_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( $icon, get_post_meta( (int) $result['document']->ID, DocumentIdentity::META_KEY, true ) );
	}

	public function test_duplicate_collection_points_its_detail_layout_at_the_cloned_fields(): void {
		$collection_id   = $this->create_collection_with_fields(
			array(
				array( 'Owner', 'text' ),
				array( 'Due', 'date' ),
			)
		);
		[ $owner, $due ] = Document::collection_field_ids( $collection_id );
		update_post_meta(
			$collection_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => 'field-' . $due,
						'visible' => true,
					),
					array(
						'field'   => 'field-' . $owner,
						'visible' => false,
					),
				),
			)
		);

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		[ $new_owner, $new_due ] = array_map( 'intval', $this->stored_collection_field_ids( (int) $result['document']->ID ) );
		$this->assertSame(
			array(
				'fields' => array(
					array(
						'field'   => 'field-' . $new_due,
						'visible' => true,
					),
					array(
						'field'   => 'field-' . $new_owner,
						'visible' => false,
					),
				),
			),
			get_post_meta( (int) $result['document']->ID, 'cortext_detail_layout', true )
		);
	}

	public function test_duplicate_collection_keeps_its_view_pointed_at_the_cloned_fields(): void {
		// Drop foreign views from collection bodies like the plugin does.
		$this->install_database_slashing();
		add_filter( 'wp_insert_post_data', array( $this->document_type, 'strip_foreign_root_data_views' ), 10, 2 );

		$collection_id = $this->create_collection_with_fields( array( array( 'Owner', 'text' ) ) );
		$owner         = Document::collection_field_ids( $collection_id )[0];
		$owner_key     = 'field-' . $owner;
		wp_update_post(
			array(
				'ID'           => $collection_id,
				'post_content' => '<!-- wp:paragraph --><p>Intro</p><!-- /wp:paragraph -->' . serialize_block(
					array(
						'blockName'    => 'cortext/data-view',
						'attrs'        => array(
							'collectionId' => $collection_id,
							'view'         => array(
								'type'         => 'grid',
								'fields'       => array( 'title', $owner_key ),
								'sort'         => array(
									'field'     => $owner_key,
									'direction' => 'desc',
								),
								'filters'      => array(
									array(
										'field'    => $owner_key,
										'operator' => 'is',
										'value'    => 'Ana',
									),
								),
								'calculations' => array( $owner_key => 'count' ),
							),
						),
						'innerBlocks'  => array(),
						'innerHTML'    => '',
						'innerContent' => array(),
					)
				) . '<!-- wp:cortext/data-view {"collectionId":' . $collection_id . ',"view":{"type":"list","fields":["title","' . $owner_key . '"]}} /-->',
			)
		);

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$copy_id    = (int) $result['document']->ID;
		$new_key    = 'field-' . (int) $this->stored_collection_field_ids( $copy_id )[0];
		$data_views = array_values(
			array_filter(
				parse_blocks( (string) get_post( $copy_id )->post_content ),
				static fn( array $block ): bool => 'cortext/data-view' === $block['blockName']
			)
		);
		$this->assertCount( 2, $data_views );
		$this->assertSame( $copy_id, $data_views[0]['attrs']['collectionId'] );
		$this->assertSame( $copy_id, $data_views[1]['attrs']['collectionId'] );
		$this->assertSame( array( 'title', $new_key ), $data_views[1]['attrs']['view']['fields'] );
		$view = $data_views[0]['attrs']['view'];
		$this->assertSame( 'grid', $view['type'] );
		$this->assertSame( array( 'title', $new_key ), $view['fields'] );
		$this->assertSame( $new_key, $view['sort']['field'] );
		$this->assertSame( $new_key, $view['filters'][0]['field'] );
		$this->assertSame( array( $new_key => 'count' ), $view['calculations'] );
	}

	public function test_duplicate_collection_keeps_its_formulas_working(): void {
		$collection_id = $this->create_collection_with_fields( array( array( 'Score', 'number' ) ) );
		$this->attach_formula_field( $collection_id, 'Double score', 'field("Score") * 2' );
		$this->attach_formula_field( $collection_id, 'Plus one', 'field("Double score") + 1' );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$this->assertSame( array(), $result['skipped_fields'] );
		$copy_id                        = (int) $result['document']->ID;
		[ $score, $doubled, $plus_one ] = array_map( 'intval', $this->stored_collection_field_ids( $copy_id ) );
		$row_id                         = $this->create_row( $copy_id, 'Copied row' );
		update_post_meta( $row_id, Relations::meta_key( $score ), '4' );
		FormulaMaterializer::recompute_row( $copy_id, $row_id );

		$this->assertSame( 8.0, (float) get_post_meta( $row_id, Relations::meta_key( $doubled ), true ) );
		$this->assertSame( 9.0, (float) get_post_meta( $row_id, Relations::meta_key( $plus_one ), true ) );
	}

	public function test_duplicate_collection_keeps_backslashes_in_formulas(): void {
		$this->install_database_slashing();

		$collection_id = $this->create_collection_with_fields( array( array( 'Name', 'text' ) ) );
		$this->attach_formula_field( $collection_id, 'Greeting', 'concat("say \\"hi\\" ", field("Name"))' );

		$result = $this->duplicator->duplicate( get_post( $collection_id ) );

		$this->assertIsArray( $result );
		$copy_id          = (int) $result['document']->ID;
		[ $name, $greet ] = array_map( 'intval', $this->stored_collection_field_ids( $copy_id ) );
		$this->assertSame( 'concat("say \\"hi\\" ", field("Name"))', get_post_meta( $greet, 'expression', true ) );
		$row_id = $this->create_row( $copy_id, 'Copied row' );
		update_post_meta( $row_id, Relations::meta_key( $name ), 'Ana' );
		FormulaMaterializer::recompute_row( $copy_id, $row_id );

		$this->assertSame( 'say "hi" Ana', get_post_meta( $row_id, Relations::meta_key( $greet ), true ) );
	}

	public function test_duplicate_page_keeps_backslashes_in_title_content_and_excerpt(): void {
		$this->install_database_slashing();
		// Without `unfiltered_html`, kses rewrites the `&` in the markup.
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => 'duplicator_admin',
					'user_pass'  => 'password',
					'role'       => 'administrator',
				)
			)
		);

		$url     = 'https://example.com/watch?v=1&t=2';
		$value   = 'say "hi" <b>';
		$content = serialize_block(
			array(
				'blockName'    => 'core/embed',
				'attrs'        => array( 'url' => $url ),
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			)
		) . serialize_block(
			array(
				'blockName'    => 'cortext/data-view',
				'attrs'        => array(
					'collectionId' => 123,
					'view'         => array(
						'filters' => array(
							array(
								'field'    => 'title',
								'operator' => 'is',
								'value'    => $value,
							),
						),
					),
				),
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			)
		);
		$this->assertStringContainsString( '\u0026', $content );
		$this->assertStringContainsString( '\u0022', $content );

		$source_id = (int) wp_insert_post(
			wp_slash(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => 'private',
					'post_title'   => 'C:\Notes',
					'post_content' => $content,
					'post_excerpt' => 'Back\slash',
				)
			)
		);
		$source    = get_post( $source_id );
		$this->assertSame( 'C:\Notes', $source->post_title );
		$this->assertStringEndsWith( $content, $source->post_content );

		$result = $this->duplicator->duplicate( $source );

		$this->assertIsArray( $result );
		$copy = get_post( (int) $result['document']->ID );
		$this->assertSame( 'Copy of C:\Notes', $copy->post_title );
		$this->assertSame( $source->post_content, $copy->post_content );
		$this->assertSame( 'Back\slash', $copy->post_excerpt );

		$blocks = array_column( parse_blocks( $copy->post_content ), 'attrs', 'blockName' );
		$this->assertSame( $url, $blocks['core/embed']['url'] );
		$this->assertSame( $value, $blocks['cortext/data-view']['view']['filters'][0]['value'] );
	}

	private function create_page( string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	/**
	 * Creates a collection document with the given list of `[title, type]`
	 * fields wired through `cortext_fields`.
	 *
	 * @param array<int, array{0: string, 1: string}> $fields Field definitions.
	 */
	private function create_collection_with_fields( array $fields ): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
			)
		);
		foreach ( $fields as $field ) {
			[ $title, $type ] = $field;
			$this->attach_field( $collection_id, $title, $type );
		}
		// At least one field must exist for `Document::is_collection` to return
		// true; tests that need an empty schema can add fields later or pass
		// `[]` and rely on the term being created when a field is added.
		if ( count( $fields ) === 0 ) {
			$this->attach_field( $collection_id, 'Placeholder', 'text' );
		}
		return $collection_id;
	}

	private function attach_field( int $collection_id, string $title, string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	/**
	 * Attaches a compiled formula field to a collection.
	 *
	 * @param int    $collection_id Collection document id.
	 * @param string $title         Formula title.
	 * @param string $expression    Formula expression.
	 */
	private function attach_formula_field( int $collection_id, string $title, string $expression ): int {
		$field_id = $this->attach_field( $collection_id, $title, 'formula' );
		FormulaCompiler::persist( $field_id, $expression, ( new FormulaCompiler() )->compile( $expression, $collection_id, $field_id ) );
		return $field_id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$id      = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}

	/**
	 * Adds a collection membership without dropping the row's existing ones.
	 *
	 * @param int $row_id        Row document id.
	 * @param int $collection_id Collection document id.
	 */
	private function add_membership( int $row_id, int $collection_id ): void {
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		$existing = wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
		$existing = is_array( $existing ) ? array_map( 'intval', $existing ) : array();
		wp_set_object_terms(
			$row_id,
			array_values( array_unique( array_merge( $existing, array( $term_id ) ) ) ),
			TraitTaxonomy::TAXONOMY,
			false
		);
	}

	/**
	 * Reads the stored `cortext_fields` entries for a collection directly from
	 * WorDBless's in-memory store so duplicate-test assertions see real DB
	 * state.
	 *
	 * @param int $collection_id Collection document id.
	 * @return string[]
	 */
	private function stored_collection_field_ids( int $collection_id ): array {
		$store  = \WorDBless\PostMeta::init()->meta[ $collection_id ] ?? array();
		$stored = array();
		foreach ( $store as $row ) {
			if ( isset( $row['meta_key'] ) && 'cortext_fields' === $row['meta_key'] ) {
				$stored[] = (string) maybe_unserialize( $row['meta_value'] );
			}
		}
		return $stored;
	}
}
