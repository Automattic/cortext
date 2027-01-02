<?php
/**
 * Tests for Cortext\Block\PublicViewFields.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\PublicViewFields;
use Cortext\Fields\OptionGroups;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use WorDBless\BaseTestCase;

final class Test_Public_View_Fields extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
	}

	/**
	 * Only a plain table or list shows sub-items under their parent.
	 *
	 * @dataProvider views_and_whether_they_nest
	 *
	 * @param array $view  Saved view.
	 * @param bool  $nests Whether visitors get how documents nest.
	 */
	public function test_only_a_plain_table_or_list_shows_how_documents_nest( array $view, bool $nests ): void {
		$this->assertSame( $nests, isset( PublicViewFields::keys( $view, array( 1 ) )[ PublicViewFields::SUB_ITEMS ] ) );
	}

	public static function views_and_whether_they_nest(): array {
		return array(
			'table'          => array( array( 'type' => 'table' ), true ),
			'sorted table'   => array( array( 'sort' => array( 'field' => 'field-1' ) ), true ),
			'grouped table'  => array( array( 'groupBy' => array( 'field' => 'field-1' ) ), false ),
			'filtered table' => array( array( 'filters' => array( array( 'field' => 'field-1' ) ) ), false ),
			'list'           => array( array( 'type' => 'list' ), true ),
			'grouped list'   => array(
				array(
					'type'    => 'list',
					'groupBy' => array( 'field' => 'field-1' ),
				),
				false,
			),
			'filtered list'  => array(
				array(
					'type'    => 'list',
					'filters' => array( array( 'field' => 'field-1' ) ),
				),
				false,
			),
			'board'          => array( array( 'type' => 'board' ), false ),
		);
	}

	public function test_leaves_out_what_a_view_only_filters_or_sorts_by(): void {
		$view = array(
			'fields'  => array( 'field-1' ),
			'sort'    => array( 'field' => 'field-2' ),
			'groupBy' => array( 'field' => 'field-4' ),
			'filters' => array( array( 'field' => 'field-3' ) ),
		);

		// Groups show their name.
		$this->assertSame( array( 'title', 'field-1', 'field-4' ), $this->keys_shown( $view, array( 1, 2, 3, 4 ) ) );
	}

	public function test_a_table_nobody_has_opened_shows_what_the_editor_starts_with(): void {
		$keys = PublicViewFields::keys( array( 'fields' => array() ), array( 1, 2, 3 ), 'field-3' );

		$this->assertSame( array( 'title', 'field-1', 'field-2', PublicViewFields::SUB_ITEMS ), array_keys( $keys ) );
	}

	public function test_a_table_nobody_has_opened_leaves_out_properties_that_start_hidden(): void {
		$shown  = $this->create_field( 'relation' );
		$hidden = $this->create_field( 'relation', array( Field::STARTS_HIDDEN_META => '1' ) );
		$ids    = array( $shown, $hidden );

		$this->assertSame( array( 'title', "field-{$shown}", PublicViewFields::SUB_ITEMS ), $this->keys_shown( array( 'fields' => array() ), $ids ) );
		$this->assertContains( "field-{$hidden}", $this->keys_shown( array( 'fields' => array( "field-{$hidden}" ) ), $ids ) );
	}

	public function test_a_board_without_a_saved_grouping_keeps_the_status_it_groups_by(): void {
		$select = $this->create_field( 'select' );
		$status = $this->create_field( 'select', array( OptionGroups::META_KEY => '1' ) );
		$view   = array(
			'type'         => 'board',
			'fieldsByType' => array( 'board' => array() ),
		);

		$this->assertSame( array( 'title', 'cover', "field-{$status}" ), $this->keys_shown( $view, array( $select, $status ) ) );
	}

	public function test_a_calendar_shows_its_cards_and_the_date_it_goes_by(): void {
		$text  = $this->create_field( 'text' );
		$start = $this->create_field( 'date' );
		$due   = $this->create_field( 'datetime' );
		$ids   = array( $text, $start, $due );
		$view  = array(
			'type'         => 'calendar',
			'mediaField'   => 'cover',
			'fieldsByType' => array( 'calendar' => array( "field-{$text}" ) ),
		);

		$this->assertSame(
			array( 'title', "field-{$text}", "field-{$due}" ),
			$this->keys_shown( $view + array( 'layout' => array( 'dateField' => "field-{$due}" ) ), $ids )
		);
		// Without a saved date it goes by the first one, or by Created.
		$this->assertSame( array( 'title', "field-{$text}", "field-{$start}" ), $this->keys_shown( $view, $ids ) );
		$this->assertSame( array( 'title', "field-{$text}", 'created_at' ), $this->keys_shown( $view, array( $text ) ) );
	}

	public function test_cards_show_their_files_preview_and_a_list_shows_no_cover_by_default(): void {
		$grid = array(
			'type'         => 'grid',
			'mediaField'   => 'preview-field-9',
			'fieldsByType' => array( 'grid' => array() ),
		);
		$list = array(
			'type'         => 'list',
			'fieldsByType' => array( 'list' => array() ),
		);

		$this->assertSame( array( 'title', 'field-9' ), $this->keys_shown( $grid, array( 9 ) ) );
		$this->assertSame( array( 'title', PublicViewFields::SUB_ITEMS ), $this->keys_shown( $list, array( 9 ) ) );
	}

	private function keys_shown( array $view, array $field_ids ): array {
		return array_keys( PublicViewFields::keys( $view, $field_ids ) );
	}

	private function create_field( string $type, array $meta = array() ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => ucfirst( $type ),
				'meta_input'  => array_merge( array( 'type' => $type ), $meta ),
			)
		);
	}
}
