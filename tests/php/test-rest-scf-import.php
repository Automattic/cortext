<?php
/**
 * Importing post types with Secure Custom Fields, against fixtures.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Origin;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\FieldValues\PlaceValue;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Rest\FieldsController;
use Cortext\Rest\SCFController;
use Cortext\SCF\Importer;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_SCF_Import extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private FakeSCFSource $scf;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();
		register_post_type(
			'book',
			array(
				'labels'  => array(
					'name'          => 'Books',
					'singular_name' => 'Book',
				),
				'show_ui' => true,
			)
		);
		register_post_type(
			'person',
			array(
				'label'   => 'People',
				'show_ui' => true,
			)
		);

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		delete_option( ReportStore::OPTION );

		$this->scf = new FakeSCFSource();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SCFController( $this->scf ) )->register();
		( new FieldsController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login'   => uniqid( 'cortext_scf_', false ),
					'user_pass'    => 'password',
					'role'         => 'administrator',
					'display_name' => 'Ada',
				)
			)
		);
	}

	public function tear_down(): void {
		unregister_post_type( 'book' );
		unregister_post_type( 'person' );
		remove_all_filters( 'cortext_scf_import_tick_seconds' );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_sources_lists_post_types_with_fields_and_their_counts(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$this->book( 'Dune' );
		$this->book( 'Emma' );

		$data = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/scf/sources' ) )->get_data();

		$this->assertTrue( $data['active'] );
		$this->assertSame(
			array(
				array(
					'post_type'   => 'book',
					'label'       => 'Books',
					'count'       => 2,
					'document_id' => 0,
				),
			),
			$data['post_types']
		);
	}

	public function test_where_things_came_from_is_kept_under_keys_any_source_shares(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$book                      = $this->book( 'Dune' );

		$this->import( array( 'book' ) );

		$collection = $this->collection( 'book' );
		$property   = $this->property( 'book', 'field_subtitle' );
		$row        = $this->row_of( $book );
		$this->assertSame( 'post_type:book', Origin::id_in( $collection, Importer::SOURCE ) );
		$this->assertSame( 'field:field_subtitle', Origin::id_in( $property, Importer::SOURCE ) );
		$this->assertSame( "post:{$book}", Origin::id_in( $row, Importer::SOURCE ) );
		foreach ( array( $collection, $property, $row ) as $id ) {
			$this->assertSame( array(), preg_grep( '/scf/', array_keys( get_post_meta( $id ) ) ) );
		}
	}

	public function test_start_refuses_users_who_cannot_edit_posts(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => 'sub',
					'user_pass'  => 'x',
					'role'       => 'subscriber',
				)
			)
		);

		$this->assertSame( 403, $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) )->get_status() );
	}

	/**
	 * Each supported SCF field type becomes a property of its Cortext type.
	 *
	 * @dataProvider field_types
	 *
	 * @param array  $field    SCF field, without key and name.
	 * @param mixed  $raw      Value as SCF stores it.
	 * @param string $type     Cortext type it becomes.
	 * @param mixed  $expected Stored row value, all of the meta rows.
	 */
	public function test_each_field_type_comes_in_with_its_value( array $field, mixed $raw, string $type, mixed $expected ): void {
		$this->scf->fields['book'] = array( $this->field( $field['type'], 'value', $field ) );
		$book                      = $this->book( 'Dune' );
		if ( 'attachments' === $raw ) {
			$first    = $this->attachment();
			$second   = $this->attachment();
			$raw      = 'gallery' === $field['type'] ? array(
				$first,
				'missing' => 999999,
				$second,
			) : $first;
			$expected = 'gallery' === $field['type'] ? array( $first, $second ) : array( $first );
		}
		$this->scf->values[ $book ]['value'] = $raw;

		$this->import( array( 'book' ) );

		$property = $this->property( 'book', 'field_value' );
		$this->assertSame( $type, get_post_meta( $property, 'type', true ) );
		$this->assertEquals( $expected, get_post_meta( $this->row_of( $book ), "field-{$property}", false ) );
	}

	public static function field_types(): array {
		$choices = array(
			'choices' => array(
				'r' => 'Red',
				'g' => 'Green',
			),
		);
		return array(
			'text'           => array( array( 'type' => 'text' ), 'Hello', 'text', array( 'Hello' ) ),
			'textarea'       => array( array( 'type' => 'textarea' ), "One\nTwo", 'text', array( 'One Two' ) ),
			'wysiwyg'        => array( array( 'type' => 'wysiwyg' ), '<p>Bold <b>move</b></p>', 'text', array( 'Bold move' ) ),
			'time_picker'    => array( array( 'type' => 'time_picker' ), '10:30:00', 'text', array( '10:30:00' ) ),
			'color_picker'   => array( array( 'type' => 'color_picker' ), '#ff0000', 'text', array( '#ff0000' ) ),
			'number'         => array( array( 'type' => 'number' ), '42', 'number', array( 42.0 ) ),
			'range'          => array( array( 'type' => 'range' ), '7.5', 'number', array( 7.5 ) ),
			'email'          => array( array( 'type' => 'email' ), 'a@example.com', 'email', array( 'a@example.com' ) ),
			'url'            => array( array( 'type' => 'url' ), 'https://example.com', 'url', array( 'https://example.com' ) ),
			'oembed'         => array( array( 'type' => 'oembed' ), 'https://youtu.be/x', 'url', array( 'https://youtu.be/x' ) ),
			'link'           => array(
				array( 'type' => 'link' ),
				array(
					'url'   => 'https://example.com/a',
					'title' => 'A',
				),
				'url',
				array( 'https://example.com/a' ),
			),
			'select'         => array( array( 'type' => 'select' ) + $choices, 'g', 'select', array( 'Green' ) ),
			'select many'    => array(
				array(
					'type'     => 'select',
					'multiple' => 1,
				) + $choices,
				array( 'r', 'g' ),
				'multiselect',
				array( 'Red', 'Green' ),
			),
			'radio'          => array( array( 'type' => 'radio' ) + $choices, 'r', 'select', array( 'Red' ) ),
			'button_group'   => array( array( 'type' => 'button_group' ) + $choices, 'r', 'select', array( 'Red' ) ),
			'checkbox'       => array( array( 'type' => 'checkbox' ) + $choices, array( 'g' ), 'multiselect', array( 'Green' ) ),
			'true_false'     => array( array( 'type' => 'true_false' ), '1', 'checkbox', array( '1' ) ),
			'date_picker'    => array( array( 'type' => 'date_picker' ), '20260301', 'date', array( '2026-03-01' ) ),
			'image'          => array( array( 'type' => 'image' ), 'attachments', 'files', null ),
			'file'           => array( array( 'type' => 'file' ), 'attachments', 'files', null ),
			'gallery'        => array( array( 'type' => 'gallery' ), 'attachments', 'files', null ),
			'empty checkbox' => array( array( 'type' => 'checkbox' ) + $choices, '', 'multiselect', array() ),
		);
	}

	public function test_a_date_and_time_on_the_site_clock_comes_in_as_utc(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );
		$this->scf->fields['book'] = array( $this->field( 'date_time_picker', 'value' ) );
		$book                      = $this->book( 'Dune' );
		// Winter and summer time.
		$this->scf->values[ $book ]['value']   = '2026-01-15 10:00:00';
		$summer                                = $this->book( 'Emma' );
		$this->scf->values[ $summer ]['value'] = '2026-07-15 10:00:00';

		$this->import( array( 'book' ) );
		delete_option( 'timezone_string' );

		$property = $this->property( 'book', 'field_value' );
		$this->assertSame( 'datetime', get_post_meta( $property, 'type', true ) );
		$this->assertSame( '2026-01-15T09:00:00+00:00', get_post_meta( $this->row_of( $book ), "field-{$property}", true ) );
		$this->assertSame( '2026-07-15T08:00:00+00:00', get_post_meta( $this->row_of( $summer ), "field-{$property}", true ) );
	}

	public function test_a_map_comes_in_as_a_place_with_its_coordinates(): void {
		$this->scf->fields['book']           = array( $this->field( 'google_map', 'value' ) );
		$book                                = $this->book( 'Dune' );
		$this->scf->values[ $book ]['value'] = array(
			'address' => 'Puerta del Sol, Madrid',
			'lat'     => '40.4169',
			'lng'     => '-3.7035',
		);

		$this->import( array( 'book' ) );

		$property = $this->property( 'book', 'field_value' );
		$row      = $this->row_of( $book );
		$this->assertSame( PlaceValue::TYPE, get_post_meta( $property, 'type', true ) );
		$this->assertSame( 'Puerta del Sol, Madrid', get_post_meta( $row, "field-{$property}", true ) );
		$this->assertSame( '40.4169,-3.7035', get_post_meta( $row, PlaceValue::coords_key( $property ), true ) );
	}

	public function test_taxonomies_and_taxonomy_fields_come_in_as_term_names(): void {
		$this->scf->fields['book']               = array( $this->field( 'taxonomy', 'value' ) );
		$this->scf->taxonomies['book']           = array( 'genre' => 'Genres' );
		$this->scf->terms['genre']               = array( 'Fiction', 'Poetry' );
		$this->scf->term_names                   = array(
			7 => 'Classic',
			8 => 'Space',
		);
		$book                                    = $this->book( 'Dune' );
		$this->scf->post_terms[ $book ]['genre'] = array( 'Fiction' );
		$this->scf->values[ $book ]['value']     = array( '8', '7' );

		$this->import( array( 'book' ) );

		$genres = $this->property( 'book', 'taxonomy:genre' );
		$tags   = $this->property( 'book', 'field_value' );
		$row    = $this->row_of( $book );
		$this->assertSame( 'Genres', get_post_field( 'post_title', $genres ) );
		$this->assertSame( 'multiselect', get_post_meta( $genres, 'type', true ) );
		$this->assertSame( array( 'Fiction', 'Poetry' ), array_column( json_decode( (string) get_post_meta( $genres, 'options', true ), true ), 'value' ) );
		$this->assertSame( array( 'Fiction' ), get_post_meta( $row, "field-{$genres}", false ) );
		$this->assertSame( array( 'Classic', 'Space' ), get_post_meta( $row, "field-{$tags}", false ) );
	}

	public function test_a_post_comes_in_with_its_content_author_date_and_featured_image(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$author                    = (int) wp_insert_user(
			array(
				'user_login' => 'frank',
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
		$book                      = $this->book( 'Dune', '<!-- wp:paragraph --><p>Spice.</p><!-- /wp:paragraph -->', $author );
		$image                     = $this->attachment();
		update_post_meta( $book, '_thumbnail_id', $image );

		$started = $this->import( array( 'book' ) );

		$row = get_post( $this->row_of( $book ) );
		$this->assertSame( 'Dune', $row->post_title );
		$this->assertSame( 'private', $row->post_status );
		$this->assertSame( $author, (int) $row->post_author );
		$this->assertSame( '2024-05-01 09:30:00', $row->post_date_gmt );
		$this->assertStringContainsString( '<p>Spice.</p>', $row->post_content );
		$this->assertSame( $image, (int) get_post_thumbnail_id( $row ) );
		$this->assertSame( 1, $started['created'] );
		$this->assertSame( 'Books', get_post_field( 'post_title', $started['document_id'] ) );
		$this->assertSame( 'post_type:book', Origin::id_in( $started['document_id'], Importer::SOURCE ) );
	}

	public function test_the_collection_takes_the_singular_name_of_the_post_type(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$this->book( 'Dune' );

		$started = $this->import( array( 'book' ) );

		$this->assertSame( 'Book', get_post_meta( $started['document_id'], Document::SINGULAR_NAME_META, true ) );
	}

	public function test_posts_not_live_yet_come_in_as_drafts_with_their_date(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$posts                     = array();
		foreach ( array( 'draft', 'pending', 'private', 'publish' ) as $status ) {
			$posts[ $status ] = (int) wp_insert_post(
				array(
					'post_type'   => 'book',
					'post_title'  => ucfirst( $status ),
					'post_status' => $status,
					'post_date'   => '2024-05-01 09:30:00',
				)
			);
		}

		$this->import( array( 'book' ) );

		$this->assertSame( 'draft', get_post_status( $this->row_of( $posts['draft'] ) ) );
		$this->assertSame( 'draft', get_post_status( $this->row_of( $posts['pending'] ) ) );
		$this->assertSame( 'private', get_post_status( $this->row_of( $posts['private'] ) ) );
		$this->assertSame( 'private', get_post_status( $this->row_of( $posts['publish'] ) ) );
		$this->assertSame( get_gmt_from_date( '2024-05-01 09:30:00' ), get_post_field( 'post_date_gmt', $this->row_of( $posts['draft'] ) ) );

		wp_update_post(
			array(
				'ID'          => $posts['draft'],
				'post_status' => 'publish',
			)
		);
		$again = $this->import( array( 'book' ) );

		$this->assertSame( 1, $again['updated'] );
		$this->assertSame( 'private', get_post_status( $this->row_of( $posts['draft'] ) ) );
	}

	public function test_a_relation_between_post_types_imported_together_links_their_rows(): void {
		$this->scf->fields['book']            = array(
			$this->field(
				'post_object',
				'writer',
				array(
					'label'     => 'Writer',
					'post_type' => array( 'person' ),
				)
			),
		);
		$this->scf->fields['person']          = array( $this->field( 'text', 'born' ) );
		$frank                                = $this->post( 'person', 'Frank Herbert' );
		$book                                 = $this->book( 'Dune' );
		$this->scf->values[ $book ]['writer'] = (string) $frank;

		$this->import( array( 'book', 'person' ) );

		$writer = $this->property( 'book', 'field_writer' );
		$this->assertSame( 'relation', get_post_meta( $writer, 'type', true ) );
		$this->assertFalse( Relations::relation_is_multiple( $writer ) );
		$this->assertSame( array( $this->row_of( $frank ) ), Relations::relation_values( $this->row_of( $book ), $writer ) );
		$this->assertGreaterThan( 0, (int) get_post_meta( $writer, 'relation_reverse_field_id', true ) );
	}

	public function test_a_two_way_relationship_pairs_with_its_field_on_the_other_side(): void {
		$this->scf->fields['book']             = array(
			$this->field(
				'relationship',
				'writers',
				array(
					'label'                => 'Writers',
					'post_type'            => array( 'person' ),
					'bidirectional'        => 1,
					'bidirectional_target' => array( 'field_books' ),
				)
			),
		);
		$this->scf->fields['person']           = array(
			$this->field(
				'relationship',
				'books',
				array(
					'label'                => 'Books written',
					'post_type'            => array( 'book' ),
					'bidirectional'        => 1,
					'bidirectional_target' => array( 'field_writers' ),
				)
			),
		);
		$frank                                 = $this->post( 'person', 'Frank Herbert' );
		$book                                  = $this->book( 'Dune' );
		$this->scf->values[ $book ]['writers'] = array( (string) $frank );
		$this->scf->values[ $frank ]['books']  = array( (string) $book );

		$this->import( array( 'book', 'person' ) );

		$writers = $this->property( 'book', 'field_writers' );
		$books   = $this->property( 'person', 'field_books' );
		$this->assertSame( $books, (int) get_post_meta( $writers, 'relation_reverse_field_id', true ) );
		$this->assertSame( 'Books written', get_post_field( 'post_title', $books ) );
		$this->assertCount( 1, Document::collection_field_ids( $this->collection( 'person' ) ) );
		$this->assertSame( array( $this->row_of( $frank ) ), Relations::relation_values( $this->row_of( $book ), $writers ) );
		// Relations fills in the other side with one SQL insert, which
		// WorDBless doesn't run, so an empty side shows it isn't written
		// a second time from the person's own value.
		$this->assertSame( array(), Relations::relation_values( $this->row_of( $frank ), $books ) );
	}

	public function test_a_side_of_a_two_way_relationship_imported_alone_writes_its_links(): void {
		$this->scf->fields['book']             = array(
			$this->field(
				'relationship',
				'writers',
				array(
					'post_type'            => array( 'person' ),
					'bidirectional'        => 1,
					'bidirectional_target' => array( 'field_books' ),
				)
			),
		);
		$this->scf->fields['person']           = array(
			$this->field(
				'relationship',
				'books',
				array(
					'post_type'            => array( 'book' ),
					'bidirectional'        => 1,
					'bidirectional_target' => array( 'field_writers' ),
				)
			),
		);
		$frank                                 = $this->post( 'person', 'Frank Herbert' );
		$dune                                  = $this->book( 'Dune' );
		$messiah                               = $this->book( 'Dune Messiah' );
		$this->scf->values[ $dune ]['writers'] = array( (string) $frank );
		$this->scf->values[ $frank ]['books']  = array( (string) $dune );
		$this->import( array( 'book', 'person' ) );

		// SCF keeps both sides in step, so the person's side has the new
		// book too, and importing only people brings the link.
		$this->scf->values[ $messiah ]['writers'] = array( (string) $frank );
		$this->scf->values[ $frank ]['books']     = array( (string) $dune, (string) $messiah );
		$this->import( array( 'person' ) );

		$this->assertSame(
			array( $this->row_of( $dune ), $this->row_of( $messiah ) ),
			Relations::relation_values( $this->row_of( $frank ), $this->property( 'person', 'field_books' ) )
		);
	}

	public function test_a_relation_to_a_post_type_not_imported_goes_to_the_report(): void {
		$this->scf->fields['book'] = array(
			$this->field(
				'relationship',
				'writers',
				array(
					'label'     => 'Writers',
					'post_type' => array( 'person' ),
				)
			),
			$this->field( 'repeater', 'chapters', array( 'label' => 'Chapters' ) ),
			$this->field( 'tab', 'tab' ),
		);
		$this->book( 'Dune' );

		$done = $this->import( array( 'book' ) );

		$this->assertSame( array( 'relationship' => 1 ), $done['skipped']->{Report::PROPERTY_NOT_IMPORTED}['kinds'] );
		$this->assertSame( array( 'repeater' => 1 ), $done['skipped']->{Report::UNSUPPORTED_PROPERTY}['kinds'] );
		$this->assertSame( array(), Document::collection_field_ids( $done['document_id'] ) );
		$this->assertSame( 'scf', ReportStore::all()[0]['source'] );
	}

	public function test_a_relation_to_several_post_types_is_reported_apart(): void {
		$this->scf->fields['book'] = array(
			$this->field(
				'relationship',
				'writers',
				array(
					'label'     => 'Writers',
					'post_type' => array( 'person' ),
				)
			),
			$this->field(
				'relationship',
				'related',
				array(
					'label'     => 'Related',
					'post_type' => array( 'person', 'book' ),
				)
			),
		);
		$this->book( 'Dune' );

		$done = $this->import( array( 'book' ) );

		$this->assertSame(
			array(
				array(
					'cause'  => 'relation_target_not_imported',
					'label'  => 'Writers',
					'detail' => 'People',
				),
				array(
					'cause' => 'relation_target_unsupported',
					'label' => 'Related',
				),
			),
			ReportStore::all()[0]['skipped'][ Report::PROPERTY_NOT_IMPORTED ]['documents'][ $done['document_id'] ]['causes']
		);
	}

	public function test_a_relation_field_shared_by_two_post_types_links_on_both(): void {
		register_post_type(
			'article',
			array(
				'label'   => 'Articles',
				'show_ui' => true,
			)
		);
		$writers                                = $this->field(
			'relationship',
			'writers',
			array( 'post_type' => array( 'person' ) )
		);
		$this->scf->fields['book']              = array( $writers );
		$this->scf->fields['article']           = array( $writers );
		$this->scf->fields['person']            = array( $this->field( 'text', 'born' ) );
		$frank                                  = $this->post( 'person', 'Frank Herbert' );
		$dune                                   = $this->book( 'Dune' );
		$essay                                  = $this->post( 'article', 'On Dune' );
		$this->scf->values[ $dune ]['writers']  = array( (string) $frank );
		$this->scf->values[ $essay ]['writers'] = array( (string) $frank );

		$this->import( array( 'book', 'article', 'person' ) );

		$this->assertSame( array( $this->row_of( $frank ) ), Relations::relation_values( $this->row_of( $dune ), $this->property( 'book', 'field_writers' ) ) );
		$this->assertSame( array( $this->row_of( $frank ) ), Relations::relation_values( $this->row_of( $essay ), $this->property( 'article', 'field_writers' ) ) );
		unregister_post_type( 'article' );
	}

	/**
	 * Importing again leaves an archived or locked collection as it is.
	 *
	 * @dataProvider blocked_collections
	 *
	 * @param callable $block   Archives or locks the collection.
	 * @param string   $message Why the import doesn't start.
	 */
	public function test_importing_again_into_an_archived_or_locked_collection_is_refused( callable $block, string $message ): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$this->book( 'Dune' );
		$this->import( array( 'book' ) );
		$collection = $this->collection( 'book' );
		$block( $collection );

		$response = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_scf_import_collection_blocked', $response->get_data()['code'] );
		$this->assertSame( $message, $response->get_data()['message'] );
		$this->assertSame( $collection, $this->collection( 'book' ) );
	}

	public static function blocked_collections(): array {
		return array(
			'archived' => array(
				static fn( int $id ) => wp_update_post(
					array(
						'ID'          => $id,
						'post_status' => 'crtxt_archived',
					)
				),
				'“Books” was imported before and is archived. Unarchive it to import it again.',
			),
			'locked'   => array(
				static fn( int $id ) => DocumentFreeze::freeze( $id ),
				'“Books” was imported before and is locked. Unlock it to import it again.',
			),
		);
	}

	public function test_start_refuses_users_who_cannot_read_every_post(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$this->book( 'Dune' );
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => 'writer',
					'user_pass'  => 'x',
					'role'       => 'author',
				)
			)
		);

		$response = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( array(), rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/scf/sources' ) )->get_data()['post_types'] );
	}

	public function test_another_users_job_cant_be_ticked(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$this->book( 'Dune' );
		$started = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) )->get_data();
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => 'other_admin',
					'user_pass'  => 'x',
					'role'       => 'administrator',
				)
			)
		);

		$this->assertSame( 404, $this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" )->get_status() );
	}

	public function test_importing_again_updates_rows_in_place_and_trashes_the_ones_whose_post_is_gone(): void {
		$this->scf->fields['book']              = array( $this->field( 'text', 'subtitle' ) );
		$dune                                   = $this->book( 'Dune' );
		$emma                                   = $this->book( 'Emma' );
		$this->scf->values[ $dune ]['subtitle'] = 'First';
		$first                                  = $this->import( array( 'book' ) );
		$dune_row                               = $this->row_of( $dune );
		$emma_row                               = $this->row_of( $emma );

		$this->scf->values[ $dune ]['subtitle'] = 'Second';
		wp_delete_post( $emma, true );
		$this->scf->fields['book'][]         = $this->field( 'number', 'pages' );
		$this->scf->values[ $dune ]['pages'] = '412';
		$second                              = $this->import( array( 'book' ) );

		$this->assertSame( $first['document_id'], $second['document_id'] );
		$this->assertTrue( $second['updating'] );
		$this->assertSame( 0, $second['created'] );
		$this->assertSame( 1, $second['updated'] );
		$this->assertSame( 1, $second['trashed'] );
		$this->assertSame( $dune_row, $this->row_of( $dune ) );
		$this->assertSame( 'trash', get_post_status( $emma_row ) );
		$subtitle = $this->property( 'book', 'field_subtitle' );
		$pages    = $this->property( 'book', 'field_pages' );
		$this->assertSame( 'Second', get_post_meta( $dune_row, "field-{$subtitle}", true ) );
		$this->assertEquals( 412, get_post_meta( $dune_row, "field-{$pages}", true ) );

		$third = $this->import( array( 'book' ) );
		$this->assertSame( 0, $third['created'] + $third['updated'] + $third['trashed'] );
		$this->assertCount( 1, $this->rows( 'book' ) );
	}

	public function test_a_tick_out_of_time_carries_on_in_the_next_one(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		for ( $i = 0; $i < 30; $i++ ) {
			$this->book( "Book {$i}" );
		}
		add_filter( 'cortext_scf_import_tick_seconds', '__return_zero' );

		$started = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) )->get_data();
		$ticked  = $this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" )->get_data();
		$this->assertTrue( $ticked['has_more'] );
		$this->assertSame( 25, $ticked['processed'] );
		$ticked = $this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" )->get_data();
		$this->assertSame( 30, $ticked['processed'] );
		$this->assertSame( 'done', $ticked['status'] );
	}

	public function test_a_post_deleted_partway_doesnt_make_the_next_ones_skip(): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		$books                     = array();
		for ( $i = 0; $i < 30; $i++ ) {
			$books[] = $this->book( "Book {$i}" );
		}
		add_filter( 'cortext_scf_import_tick_seconds', '__return_zero' );

		$started = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) )->get_data();
		$this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" );
		wp_delete_post( $books[3], true );

		$ticked = $this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" )->get_data();
		$this->assertSame( 'done', $ticked['status'] );
		// Reading on from the last post, not from a position, the post right
		// after the first batch still comes in.
		$this->row_of( $books[25] );
		$this->assertCount( 30, $this->rows( 'book' ) );
	}

	/**
	 * An import stops partway when its collection is archived or trashed.
	 *
	 * @dataProvider hidden_statuses
	 *
	 * @param string $status  Status the collection gets partway.
	 * @param string $message Why the import stopped.
	 */
	public function test_an_import_stops_when_its_collection_is_archived_or_trashed( string $status, string $message ): void {
		$this->scf->fields['book'] = array( $this->field( 'text', 'subtitle' ) );
		for ( $i = 0; $i < 30; $i++ ) {
			$this->book( "Book {$i}" );
		}
		add_filter( 'cortext_scf_import_tick_seconds', '__return_zero' );

		$started = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => array( 'book' ) ) )->get_data();
		$this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" );
		wp_update_post(
			array(
				'ID'          => $this->collection( 'book' ),
				'post_status' => $status,
			)
		);

		$ticked = $this->request( 'POST', "/cortext/v1/scf/import/{$started['job_id']}/tick" )->get_data();
		$this->assertSame( 'error', $ticked['status'] );
		$this->assertSame( $message, $ticked['message'] );
		$this->assertSame( 25, $ticked['processed'] );
	}

	public static function hidden_statuses(): array {
		return array(
			'archived' => array( 'crtxt_archived', 'Books was archived, so the import stopped.' ),
			'trashed'  => array( 'trash', 'Books was moved to Trash, so the import stopped.' ),
		);
	}

	// -----------------------------------------------------------------
	// Helpers
	// -----------------------------------------------------------------

	/**
	 * Runs an import to the end and returns its last state.
	 *
	 * @param string[] $post_types Post types to import.
	 */
	private function import( array $post_types ): array {
		$state = $this->request( 'POST', '/cortext/v1/scf/import/start', array( 'post_types' => $post_types ) )->get_data();
		$this->assertArrayHasKey( 'job_id', $state, (string) wp_json_encode( $state ) );
		$ticks = 0;
		while ( $state['has_more'] && $ticks++ < 20 ) {
			$state = $this->request( 'POST', "/cortext/v1/scf/import/{$state['job_id']}/tick" )->get_data();
		}
		$this->assertSame( 'done', $state['status'], (string) wp_json_encode( $state ) );
		$this->request( 'POST', "/cortext/v1/scf/import/{$state['job_id']}/finish" );
		return $state;
	}

	private function request( string $method, string $path, array $body = array() ) {
		$request = new WP_REST_Request( $method, $path );
		if ( array() !== $body ) {
			$request->set_body_params( $body );
		}
		return rest_do_request( $request );
	}

	private function field( string $type, string $name, array $extra = array() ): array {
		return array_merge(
			array(
				'key'   => "field_{$name}",
				'name'  => $name,
				'label' => ucfirst( $name ),
				'type'  => $type,
			),
			$extra
		);
	}

	private function book( string $title, string $content = '', int $author = 0 ): int {
		return $this->post( 'book', $title, $content, $author );
	}

	private function post( string $type, string $title, string $content = '', int $author = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'     => $type,
				'post_title'    => $title,
				'post_content'  => $content,
				'post_status'   => 'publish',
				'post_author'   => $author > 0 ? $author : get_current_user_id(),
				'post_date_gmt' => '2024-05-01 09:30:00',
			)
		);
	}

	private function attachment(): int {
		return (int) wp_insert_attachment(
			array(
				'post_title'     => 'Image',
				'post_mime_type' => 'image/jpeg',
				'post_status'    => 'inherit',
			)
		);
	}

	private function collection( string $post_type ): int {
		return ( new Importer( $this->scf ) )->find_collection( $post_type );
	}

	private function property( string $post_type, string $key ): int {
		$map = ( new Importer( $this->scf ) )->field_map( $this->collection( $post_type ) );
		$this->assertArrayHasKey( $key, $map );
		return $map[ $key ];
	}

	/**
	 * Live rows of a post type's collection.
	 *
	 * @param string $post_type Post type.
	 * @return int[]
	 */
	private function rows( string $post_type ): array {
		return get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'private', 'publish', 'draft' ),
				'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( TraitTaxonomy::term_id_for_trait( $this->collection( $post_type ) ) ),
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => -1,
			)
		);
	}

	private function row_of( int $post_id ): int {
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'any',
				'meta_key'       => Origin::META_ID, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'     => Importer::POST_ID_PREFIX . $post_id, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'fields'         => 'ids',
				'posts_per_page' => -1,
			)
		);
		$this->assertCount( 1, $ids );
		return (int) $ids[0];
	}
}
