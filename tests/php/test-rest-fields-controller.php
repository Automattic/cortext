<?php
/**
 * Tests for Cortext\Rest\FieldsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Editor\RevisionMetaFormat;
use Cortext\Formula\LiveValues;
use Cortext\Formula\Materializer;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\UrlTitle;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Rest\FieldsController;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Fields_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new ArchiveCascade() )->register_status();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		self::$fixture_collection_ids = array();
		add_filter( 'get_post_metadata', array( $this, 'force_fixture_collection_meta' ), 10, 3 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new FieldsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		remove_filter( 'get_post_metadata', array( $this, 'force_fixture_collection_meta' ), 10 );
		self::$fixture_collection_ids = array();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	/**
	 * Returns a synthetic `cortext_fields` array for fixture collections
	 * that have no stored fields yet, so `Document::is_collection` returns
	 * true before any fields are attached. Falls through to the underlying
	 * meta when the collection has at least one stored entry, so the real
	 * stored list reaches the controller untouched. Re-enters its own
	 * filter via WorDBless's in-memory cache rather than `get_post_meta`
	 * to avoid an infinite loop.
	 *
	 * @param mixed  $value     Existing filter value (null for passthrough).
	 * @param int    $object_id Post id being queried.
	 * @param string $meta_key  Meta key.
	 * @return mixed
	 */
	public function force_fixture_collection_meta( $value, $object_id, $meta_key ) {
		if ( 'cortext_fields' !== $meta_key ) {
			return $value;
		}
		if ( ! isset( self::$fixture_collection_ids[ (int) $object_id ] ) ) {
			return $value;
		}
		// Read directly from WorDBless's PostMeta singleton to bypass the
		// filter chain. When the test has appended real fields, surface
		// them unchanged.
		$store  = \WorDBless\PostMeta::init()->meta[ (int) $object_id ] ?? array();
		$stored = array();
		foreach ( $store as $row ) {
			if ( isset( $row['meta_key'] ) && 'cortext_fields' === $row['meta_key'] ) {
				$stored[] = maybe_unserialize( $row['meta_value'] );
			}
		}
		if ( count( $stored ) > 0 ) {
			return $stored;
		}
		return array( '__fixture_collection__' );
	}

	public function test_creates_field_and_attaches_to_collection(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title' => 'Status',
				'type'  => 'text',
			)
		);

		$this->assertSame( 201, $response->get_status() );

		$data     = $response->get_data();
		$field_id = (int) $data['id'];

		$this->assertGreaterThan( 0, $field_id );
		$this->assertSame( 'Status', get_post( $field_id )->post_title );
		$this->assertSame( 'text', get_post_meta( $field_id, 'type', true ) );
		$this->assertSame(
			array( (string) $field_id ),
			array_map( 'strval', get_post_meta( $collection_id, 'cortext_fields', false ) )
		);
	}

	public function test_creates_field_with_select_options_serialized_as_json(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tags', 'tags' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'   => 'Priority',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'high',
						'label' => 'High',
					),
					array(
						'value' => 'low',
						'label' => 'Low',
					),
				),
			)
		);

		$this->assertSame( 201, $response->get_status() );

		$field_id = (int) $response->get_data()['id'];
		$options  = json_decode( get_post_meta( $field_id, 'options', true ), true );

		$this->assertSame(
			array(
				array(
					'value' => 'high',
					'label' => 'High',
				),
				array(
					'value' => 'low',
					'label' => 'Low',
				),
			),
			$options
		);
	}

	public function test_create_preserves_color_from_palette_and_drops_unknown(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Palette', 'palette-c' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
						'color' => 'blue',
					),
					array(
						'value' => 'doing',
						'label' => 'Doing',
						'color' => 'neon-magenta', // Not in palette.
					),
				),
			)
		);

		$this->assertSame( 201, $response->get_status() );

		$field_id = (int) $response->get_data()['id'];
		$options  = json_decode( get_post_meta( $field_id, 'options', true ), true );

		$this->assertSame( 'blue', $options[0]['color'] );
		$this->assertArrayNotHasKey( 'color', $options[1] );
	}

	public function test_create_keeps_accents_and_emoji_in_option_names(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Accents', 'accents-c' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'   => 'Mood',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'Café',
						'label' => 'Café',
					),
					array(
						'value' => 'Diseño 🔥',
						'label' => 'Diseño 🔥',
					),
				),
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$field_id = (int) $response->get_data()['id'];

		$this->assertSame(
			array( 'Café', 'Diseño 🔥' ),
			array_column( json_decode( get_post_meta( $field_id, 'options', true ), true ), 'label' )
		);
	}

	public function test_update_options_keeps_quotes_symbols_and_backslashes(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Symbols', 'symbols-u' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Size',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'small',
						'label' => 'Small',
					),
				),
			)
		)->get_data()['id'];

		$names    = array( '5" disk', '<10', 'a\\b', '50%20 off', '<b>bold</b>', 'Café' );
		$options  = array_map(
			static fn( string $name ): array => array(
				'value' => $name,
				'label' => $name,
			),
			$names
		);
		$response = $this->update_options( $field_id, array( 'options' => $options ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $options, $response->get_data()['options'] );
		$this->assertSame( $options, json_decode( get_post_meta( $field_id, 'options', true ), true ) );
	}

	public function test_option_names_drop_control_characters_and_surrounding_spaces(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Control', 'control-u' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Tag',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => "  two\nlines\t ",
						'label' => "tab\there\0",
					),
				),
			)
		)->get_data()['id'];

		$this->assertSame(
			array(
				array(
					'value' => 'two lines',
					'label' => 'tab here',
				),
			),
			json_decode( get_post_meta( $field_id, 'options', true ), true )
		);
	}

	public function test_select_default_keeps_accents_and_quotes(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Accent defaults', 'accdef-u' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Size',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'small',
						'label' => 'Small',
					),
				),
			)
		)->get_data()['id'];
		update_post_meta( $field_id, 'default_value', '{"mode":"value","value":"small"}' );

		$response = $this->update_options(
			$field_id,
			array(
				'options'    => array(
					array(
						'value' => '5" Café',
						'label' => '5" Café',
					),
				),
				'migrations' => array(
					array(
						'from'   => 'small',
						'action' => 'replace',
						'to'     => '5" Café',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				'mode'  => 'value',
				'value' => '5" Café',
			),
			json_decode( get_post_meta( $field_id, 'default_value', true ), true )
		);
	}

	public function test_rollup_snapshot_keeps_option_names_with_quotes(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-quotes' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-quotes' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$size_id     = (int) $this->create_field(
			$target_collection_id,
			array(
				'title'   => 'Size',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'small',
						'label' => 'Small',
					),
				),
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Sizes',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $size_id,
				'rollup_aggregator'        => 'show_original',
			)
		)->get_data()['id'];

		$options = array(
			array(
				'value' => '5" disk',
				'label' => '5" disk',
			),
		);
		$this->assertSame( 200, $this->update_options( $size_id, array( 'options' => $options ) )->get_status() );

		$this->assertSame( $options, json_decode( get_post_meta( $rollup_id, 'rollup_target_options', true ), true ) );
	}

	public function test_create_rejects_invalid_type(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Items', 'items' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title' => 'Bogus',
				'type'  => 'unknown_type',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame(
			array(),
			get_posts(
				array(
					'post_type'      => Field::POST_TYPE,
					'post_status'    => 'any',
					'fields'         => 'ids',
					'posts_per_page' => -1,
				)
			)
		);
	}

	public function test_create_rejects_empty_title(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Empty', 'empty' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title' => ' ',
				'type'  => 'text',
			)
		);

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_create_first_field_on_plain_document_promotes_to_collection(): void {
		// The data-view block creates an empty `crtxt_document` first and adds
		// the first field via this endpoint. The handler must accept a
		// document that does not yet carry `cortext_fields`. Skips
		// `create_collection_with_slug` so the fixture short-circuit on
		// `Document::is_collection` does not mask the gate.
		wp_set_current_user( $this->create_user( 'editor' ) );
		$document_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'New collection',
			)
		);
		$this->assertFalse( Document::is_collection( $document_id ) );

		$response = $this->create_field(
			$document_id,
			array(
				'title' => 'Status',
				'type'  => 'text',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$this->assertTrue( Document::is_collection( $document_id ) );
		$field_id = (int) $response->get_data()['id'];
		$this->assertSame(
			array( (string) $field_id ),
			array_map( 'strval', get_post_meta( $document_id, 'cortext_fields', false ) )
		);
	}

	/**
	 * A row lives outside the tree and a page with traits already belongs to
	 * a collection: neither can become one.
	 *
	 * @dataProvider document_that_cannot_become_a_collection
	 *
	 * @param bool $in_tree Whether the document lives in the page tree.
	 */
	public function test_create_refuses_a_document_with_traits( bool $in_tree ): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$authors     = $this->create_collection_with_slug( 'Authors', 'authors' );
		$document_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Ursula',
			)
		);
		( new Documents() )->set_memberships( $document_id, array( $authors ) );
		if ( ! $in_tree ) {
			DocumentPlacement::place_outside_tree( $document_id );
		}

		$response = $this->create_field(
			$document_id,
			array(
				'title' => 'Status',
				'type'  => 'text',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_collection_unsupported', $response->get_data()['code'] );
		$this->assertFalse( Document::is_collection( $document_id ) );
		$this->assertSame( array(), get_post_meta( $document_id, 'cortext_fields', false ) );
	}

	/**
	 * Documents with traits, in and out of the tree.
	 *
	 * @return array<string,array{bool}>
	 */
	public static function document_that_cannot_become_a_collection(): array {
		return array(
			'row'              => array( false ),
			'page with traits' => array( true ),
		);
	}

	public function test_create_refuses_a_document_outside_the_tree_without_traits(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$document_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Loose',
			)
		);
		DocumentPlacement::place_outside_tree( $document_id );

		$response = $this->create_field(
			$document_id,
			array(
				'title' => 'Status',
				'type'  => 'text',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertFalse( Document::is_collection( $document_id ) );
	}

	public function test_create_field_rejects_when_target_is_not_a_document(): void {
		// The loose gate still has to reject non-document targets so a stray
		// page post or arbitrary post ID can't slip into the field create
		// path.
		wp_set_current_user( $this->create_user( 'editor' ) );
		$foreign_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Foreign',
			)
		);

		$response = $this->create_field(
			$foreign_id,
			array(
				'title' => 'Status',
				'type'  => 'text',
			)
		);

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_create_rejects_when_collection_missing(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );

		$response = $this->create_field(
			999999,
			array(
				'title' => 'Orphan',
				'type'  => 'text',
			)
		);

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_create_requires_edit_capability(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$collection_id = $this->create_collection_with_slug( 'Locked', 'locked' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title' => 'Status',
				'type'  => 'text',
			)
		);

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_archived_collection_blocks_field_mutations_but_allows_reads(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Archived schema', 'archived-schema' );

		$text_response     = $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		);
		$select_response   = $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'open',
						'label' => 'Open',
					),
				),
			)
		);
		$formula_response  = $this->create_field(
			$collection_id,
			array(
				'title'      => 'Score',
				'type'       => 'formula',
				'expression' => '1',
			)
		);
		$text_id           = (int) $text_response->get_data()['id'];
		$select_id         = (int) $select_response->get_data()['id'];
		$formula_id        = (int) $formula_response->get_data()['id'];
		$stored_field_ids  = $this->stored_collection_field_ids( $collection_id );
		$stored_options    = get_post_meta( $select_id, 'options', true );
		$stored_expression = get_post_meta( $formula_id, 'expression', true );

		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$core_update = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $text_id );
		$core_update->set_param( 'title', 'Changed notes' );
		$core_trash  = new WP_REST_Request( 'DELETE', '/wp/v2/crtxt_fields/' . $text_id );
		$core_delete = new WP_REST_Request( 'DELETE', '/wp/v2/crtxt_fields/' . $text_id );
		$core_delete->set_param( 'force', true );

		$responses = array(
			$this->create_field(
				$collection_id,
				array(
					'title' => 'Blocked field',
					'type'  => 'text',
				)
			),
			$this->duplicate_field( $collection_id, $text_id ),
			$this->update_formula( $formula_id, array( 'expression' => '2' ) ),
			$this->update_options(
				$select_id,
				array(
					'options' => array(
						array(
							'value' => 'closed',
							'label' => 'Closed',
						),
					),
				)
			),
			$this->convert_field( $text_id, 'number' ),
			rest_do_request( $core_update ),
			rest_do_request( $core_trash ),
			rest_do_request( $core_delete ),
		);

		foreach ( $responses as $response ) {
			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_collection_archived', $response->get_data()['code'] );
		}
		$this->assertSame( $stored_field_ids, $this->stored_collection_field_ids( $collection_id ) );
		$this->assertSame( 'Notes', get_post( $text_id )->post_title );
		$this->assertSame( 'text', get_post_meta( $text_id, 'type', true ) );
		$this->assertSame( $stored_options, get_post_meta( $select_id, 'options', true ) );
		$this->assertSame( $stored_expression, get_post_meta( $formula_id, 'expression', true ) );

		$usage_request = new WP_REST_Request(
			'GET',
			"/cortext/v1/fields/{$select_id}/options/open/usage"
		);
		$this->assertSame( 200, rest_do_request( $usage_request )->get_status() );
		$usage_head = new WP_REST_Request(
			'HEAD',
			"/cortext/v1/fields/{$select_id}/options/open/usage"
		);
		$this->assertSame( 200, rest_do_request( $usage_head )->get_status() );
		$core_read = new WP_REST_Request( 'GET', '/wp/v2/crtxt_fields/' . $text_id );
		$this->assertSame( 200, rest_do_request( $core_read )->get_status() );

		wp_trash_post( $collection_id );
		$this->assertSame( Documents::STATUS_TRASH, get_post_status( $collection_id ) );
		$this->assertSame(
			Documents::STATUS_ARCHIVED,
			get_post_meta( $collection_id, '_wp_trash_meta_status', true )
		);
		$trashed_core_update = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $text_id );
		$trashed_core_update->set_param( 'title', 'Changed in Trash' );
		foreach (
			array(
				rest_do_request( $trashed_core_update ),
				$this->update_formula( $formula_id, array( 'expression' => '3' ) ),
			) as $response
		) {
			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_collection_archived', $response->get_data()['code'] );
		}
		$this->assertSame( 'Notes', get_post( $text_id )->post_title );
		$this->assertSame( $stored_expression, get_post_meta( $formula_id, 'expression', true ) );
	}

	public function test_trashed_collection_blocks_field_mutations(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Trashed schema', 'trashed-schema' );
		$text_id       = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		)->get_data()['id'];
		$stored_fields = $this->stored_collection_field_ids( $collection_id );

		wp_trash_post( $collection_id );
		$this->assertSame( Documents::STATUS_TRASH, get_post_status( $collection_id ) );

		$core_update = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $text_id );
		$core_update->set_param( 'title', 'Changed in Trash' );
		$responses = array(
			$this->create_field(
				$collection_id,
				array(
					'title' => 'Blocked field',
					'type'  => 'text',
				)
			),
			$this->convert_field( $text_id, 'number' ),
			rest_do_request( $core_update ),
		);

		foreach ( $responses as $response ) {
			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_collection_in_trash', $response->get_data()['code'] );
		}
		$this->assertSame( $stored_fields, $this->stored_collection_field_ids( $collection_id ) );
		$this->assertSame( 'Notes', get_post( $text_id )->post_title );
		$this->assertSame( 'text', get_post_meta( $text_id, 'type', true ) );
	}

	public function test_frozen_collection_blocks_field_mutations(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Frozen schema', 'frozen-schema' );
		$source_id     = $this->create_collection_with_slug( 'Frozen source', 'frozen-source' );
		$text_id       = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		)->get_data()['id'];
		$stored_fields = $this->stored_collection_field_ids( $collection_id );
		$source_fields = $this->stored_collection_field_ids( $source_id );

		DocumentFreeze::freeze( $collection_id );

		$core_update = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $text_id );
		$core_update->set_param( 'title', 'Changed notes' );
		$core_delete = new WP_REST_Request( 'DELETE', '/wp/v2/crtxt_fields/' . $text_id );
		$core_delete->set_param( 'force', true );
		$responses = array(
			$this->create_field(
				$collection_id,
				array(
					'title' => 'Blocked field',
					'type'  => 'text',
				)
			),
			$this->convert_field( $text_id, 'number' ),
			rest_do_request( $core_update ),
			rest_do_request( $core_delete ),
			// The reverse field of a relation would land on the frozen collection.
			$this->create_field(
				$source_id,
				array(
					'title'                 => 'Frozen target',
					'type'                  => 'relation',
					'related_collection_id' => $collection_id,
				)
			),
		);

		foreach ( $responses as $response ) {
			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_collection_frozen', $response->get_data()['code'] );
		}
		$this->assertSame( $stored_fields, $this->stored_collection_field_ids( $collection_id ) );
		$this->assertSame( $source_fields, $this->stored_collection_field_ids( $source_id ) );
		$this->assertSame( 'Notes', get_post( $text_id )->post_title );
		$this->assertSame( 'text', get_post_meta( $text_id, 'type', true ) );

		DocumentFreeze::unfreeze( $collection_id );

		$this->assertSame( 200, rest_do_request( $core_update )->get_status() );
		$this->assertSame( 'Changed notes', get_post( $text_id )->post_title );
	}

	public function test_relation_mutations_cannot_change_an_archived_target_schema(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Active source', 'active-source' );
		$target_collection_id = $this->create_collection_with_slug( 'Archived target', 'archived-target' );

		$relation_response = $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Target',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		);
		$source_field_id   = (int) $relation_response->get_data()['id'];
		$reverse_field_id  = (int) get_post_meta( $source_field_id, 'relation_reverse_field_id', true );
		$source_fields     = $this->stored_collection_field_ids( $source_collection_id );
		$target_fields     = $this->stored_collection_field_ids( $target_collection_id );

		wp_update_post(
			array(
				'ID'          => $target_collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$create_response    = $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Another target',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		);
		$duplicate_response = $this->duplicate_field( $source_collection_id, $source_field_id );
		$delete_request     = new WP_REST_Request( 'DELETE', '/wp/v2/crtxt_fields/' . $source_field_id );
		$delete_request->set_param( 'force', true );
		$delete_response = rest_do_request( $delete_request );

		foreach ( array( $create_response, $duplicate_response, $delete_response ) as $response ) {
			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_collection_archived', $response->get_data()['code'] );
		}
		$this->assertSame( $source_fields, $this->stored_collection_field_ids( $source_collection_id ) );
		$this->assertSame( $target_fields, $this->stored_collection_field_ids( $target_collection_id ) );
		$this->assertInstanceOf( \WP_Post::class, get_post( $source_field_id ) );
		$this->assertInstanceOf( \WP_Post::class, get_post( $reverse_field_id ) );
	}

	public function test_core_delete_is_blocked_by_dependents_in_archived_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$active_collection_id   = $this->create_collection_with_slug( 'Active fields', 'active-fields' );
		$archived_collection_id = $this->create_collection_with_slug( 'Archived dependents', 'archived-dependents' );

		$rollup_source_id  = (int) $this->create_field(
			$active_collection_id,
			array(
				'title' => 'Rollup source',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$formula_source_id = (int) $this->create_field(
			$active_collection_id,
			array(
				'title' => 'Formula source',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$stale_source_id   = (int) $this->create_field(
			$active_collection_id,
			array(
				'title' => 'Stale source',
				'type'  => 'number',
			)
		)->get_data()['id'];

		$rollup_id  = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Dependent rollup',
				'meta_input'  => array(
					'type'                   => 'rollup',
					'rollup_target_field_id' => (string) $rollup_source_id,
				),
			)
		);
		$formula_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Dependent formula',
				'meta_input'  => array(
					'type'                  => 'formula',
					'formula_dep_field_ids' => wp_json_encode( array( $formula_source_id ) ),
				),
			)
		);
		$stale_id   = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Stale metadata',
				'meta_input'  => array(
					'type'                   => 'text',
					'rollup_target_field_id' => (string) $stale_source_id,
				),
			)
		);
		foreach ( array( $rollup_id, $formula_id, $stale_id ) as $field_id ) {
			add_post_meta( $archived_collection_id, 'cortext_fields', (string) $field_id );
		}
		wp_update_post(
			array(
				'ID'          => $archived_collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$this->install_in_memory_posts_query();
		try {
			$responses = array();
			foreach ( array( $rollup_source_id, $formula_source_id, $stale_source_id ) as $source_id ) {
				$request = new WP_REST_Request( 'DELETE', '/wp/v2/crtxt_fields/' . $source_id );
				$request->set_param( 'force', true );
				$responses[] = rest_do_request( $request );
			}
		} finally {
			$this->uninstall_in_memory_posts_query();
		}

		$this->assertSame( 409, $responses[0]->get_status() );
		$this->assertSame( 409, $responses[1]->get_status() );
		$this->assertSame( 200, $responses[2]->get_status() );
		$this->assertInstanceOf( \WP_Post::class, get_post( $rollup_source_id ) );
		$this->assertInstanceOf( \WP_Post::class, get_post( $formula_source_id ) );
		$this->assertNull( get_post( $stale_source_id ) );
		foreach ( array( $rollup_id, $formula_id, $stale_id ) as $field_id ) {
			$this->assertInstanceOf( \WP_Post::class, get_post( $field_id ) );
		}
	}

	public function test_core_rest_updates_an_unattached_field(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Loose field',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		$request  = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $field_id );
		$request->set_param( 'title', 'Updated loose field' );

		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Updated loose field', get_post( $field_id )->post_title );
	}

	public function test_create_rolls_back_field_when_attach_fails(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Attach Fails', 'attach' );

		// Force `add_post_meta` for `fields` on this collection to return false.
		add_filter(
			'add_post_metadata',
			function ( $check, $object_id, $meta_key ) use ( $collection_id ) {
				if ( (int) $object_id === $collection_id && 'cortext_fields' === $meta_key ) {
					return false;
				}
				return $check;
			},
			10,
			3
		);

		$response = $this->create_field(
			$collection_id,
			array(
				'title' => 'Will Fail',
				'type'  => 'text',
			)
		);

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame(
			array(),
			get_posts(
				array(
					'post_type'      => Field::POST_TYPE,
					'post_status'    => 'any',
					'fields'         => 'ids',
					'posts_per_page' => -1,
				)
			),
			'Orphan field must be force-deleted when attach fails.'
		);
	}

	public function test_create_relation_creates_reverse_field_and_links_pair(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-rel' );
		$target_collection_id = $this->create_collection_with_slug( 'People', 'people-rel' );

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Assignee',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
				'relation_multiple'     => false,
				'reverse_title'         => 'Tasks',
				'reverse_multiple'      => true,
			)
		);

		$this->assertSame( 201, $response->get_status() );

		$source_field_id = (int) $response->get_data()['id'];
		$target_fields   = array_map(
			'intval',
			get_post_meta( $target_collection_id, 'cortext_fields', false )
		);
		$this->assertCount( 1, $target_fields );

		$reverse_field_id = $target_fields[0];
		$this->assertSame( 'Assignee', get_post( $source_field_id )->post_title );
		$this->assertSame( 'Tasks', get_post( $reverse_field_id )->post_title );
		$this->assertSame(
			$reverse_field_id,
			(int) get_post_meta( $source_field_id, 'relation_reverse_field_id', true )
		);
		$this->assertSame(
			$source_field_id,
			(int) get_post_meta( $reverse_field_id, 'relation_reverse_field_id', true )
		);
		$this->assertSame(
			$target_collection_id,
			(int) get_post_meta( $source_field_id, 'related_collection_id', true )
		);
		$this->assertSame(
			$source_collection_id,
			(int) get_post_meta( $reverse_field_id, 'related_collection_id', true )
		);
		$this->assertSame( '0', get_post_meta( $source_field_id, 'relation_multiple', true ) );
		$this->assertSame( '1', get_post_meta( $reverse_field_id, 'relation_multiple', true ) );
	}

	public function test_a_related_property_can_start_hidden_until_somebody_shows_it(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$tasks_id  = $this->create_collection_with_slug( 'Tasks', 'tasks-hidden-rel' );
		$people_id = $this->create_collection_with_slug( 'People', 'people-hidden-rel' );
		$relation  = array(
			'title'                 => 'Assignee',
			'type'                  => 'relation',
			'related_collection_id' => $people_id,
		);

		$shown_id  = $this->create_relation_and_get_reverse_id( $tasks_id, $relation );
		$hidden_id = $this->create_relation_and_get_reverse_id( $tasks_id, $relation + array( 'reverse_hidden' => true ) );

		$this->assertFalse( Field::starts_hidden( $shown_id ) );
		$this->assertTrue( Field::starts_hidden( $hidden_id ) );
		$this->assertFalse( Field::starts_hidden( (int) get_post_meta( $hidden_id, 'relation_reverse_field_id', true ) ) );
		$this->assertSame( array( $shown_id ), Document::detail_layout_visible_field_ids( $people_id ) );

		update_post_meta(
			$people_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => "field-{$hidden_id}",
						'visible' => true,
					),
				),
			)
		);
		$this->assertSame( array( $hidden_id, $shown_id ), Document::detail_layout_visible_field_ids( $people_id ) );
	}

	private function create_relation_and_get_reverse_id( int $collection_id, array $params ): int {
		$response = $this->create_field( $collection_id, $params );
		$this->assertSame( 201, $response->get_status() );

		return (int) get_post_meta( (int) $response->get_data()['id'], 'relation_reverse_field_id', true );
	}

	public function test_field_permissions_follow_the_collection_not_who_added_the_field(): void {
		$field = new Field();
		add_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10, 4 );
		$author_id = $this->create_user( 'author' );
		$other_id  = $this->create_user( 'author' );

		wp_set_current_user( $author_id );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-field-caps' );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$response = $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$field_id = (int) $response->get_data()['id'];

		wp_set_current_user( $author_id );
		$this->assertTrue( current_user_can( 'read_post', $field_id ) );
		$this->assertTrue( current_user_can( 'edit_post', $field_id ) );
		$this->assertTrue( current_user_can( 'delete_post', $field_id ) );

		wp_set_current_user( $other_id );
		$this->assertFalse( current_user_can( 'read_post', $field_id ) );
		$this->assertFalse( current_user_can( 'edit_post', $field_id ) );
		$this->assertFalse( current_user_can( 'delete_post', $field_id ) );

		remove_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10 );
	}

	public function test_only_people_who_use_cortext_read_a_published_collections_fields(): void {
		$field = new Field();
		add_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10, 4 );
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-field-readers' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		)->get_data()['id'];
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => 'publish',
			)
		);

		foreach ( array(
			'author'      => 200,
			'contributor' => 403,
			'subscriber'  => 403,
		) as $role => $status ) {
			wp_set_current_user( $this->create_user( $role ) );
			$response = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_fields/{$field_id}" ) );
			$this->assertSame( $status, $response->get_status(), $role );
		}

		remove_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10 );
	}

	public function test_a_field_follows_its_collection_whatever_its_status(): void {
		$field = new Field();
		add_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10, 4 );
		wp_set_current_user( $this->create_user( 'editor' ) );
		$published = $this->create_collection_with_slug( 'Tasks', 'tasks-published-fields' );
		$private   = $this->create_collection_with_slug( 'Plans', 'plans-published-fields' );
		$field_ids = array();
		foreach ( array( $published, $private ) as $collection_id ) {
			$field_id = (int) $this->create_field(
				$collection_id,
				array(
					'title' => 'Notes',
					'type'  => 'text',
				)
			)->get_data()['id'];
			wp_update_post(
				array(
					'ID'          => $field_id,
					'post_status' => 'publish',
				)
			);
			$field_ids[] = $field_id;
		}
		wp_update_post(
			array(
				'ID'          => $published,
				'post_status' => 'publish',
			)
		);
		$editor_id = get_current_user_id();

		foreach ( array(
			array( 0, array( 401, 401 ), array() ),
			array( $this->create_user( 'subscriber' ), array( 403, 403 ), array() ),
			array( $this->create_user( 'author' ), array( 200, 403 ), array( $field_ids[0] ) ),
			array( $editor_id, array( 200, 200 ), $field_ids ),
		) as [ $user_id, $statuses, $listed ] ) {
			wp_set_current_user( $user_id );
			foreach ( $field_ids as $index => $field_id ) {
				$response = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_fields/{$field_id}" ) );
				$this->assertSame( $statuses[ $index ], $response->get_status() );
			}

			$list = new WP_REST_Request( 'GET', '/wp/v2/crtxt_fields' );
			$list->set_param( 'include', $field_ids );
			$response = rest_do_request( $list );
			$this->assertSame( 200, $response->get_status() );
			$this->assertEqualsCanonicalizing( $listed, wp_list_pluck( $response->get_data(), 'id' ) );
			$this->assertSame( count( $listed ), (int) $response->get_headers()['X-WP-Total'] );
		}

		remove_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10 );
	}

	public function test_a_collection_cannot_list_a_field_it_does_not_own(): void {
		$field = new Field();
		add_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10, 4 );

		$owner_id = $this->create_user( 'author' );
		wp_set_current_user( $owner_id );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-owned-field' );
		$response      = $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$field_id = (int) $response->get_data()['id'];
		$this->assertSame( $collection_id, (int) get_post( $field_id )->post_parent );

		wp_set_current_user( $this->create_user( 'author' ) );
		$other_collection_id = $this->create_collection_with_slug( 'Other', 'other-owned-field' );

		// WorDBless stores meta even after an earlier filter short-circuits,
		// so check the guard's answer directly.
		$this->assertFalse( $field->guard_collection_field_list( null, $other_collection_id, 'cortext_fields', (string) $field_id ) );
		$this->assertFalse( $field->guard_collection_field_list( null, $other_collection_id, 'cortext_fields', (string) ( $field_id + 1000 ) ) );
		$this->assertNull( $field->guard_collection_field_list( null, $collection_id, 'cortext_fields', (string) $field_id ) );
		$this->assertNull( $field->guard_collection_field_list( null, $other_collection_id, 'cortext_detail_layout', (string) $field_id ) );

		// A version of the collection copies its list; one of another
		// collection still can't take the field.
		$revision_id       = $this->create_revision_of( $collection_id );
		$other_revision_id = $this->create_revision_of( $other_collection_id );
		$this->assertNull( $field->guard_collection_field_list( null, $revision_id, 'cortext_fields', (string) $field_id ) );
		$this->assertFalse( $field->guard_collection_field_list( null, $other_revision_id, 'cortext_fields', (string) $field_id ) );

		// Even if the foreign ID lands in the list, the field still belongs
		// to its own collection.
		add_post_meta( $other_collection_id, 'cortext_fields', (string) $field_id );
		$this->assertFalse( current_user_can( 'edit_post', $field_id ) );

		wp_set_current_user( $owner_id );
		$this->assertTrue( current_user_can( 'edit_post', $field_id ) );

		// Once the collection is gone, core's rules apply again so the field
		// can still be cleaned up.
		wp_delete_post( $collection_id, true );
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->assertTrue( current_user_can( 'delete_post', $field_id ) );

		remove_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10 );
	}

	public function test_deleting_a_relation_needs_edit_access_to_both_collections(): void {
		$field = new Field();
		add_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10, 4 );

		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$author_collection_id = $this->create_collection_with_slug( 'People', 'people-pair' );

		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$editor_collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-pair' );
		$response             = $this->create_field(
			$editor_collection_id,
			array(
				'title'                 => 'Assignee',
				'type'                  => 'relation',
				'related_collection_id' => $author_collection_id,
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$reverse_id = (int) get_post_meta( (int) $response->get_data()['id'], 'relation_reverse_field_id', true );
		$this->assertSame( $author_collection_id, (int) get_post( $reverse_id )->post_parent );

		wp_set_current_user( $author_id );
		$this->assertTrue( current_user_can( 'edit_post', $reverse_id ) );
		$this->assertFalse( current_user_can( 'delete_post', $reverse_id ) );

		wp_set_current_user( $editor_id );
		$this->assertTrue( current_user_can( 'delete_post', $reverse_id ) );

		remove_filter( 'map_meta_cap', array( $field, 'map_field_caps_to_collection' ), 10 );
	}

	public function test_field_list_guard_covers_writes_by_meta_id(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-by-mid' );
		$own_field_id  = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		)->get_data()['id'];

		$other_collection_id = $this->create_collection_with_slug( 'Other', 'other-by-mid' );
		$foreign_field_id    = (int) $this->create_field(
			$other_collection_id,
			array(
				'title' => 'Secret',
				'type'  => 'text',
			)
		)->get_data()['id'];

		$meta_id = (int) add_post_meta( $collection_id, 'cortext_fields', (string) $own_field_id );
		$this->assertGreaterThan( 0, $meta_id );
		// WorDBless answers a meta ID lookup with the bare value; WordPress
		// returns the row object.
		$row_by_mid = static fn( $check, $mid ) => $meta_id === (int) $mid
			? (object) array(
				'meta_id'    => $meta_id,
				'post_id'    => (string) $collection_id,
				'meta_key'   => 'cortext_fields',
				'meta_value' => (string) $own_field_id,
			)
			: $check;
		add_filter( 'get_post_metadata_by_mid', $row_by_mid, 11, 2 );

		$field = new Field();
		// A write by meta row ID can leave the key out.
		$this->assertFalse( $field->guard_collection_field_list_by_mid( null, $meta_id, (string) $foreign_field_id, false ) );
		$this->assertFalse( $field->guard_collection_field_list_by_mid( null, $meta_id, (string) $foreign_field_id, 'cortext_fields' ) );
		$this->assertNull( $field->guard_collection_field_list_by_mid( null, $meta_id, (string) $own_field_id, false ) );
		// Renaming the row to another key isn't a property list write.
		$this->assertNull( $field->guard_collection_field_list_by_mid( null, $meta_id, (string) $foreign_field_id, 'cortext_extra_list' ) );

		remove_filter( 'get_post_metadata_by_mid', $row_by_mid, 11 );
	}

	public function test_turning_sub_items_on_adds_a_parent_and_a_sub_items_property(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-sub-items' );

		$response = $this->set_sub_items( $collection_id, true );

		$this->assertSame( 200, $response->get_status() );
		$parent_field_id   = SubItems::parent_field_id( $collection_id );
		$children_field_id = SubItems::children_field_id( $collection_id );
		$this->assertSame(
			array(
				'parent_field'   => "field-{$parent_field_id}",
				'children_field' => "field-{$children_field_id}",
			),
			$response->get_data()['sub_items']
		);
		$this->assertSame( 'Parent', get_post( $parent_field_id )->post_title );
		$this->assertSame( 'Sub-items', get_post( $children_field_id )->post_title );
		$this->assertFalse( Relations::relation_is_multiple( $parent_field_id ) );
		$this->assertTrue( Relations::relation_is_multiple( $children_field_id ) );
	}

	public function test_sub_items_turn_off_and_on_again_with_the_same_properties(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-sub-items-again' );
		$first         = $this->set_sub_items( $collection_id, true )->get_data()['sub_items'];
		$field_ids     = Document::collection_field_ids( $collection_id );

		$this->assertSame( $first, $this->set_sub_items( $collection_id, true )->get_data()['sub_items'], 'Turning on twice changes nothing.' );
		$this->assertNull( $this->set_sub_items( $collection_id, false )->get_data()['sub_items'] );
		$this->assertSame( $first, $this->set_sub_items( $collection_id, true )->get_data()['sub_items'] );
		$this->assertSame( $field_ids, Document::collection_field_ids( $collection_id ) );
	}

	public function test_sub_items_need_edit_rights_on_the_collection(): void {
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-sub-items-rights' );
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->set_sub_items( $collection_id, true )->get_status() );
		$this->assertSame( 0, SubItems::parent_field_id( $collection_id ) );
	}

	private function set_sub_items( int $collection_id, bool $enabled ): \WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', "/cortext/v1/collections/{$collection_id}/sub-items" );
		$request->set_param( 'enabled', $enabled );
		return rest_do_request( $request );
	}

	public function test_create_relation_rejects_a_target_the_user_cannot_edit(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target_collection_id = $this->create_collection_with_slug( 'People', 'people-forbidden' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-forbidden' );
		$source_fields        = get_post_meta( $source_collection_id, 'cortext_fields', false );
		$target_fields        = get_post_meta( $target_collection_id, 'cortext_fields', false );

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Assignee',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		);

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_relation_target_forbidden', $response->get_data()['code'] );
		$this->assertSame( $source_fields, get_post_meta( $source_collection_id, 'cortext_fields', false ) );
		$this->assertSame( $target_fields, get_post_meta( $target_collection_id, 'cortext_fields', false ) );
	}

	public function test_formulas_only_read_collections_their_author_can_read(): void {
		$fixture = $this->fixture_reading_a_private_collection( 'formula' );
		$fields  = get_post_meta( $fixture['source'], 'cortext_fields', false );
		$own     = array(
			'title'      => 'Own',
			'type'       => 'formula',
			'expression' => '1 + 1',
		);
		$reads   = array(
			'prop("Invoices").map(current.prop("Amount")).sum()',
			'prop("Invoices").map(current.prop("Title")).join(", ")',
			'prop("Total") + 1',
		);

		foreach ( $reads as $expression ) {
			$response = $this->create_field( $fixture['source'], array( 'expression' => $expression ) + $own );
			$this->assertSame( 403, $response->get_status(), $expression );
			$this->assertSame( 'cortext_field_target_forbidden', $response->get_data()['code'] );
		}
		$this->assertSame( $fields, get_post_meta( $fixture['source'], 'cortext_fields', false ) );

		$own_id = (int) $this->create_field( $fixture['source'], $own )->get_data()['id'];
		foreach ( $reads as $expression ) {
			$this->assertSame( 403, $this->update_formula( $own_id, array( 'expression' => $expression ) )->get_status(), $expression );
		}
		$this->assertSame( '1 + 1', get_post_meta( $own_id, 'expression', true ) );

		// Publishing the collection lets everyone read it.
		wp_update_post(
			array(
				'ID'          => $fixture['target'],
				'post_status' => 'publish',
			)
		);
		$this->assertSame( 200, $this->update_formula( $own_id, array( 'expression' => $reads[0] ) )->get_status() );
	}

	public function test_rollups_only_read_collections_their_author_can_read(): void {
		$fixture = $this->fixture_reading_a_private_collection( 'rollup' );
		$fields  = get_post_meta( $fixture['source'], 'cortext_fields', false );
		$config  = array(
			'rollup_relation_field_id' => $fixture['relation'],
			'rollup_target_field_id'   => $fixture['stage'],
			'rollup_aggregator'        => 'show_original',
		);

		$responses = array(
			$this->create_field(
				$fixture['source'],
				array(
					'title' => 'Stages',
					'type'  => 'rollup',
				) + $config
			),
			$this->update_rollup( $fixture['rollup'], $config ),
		);
		foreach ( $responses as $response ) {
			$this->assertSame( 403, $response->get_status() );
			$this->assertSame( 'cortext_field_target_forbidden', $response->get_data()['code'] );
		}
		$this->assertSame( $fields, get_post_meta( $fixture['source'], 'cortext_fields', false ) );
		$this->assertSame( 'sum', get_post_meta( $fixture['rollup'], 'rollup_aggregator', true ) );
	}

	public function test_a_rollup_shows_its_options_to_readers_of_the_related_collection(): void {
		$fixture = $this->fixture_reading_a_private_collection( 'options' );
		$stored  = get_post_meta( $fixture['stages'], 'rollup_target_options', true );
		$this->assertStringContainsString( 'Signed', $stored );

		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_fields/{$fixture['stages']}" );
		$request->set_param( 'context', 'edit' );
		$this->assertSame( '', rest_do_request( $request )->get_data()['meta']['rollup_target_options'] );
		wp_set_current_user( (int) get_post_field( 'post_author', $fixture['target'] ) );
		$this->assertSame( $stored, rest_do_request( $request )->get_data()['meta']['rollup_target_options'] );
	}

	public function test_create_relation_rolls_back_source_when_reverse_attach_fails(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-rev-fail' );
		$target_collection_id = $this->create_collection_with_slug( 'People', 'people-rfail' );

		add_filter(
			'add_post_metadata',
			function ( $check, $object_id, $meta_key ) use ( $target_collection_id ) {
				if ( (int) $object_id === $target_collection_id && 'cortext_fields' === $meta_key ) {
					return false;
				}
				return $check;
			},
			10,
			3
		);

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Assignee',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		);

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame(
			array(),
			get_posts(
				array(
					'post_type'      => Field::POST_TYPE,
					'post_status'    => 'any',
					'fields'         => 'ids',
					'posts_per_page' => -1,
				)
			)
		);
		$this->assertSame( array(), $this->stored_collection_field_ids( $source_collection_id ) );
		$this->assertSame( array(), $this->stored_collection_field_ids( $target_collection_id ) );
	}

	public function test_create_rollup_validates_and_stores_config(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-roll' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-roll' );

		$relation_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id     = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$number_format = wp_json_encode(
			array(
				'style'    => 'currency',
				'decimals' => 2,
				'currency' => 'USD',
			)
		);
		update_post_meta( $amount_id, 'number_format', $number_format );

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		);

		$this->assertSame( 201, $response->get_status() );

		$rollup_id = (int) $response->get_data()['id'];
		$this->assertSame( 'rollup', get_post_meta( $rollup_id, 'type', true ) );
		$this->assertSame( $relation_id, (int) get_post_meta( $rollup_id, 'rollup_relation_field_id', true ) );
		$this->assertSame( $amount_id, (int) get_post_meta( $rollup_id, 'rollup_target_field_id', true ) );
		$this->assertSame( 'sum', get_post_meta( $rollup_id, 'rollup_aggregator', true ) );
		$this->assertSame( 'number', get_post_meta( $rollup_id, 'rollup_target_type', true ) );
		$this->assertSame( $number_format, get_post_meta( $rollup_id, 'rollup_target_number_format', true ) );
	}

	public function test_create_rollup_accepts_date_range_for_date_targets(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-date-roll' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-date-roll' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$date_id     = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Due',
				'type'  => 'date',
			)
		)->get_data()['id'];

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Due range',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $date_id,
				'rollup_aggregator'        => 'date_range',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$rollup_id = (int) $response->get_data()['id'];
		$this->assertSame( 'date_range', get_post_meta( $rollup_id, 'rollup_aggregator', true ) );
		$this->assertSame( 'date', get_post_meta( $rollup_id, 'rollup_target_type', true ) );
	}

	public function test_create_rollup_accepts_checkbox_calculations_only_for_checkboxes(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-check-roll' );
		$target_collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-check-roll' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Tasks',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$done_id     = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Done',
				'type'  => 'checkbox',
			)
		)->get_data()['id'];
		$hours_id    = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Hours',
				'type'  => 'number',
			)
		)->get_data()['id'];

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Share done',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $done_id,
				'rollup_aggregator'        => 'percent_checked',
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$this->assertSame( 'percent_checked', get_post_meta( (int) $response->get_data()['id'], 'rollup_aggregator', true ) );

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Hours checked',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $hours_id,
				'rollup_aggregator'        => 'checked',
			)
		);
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_rollup_target_must_be_checkbox', $response->as_error()->get_error_code() );
	}

	public function test_rollups_read_the_related_documents_titles(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'titles' );

		$response = $this->create_field(
			$fixture['source'],
			array(
				'title'                    => 'Invoice names',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => 'title',
				'rollup_aggregator'        => 'show_original',
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$rollup_id = (int) $response->get_data()['id'];
		$this->assertSame( 'title', get_post_meta( $rollup_id, 'rollup_target_type', true ) );
		$this->assertSame( '', (string) get_post_meta( $rollup_id, 'rollup_target_field_id', true ) );

		$response = $this->create_field(
			$fixture['source'],
			array(
				'title'                    => 'Title sum',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => 'title',
				'rollup_aggregator'        => 'sum',
			)
		);
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_rollup_target_must_be_number', $response->get_data()['code'] );

		// Switching between a field and the titles keeps the snapshot right.
		update_post_meta( $fixture['amount'], 'number_format', wp_json_encode( array( 'currency' => 'USD' ) ) );
		$this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $fixture['amount'],
				'rollup_aggregator'        => 'sum',
			)
		);
		$this->assertNotSame( '', (string) get_post_meta( $fixture['rollup'], 'rollup_target_number_format', true ) );
		$this->assertSame(
			200,
			$this->update_rollup(
				$fixture['rollup'],
				array(
					'rollup_relation_field_id' => $fixture['relation'],
					'rollup_target_field_id'   => 'title',
					'rollup_aggregator'        => 'count_unique',
				)
			)->get_status()
		);
		$this->assertSame( 'title', get_post_meta( $fixture['rollup'], 'rollup_target_type', true ) );
		$this->assertSame( '', (string) get_post_meta( $fixture['rollup'], 'rollup_target_field_id', true ) );
		$this->assertSame( '', (string) get_post_meta( $fixture['rollup'], 'rollup_target_number_format', true ), 'The field it read before leaves no copy behind.' );
		$this->assertSame( '', (string) get_post_meta( $fixture['rollup'], 'rollup_invalid', true ) );

		$this->assertSame(
			200,
			$this->update_rollup(
				$fixture['rollup'],
				array(
					'rollup_relation_field_id' => $fixture['relation'],
					'rollup_target_field_id'   => $fixture['amount'],
					'rollup_aggregator'        => 'sum',
				)
			)->get_status()
		);
		$this->assertSame( 'number', get_post_meta( $fixture['rollup'], 'rollup_target_type', true ), 'Back to a field, it reads that field.' );
		$this->assertSame( (string) $fixture['amount'], (string) get_post_meta( $fixture['rollup'], 'rollup_target_field_id', true ) );

		$this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => 'title',
				'rollup_aggregator'        => 'show_original',
			)
		);
		$this->assertSame(
			200,
			$this->update_rollup(
				$fixture['rollup'],
				array(
					'rollup_relation_field_id' => $fixture['relation'],
					'rollup_aggregator'        => 'count',
				)
			)->get_status()
		);
		$this->assertSame( '', (string) get_post_meta( $fixture['rollup'], 'rollup_target_type', true ), 'A count reads no titles.' );
	}

	public function test_create_rollup_rejects_files_target(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-rof' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-rof' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$files_id    = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Scans',
				'type'  => 'files',
			)
		)->get_data()['id'];

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'All scans',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $files_id,
				'rollup_aggregator'        => 'count',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_rollup_of_files_unsupported', $response->as_error()->get_error_code() );
	}

	public function test_create_rollup_rejects_rollup_of_rollup(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-ror' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-ror' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$reverse_id  = (int) get_post_meta( $relation_id, 'relation_reverse_field_id', true );
		$amount_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title' => 'Budget',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title'                    => 'Project budget',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $reverse_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];

		$response = $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Nested',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $rollup_id,
				'rollup_aggregator'        => 'sum',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame(
			'cortext_rollup_of_rollup_unsupported',
			$response->get_data()['code']
		);
	}

	public function test_core_rest_cannot_repoint_a_relation_target(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-guard' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-guard' );
		$other_collection_id  = $this->create_collection_with_slug( 'Clients', 'clients-guard' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $relation_id );
		$request->set_param( 'meta', array( 'related_collection_id' => $other_collection_id ) );

		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'rest_cannot_update', $response->get_data()['code'] );
		$this->assertSame(
			$target_collection_id,
			(int) get_post_meta( $relation_id, 'related_collection_id', true )
		);
	}

	public function test_core_rest_cannot_change_relation_cardinality(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-card' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-card' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
				'relation_multiple'     => true,
			)
		)->get_data()['id'];

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $relation_id );
		$request->set_param( 'meta', array( 'relation_multiple' => false ) );

		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( '1', get_post_meta( $relation_id, 'relation_multiple', true ) );
	}

	public function test_core_rest_cannot_change_a_rollup_aggregator(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-agg' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-agg' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $rollup_id );
		$request->set_param( 'meta', array( 'rollup_aggregator' => 'avg' ) );

		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'sum', get_post_meta( $rollup_id, 'rollup_aggregator', true ) );
	}

	public function test_core_rest_cannot_retype_a_relation_and_orphan_its_reverse(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-retype' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-retype' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$reverse_id  = (int) get_post_meta( $relation_id, 'relation_reverse_field_id', true );

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $relation_id );
		$request->set_param( 'meta', array( 'type' => 'text' ) );

		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'relation', get_post_meta( $relation_id, 'type', true ) );
		$this->assertSame( 'relation', get_post_meta( $reverse_id, 'type', true ) );
		$this->assertSame( $relation_id, (int) get_post_meta( $reverse_id, 'relation_reverse_field_id', true ) );
	}

	public function test_core_rest_cannot_swap_select_options_without_migrating_rows(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-swap' );

		$field_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
					),
				),
			)
		)->get_data()['id'];

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_fields/' . $field_id );
		$request->set_param( 'meta', array( 'options' => '[{"value":"gone","label":"Gone"}]' ) );

		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame(
			array( 'todo' ),
			array_column( json_decode( (string) get_post_meta( $field_id, 'options', true ), true ), 'value' )
		);
	}

	public function test_converting_a_target_field_refreshes_the_rollup_snapshot(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-snap' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-snap' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'text',
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Amounts',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'show_original',
			)
		)->get_data()['id'];

		$this->assertSame( 'text', get_post_meta( $rollup_id, 'rollup_target_type', true ) );

		$this->assertSame( 200, $this->convert_field( $amount_id, 'number' )->get_status() );

		$this->assertSame( 'number', get_post_meta( $rollup_id, 'rollup_target_type', true ) );
		$this->assertSame( '', get_post_meta( $rollup_id, 'rollup_invalid', true ) );
	}

	public function test_updating_target_options_refreshes_the_rollup_snapshot(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-opts' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-opts' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$status_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
					),
				),
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Statuses',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $status_id,
				'rollup_aggregator'        => 'show_original',
			)
		)->get_data()['id'];

		$response = $this->update_options(
			$status_id,
			array(
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
					),
					array(
						'value' => 'done',
						'label' => 'Done',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );

		$snapshot = json_decode( (string) get_post_meta( $rollup_id, 'rollup_target_options', true ), true );
		$this->assertSame( array( 'todo', 'done' ), array_column( $snapshot, 'value' ) );
	}

	public function test_converting_a_target_to_an_incompatible_type_flags_the_rollup(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-flag' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-flag' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];

		$this->assertSame( '', get_post_meta( $rollup_id, 'rollup_invalid', true ) );

		$this->assertSame( 200, $this->convert_field( $amount_id, 'text' )->get_status() );

		$this->assertSame( 'target_must_be_number', get_post_meta( $rollup_id, 'rollup_invalid', true ) );
		$this->assertSame( 'text', get_post_meta( $rollup_id, 'rollup_target_type', true ) );
		$this->assertSame( $amount_id, (int) get_post_meta( $rollup_id, 'rollup_target_field_id', true ) );
	}

	public function test_duplicating_a_flagged_rollup_keeps_the_copy_flagged(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-dupflag' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-dupflag' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];
		$this->convert_field( $amount_id, 'text' );

		$copy_id = (int) $this->duplicate_field( $source_collection_id, $rollup_id )->get_data()['id'];

		$this->assertSame( 'sum', get_post_meta( $copy_id, 'rollup_aggregator', true ) );
		$this->assertSame( 'target_must_be_number', get_post_meta( $copy_id, 'rollup_invalid', true ) );
	}

	public function test_a_rollup_stored_without_an_aggregator_validates_as_a_count(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-noagg' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-noagg' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$rollup_id   = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Invoice count',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'count',
			)
		)->get_data()['id'];
		delete_post_meta( $rollup_id, 'rollup_aggregator' );

		$this->assertSame( 200, $this->convert_field( $amount_id, 'text' )->get_status() );

		$this->assertSame( 'text', get_post_meta( $rollup_id, 'rollup_target_type', true ) );
		$this->assertSame( '', get_post_meta( $rollup_id, 'rollup_invalid', true ) );
	}

	public function test_changing_a_target_format_refreshes_the_rollup_snapshot(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-fmt' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-fmt' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		update_post_meta( $amount_id, 'number_format', wp_json_encode( array( 'currency' => 'USD' ) ) );

		$rollup_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];

		$this->assertSame(
			wp_json_encode( array( 'currency' => 'USD' ) ),
			get_post_meta( $rollup_id, 'rollup_target_number_format', true )
		);

		update_post_meta( $amount_id, 'number_format', wp_json_encode( array( 'currency' => 'EUR' ) ) );

		$this->assertSame(
			wp_json_encode( array( 'currency' => 'EUR' ) ),
			get_post_meta( $rollup_id, 'rollup_target_number_format', true )
		);
	}

	/**
	 * The format popover clears a format by writing an empty string rather than
	 * deleting the meta, which is the path this covers. WorDBless never fires
	 * `deleted_post_meta`, so the delete path the CLI seeder uses cannot be
	 * exercised here.
	 */
	public function test_clearing_a_target_format_clears_the_rollup_snapshot(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$source_collection_id = $this->create_collection_with_slug( 'Projects', 'projects-fmtclear' );
		$target_collection_id = $this->create_collection_with_slug( 'Invoices', 'invoices-fmtclear' );

		$relation_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
			)
		)->get_data()['id'];
		$amount_id   = (int) $this->create_field(
			$target_collection_id,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		update_post_meta( $amount_id, 'number_format', wp_json_encode( array( 'currency' => 'USD' ) ) );

		$rollup_id = (int) $this->create_field(
			$source_collection_id,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation_id,
				'rollup_target_field_id'   => $amount_id,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];

		update_post_meta( $amount_id, 'number_format', '' );

		$this->assertSame( '', get_post_meta( $rollup_id, 'rollup_target_number_format', true ) );
	}

	public function test_update_rollup_repairs_a_flagged_rollup(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'repair' );
		$this->convert_field( $fixture['amount'], 'text' );
		$this->assertSame( 'target_must_be_number', get_post_meta( $fixture['rollup'], 'rollup_invalid', true ) );

		$response = $this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $fixture['amount'],
				'rollup_aggregator'        => 'show_unique',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'show_unique', get_post_meta( $fixture['rollup'], 'rollup_aggregator', true ) );
		$this->assertSame( 'text', get_post_meta( $fixture['rollup'], 'rollup_target_type', true ) );
		$this->assertSame( '', get_post_meta( $fixture['rollup'], 'rollup_invalid', true ) );
	}

	public function test_update_rollup_rejects_a_calculation_that_does_not_fit_the_target(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'reject' );
		$this->convert_field( $fixture['amount'], 'text' );

		$response = $this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $fixture['amount'],
				'rollup_aggregator'        => 'avg',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_rollup_target_must_be_number', $response->get_data()['code'] );
		$this->assertSame( 'sum', get_post_meta( $fixture['rollup'], 'rollup_aggregator', true ) );
		$this->assertSame( 'target_must_be_number', get_post_meta( $fixture['rollup'], 'rollup_invalid', true ) );
	}

	public function test_update_rollup_keeps_the_formulas_that_read_it_working(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'rollup-deps' );
		$project = $this->create_member_row( $fixture['source'], 'Launch', '2026-12-01 10:00:00' );
		$invoice = $this->create_member_row( $fixture['target'], 'Invoice', '2026-12-01 10:00:00' );
		update_post_meta( $invoice, "field-{$fixture['amount']}", 40 );
		Relations::set_relation_values( $project, $fixture['relation'], array( $invoice ), true );
		$twice = (int) $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'Twice the total',
				'type'       => 'formula',
				'expression' => 'prop("Total") * 2',
			)
		)->get_data()['id'];

		$response = $this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $fixture['amount'],
				'rollup_aggregator'        => 'show_original',
			)
		);
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_dependent_invalid', $response->get_data()['code'] );
		$this->assertSame( 'sum', get_post_meta( $fixture['rollup'], 'rollup_aggregator', true ), 'A list would break the formula, so the rollup stays as it was.' );
		$this->assertSame( 'number', get_post_meta( $fixture['rollup'], 'rollup_target_type', true ) );

		$response = $this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_aggregator'        => 'count',
			)
		);
		$this->assertSame( 200, $response->get_status() );
		$this->assertEquals( 2, get_post_meta( $project, "field-{$twice}", true ), 'The formula reads the new calculation.' );
	}

	public function test_update_rollup_switches_to_a_count_without_a_target(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'count' );

		$response = $this->update_rollup(
			$fixture['rollup'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_aggregator'        => 'count',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'count', get_post_meta( $fixture['rollup'], 'rollup_aggregator', true ) );
		$this->assertSame( '', get_post_meta( $fixture['rollup'], 'rollup_target_field_id', true ) );
		$this->assertSame( '', get_post_meta( $fixture['rollup'], 'rollup_target_type', true ) );
	}

	public function test_update_rollup_rejects_fields_that_are_not_rollups(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'notrollup' );

		$response = $this->update_rollup(
			$fixture['amount'],
			array(
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_aggregator'        => 'count',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_field_not_rollup', $response->get_data()['code'] );
		$this->assertSame( '', get_post_meta( $fixture['amount'], 'rollup_aggregator', true ) );
	}

	public function test_a_rollup_whose_relation_left_its_collection_is_flagged_with_that_reason(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'foreign' );
		// A duplicated collection keeps pointing at the original collection's
		// relation, which is not part of its own schema.
		delete_post_meta( $fixture['source'], 'cortext_fields', (string) $fixture['relation'] );

		$this->convert_field( $fixture['amount'], 'text' );

		$this->assertSame( 'relation_invalid', get_post_meta( $fixture['rollup'], 'rollup_invalid', true ) );
	}

	public function test_create_formula_compiles_refs_and_materializes_existing_rows(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Invoices', 'form-invoices' );

		$price_id = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Price',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$tax_id   = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Tax',
				'type'  => 'number',
			)
		)->get_data()['id'];

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Invoice A',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		update_post_meta( $row_id, "field-{$price_id}", '10' );
		update_post_meta( $row_id, "field-{$tax_id}", '2.5' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'      => 'Total',
				'type'       => 'formula',
				'expression' => 'field("Price") + prop("Tax")',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$formula_id = (int) $response->get_data()['id'];

		$this->assertSame( 'formula', get_post_meta( $formula_id, 'type', true ) );
		$this->assertSame( 'number', get_post_meta( $formula_id, 'formula_result_type', true ) );
		$this->assertSame(
			array( $price_id, $tax_id ),
			json_decode( get_post_meta( $formula_id, 'formula_dep_field_ids', true ), true )
		);
		$this->assertSame( 12.5, (float) get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_formula_select_reference_compiles_as_text(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'fselect-ref' );

		$this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
					),
				),
			)
		);

		$response = $this->create_field(
			$collection_id,
			array(
				'title'      => 'Status copy',
				'type'       => 'formula',
				'expression' => 'field("Status")',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$formula_id = (int) $response->get_data()['id'];
		$this->assertSame( 'text', get_post_meta( $formula_id, 'formula_result_type', true ) );
	}

	public function test_formula_preserves_less_than_comparisons_on_create_and_update(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Comparisons', 'fcompare' );

		$this->create_field(
			$collection_id,
			array(
				'title' => 'A',
				'type'  => 'number',
			)
		);
		$this->create_field(
			$collection_id,
			array(
				'title' => 'B',
				'type'  => 'number',
			)
		);

		$response = $this->create_field(
			$collection_id,
			array(
				'title'      => 'A before B',
				'type'       => 'formula',
				'expression' => 'field("A") < field("B")',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$formula_id = (int) $response->get_data()['id'];
		$this->assertSame( 'field("A") < field("B")', get_post_meta( $formula_id, 'expression', true ) );
		$this->assertSame( 'checkbox', get_post_meta( $formula_id, 'formula_result_type', true ) );

		$response = $this->update_formula(
			$formula_id,
			array(
				'expression' => 'field("A") <= field("B")',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'field("A") <= field("B")', get_post_meta( $formula_id, 'expression', true ) );
		$this->assertSame( 'checkbox', get_post_meta( $formula_id, 'formula_result_type', true ) );
	}

	public function test_formula_keeps_accents_quotes_and_backslashes_in_text_literals(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Literals', 'fliterals' );

		$done_id = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Done',
				'type'  => 'checkbox',
			)
		)->get_data()['id'];

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Task A',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		update_post_meta( $row_id, "field-{$done_id}", '1' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'      => 'Answer',
				'type'       => 'formula',
				'expression' => 'if(prop("Done"), "Sí", "No")',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$formula_id = (int) $response->get_data()['id'];
		$this->assertSame( 'Sí', get_post_meta( $row_id, "field-{$formula_id}", true ) );

		$expression = 'if(prop("Done"), "say \"hi\" a\\\\b", "No")';
		$response   = $this->update_formula( $formula_id, array( 'expression' => $expression ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $expression, get_post_meta( $formula_id, 'expression', true ) );
		$this->assertIsArray( json_decode( get_post_meta( $formula_id, 'formula_ast', true ), true ) );
		$this->assertSame( 'say "hi" a\\b', get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_formula_update_recompiles_dependent_formulas(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Dependents', 'fdeps' );

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Row A',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );

		$a_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'A',
				'type'       => 'formula',
				'expression' => '1',
			)
		)->get_data()['id'];
		$b_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'B',
				'type'       => 'formula',
				'expression' => 'field("A") + 1',
			)
		)->get_data()['id'];

		$this->assertSame( 'number', get_post_meta( $b_id, 'formula_result_type', true ) );

		$response = $this->update_formula(
			$a_id,
			array(
				'expression' => '"item-"',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'text', get_post_meta( $a_id, 'formula_result_type', true ) );
		$this->assertSame( 'text', get_post_meta( $b_id, 'formula_result_type', true ) );
		$this->assertSame( 'item-1', get_post_meta( $row_id, "field-{$b_id}", true ) );
	}

	public function test_formula_update_resolves_the_collection_past_revision_schema_copies(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Revisioned', 'frevisioned' );

		// Revisions copy `cortext_fields`. This one gets its meta before the
		// collection has any, so its copy is the first match a lookup meets.
		$revision_id = (int) wp_insert_post(
			array(
				'post_type'   => 'revision',
				'post_status' => 'inherit',
				'post_parent' => $collection_id,
				'post_title'  => 'Revisioned',
			)
		);
		add_metadata( 'post', $revision_id, RevisionMetaFormat::META_KEY, RevisionMetaFormat::VERSION );

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Row A',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );

		$formula_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'Label',
				'type'       => 'formula',
				'expression' => '"before"',
			)
		)->get_data()['id'];
		add_metadata( 'post', $revision_id, 'cortext_fields', (string) $formula_id );

		$response = $this->update_formula( $formula_id, array( 'expression' => '"after"' ) );

		$this->assertSame( 200, $response->get_status() );
		// Recomputing reaches the row only when the lookup lands on the collection.
		$this->assertSame( 'after', get_post_meta( $row_id, "field-{$formula_id}", true ) );
	}

	public function test_formula_update_rejects_invalid_dependent_formula(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Rejected', 'freject' );

		$a_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'A',
				'type'       => 'formula',
				'expression' => '1',
			)
		)->get_data()['id'];
		$b_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'B',
				'type'       => 'formula',
				'expression' => 'field("A") * 2',
			)
		)->get_data()['id'];

		$response = $this->update_formula(
			$a_id,
			array(
				'expression' => '"not a number"',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_dependent_invalid', $response->get_data()['code'] );
		$this->assertSame( 'cortext_formula_type_mismatch', $response->get_data()['data']['dependent_code'] );
		$this->assertSame( '1', get_post_meta( $a_id, 'expression', true ) );
		$this->assertSame( 'number', get_post_meta( $b_id, 'formula_result_type', true ) );
	}

	public function test_formula_update_rejects_blank_expression(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Blank', 'fblank' );

		$formula_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'Total',
				'type'       => 'formula',
				'expression' => '1',
			)
		)->get_data()['id'];

		$response = $this->update_formula(
			$formula_id,
			array(
				'expression' => " \n\t ",
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_expression_required', $response->get_data()['code'] );
		$this->assertSame( '1', get_post_meta( $formula_id, 'expression', true ) );
	}

	public function test_update_formula_resolves_previous_refs_after_field_rename(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Items', 'form-rename' );

		$price_id   = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Price',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$formula_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'Total',
				'type'       => 'formula',
				'expression' => 'prop("Price") * 2',
			)
		)->get_data()['id'];

		wp_update_post(
			array(
				'ID'         => $price_id,
				'post_title' => 'Cost',
			)
		);

		$response = $this->update_formula(
			$formula_id,
			array(
				'expression' => 'prop("Price") + 1',
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'number', $response->get_data()['formula_result_type'] );

		$ast = json_decode( get_post_meta( $formula_id, 'formula_ast', true ), true );
		$this->assertSame( $price_id, $ast['left']['field_id'] );
	}

	public function test_formula_rejects_a_rollup_with_several_values_and_rolls_back_field(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'form-list' );
		$this->create_field(
			$fixture['source'],
			array(
				'title'                    => 'Amounts',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $fixture['amount'],
				'rollup_aggregator'        => 'show_original',
			)
		);
		$fields = $this->stored_collection_field_ids( $fixture['source'] );

		$response = $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'Amount list',
				'type'       => 'formula',
				'expression' => 'prop("Amounts")',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_unsupported_target_type', $response->get_data()['code'] );
		$this->assertSame( $fields, $this->stored_collection_field_ids( $fixture['source'] ) );
	}

	public function test_a_formula_reading_a_rollup_through_a_relation_reads_nothing_once_it_gives_a_list(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'form-cross' );
		$project = $this->create_member_row( $fixture['source'], 'Launch', '2026-12-01 10:00:00' );
		$invoice = $this->create_member_row( $fixture['target'], 'Invoice', '2026-12-01 10:00:00' );
		update_post_meta( $invoice, "field-{$fixture['amount']}", 40 );
		Relations::set_relation_values( $project, $fixture['relation'], array( $invoice ), true );
		$reverse = (int) get_post_meta( $fixture['relation'], 'relation_reverse_field_id', true );
		add_post_meta( $invoice, "field-{$reverse}", (string) $project );
		$response = $this->create_field(
			$fixture['target'],
			array(
				'title'      => 'Project total',
				'type'       => 'formula',
				'expression' => 'prop("' . get_post_field( 'post_title', $reverse ) . '").map(current.prop("Total")).first()',
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$formula = (int) $response->get_data()['id'];
		$this->assertEquals( 40, Materializer::formula_value( get_post( $invoice ), $formula ) );

		$this->assertSame(
			200,
			$this->update_rollup(
				$fixture['rollup'],
				array(
					'rollup_relation_field_id' => $fixture['relation'],
					'rollup_target_field_id'   => $fixture['amount'],
					'rollup_aggregator'        => 'show_original',
				)
			)->get_status(),
			'Formulas of other collections aren\'t compiled again.'
		);
		$this->assertNull( Materializer::formula_value( get_post( $invoice ), $formula ), 'A list where it expects a number reads as empty.' );
	}

	public function test_formula_reads_the_value_a_rollup_gives(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'form-rollup' );
		$due     = (int) $this->create_field(
			$fixture['target'],
			array(
				'title' => 'Due',
				'type'  => 'date',
			)
		)->get_data()['id'];
		$this->create_field(
			$fixture['source'],
			array(
				'title'                    => 'Last due',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $due,
				'rollup_aggregator'        => 'latest',
			)
		);
		$project = $this->create_member_row( $fixture['source'], 'Launch', '2026-12-01 10:00:00' );
		$small   = $this->create_member_row( $fixture['target'], 'Small invoice', '2026-12-01 10:00:00' );
		$large   = $this->create_member_row( $fixture['target'], 'Large invoice', '2026-12-01 10:00:00' );
		update_post_meta( $small, "field-{$fixture['amount']}", 50 );
		update_post_meta( $large, "field-{$fixture['amount']}", 500 );
		update_post_meta( $small, "field-{$due}", '2026-12-10' );
		update_post_meta( $large, "field-{$due}", '2026-12-20' );
		Relations::set_relation_values( $project, $fixture['relation'], array( $small, $large ), true );

		$response = $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'Twice the total',
				'type'       => 'formula',
				'expression' => 'prop("Total") * 2',
			)
		);
		$this->assertSame( 201, $response->get_status() );
		$twice = (int) $response->get_data()['id'];
		$this->assertSame( 'number', get_post_meta( $twice, 'formula_result_type', true ) );
		$this->assertSame( '1', get_post_meta( $twice, 'formula_is_volatile', true ), 'A rollup changes with the documents it reads.' );
		$this->assertEquals( 1100, Materializer::formula_value( get_post( $project ), $twice ) );

		update_post_meta( $small, "field-{$fixture['amount']}", 150 );
		$this->assertEquals( 1300, Materializer::formula_value( get_post( $project ), $twice ), 'It follows the documents the rollup reads.' );

		$days = (int) $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'Days to last due',
				'type'       => 'formula',
				'expression' => 'dateBetween(prop("Last due"), parseDate("2026-12-01"), "days")',
			)
		)->get_data()['id'];
		$this->assertSame( 'number', get_post_meta( $days, 'formula_result_type', true ) );
		$this->assertEquals( 19, Materializer::formula_value( get_post( $project ), $days ), 'A latest date reads as a date.' );
	}

	public function test_recalculating_a_collection_stores_each_value_and_loads_rows_together(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'recompute' );
		$paid    = $this->create_member_row( $fixture['target'], 'Paid invoice', '2026-12-01 10:00:00' );
		$gone    = $this->create_member_row( $fixture['target'], 'Trashed invoice', '2026-12-01 10:00:00' );
		$skipped = $this->create_member_row( $fixture['target'], 'Invoice no formula reads', '2026-12-01 10:00:00' );
		update_post_meta( $paid, "field-{$fixture['amount']}", 50 );
		update_post_meta( $gone, "field-{$fixture['amount']}", 1000 );
		wp_trash_post( $gone );
		$unused  = (int) $this->create_field(
			$fixture['source'],
			array(
				'title'                 => 'Unused invoices',
				'type'                  => 'relation',
				'related_collection_id' => $fixture['target'],
			)
		)->get_data()['id'];
		$formula = function ( string $title, string $expression ) use ( $fixture ): int {
			return (int) $this->create_field(
				$fixture['source'],
				array(
					'title'      => $title,
					'type'       => 'formula',
					'expression' => $expression,
				)
			)->get_data()['id'];
		};
		$sum     = $formula( 'Invoiced', 'prop("Invoices").map(current.prop("Amount")).sum()' );
		$rolled  = $formula( 'Rolled up', 'prop("Total") + 0' );

		// More rows than a chunk holds, so the rows load in two chunks.
		$projects = array();
		foreach ( range( 1, 502 ) as $index ) {
			$project = $this->create_member_row( $fixture['source'], "Project {$index}", '2026-12-01 10:00:00' );
			// A trashed invoice and one that no longer exists read as nothing.
			Relations::set_relation_values( $project, $fixture['relation'], array( $paid, $gone, 999999 ), true );
			Relations::set_relation_values( $project, $unused, array( $skipped ), true );
			update_post_meta( $project, "field-{$sum}", '-1' );
			update_post_meta( $project, "field-{$rolled}", '-1' );
			$projects[] = $project;
		}
		// The first row also links to the last one, which the second chunk
		// loads again after the first chunk drops it.
		$last = end( $projects );
		update_post_meta( $last, "field-{$fixture['amount']}", 7 );
		Relations::set_relation_values( $projects[0], $fixture['relation'], array( $paid, $gone, 999999, $last ), true );

		// The test database answers SQL through this filter.
		$queries = array();
		$capture = static function ( $results, $query ) use ( &$queries ) {
			$queries[] = (string) $query;
			return $results;
		};
		wp_cache_flush();
		add_filter( 'wordbless_wpdb_query_results', $capture, 10, 2 );
		Materializer::recompute_collection( $fixture['source'] );
		remove_filter( 'wordbless_wpdb_query_results', $capture );
		$this->assertFalse( wp_cache_get( $projects[1], 'post_meta' ), 'Rows leave the cache once stored.' );

		$this->assertEquals( 57, get_post_meta( $projects[0], "field-{$sum}", true ), 'A link into the next chunk reads its document.' );
		foreach ( array_slice( $projects, 1 ) as $project ) {
			$this->assertEquals( 50, get_post_meta( $project, "field-{$sum}", true ), 'A stale value is stored again.' );
			$this->assertEquals( 50, get_post_meta( $project, "field-{$rolled}", true ) );
		}
		$this->assertEquals( 50, Materializer::formula_value( get_post( $last ), $sum ), 'Each row stores what it reads on its own.' );

		// Each chunk's meta loads in one query, and so does the meta of the
		// documents its formulas read. The last row loads again with its
		// chunk after the first chunk dropped it.
		$meta_query = static fn( array $ids ): string => 'SELECT post_id, meta_key, meta_value FROM wp_postmeta WHERE post_id IN (' . implode( ',', $ids ) . ') ORDER BY meta_id ASC';
		$this->assertContains( $meta_query( array_slice( $projects, 0, 500 ) ), $queries );
		$this->assertContains( $meta_query( array_slice( $projects, 500 ) ), $queries );
		$this->assertContains( $meta_query( array( $paid, $gone, 999999, $last ) ), $queries );
		$this->assertContains( $meta_query( array( $paid, $gone, 999999 ) ), $queries );
		// No row reads its meta on its own. The test database neither counts
		// queries nor keeps the posts it loads in batches, so this checks
		// the meta queries themselves.
		foreach ( $projects as $project ) {
			$this->assertNotContains( $meta_query( array( $project ) ), $queries );
		}
		// A relation no formula reads loads nothing.
		$this->assertSame( array(), preg_grep( "/\\b{$skipped}\\b/", $queries ) );

		// A persistent cache is shared with other requests, so rows stay.
		wp_using_ext_object_cache( true );
		Materializer::recompute_collection( $fixture['source'] );
		wp_using_ext_object_cache( false );
		$this->assertNotFalse( wp_cache_get( $projects[1], 'post_meta' ) );
	}

	public function test_live_values_calculate_volatile_formulas_without_storing_them(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->live_values_fixture( 'live' );
		$project = $fixture['project'];
		$sum_key = "field-{$fixture['sum']}";
		update_post_meta( $project, $sum_key, '1' );
		update_post_meta( $project, "field-{$fixture['double']}", '2' );
		update_post_meta( $fixture['invoices'][0], "field-{$fixture['amount']}", 70 );

		$writes = 0;
		$count  = static function () use ( &$writes ): void {
			++$writes;
		};
		foreach ( array( 'added_post_meta', 'updated_post_meta', 'deleted_post_meta' ) as $hook ) {
			add_action( $hook, $count );
		}
		$live = new LiveValues();

		$this->assertSame( 120.0, $live->value( get_post( $project ), $fixture['sum'] ) );
		$this->assertSame( 240.0, $live->value( get_post( $project ), $fixture['double'] ), 'A formula reading another one reads its value as of now.' );
		$this->assertSame( 120.0, $live->value( get_post( $fixture['invoices'][1] ), $fixture['label'] ), 'So does a formula reading one on a linked document.' );
		$this->assertSame( 0, $writes );
		$this->assertSame( '1', get_post_meta( $project, $sum_key, true ) );
	}

	public function test_live_values_read_linked_documents_only_where_the_reader_can_see_the_collection(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->live_values_fixture( 'live-access' );
		$project = get_post( $fixture['project'] );
		$sum     = $fixture['sum'];
		wp_update_post(
			array(
				'ID'          => $fixture['source'],
				'post_status' => 'publish',
			)
		);
		wp_update_post(
			array(
				'ID'          => $fixture['project'],
				'post_status' => 'publish',
			)
		);
		$draft = $this->create_member_row( $fixture['target'], 'Draft invoice', '2026-12-01 10:00:00' );
		wp_update_post(
			array(
				'ID'          => $draft,
				'post_status' => 'draft',
			)
		);
		update_post_meta( $draft, "field-{$fixture['amount']}", 1000 );
		$archived = $this->create_member_row( $fixture['target'], 'Archived invoice', '2026-12-01 10:00:00' );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		update_post_meta( $archived, "field-{$fixture['amount']}", 3000 );
		$trashed = $this->create_member_row( $fixture['target'], 'Trashed invoice', '2026-12-01 10:00:00' );
		update_post_meta( $trashed, "field-{$fixture['amount']}", 5000 );
		Relations::set_relation_values( $project->ID, $fixture['relation'], array_merge( $fixture['invoices'], array( $draft, $archived, $trashed ) ), true );
		wp_trash_post( $trashed );

		$this->assertSame( 4100.0, Materializer::formula_value( $project, $sum ), 'What editors store reads every linked document but the trashed one.' );

		// The invoices collection is private: a visitor sees neither its
		// documents in the relation column nor their sum in a rollup.
		wp_set_current_user( 0 );
		$this->assertSame( 0.0, ( new LiveValues() )->value( $project, $sum ) );
		$this->assertSame( 0.0, ( new LiveValues() )->value( $project, $fixture['rollup_formula'] ) );

		// Once it's published, they read what the relation column shows
		// them: no trashed, draft or archived documents.
		wp_update_post(
			array(
				'ID'          => $fixture['target'],
				'post_status' => 'publish',
			)
		);
		$this->assertSame( 100.0, ( new LiveValues() )->value( $project, $sum ) );
	}

	public function test_live_values_read_a_hidden_property_as_the_stored_value_does(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->live_values_fixture( 'live-hidden' );
		update_post_meta(
			$fixture['target'],
			'cortext_detail_layout',
			wp_json_encode(
				array(
					'fields' => array(
						array(
							'field'   => "field-{$fixture['amount']}",
							'visible' => false,
						),
					),
				)
			)
		);
		$project = get_post( $fixture['project'] );

		$this->assertSame(
			Materializer::formula_value( $project, $fixture['sum'] ),
			( new LiveValues() )->value( $project, $fixture['sum'] )
		);
	}

	/**
	 * Projects linking to two invoices of 50 each, with volatile formulas:
	 * the invoices' sum, twice that, the Total rollup plus nothing, and, on
	 * the invoices, what their project invoiced.
	 *
	 * @return array<string,mixed>
	 */
	private function live_values_fixture( string $suffix ): array {
		$fixture  = $this->rollup_fixture( $suffix );
		$project  = $this->create_member_row( $fixture['source'], 'Launch', '2026-12-01 10:00:00' );
		$invoices = array(
			$this->create_member_row( $fixture['target'], 'Invoice A', '2026-12-01 10:00:00' ),
			$this->create_member_row( $fixture['target'], 'Invoice B', '2026-12-01 10:00:00' ),
		);
		foreach ( $invoices as $invoice ) {
			update_post_meta( $invoice, "field-{$fixture['amount']}", 50 );
		}
		Relations::set_relation_values( $project, $fixture['relation'], $invoices, true );
		$reverse = (int) get_post_meta( $fixture['relation'], 'relation_reverse_field_id', true );
		foreach ( $invoices as $invoice ) {
			Relations::set_relation_values( $invoice, $reverse, array( $project ), true );
		}
		$formula = function ( int $collection, string $title, string $expression ): int {
			$response = $this->create_field(
				$collection,
				array(
					'title'      => $title,
					'type'       => 'formula',
					'expression' => $expression,
				)
			);
			$this->assertSame( 201, $response->get_status(), $title );
			return (int) $response->get_data()['id'];
		};

		$sum = $formula( $fixture['source'], 'Invoiced', 'prop("Invoices").map(current.prop("Amount")).sum()' );
		return $fixture + array(
			'project'        => $project,
			'invoices'       => $invoices,
			'sum'            => $sum,
			'double'         => $formula( $fixture['source'], 'Double', 'prop("Invoiced") * 2' ),
			'rollup_formula' => $formula( $fixture['source'], 'Rolled up', 'prop("Total") + 0' ),
			'label'          => $formula(
				$fixture['target'],
				'Project invoiced',
				'prop("' . get_post_field( 'post_title', $reverse ) . '").map(current.prop("Invoiced")).sum()'
			),
		);
	}

	public function test_formula_reads_the_documents_a_relation_links_to(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'formula' );
		$project = $this->create_member_row( $fixture['source'], 'Launch', '2026-12-01 10:00:00' );
		$small   = $this->create_member_row( $fixture['target'], 'Small invoice', '2026-12-01 10:00:00' );
		$large   = $this->create_member_row( $fixture['target'], 'Large invoice', '2026-12-01 10:00:00' );
		$gone    = $this->create_member_row( $fixture['target'], 'Trashed invoice', '2026-12-01 10:00:00' );
		update_post_meta( $small, "field-{$fixture['amount']}", 50 );
		update_post_meta( $large, "field-{$fixture['amount']}", 500 );
		update_post_meta( $gone, "field-{$fixture['amount']}", 1000 );
		Relations::set_relation_values( $project, $fixture['relation'], array( $small, $large, $gone ), true );
		wp_trash_post( $gone );

		$response = $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'Big invoices',
				'type'       => 'formula',
				'expression' => 'prop("Invoices").filter(current.prop("Amount") > 100).join(", ") + " of " + prop("Invoices").map(current.prop("Amount")).sum()',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$formula_id = (int) $response->get_data()['id'];
		$this->assertSame( '1', get_post_meta( $formula_id, 'formula_is_volatile', true ), 'Linked documents change without this one changing.' );
		$this->assertSame( 'Large invoice of 550', Materializer::formula_value( get_post( $project ), $formula_id ) );

		update_post_meta( $small, "field-{$fixture['amount']}", 200 );
		$this->assertSame( 'Small invoice, Large invoice of 700', Materializer::formula_value( get_post( $project ), $formula_id ) );

		$first = (int) $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'First invoice',
				'type'       => 'formula',
				'expression' => 'prop("Invoices").first()',
			)
		)->get_data()['id'];
		$this->assertSame( 'text', get_post_meta( $first, 'formula_result_type', true ) );
		$this->assertSame( 'Small invoice', Materializer::formula_value( get_post( $project ), $first ), 'A document shows as its title.' );

		// A linked property renamed since still resolves to the same field.
		wp_update_post(
			array(
				'ID'         => $fixture['amount'],
				'post_title' => 'Net amount',
			)
		);
		$expression = (string) get_post_meta( $formula_id, 'expression', true );
		$this->assertSame( 200, $this->update_formula( $formula_id, array( 'expression' => $expression ) )->get_status() );
	}

	public function test_formula_cant_read_itself_through_a_relation(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Parts', 'form-parts' );
		$this->create_field(
			$collection_id,
			array(
				'title'                 => 'Sub-parts',
				'type'                  => 'relation',
				'related_collection_id' => $collection_id,
			)
		);
		$total_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'Total',
				'type'       => 'formula',
				'expression' => '1',
			)
		)->get_data()['id'];

		$response = $this->update_formula( $total_id, array( 'expression' => 'prop("Sub-parts").map(current.prop("Total")).sum()' ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_self_reference', $response->get_data()['code'] );
	}

	public function test_formula_reads_nothing_from_an_empty_relation(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'formula-empty' );
		$project = $this->create_member_row( $fixture['source'], 'No invoices yet', '2026-12-01 10:00:00' );

		$formula_id = (int) $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'First invoice',
				'type'       => 'formula',
				'expression' => 'prop("Invoices").first().prop("Title") + id(prop("Invoices").first())',
			)
		)->get_data()['id'];

		// What a page embedding the collection would set.
		$GLOBALS['post'] = get_post( $project );
		try {
			$this->assertSame( '', Materializer::formula_value( get_post( $project ), $formula_id ) );
		} finally {
			unset( $GLOBALS['post'] );
		}
	}

	public function test_formula_reads_only_properties_the_linked_documents_have(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture = $this->rollup_fixture( 'formula-unknown' );

		$response = $this->create_field(
			$fixture['source'],
			array(
				'title'      => 'Missing',
				'type'       => 'formula',
				'expression' => 'prop("Invoices").map(current.prop("Price"))',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_unknown_prop', $response->get_data()['code'] );
	}

	public function test_formula_rejects_excessive_input_before_storage(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Limits', 'form-limits' );

		$cases = array(
			'Too long'       => array(
				'expression' => str_repeat( '1 + ', 1100 ) . '1',
				'code'       => 'cortext_formula_too_long',
			),
			'Too many parts' => array(
				'expression' => implode( '+', array_fill( 0, 260, '1' ) ),
				'code'       => 'cortext_formula_too_complex',
			),
			'Too nested'     => array(
				'expression' => str_repeat( 'lower(', 65 ) . '"x"' . str_repeat( ')', 65 ),
				'code'       => 'cortext_formula_too_deep',
			),
		);

		foreach ( $cases as $title => $case ) {
			$response = $this->create_field(
				$collection_id,
				array(
					'title'      => $title,
					'type'       => 'formula',
					'expression' => $case['expression'],
				)
			);

			$this->assertSame( 400, $response->get_status() );
			$this->assertSame( $case['code'], $response->get_data()['code'] );
		}

		$this->assertSame( array(), $this->stored_collection_field_ids( $collection_id ) );
	}

	public function test_formula_update_rejects_cycles(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Cycles', 'form-cycles' );

		$a_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'A',
				'type'       => 'formula',
				'expression' => '1',
			)
		)->get_data()['id'];
		$b_id = (int) $this->create_field(
			$collection_id,
			array(
				'title'      => 'B',
				'type'       => 'formula',
				'expression' => 'prop("A") + 1',
			)
		)->get_data()['id'];

		$response = $this->update_formula(
			$a_id,
			array(
				'expression' => 'prop("B") + 1',
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_formula_cycle', $response->get_data()['code'] );
		$this->assertSame( '1', get_post_meta( $a_id, 'expression', true ) );
		$this->assertSame( array( $a_id ), json_decode( get_post_meta( $b_id, 'formula_dep_field_ids', true ), true ) );
	}

	public function test_formula_supports_system_created_and_marks_now_volatile(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Ages', 'form-ages' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'      => 'Age',
				'type'       => 'formula',
				'expression' => 'dateBetween(now(), prop("Created"), "days")',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$formula_id = (int) $response->get_data()['id'];
		$this->assertSame( 'number', get_post_meta( $formula_id, 'formula_result_type', true ) );
		$this->assertSame( '1', get_post_meta( $formula_id, 'formula_is_volatile', true ) );
	}

	public function test_duplicate_inserts_after_source_with_copy_title(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Schemas', 'schemas' );

		$first_id  = $this->create_field(
			$collection_id,
			array(
				'title' => 'A',
				'type'  => 'text',
			)
		)->get_data()['id'];
		$second_id = $this->create_field(
			$collection_id,
			array(
				'title' => 'B',
				'type'  => 'text',
			)
		)->get_data()['id'];
		$third_id  = $this->create_field(
			$collection_id,
			array(
				'title' => 'C',
				'type'  => 'text',
			)
		)->get_data()['id'];

		$response = $this->duplicate_field( $collection_id, (int) $second_id );

		$this->assertSame( 201, $response->get_status() );

		$copy_id = (int) $response->get_data()['id'];

		$this->assertSame( 'Copy of B', get_post( $copy_id )->post_title );
		$this->assertSame(
			array(
				(string) $first_id,
				(string) $second_id,
				(string) $copy_id,
				(string) $third_id,
			),
			array_map( 'strval', get_post_meta( $collection_id, 'cortext_fields', false ) )
		);
	}

	public function test_duplicate_clones_meta(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Clone Meta', 'clone' );

		$source_id = $this->create_field(
			$collection_id,
			array(
				'title'   => 'Priority',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'high',
						'label' => 'High',
					),
				),
			)
		)->get_data()['id'];
		update_post_meta( (int) $source_id, 'description', 'Pick the current priority.' );
		update_post_meta( (int) $source_id, 'default_value', '{"mode":"value","value":"high"}' );

		$copy_id = (int) $this->duplicate_field( $collection_id, (int) $source_id )->get_data()['id'];

		$this->assertSame( 'select', get_post_meta( $copy_id, 'type', true ) );
		$this->assertSame( 'Pick the current priority.', get_post_meta( $copy_id, 'description', true ) );
		$this->assertSame( '{"mode":"value","value":"high"}', get_post_meta( $copy_id, 'default_value', true ) );
		$this->assertSame(
			get_post_meta( (int) $source_id, 'options', true ),
			get_post_meta( $copy_id, 'options', true )
		);
	}

	public function test_person_field_can_start_limited_to_one_and_keeps_it_when_duplicated(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Person', 'person-single' );

		$many = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Reviewers',
				'type'  => 'person',
			)
		)->get_data()['id'];
		$one  = (int) $this->create_field(
			$collection_id,
			array(
				'title'         => 'Owner',
				'type'          => 'person',
				'person_single' => true,
			)
		)->get_data()['id'];
		$copy = (int) $this->duplicate_field( $collection_id, $one )->get_data()['id'];

		$this->assertFalse( Field::person_is_single( $many ) );
		$this->assertTrue( Field::person_is_single( $one ) );
		$this->assertSame( 'person', get_post_meta( $copy, 'type', true ) );
		$this->assertTrue( Field::person_is_single( $copy ) );
	}

	public function test_duplicate_clones_format_meta(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Format Meta', 'format-meta' );

		$number_format = wp_json_encode(
			array(
				'style'    => 'currency',
				'decimals' => 2,
				'currency' => 'EUR',
			)
		);
		$date_format   = wp_json_encode(
			array(
				'style'  => 'us',
				'time'   => true,
				'hour12' => false,
			)
		);

		// Format meta is written via core-data after creation, so insert
		// the source field directly with the meta in place.
		$source_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Price',
				'meta_input'  => array(
					'type'          => 'number',
					'number_format' => $number_format,
					'date_format'   => $date_format,
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $source_id );

		$copy_id = (int) $this->duplicate_field( $collection_id, $source_id )
			->get_data()['id'];

		$this->assertSame(
			$number_format,
			get_post_meta( $copy_id, 'number_format', true )
		);
		$this->assertSame(
			$date_format,
			get_post_meta( $copy_id, 'date_format', true )
		);
	}

	public function test_duplicate_clones_rollup_target_display_meta(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Rollup Clone', 'rollup-clone' );
		$options       = wp_json_encode(
			array(
				array(
					'value' => 'paid',
					'label' => 'Paid',
					'color' => 'green',
				),
			)
		);

		$source_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Statuses',
				'meta_input'  => array(
					'type'                  => 'rollup',
					'rollup_aggregator'     => 'show_unique',
					'rollup_target_type'    => 'select',
					'rollup_target_options' => $options,
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $source_id );

		$copy_id = (int) $this->duplicate_field( $collection_id, $source_id )
			->get_data()['id'];

		$this->assertSame( 'rollup', get_post_meta( $copy_id, 'type', true ) );
		$this->assertSame( 'show_unique', get_post_meta( $copy_id, 'rollup_aggregator', true ) );
		$this->assertSame( 'select', get_post_meta( $copy_id, 'rollup_target_type', true ) );
		$this->assertSame( $options, get_post_meta( $copy_id, 'rollup_target_options', true ) );
	}

	public function test_duplicate_preserves_related_collection_id(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'tasks-r' );
		$target_id     = $this->create_collection_with_slug( 'People', 'people-r' );

		// Relation fields aren't creatable through PR D's create route
		// (its `type` enum doesn't include `relation`), but they exist in
		// the DB when imported from external sources. Insert directly so
		// the duplicate route sees a field with `related_collection_id`.
		$source_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Assignee',
				'meta_input'  => array(
					'type'                  => 'relation',
					'related_collection_id' => $target_id,
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $source_id );

		$copy_id = (int) $this->duplicate_field( $collection_id, $source_id )
			->get_data()['id'];

		$this->assertSame( 'relation', get_post_meta( $copy_id, 'type', true ) );
		$this->assertSame(
			(string) $target_id,
			(string) get_post_meta( $copy_id, 'related_collection_id', true )
		);
	}

	public function test_duplicate_rolls_back_when_meta_write_fails(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Splice Fails', 'splice-fail' );

		$source_id = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Source',
				'type'  => 'text',
			)
		)->get_data()['id'];

		// Fail the splice's add_post_meta for the new field's ID
		// (auto-increment post IDs are monotonic, so the copy's ID is
		// always higher than the source's). Existing IDs in the rollback
		// path stay <= source_id and write through.
		add_filter(
			'add_post_metadata',
			function ( $check, $object_id, $meta_key, $meta_value ) use ( $collection_id, $source_id ) {
				if ( (int) $object_id !== $collection_id || 'cortext_fields' !== $meta_key ) {
					return $check;
				}
				if ( (int) $meta_value > $source_id ) {
					return false;
				}
				return $check;
			},
			10,
			4
		);

		$response = $this->duplicate_field( $collection_id, $source_id );

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame(
			array( $source_id ),
			array_map(
				'intval',
				get_post_meta( $collection_id, 'cortext_fields', false )
			),
			'Collection field list must be restored to its pre-duplicate state.'
		);
		$source_post = get_post( $source_id );
		$this->assertInstanceOf(
			\WP_Post::class,
			$source_post,
			'Source field must survive a failed duplicate.'
		);
		$this->assertSame( Field::POST_TYPE, $source_post->post_type );
	}

	public function test_duplicate_rolls_back_when_source_id_disappears_before_attach(): void {
		// The fixture filter that backstops `Document::is_collection`
		// always answers the second `cortext_fields` read with the
		// synthetic placeholder, which prevents the race the test is
		// trying to simulate. The duplicator's behaviour under that race
		// is exercised through integration tests outside this fixture.
		$this->markTestSkipped(
			'Fixture filter for Document::is_collection conflicts with the race-condition simulation; covered elsewhere.'
		);
	}

	public function test_duplicate_fails_when_source_not_in_collection(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$first_id  = $this->create_collection_with_slug( 'First', 'first-d' );
		$second_id = $this->create_collection_with_slug( 'Second', 'second-d' );

		$source_id = $this->create_field(
			$first_id,
			array(
				'title' => 'In First',
				'type'  => 'text',
			)
		)->get_data()['id'];

		$response = $this->duplicate_field( $second_id, (int) $source_id );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_duplicate_fails_when_source_field_missing(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Missing Source', 'missing-src' );

		$response = $this->duplicate_field( $collection_id, 999999 );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_duplicate_requires_edit_capability(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Auth Test', 'auth-d' );
		$source_id     = $this->create_field(
			$collection_id,
			array(
				'title' => 'Title',
				'type'  => 'text',
			)
		)->get_data()['id'];

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$response = $this->duplicate_field( $collection_id, (int) $source_id );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_update_options_round_trips_label_color_order(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Update', 'update-o' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
					),
				),
			)
		)->get_data()['id'];

		$response = $this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'doing',
						'label' => 'In progress',
						'color' => 'orange',
					),
					array(
						'value' => 'todo',
						'label' => 'To do',
						'color' => 'default',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );

		$stored = json_decode( get_post_meta( $field_id, 'options', true ), true );

		$this->assertSame(
			array(
				array(
					'value' => 'doing',
					'label' => 'In progress',
					'color' => 'orange',
				),
				array(
					'value' => 'todo',
					'label' => 'To do',
					'color' => 'default',
				),
			),
			$stored
		);
	}

	public function test_update_options_replaces_matching_select_default(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Defaults', 'defopts' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'todo',
						'label' => 'To do',
					),
				),
			)
		)->get_data()['id'];
		update_post_meta( $field_id, 'default_value', '{"mode":"value","value":"todo"}' );

		$response = $this->update_options(
			$field_id,
			array(
				'options'    => array(
					array(
						'value' => 'doing',
						'label' => 'Doing',
					),
				),
				'migrations' => array(
					array(
						'from'   => 'todo',
						'action' => 'replace',
						'to'     => 'doing',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '{"mode":"value","value":"doing"}', get_post_meta( $field_id, 'default_value', true ) );
	}

	public function test_update_options_migrates_and_counts_an_archived_row(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Archived options', 'archived-options' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'parked',
						'label' => 'Parked',
					),
				),
			)
		)->get_data()['id'];
		$row_id        = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Archived row',
				'meta_input'  => array( "field-{$field_id}" => 'parked' ),
			)
		);

		$this->with_archived_row_query(
			$row_id,
			function () use ( $field_id ): void {
				$response = $this->update_options(
					$field_id,
					array(
						'options'    => array(
							array(
								'value' => 'done',
								'label' => 'Done',
							),
						),
						'migrations' => array(
							array(
								'from'   => 'parked',
								'action' => 'replace',
								'to'     => 'done',
							),
						),
					)
				);

				$this->assertSame( 200, $response->get_status() );
				$this->assertSame( 1, ( (array) $response->get_data()['migrated'] )['parked'] );

				$request = new WP_REST_Request(
					'GET',
					"/cortext/v1/fields/{$field_id}/options/done/usage"
				);
				$request->set_param( 'field_id', $field_id );
				$request->set_param( 'value', 'done' );
				$usage = rest_do_request( $request );

				$this->assertSame( 200, $usage->get_status() );
				$this->assertSame( 1, $usage->get_data()['count'] );
			}
		);

		$this->assertSame( 'done', get_post_meta( $row_id, "field-{$field_id}", true ) );
	}

	public function test_update_options_prunes_missing_multiselect_defaults(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Multi Defaults', 'mdefopts' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Tags',
				'type'    => 'multiselect',
				'options' => array(
					array(
						'value' => 'a',
						'label' => 'A',
					),
					array(
						'value' => 'b',
						'label' => 'B',
					),
				),
			)
		)->get_data()['id'];
		update_post_meta( $field_id, 'default_value', '{"mode":"value","value":["a","b"]}' );

		$response = $this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'b',
						'label' => 'B',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '{"mode":"value","value":["b"]}', get_post_meta( $field_id, 'default_value', true ) );
	}

	public function test_update_options_strips_unknown_color(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Strip', 'strip-c' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Tag',
				'type'  => 'multiselect',
			)
		)->get_data()['id'];

		$this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'one',
						'label' => 'One',
						'color' => 'sienna',
					),
				),
			)
		);

		$stored = json_decode( get_post_meta( $field_id, 'options', true ), true );

		$this->assertArrayNotHasKey( 'color', $stored[0] );
	}

	public function test_create_status_files_options_into_groups_and_defaults_to_the_first(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-create' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$this->assertSame( '1', get_post_meta( $field_id, 'status_groups', true ) );
		$this->assertSame(
			array(
				array(
					'value' => 'not-started',
					'label' => 'Not started',
					'group' => 'todo',
				),
				array(
					'value' => 'idea',
					'label' => 'Idea',
					'group' => 'todo',
				),
				array(
					'value' => 'in-progress',
					'label' => 'In progress',
					'group' => 'in_progress',
				),
				array(
					'value' => 'shipped',
					'label' => 'Shipped',
					'group' => 'done',
				),
			),
			json_decode( get_post_meta( $field_id, 'options', true ), true )
		);
		$this->assertSame(
			'{"mode":"value","value":"not-started"}',
			get_post_meta( $field_id, 'default_value', true )
		);
	}

	public function test_create_status_without_options_is_still_a_status(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-empty' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'         => 'Stage',
				'type'          => 'select',
				'status_groups' => true,
			)
		)->get_data()['id'];

		$this->assertSame( '1', get_post_meta( $field_id, 'status_groups', true ) );
		$this->assertSame( '', get_post_meta( $field_id, 'default_value', true ) );
	}

	public function test_create_ignores_status_groups_on_a_multiselect(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tags', 'status-multi' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'         => 'Tags',
				'type'          => 'multiselect',
				'status_groups' => true,
				'options'       => array(
					array(
						'value' => 'a',
						'label' => 'A',
						'group' => 'done',
					),
				),
			)
		)->get_data()['id'];

		$this->assertSame( '', get_post_meta( $field_id, 'status_groups', true ) );
		$this->assertSame(
			array(
				array(
					'value' => 'a',
					'label' => 'A',
				),
			),
			json_decode( get_post_meta( $field_id, 'options', true ), true )
		);
	}

	public function test_update_options_orders_status_options_by_group(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-order' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$response = $this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'duplicate',
						'label' => 'Duplicate',
						'group' => 'done',
					),
					array(
						'value' => 'blocked',
						'label' => 'Blocked',
						'group' => 'in_progress',
					),
					array(
						'value' => 'new',
						'label' => 'New',
					),
					array(
						'value' => 'not-started',
						'label' => 'Not started',
						'group' => 'nope',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$stored = json_decode( get_post_meta( $field_id, 'options', true ), true );
		$this->assertSame( array( 'new', 'not-started', 'blocked', 'duplicate' ), array_column( $stored, 'value' ) );
		$this->assertSame( array( 'todo', 'todo', 'in_progress', 'done' ), array_column( $stored, 'group' ) );
	}

	public function test_update_options_keeps_only_icons_the_group_offers(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-icons' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'review',
						'label' => 'Review',
						'group' => 'in_progress',
						'icon'  => 'in_review',
					),
					array(
						'value' => 'cancelled',
						'label' => 'Cancelled',
						'group' => 'done',
						'icon'  => 'cancelled',
					),
					array(
						'value' => 'idea',
						'label' => 'Idea',
						'group' => 'todo',
						'icon'  => 'cancelled',
					),
				),
			)
		);

		$this->assertSame(
			array(
				'idea'      => null,
				'review'    => 'in_review',
				'cancelled' => 'cancelled',
			),
			array_column(
				array_map(
					static fn( array $option ): array => array(
						'value' => $option['value'],
						'icon'  => $option['icon'] ?? null,
					),
					json_decode( get_post_meta( $field_id, 'options', true ), true )
				),
				'icon',
				'value'
			)
		);
	}

	public function test_update_options_drops_groups_on_a_plain_select(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-plain' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Stage',
				'type'  => 'select',
			)
		)->get_data()['id'];

		$this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'a',
						'label' => 'A',
						'group' => 'done',
						'icon'  => 'cancelled',
					),
				),
			)
		);

		$stored = json_decode( get_post_meta( $field_id, 'options', true ), true )[0];
		$this->assertArrayNotHasKey( 'group', $stored );
		$this->assertArrayNotHasKey( 'icon', $stored );
	}

	public function test_convert_turns_a_status_into_a_plain_type(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-convert' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$this->assertSame( 200, $this->convert_field( $field_id, 'multiselect' )->get_status() );

		$this->assertSame( '', get_post_meta( $field_id, 'status_groups', true ) );
		foreach ( json_decode( get_post_meta( $field_id, 'options', true ), true ) as $option ) {
			$this->assertArrayNotHasKey( 'group', $option );
		}
	}

	public function test_convert_turns_a_select_into_a_status_with_options_in_todo(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-from-select' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Stage',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'doing',
						'label' => 'Doing',
					),
					array(
						'value' => 'done',
						'label' => 'Done',
					),
				),
			)
		)->get_data()['id'];
		update_post_meta( $field_id, 'default_value', '{"mode":"value","value":"doing"}' );

		$response = $this->convert_field( $field_id, 'select', true );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( 'todo', 'todo' ), array_column( $response->get_data()['options'], 'group' ) );
		$this->assertSame( '1', get_post_meta( $field_id, 'status_groups', true ) );
		$this->assertSame( 'select', get_post_meta( $field_id, 'type', true ) );
		$this->assertSame(
			array( 'todo', 'todo' ),
			array_column( json_decode( get_post_meta( $field_id, 'options', true ), true ), 'group' )
		);
		$this->assertSame( '{"mode":"value","value":"doing"}', get_post_meta( $field_id, 'default_value', true ) );
	}

	public function test_convert_turns_a_status_back_into_a_select(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-to-select' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$this->assertSame( 200, $this->convert_field( $field_id, 'select' )->get_status() );

		$this->assertSame( '', get_post_meta( $field_id, 'status_groups', true ) );
		$this->assertNotSame( '', get_post_meta( $field_id, 'default_value', true ) );
		foreach ( json_decode( get_post_meta( $field_id, 'options', true ), true ) as $option ) {
			$this->assertArrayNotHasKey( 'group', $option );
		}
	}

	public function test_convert_turns_text_into_a_status(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-from-text' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		)->get_data()['id'];

		$this->assertSame( 200, $this->convert_field( $field_id, 'select', true )->get_status() );

		$this->assertSame( 'select', get_post_meta( $field_id, 'type', true ) );
		$this->assertSame( '1', get_post_meta( $field_id, 'status_groups', true ) );
	}

	public function test_convert_rejects_a_select_to_itself(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-same' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$this->assertSame( 400, $this->convert_field( $field_id, 'select', true )->get_status() );
	}

	public function test_duplicate_keeps_a_status_a_status(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'status-dup' );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];

		$copy_id = (int) $this->duplicate_field( $collection_id, $field_id )->get_data()['id'];

		$this->assertSame( '1', get_post_meta( $copy_id, 'status_groups', true ) );
	}

	public function test_update_options_rejects_non_select_field(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Wrong', 'wrong-t' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Notes',
				'type'  => 'text',
			)
		)->get_data()['id'];

		$response = $this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'a',
						'label' => 'A',
					),
				),
			)
		);

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_update_options_rejects_replace_to_unknown_value(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Replace', 'replace-x' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Status',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'a',
						'label' => 'A',
					),
				),
			)
		)->get_data()['id'];

		$response = $this->update_options(
			$field_id,
			array(
				'options'    => array(
					array(
						'value' => 'a',
						'label' => 'A',
					),
				),
				'migrations' => array(
					array(
						'from'   => 'b',
						'action' => 'replace',
						'to'     => 'ghost',
					),
				),
			)
		);

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_update_options_requires_edit_capability(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Auth', 'auth-o' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Status',
				'type'  => 'select',
			)
		)->get_data()['id'];

		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = $this->update_options(
			$field_id,
			array(
				'options' => array(
					array(
						'value' => 'a',
						'label' => 'A',
					),
				),
			)
		);

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_option_usage_returns_zero_when_no_rows_match(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Usage', 'usage-z' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'Status',
				'type'  => 'select',
			)
		)->get_data()['id'];

		$request = new WP_REST_Request(
			'GET',
			"/cortext/v1/fields/{$field_id}/options/lonely/usage"
		);
		$request->set_param( 'field_id', $field_id );
		$request->set_param( 'value', 'lonely' );
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 0, $response->get_data()['count'] );
	}

	public function test_collect_option_tokens_for_text_to_select_dedupes_and_keeps_first(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'tokens-sel',
			array( 'Open', 'Closed', 'Open', 'In Progress' )
		);

		$tokens = $this->collect_option_tokens( $field_id, 'select', $row_ids );

		sort( $tokens );
		$this->assertSame( array( 'Closed', 'In Progress', 'Open' ), $tokens );
	}

	public function test_collect_option_tokens_for_text_to_multiselect_splits_delimiters(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'tokens-multi',
			array( 'Open, Closed', 'In Progress', 'Open; Pending' )
		);

		$tokens = $this->collect_option_tokens( $field_id, 'multiselect', $row_ids );

		sort( $tokens );
		$this->assertSame( array( 'Closed', 'In Progress', 'Open', 'Pending' ), $tokens );
	}

	public function test_collect_option_tokens_for_text_to_select_keeps_each_value_whole(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'tokens-sel-whole',
			array( 'Madrid, Spain', '1,5', 'Rock; pop', 'Rome' )
		);

		$tokens = $this->collect_option_tokens( $field_id, 'select', $row_ids );

		$this->assertSame( array( 'Madrid, Spain', '1,5', 'Rock; pop', 'Rome' ), $tokens );
	}

	public function test_convert_collects_option_tokens_from_an_archived_row(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'archived-token',
			array( 'Waiting' )
		);

		$row_id = $row_ids[0];
		wp_update_post(
			array(
				'ID'          => $row_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$response = null;
		$this->with_archived_row_query(
			$row_id,
			function () use ( $field_id, &$response ): void {
				$response = $this->convert_field( $field_id, 'select' );
			}
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( 'Waiting' ), $response->get_data()['new_options'] );
	}

	public function test_convert_to_a_select_again_does_not_repeat_a_whole_number(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows( 'years', array( '2026' ) );

		$this->with_archived_row_query(
			$row_ids[0],
			function () use ( $field_id ): void {
				foreach ( array( 'select', 'text', 'select', 'text', 'multiselect' ) as $type ) {
					$this->assertSame( 200, $this->convert_field( $field_id, $type )->get_status() );
				}
			}
		);

		$options = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$this->assertSame( array( '2026' ), array_column( $options, 'value' ) );
	}

	public function test_convert_text_to_number_returns_lean_response_without_scanning_rows(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id ] = $this->fixture_text_field_with_rows( 'lean', array( '42', 'abc' ) );

		$response = $this->convert_field( $field_id, 'number' );

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		// Non-option conversions do not scan rows, so the response stays small.
		$this->assertSame(
			array( 'id', 'type', 'from', 'new_options' ),
			array_keys( $data )
		);
		$this->assertSame( 'number', $data['type'] );
		$this->assertSame( 'text', $data['from'] );
		$this->assertSame( array(), $data['new_options'] );
		$this->assertSame( 'number', get_post_meta( $field_id, 'type', true ) );
	}

	public function test_convert_place_to_text_and_back_keeps_the_address_and_coordinates(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ $field_id, $row_ids ] = $this->fixture_places( array( 'Madrid' ) );

		$this->assertSame( 200, $this->convert_field( $field_id, 'text' )->get_status() );
		$this->assertSame( 'Madrid', get_post_meta( $row_ids[0], "field-{$field_id}", true ) );

		$this->assertSame( 200, $this->convert_field( $field_id, PlaceValue::TYPE )->get_status() );
		$this->assertSame( PlaceValue::TYPE, get_post_meta( $field_id, 'type', true ) );
		$this->assertSame( '40.4168,-3.7038', get_post_meta( $row_ids[0], PlaceValue::coords_key( $field_id ), true ) );
		$this->assertSame( 'Calle Mayor 1', get_post_meta( $row_ids[0], PlaceValue::address_key( $field_id ), true ) );
	}

	public function test_a_text_edited_after_leaving_place_loses_only_its_own_details(): void {
		( new PlaceValue() )->register();
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ $field_id, $row_ids ] = $this->fixture_places( array( 'Madrid', 'Shop' ) );
		$coords                 = PlaceValue::coords_key( $field_id );
		$this->convert_field( $field_id, 'text' );

		update_post_meta( $row_ids[0], "field-{$field_id}", 'Rome' );
		update_post_meta( $row_ids[1], "field-{$field_id}", 'Shop' );
		$this->convert_field( $field_id, PlaceValue::TYPE );

		$this->assertSame( '', get_post_meta( $row_ids[0], $coords, true ) );
		$this->assertSame( '', get_post_meta( $row_ids[0], PlaceValue::address_key( $field_id ), true ) );
		$this->assertSame( '40.4168,-3.7038', get_post_meta( $row_ids[1], $coords, true ) );

		// As a place again, the text and its details are written one by one.
		update_post_meta( $row_ids[1], "field-{$field_id}", 'Big shop' );
		$this->assertSame( '40.4168,-3.7038', get_post_meta( $row_ids[1], $coords, true ) );
	}

	public function test_convert_url_to_text_and_back_keeps_the_page_title(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows( 'links', array( 'https://example.com/tent' ) );
		update_post_meta( $field_id, 'type', UrlTitle::TYPE );
		UrlTitle::store( $row_ids[0], $field_id, 'https://example.com/tent', 'A good tent' );

		$this->assertSame( 200, $this->convert_field( $field_id, 'text' )->get_status() );
		$this->assertSame( 200, $this->convert_field( $field_id, UrlTitle::TYPE )->get_status() );

		$this->assertSame( 'A good tent', UrlTitle::for_row( $row_ids[0], $field_id )['title'] ?? null );
	}

	/**
	 * Groups and icons wait for the property to be a Status again.
	 *
	 * @dataProvider data_types_a_status_becomes
	 *
	 * @param string $type Type the Status becomes in between.
	 */
	public function test_convert_a_status_away_and_back_keeps_groups_and_icons( string $type ): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', "status-back-{$type}" );
		$field_id      = (int) $this->create_status_field( $collection_id )->get_data()['id'];
		$options       = json_decode( get_post_meta( $field_id, 'options', true ), true );
		$options[3]   += array( 'icon' => 'cancelled' );
		update_post_meta( $field_id, 'options', wp_slash( wp_json_encode( $options ) ) );

		$this->assertSame( 200, $this->convert_field( $field_id, $type )->get_status() );
		$plain   = json_decode( get_post_meta( $field_id, 'options', true ), true );
		$plain[] = array(
			'value' => 'later',
			'label' => 'Later',
		);
		update_post_meta( $field_id, 'options', wp_slash( wp_json_encode( $plain ) ) );
		$response = $this->convert_field( $field_id, 'select', true );

		$this->assertSame( 200, $response->get_status() );
		$back = array_column( $response->get_data()['options'], null, 'value' );
		$this->assertSame( 'todo', $back['later']['group'], 'An option added meanwhile starts in To-do.' );
		unset( $back['later'] );
		$this->assertEquals( array_column( $options, null, 'value' ), $back );
	}

	public static function data_types_a_status_becomes(): array {
		return array(
			'select'      => array( 'select' ),
			'multiselect' => array( 'multiselect' ),
			'text'        => array( 'text' ),
		);
	}

	public function test_convert_rejects_unsupported_pair(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id ] = $this->fixture_text_field_with_rows( 'reject', array( 'a' ) );

		$response = $this->convert_field( $field_id, 'relation' );
		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_field_conversion_unsupported', $response->as_error()->get_error_code() );
		$this->assertSame( 'text', get_post_meta( $field_id, 'type', true ) );
	}

	public function test_convert_rejects_same_type(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id ] = $this->fixture_text_field_with_rows( 'same', array( 'a' ) );

		$response = $this->convert_field( $field_id, 'text' );
		$this->assertSame( 400, $response->get_status() );
	}

	public function test_convert_date_to_text_stashes_prior_format(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Dates', 'datestash' );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Due',
				'meta_input'  => array(
					'type'        => 'date',
					'date_format' => 'F j, Y',
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		// Universal model: rows are crtxt_document; no per-collection CPT to register.

		$response = $this->convert_field( $field_id, 'text' );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'F j, Y', get_post_meta( $field_id, 'prior_date_format', true ) );
		$this->assertSame( 'text', get_post_meta( $field_id, 'type', true ) );
	}

	public function test_convert_clears_field_default(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id ] = $this->fixture_text_field_with_rows( 'defclear', array( 'a' ) );
		update_post_meta( $field_id, 'default_value', '{"mode":"value","value":"Draft"}' );

		$response = $this->convert_field( $field_id, 'number' );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '', get_post_meta( $field_id, 'default_value', true ) );
	}

	public function test_convert_text_to_select_makes_format_typed_value_return_chip(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'select-render',
			array( 'Open', 'Closed', 'Open' )
		);

		// Mirror the commit path inline so the test can inspect the row output
		// without depending on WorDBless row queries.
		$tokens    = $this->collect_option_tokens( $field_id, 'select', $row_ids );
		$additions = array();
		foreach ( $tokens as $value ) {
			$additions[] = array(
				'value' => $value,
				'label' => $value,
			);
		}
		$this->assertSame( array( 'Open', 'Closed' ), $tokens );
		update_post_meta( $field_id, 'options', wp_json_encode( $additions ) );
		update_post_meta( $field_id, 'type', 'select' );

		$rendered = array();
		foreach ( $row_ids as $row_id ) {
			$rendered[] = $this->invoke_format_typed_value( $row_id, $field_id, 'select', false );
		}

		$this->assertSame( array( 'Open', 'Closed', 'Open' ), $rendered );
	}

	public function test_select_shows_the_first_part_when_an_older_conversion_made_only_that_option(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows( 'select-split', array( 'Madrid, Spain', 'Lisbon, Portugal' ) );
		update_post_meta(
			$field_id,
			'options',
			wp_json_encode(
				array(
					array(
						'value' => 'Madrid',
						'label' => 'Madrid',
					),
					array(
						'value' => 'Lisbon, Portugal',
						'label' => 'Lisbon, Portugal',
					),
				)
			)
		);
		update_post_meta( $field_id, 'type', 'select' );

		$this->assertSame( 'Madrid', $this->invoke_format_typed_value( $row_ids[0], $field_id, 'select', false ) );
		$this->assertSame( 'Lisbon, Portugal', $this->invoke_format_typed_value( $row_ids[1], $field_id, 'select', false ) );
	}

	public function test_convert_text_to_select_keeps_options_and_cells_for_typed_text(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$values                   = array( 'Temp < 5', 'https://x.com/a%20b', 'a  b', 'Madrid, Spain' );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows( 'select-typed', $values );
		update_post_meta(
			$field_id,
			'options',
			wp_slash(
				(string) wp_json_encode(
					array(
						array(
							'value' => 'Keep',
							'label' => 'Keep',
						),
					)
				)
			)
		);

		// Mirror the commit path: existing options plus one per new token.
		$merged = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		foreach ( $this->collect_option_tokens( $field_id, 'select', $row_ids ) as $value ) {
			$merged[] = array(
				'value' => $value,
				'label' => $value,
			);
		}
		update_post_meta( $field_id, 'options', wp_slash( (string) wp_json_encode( $merged ) ) );
		update_post_meta( $field_id, 'type', 'select' );

		$saved = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$this->assertSame( array_merge( array( 'Keep' ), $values ), array_column( (array) $saved, 'value' ) );

		$rendered = array();
		foreach ( $row_ids as $row_id ) {
			$rendered[] = $this->invoke_format_typed_value( $row_id, $field_id, 'select', false );
		}
		$this->assertSame( $values, $rendered );
	}

	private function invoke_format_typed_value(
		int $row_id,
		int $field_id,
		string $field_type,
		bool $is_multi
	) {
		$controller = new \Cortext\Rest\RowsController();
		$method     = new \ReflectionMethod( $controller, 'format_typed_value' );
		$method->setAccessible( true );
		return $method->invoke( $controller, $row_id, $field_id, $field_type, $is_multi );
	}

	public function test_format_typed_value_preserves_select_option_with_delimiters(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Vendors', 'vendors-sel' );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Vendor',
				'meta_input'  => array(
					'type'    => 'select',
					'options' => wp_json_encode(
						array(
							array(
								'value' => 'ACME, Inc.',
								'label' => 'ACME, Inc.',
							),
						)
					),
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		// Universal model: rows are crtxt_document; no per-collection CPT to register.

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_vendors-sel',
				'post_status' => 'publish',
				'post_title'  => 'Row',
			)
		);
		update_post_meta( $row_id, "field-{$field_id}", 'ACME, Inc.' );

		$this->assertSame(
			'ACME, Inc.',
			$this->invoke_format_typed_value( $row_id, $field_id, 'select', false )
		);
	}

	public function test_format_typed_value_preserves_multiselect_option_with_delimiters(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Tags', 'tags-multi' );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Vendors',
				'meta_input'  => array(
					'type'    => 'multiselect',
					'options' => wp_json_encode(
						array(
							array(
								'value' => 'ACME, Inc.',
								'label' => 'ACME, Inc.',
							),
						)
					),
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		// Universal model: rows are crtxt_document; no per-collection CPT to register.

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_tags-multi',
				'post_status' => 'publish',
				'post_title'  => 'Row',
			)
		);
		add_post_meta( $row_id, "field-{$field_id}", 'ACME, Inc.' );

		$this->assertSame(
			array( 'ACME, Inc.' ),
			$this->invoke_format_typed_value( $row_id, $field_id, 'multiselect', true )
		);
	}

	public function test_write_field_value_replaces_multiselect_residue(): void {
		// The legacy `RowsController::write_field_value` private helper is
		// gone; row meta writes now go through WP's REST schema for the
		// `crtxt_document` post type, which collapses repeated meta rows
		// automatically.
		$this->markTestSkipped(
			'write_field_value helper is gone; row meta writes go through `POST /wp/v2/crtxt_documents/<id>` and are covered by document REST integration tests.'
		);
	}

	public function test_format_typed_value_joins_multiselect_residue_for_text(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Formats', 'formats-join' );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Formats',
				// Back to `text`, but the row still has multiple chip values.
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		// Universal model: rows are crtxt_document; no per-collection CPT to register.

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_formats-join',
				'post_status' => 'publish',
				'post_title'  => 'Row',
			)
		);
		add_post_meta( $row_id, "field-{$field_id}", 'CD' );
		add_post_meta( $row_id, "field-{$field_id}", 'Record' );

		$this->assertSame(
			'CD, Record',
			$this->invoke_format_typed_value( $row_id, $field_id, 'text', false )
		);
	}

	public function test_format_typed_value_hides_invalid_email(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'email-invalid',
			array( 'user@example.com', 'not-an-email', '' )
		);
		update_post_meta( $field_id, 'type', 'email' );

		$rendered = array();
		foreach ( $row_ids as $row_id ) {
			$rendered[] = $this->invoke_format_typed_value( $row_id, $field_id, 'email', false );
		}
		$this->assertSame( array( 'user@example.com', '', '' ), $rendered );
	}

	public function test_format_typed_value_hides_invalid_url(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'url-invalid',
			array( 'https://example.com', 'abc', '' )
		);
		update_post_meta( $field_id, 'type', 'url' );

		$rendered = array();
		foreach ( $row_ids as $row_id ) {
			$rendered[] = $this->invoke_format_typed_value( $row_id, $field_id, 'url', false );
		}
		$this->assertSame( array( 'https://example.com', '', '' ), $rendered );
	}

	public function test_format_typed_value_shows_local_and_port_urls(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$urls                     = array( 'http://localhost:3000/docs', 'https://example.com:8443/x', 'http://192.168.1.20/wiki' );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows( 'url-local', $urls );
		update_post_meta( $field_id, 'type', 'url' );

		$rendered = array();
		foreach ( $row_ids as $row_id ) {
			$rendered[] = $this->invoke_format_typed_value( $row_id, $field_id, 'url', false );
		}
		$this->assertSame( $urls, $rendered );
	}

	public function test_id_property_numbers_existing_rows_oldest_first(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Tasks', 'id-backfill' );
		$newer         = $this->create_member_row( $collection_id, 'Newer', '2026-11-20 10:00:00' );
		$older         = $this->create_member_row( $collection_id, 'Older', '2026-11-01 10:00:00' );

		$response = $this->create_field(
			$collection_id,
			array(
				'title'     => 'ID',
				'type'      => UniqueIdField::TYPE,
				'id_prefix' => ' TASK- ',
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$field_id = (int) $response->get_data()['id'];
		$this->assertSame( 'TASK', get_post_meta( $field_id, UniqueIdField::PREFIX_META, true ) );
		$this->assertSame( '1', get_post_meta( $older, "field-{$field_id}", true ) );
		$this->assertSame( '2', get_post_meta( $newer, "field-{$field_id}", true ) );
	}

	public function test_id_property_numbers_archived_and_trashed_rows(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Archive IDs', 'id-archived' );
		$archived      = $this->create_member_row( $collection_id, 'Archived', '2026-11-01 10:00:00' );
		$trashed       = $this->create_member_row( $collection_id, 'Trashed', '2026-11-02 10:00:00' );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		wp_update_post(
			array(
				'ID'          => $trashed,
				'post_status' => Documents::STATUS_TRASH,
			)
		);

		$field_id = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'ID',
				'type'  => UniqueIdField::TYPE,
			)
		)->get_data()['id'];

		$this->assertSame( '1', get_post_meta( $archived, "field-{$field_id}", true ) );
		$this->assertSame( '2', get_post_meta( $trashed, "field-{$field_id}", true ) );
		$this->assertSame( '2', get_post_meta( $field_id, UniqueIdField::LAST_META, true ) );
	}

	public function test_id_property_never_reuses_numbers(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$numbering = new UniqueIdField();
		$numbering->register();
		$collection_id = $this->create_collection_with_slug( 'Bugs', 'id-no-reuse' );
		$this->create_member_row( $collection_id, 'First', '2026-11-01 10:00:00' );
		$field_id = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'ID',
				'type'  => UniqueIdField::TYPE,
			)
		)->get_data()['id'];

		$second = $this->create_member_row( $collection_id, 'Second', '2026-11-02 10:00:00' );
		$this->assertSame( '2', get_post_meta( $second, "field-{$field_id}", true ) );

		wp_delete_post( $second, true );
		$third = $this->create_member_row( $collection_id, 'Third', '2026-11-03 10:00:00' );
		remove_action( 'set_object_terms', array( $numbering, 'number_new_members' ), 20 );

		$this->assertSame( '3', get_post_meta( $third, "field-{$field_id}", true ) );
	}

	public function test_id_property_cannot_change_type(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection_with_slug( 'Locked IDs', 'id-convert' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title' => 'ID',
				'type'  => UniqueIdField::TYPE,
			)
		)->get_data()['id'];

		$response = $this->convert_field( $field_id, 'text' );

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_convert_round_trip_preserves_stored_text(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows(
			'round-trip',
			array( '42', 'abc' )
		);

		// Non-option conversion: only the field type changes.
		update_post_meta( $field_id, 'type', 'number' );

		// Change back to text; row meta is still the original.
		update_post_meta( $field_id, 'type', 'text' );

		$values = array();
		foreach ( $row_ids as $row_id ) {
			$values[] = (string) get_post_meta( $row_id, "field-{$field_id}", true );
		}
		sort( $values );
		$this->assertSame( array( '42', 'abc' ), $values );
	}

	private function collect_option_tokens( int $field_id, string $target_type, array $row_ids ): array {
		$controller = new FieldsController();
		$method     = new \ReflectionMethod( $controller, 'collect_option_tokens' );
		$method->setAccessible( true );
		return $method->invoke( $controller, $field_id, $target_type, $row_ids );
	}

	/**
	 * Adds one archived row to matching controller queries in WorDBless.
	 *
	 * @param int      $row_id   ID of the archived row.
	 * @param callable $callback Assertions to run while the query shim is active.
	 */
	public function test_update_options_migrates_rows_to_a_value_with_a_backslash(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$collection_id = $this->create_collection_with_slug( 'Backslash options', 'backslash-options' );
		$field_id      = (int) $this->create_field(
			$collection_id,
			array(
				'title'   => 'Path',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'parked',
						'label' => 'Parked',
					),
				),
			)
		)->get_data()['id'];
		$row_id        = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => Documents::STATUS_ARCHIVED,
				'post_title'  => 'Archived row',
				'meta_input'  => array( "field-{$field_id}" => 'parked' ),
			)
		);

		$this->with_archived_row_query(
			$row_id,
			function () use ( $field_id ): void {
				$response = $this->update_options(
					$field_id,
					array(
						'options'    => array(
							array(
								'value' => 'C:\\docs',
								'label' => 'C:\\docs',
							),
						),
						'migrations' => array(
							array(
								'from'   => 'parked',
								'action' => 'replace',
								'to'     => 'C:\\docs',
							),
						),
					)
				);

				$this->assertSame( 200, $response->get_status() );
			}
		);

		$this->assertSame( 'C:\\docs', get_post_meta( $row_id, "field-{$field_id}", true ) );
	}

	private function with_archived_row_query( int $row_id, callable $callback ): void {
		$filter = static function ( $posts, \WP_Query $query ) use ( $row_id ) {
			$vars     = $query->query_vars;
			$statuses = (array) ( $vars['post_status'] ?? array() );
			$post     = get_post( $row_id );
			if (
				! $post instanceof \WP_Post
				|| Document::POST_TYPE !== ( $vars['post_type'] ?? '' )
				|| ! in_array( Documents::STATUS_ARCHIVED, $statuses, true )
				|| Documents::STATUS_ARCHIVED !== $post->post_status
			) {
				return $posts;
			}

			foreach ( (array) ( $vars['meta_query'] ?? array() ) as $clause ) {
				if (
					is_array( $clause )
					&& isset( $clause['key'], $clause['value'] )
					&& (string) get_post_meta( $row_id, (string) $clause['key'], true ) !== (string) $clause['value']
				) {
					return array();
				}
			}

			$query->found_posts   = 1;
			$query->max_num_pages = 1;
			return 'ids' === ( $vars['fields'] ?? '' ) ? array( $row_id ) : array( $post );
		};

		add_filter( 'posts_pre_query', $filter, 10, 2 );
		try {
			$callback();
		} finally {
			remove_filter( 'posts_pre_query', $filter, 10 );
		}
	}

	private function convert_field( int $field_id, string $target_type, bool $status_groups = false ) {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/fields/{$field_id}/convert" );
		$request->set_param( 'field_id', $field_id );
		$request->set_param( 'type', $target_type );
		$request->set_param( 'status_groups', $status_groups );
		return rest_do_request( $request );
	}

	/**
	 * Creates a text field and rows with the supplied values.
	 *
	 * @param string   $slug   Collection slug.
	 * @param string[] $values Row values.
	 * @return array{0:int,1:int,2:int[]} Collection id, field id, row ids.
	 */
	private function fixture_text_field_with_rows( string $slug, array $values ): array {
		$collection_id = $this->create_collection_with_slug( ucfirst( $slug ), $slug );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Status',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		// Universal model: rows are crtxt_document; no per-collection CPT to register.

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$row_ids = array();
		foreach ( $values as $idx => $value ) {
			$row_id = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'publish',
					'post_title'  => "Row {$idx}",
				)
			);
			if ( $term_id > 0 ) {
				wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
			}
			update_post_meta( $row_id, "field-{$field_id}", $value );
			$row_ids[] = $row_id;
		}

		return array( $collection_id, $field_id, $row_ids );
	}

	/**
	 * Creates a place property whose documents all have coordinates and an address.
	 *
	 * @param string[] $values Row values.
	 * @return array{0:int,1:int[]} Field id, row ids.
	 */
	private function fixture_places( array $values ): array {
		[ , $field_id, $row_ids ] = $this->fixture_text_field_with_rows( 'offices', $values );
		update_post_meta( $field_id, 'type', PlaceValue::TYPE );
		foreach ( $row_ids as $row_id ) {
			update_post_meta( $row_id, PlaceValue::coords_key( $field_id ), '40.4168,-3.7038' );
			update_post_meta( $row_id, PlaceValue::address_key( $field_id ), 'Calle Mayor 1' );
		}
		return array( $field_id, $row_ids );
	}

	private function create_status_field( int $collection_id ) {
		return $this->create_field(
			$collection_id,
			array(
				'title'         => 'Status',
				'type'          => 'select',
				'status_groups' => true,
				'options'       => array(
					array(
						'value' => 'shipped',
						'label' => 'Shipped',
						'group' => 'done',
					),
					array(
						'value' => 'not-started',
						'label' => 'Not started',
						'group' => 'todo',
					),
					array(
						'value' => 'in-progress',
						'label' => 'In progress',
						'group' => 'in_progress',
					),
					array(
						'value' => 'idea',
						'label' => 'Idea',
						'group' => 'made-up',
					),
				),
			)
		);
	}

	private function update_options( int $field_id, array $body ) {
		$request = new WP_REST_Request(
			'POST',
			"/cortext/v1/fields/{$field_id}/options"
		);
		$request->set_param( 'field_id', $field_id );
		foreach ( $body as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function update_rollup( int $field_id, array $body ) {
		$request = new WP_REST_Request(
			'POST',
			"/cortext/v1/fields/{$field_id}/rollup"
		);
		$request->set_param( 'field_id', $field_id );
		foreach ( $body as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	/**
	 * Builds Projects -> Invoices with a relation, a number `Amount` field on
	 * Invoices, and a `sum` rollup of it on Projects.
	 *
	 * @param string $suffix Slug suffix that keeps fixtures apart.
	 * @return array{source:int,target:int,relation:int,amount:int,rollup:int}
	 */
	private function rollup_fixture( string $suffix ): array {
		$source   = $this->create_collection_with_slug( 'Projects', "projects-{$suffix}" );
		$target   = $this->create_collection_with_slug( 'Invoices', "invoices-{$suffix}" );
		$relation = (int) $this->create_field(
			$source,
			array(
				'title'                 => 'Invoices',
				'type'                  => 'relation',
				'related_collection_id' => $target,
			)
		)->get_data()['id'];
		$amount   = (int) $this->create_field(
			$target,
			array(
				'title' => 'Amount',
				'type'  => 'number',
			)
		)->get_data()['id'];
		$rollup   = (int) $this->create_field(
			$source,
			array(
				'title'                    => 'Total',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $relation,
				'rollup_target_field_id'   => $amount,
				'rollup_aggregator'        => 'sum',
			)
		)->get_data()['id'];

		return compact( 'source', 'target', 'relation', 'amount', 'rollup' );
	}

	/**
	 * `rollup_fixture()` with an editor's private Invoices, a `Stage` select
	 * and a rollup of it, and Projects handed to the author signed in after.
	 *
	 * @param string $suffix Slug suffix that keeps fixtures apart.
	 * @return array<string,int>
	 */
	private function fixture_reading_a_private_collection( string $suffix ): array {
		add_filter( 'map_meta_cap', array( new Field(), 'map_field_caps_to_collection' ), 10, 4 );
		wp_set_current_user( $this->create_user( 'editor' ) );
		$fixture           = $this->rollup_fixture( $suffix );
		$fixture['stage']  = (int) $this->create_field(
			$fixture['target'],
			array(
				'title'   => 'Stage',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'signed',
						'label' => 'Signed',
					),
				),
			)
		)->get_data()['id'];
		$fixture['stages'] = (int) $this->create_field(
			$fixture['source'],
			array(
				'title'                    => 'Stages',
				'type'                     => 'rollup',
				'rollup_relation_field_id' => $fixture['relation'],
				'rollup_target_field_id'   => $fixture['stage'],
				'rollup_aggregator'        => 'show_original',
			)
		)->get_data()['id'];

		$author = $this->create_user( 'author' );
		foreach ( array( 'source', 'target' ) as $side ) {
			$changes = array(
				'ID'          => $fixture[ $side ],
				'post_status' => 'private',
			);
			wp_update_post( 'source' === $side ? $changes + array( 'post_author' => $author ) : $changes );
		}
		wp_set_current_user( $author );

		return $fixture;
	}

	private function update_formula( int $field_id, array $body ) {
		$request = new WP_REST_Request(
			'POST',
			"/cortext/v1/fields/{$field_id}/formula"
		);
		$request->set_param( 'field_id', $field_id );
		foreach ( $body as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function create_member_row( int $collection_id, string $title, string $date ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'     => Document::POST_TYPE,
				'post_status'   => 'private',
				'post_title'    => $title,
				'post_date'     => $date,
				'post_date_gmt' => $date,
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		return $row_id;
	}

	private function create_field( int $collection_id, array $body ) {
		$request = new WP_REST_Request(
			'POST',
			"/cortext/v1/collections/{$collection_id}/fields"
		);
		$request->set_param( 'collection_id', $collection_id );
		foreach ( $body as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function duplicate_field( int $collection_id, int $field_id ) {
		$request = new WP_REST_Request(
			'POST',
			"/cortext/v1/collections/{$collection_id}/fields/{$field_id}/duplicate"
		);
		$request->set_param( 'collection_id', $collection_id );
		$request->set_param( 'field_id', $field_id );
		return rest_do_request( $request );
	}

	/**
	 * Creates a collection document. The fixture short-circuits
	 * `Document::is_collection` via a `get_post_metadata` filter so the
	 * permission gate on FieldsController passes even before any fields
	 * have been attached. The shim returns the underlying stored meta
	 * when it exists, and a synthetic "collection-flag" array when it
	 * does not; tests asserting on the actual stored field list still
	 * see the real DB value via `get_metadata_raw`.
	 *
	 * @param string $title Collection title.
	 * @param string $slug  `post_name` for the document.
	 */
	/**
	 * A version of a document, the way WordPress stores one.
	 *
	 * @param int $document_id Document ID.
	 */
	private function create_revision_of( int $document_id ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => 'revision',
				'post_status' => 'inherit',
				'post_parent' => $document_id,
				'post_name'   => $document_id . '-revision-v1',
				'post_title'  => 'Version',
			)
		);
	}

	private function create_collection_with_slug( string $title, string $slug ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_name'   => $slug,
			)
		);
		// Force the trait mirror term so row writes can attach to it.
		( new TraitTaxonomy() )->ensure_mirror_term( $id );
		// Track that this document should be treated as a collection. The
		// short-circuit filter is shared across instances; each fixture id
		// is registered in a static array consulted at filter time.
		self::$fixture_collection_ids[ $id ] = true;
		return $id;
	}

	/**
	 * Tracks fixture collection ids so a single filter can short-circuit
	 * `Document::is_collection` for every test in this class without
	 * leaking state between methods.
	 *
	 * @var array<int, bool>
	 */
	private static array $fixture_collection_ids = array();

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}

	/**
	 * Returns the raw `cortext_fields` entries for a collection, bypassing
	 * the fixture's `force_fixture_collection_meta` filter so callers can
	 * assert on the real DB state.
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
