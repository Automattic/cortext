<?php
/**
 * Tests for turning Notion views into data view settings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\ViewTranslator;
use WorDBless\BaseTestCase;

final class Test_Notion_View_Translator extends BaseTestCase {

	private const SCHEMA = array(
		'properties' => array(
			'Name'     => array(
				'id'   => 'title',
				'type' => 'title',
			),
			'Status'   => array(
				'id'   => 'st%3Fx',
				'type' => 'status',
			),
			'Tags'     => array(
				'id'   => 'tg',
				'type' => 'multi_select',
			),
			'Done'     => array(
				'id'   => 'dn',
				'type' => 'checkbox',
			),
			'Hours'    => array(
				'id'   => 'hr',
				'type' => 'number',
			),
			'Due'      => array(
				'id'   => 'du',
				'type' => 'date',
			),
			'Notes'    => array(
				'id'   => 'nt',
				'type' => 'rich_text',
			),
			'Owners'   => array(
				'id'   => 'ow',
				'type' => 'people',
			),
			'Projects' => array(
				'id'   => 'pr',
				'type' => 'relation',
			),
			'Photos'   => array(
				'id'   => 'ph',
				'type' => 'files',
			),
			// Not a Cortext field.
			'Archive'  => array(
				'id'   => 'ar',
				'type' => 'button',
			),
		),
	);

	private const FIELDS = array(
		'st?x' => array(
			'id'   => 11,
			'type' => 'select',
		),
		'tg'   => array(
			'id'   => 12,
			'type' => 'multiselect',
		),
		'dn'   => array(
			'id'   => 13,
			'type' => 'checkbox',
		),
		'hr'   => array(
			'id'   => 14,
			'type' => 'number',
		),
		'du'   => array(
			'id'   => 15,
			'type' => 'date',
		),
		'nt'   => array(
			'id'   => 16,
			'type' => 'text',
		),
		'ow'   => array(
			'id'   => 17,
			'type' => 'text',
		),
		'pr'   => array(
			'id'   => 18,
			'type' => 'relation',
		),
		'ph'   => array(
			'id'   => 19,
			'type' => 'files',
		),
	);

	private const FIELD_IDS = array( 11, 12, 13, 14, 15, 16, 17, 18, 19 );

	public function test_a_table_shows_its_visible_properties_in_order_with_their_widths(): void {
		$result = $this->translate(
			array(
				'type'          => 'table',
				'configuration' => array(
					'type'       => 'table',
					'properties' => array(
						array(
							'property_id' => 'title',
							'visible'     => true,
							'width'       => 280,
						),
						array(
							'property_id' => 'hr',
							'visible'     => true,
							'width'       => 90,
						),
						array(
							'property_id' => 'st%3Fx',
							'visible'     => true,
						),
						array(
							'property_id' => 'nt',
							'visible'     => false,
							'width'       => 300,
						),
						// Not a Cortext field: left out.
						array(
							'property_id' => 'ar',
							'visible'     => true,
						),
						array(
							'property_id' => 'Tags',
							'visible'     => true,
							'width'       => 5000,
						),
					),
				),
			)
		);

		$this->assertSame( 'table', $result['view']['type'] );
		$this->assertSame( array( 'title', 'field-14', 'field-11', 'field-12' ), $result['view']['fields'] );
		$this->assertSame(
			array(
				'title'    => array( 'width' => 280 ),
				'field-14' => array( 'width' => 90 ),
				'field-12' => array( 'width' => 1200 ),
			),
			$result['view']['styles']
		);
		$this->assertArrayNotHasKey( 'fieldsByType', $result['view'] );
		$this->assertNull( $result['view']['groupBy'] );
		$this->assertNull( $result['view']['mediaField'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_view_that_doesnt_say_which_properties_it_shows_shows_them_all(): void {
		$all = array( 'title', 'field-11', 'field-12', 'field-13', 'field-14', 'field-15', 'field-16', 'field-17', 'field-18', 'field-19' );

		$this->assertSame( $all, $this->translate( array( 'type' => 'table' ) )['view']['fields'] );
		$this->assertSame(
			$all,
			$this->translate(
				array(
					'type'          => 'table',
					'configuration' => array(
						'type'       => 'table',
						'properties' => array(),
					),
				)
			)['view']['fields']
		);
	}

	public function test_created_and_last_edited_times_show_as_the_built_ins_a_view_lists(): void {
		$result = ViewTranslator::translate(
			array(
				'type'          => 'table',
				'configuration' => array(
					'type'       => 'table',
					'properties' => array(
						array( 'property_id' => 'title' ),
						array(
							'property_id' => 'ct',
							'width'       => 120,
						),
						array( 'property_id' => 'hr' ),
						array( 'property_id' => 'et' ),
					),
				),
			),
			self::schema_with_times(),
			self::FIELDS,
			self::FIELD_IDS
		);

		$this->assertSame( array( 'title', 'created_at', 'field-14', 'modified_at' ), $result['view']['fields'] );
		$this->assertSame( array( 'created_at' => array( 'width' => 120 ) ), $result['view']['styles'] );
	}

	public function test_a_view_that_lists_no_properties_shows_the_built_ins_where_notion_has_them(): void {
		$result = ViewTranslator::translate( array( 'type' => 'table' ), self::schema_with_times(), self::FIELDS, self::FIELD_IDS );

		$this->assertSame(
			array( 'title', 'field-11', 'field-12', 'field-13', 'created_at', 'field-14', 'field-15', 'field-16', 'field-17', 'field-18', 'field-19', 'modified_at' ),
			$result['view']['fields']
		);
	}

	/**
	 * Sorts by a created or edited time, by timestamp or by property.
	 *
	 * @dataProvider sorts_by_times
	 *
	 * @param array $sort     Notion sort.
	 * @param array $expected Data view sort.
	 */
	public function test_a_sort_by_a_created_or_edited_time_sorts_by_the_built_in( array $sort, array $expected ): void {
		$result = ViewTranslator::translate(
			array(
				'type'  => 'table',
				'sorts' => array( $sort ),
			),
			self::schema_with_times(),
			self::FIELDS,
			self::FIELD_IDS
		);

		$this->assertSame( $expected, $result['view']['sort'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public static function sorts_by_times(): array {
		return array(
			'last edited, by timestamp' => array(
				array(
					'timestamp' => 'last_edited_time',
					'direction' => 'descending',
				),
				array(
					'field'     => 'modified_at',
					'direction' => 'desc',
				),
			),
			'created, by property'      => array(
				array(
					'property'  => 'ct',
					'direction' => 'ascending',
				),
				array(
					'field'     => 'created_at',
					'direction' => 'asc',
				),
			),
		);
	}

	/**
	 * Each Notion layout that shows only the title until it's configured.
	 *
	 * @dataProvider title_only_layouts
	 *
	 * @param string $type   Notion view type.
	 * @param string $layout Data view layout it comes in as.
	 */
	public function test_a_list_board_or_gallery_that_doesnt_say_which_properties_it_shows_shows_the_title( string $type, string $layout ): void {
		$view = $this->translate(
			array(
				'type'          => $type,
				'configuration' => array( 'type' => $type ),
			)
		)['view'];

		if ( 'table' === $layout ) {
			$this->assertSame( array( 'title' ), $view['fields'] );
		} else {
			$this->assertSame( array( $layout => array() ), $view['fieldsByType'] );
		}
	}

	public static function title_only_layouts(): array {
		return array(
			'list'    => array( 'list', 'list' ),
			'board'   => array( 'board', 'table' ),
			'gallery' => array( 'gallery', 'grid' ),
		);
	}

	public function test_a_board_by_a_status_comes_in_as_a_board(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'       => 'board',
					'group_by'   => array(
						'type'        => 'status',
						'property_id' => 'st%3Fx',
						'group_by'    => 'option',
						'sort'        => array( 'type' => 'manual' ),
					),
					'properties' => array(
						array(
							'property_id' => 'du',
							'visible'     => true,
						),
					),
				),
			)
		);

		$this->assertSame( 'board', $result['view']['type'] );
		$this->assertSame(
			array(
				'groupField'    => 'field-11',
				'statusColumns' => 'options',
			),
			$result['view']['board']
		);
		$this->assertNull( $result['view']['groupBy'] );
		$this->assertSame( array( 'board' => array( 'field-15' ) ), $result['view']['fieldsByType'] );
		$this->assertSame( 'cover', $result['view']['mediaField'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_board_by_status_groups_gets_a_column_per_group(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'     => 'board',
					'group_by' => array(
						'property_id' => 'st%3Fx',
						'group_by'    => 'group',
					),
				),
			)
		);

		$this->assertSame( 'groups', $result['view']['board']['statusColumns'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_board_by_tags_comes_in_as_a_board(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'     => 'board',
					'group_by' => array( 'property_id' => 'tg' ),
					'cover'    => array( 'type' => 'none' ),
				),
			)
		);

		$this->assertSame( 'board', $result['view']['type'] );
		$this->assertSame( array( 'groupField' => 'field-12' ), $result['view']['board'] );
		$this->assertSame( 'cover', $result['view']['mediaField'], 'Cards with no image in Notion show the cover, with no note.' );
		$this->assertSame( array( 'board' => array() ), $result['view']['fieldsByType'], 'Cards show only the title until someone picks more.' );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_board_with_columns_in_reverse_is_noted(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'     => 'board',
					'group_by' => array(
						'property_id' => 'st%3Fx',
						'group_by'    => 'option',
						'sort'        => array( 'type' => 'descending' ),
					),
				),
			)
		);

		$this->assertSame( 'board', $result['view']['type'] );
		$this->assertSame( array( 'view_column_order' ), array_column( $result['notes'], 'reason' ) );
	}

	public function test_a_board_by_a_property_its_columns_cant_follow_is_a_grouped_table(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'     => 'board',
					'group_by' => array( 'property_id' => 'dn' ),
				),
			)
		);

		$this->assertSame( 'table', $result['view']['type'] );
		$this->assertArrayNotHasKey( 'board', $result['view'] );
		$this->assertSame( 'field-13', $result['view']['groupBy']['field'] );
		$this->assertSame( array(), $result['notes'] );
	}

	/**
	 * Each grouping that puts each value in a group of its own.
	 *
	 * @dataProvider exact_groupings
	 *
	 * @param array  $group_by Notion grouping.
	 * @param string $field    Data view field it groups by.
	 */
	public function test_a_grouping_by_each_value_comes_in( array $group_by, string $field ): void {
		$result = $this->translate(
			array(
				'type'          => 'table',
				'configuration' => array(
					'type'     => 'table',
					'group_by' => $group_by,
				),
			)
		);

		$this->assertSame( $field, $result['view']['groupBy']['field'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public static function exact_groupings(): array {
		return array(
			'a status by option' => array(
				array(
					'property_id' => 'st%3Fx',
					'group_by'    => 'option',
				),
				'field-11',
			),
			'a checkbox'         => array( array( 'property_id' => 'dn' ), 'field-13' ),
			'a date by day'      => array(
				array(
					'property_id' => 'du',
					'group_by'    => 'day',
				),
				'field-15',
			),
			'text by value'      => array(
				array(
					'property_id' => 'nt',
					'group_by'    => 'exact',
				),
				'field-16',
			),
			'numbers by value'   => array(
				array(
					'type'        => 'number',
					'property_id' => 'hr',
					'group_by'    => 'unique',
					'range_start' => 0,
					'range_end'   => 1000,
					'range_size'  => 100,
				),
				'field-14',
			),
		);
	}

	/**
	 * Each grouping that gathers several values in one group, or that
	 * Cortext can't do.
	 *
	 * @dataProvider gathering_groupings
	 *
	 * @param array  $group_by Notion grouping.
	 * @param string $detail   The way of grouping the note names, or ''
	 *                         when Cortext can't group by the property.
	 */
	public function test_a_grouping_cortext_cant_do_is_noted( array $group_by, string $detail ): void {
		$result = $this->translate(
			array(
				'name'          => 'Grouped',
				'type'          => 'table',
				'configuration' => array(
					'type'     => 'table',
					'group_by' => $group_by,
				),
			)
		);

		$this->assertNull( $result['view']['groupBy'] );
		$this->assertSame( array( 'view_group' ), array_column( $result['notes'], 'reason' ) );
		$this->assertSame( $detail, $result['notes'][0]['detail'] ?? '' );
	}

	public static function gathering_groupings(): array {
		return array(
			'a status by group'        => array(
				array(
					'property_id' => 'st%3Fx',
					'group_by'    => 'group',
				),
				'group',
			),
			'a date relative to today' => array(
				array(
					'type'        => 'date',
					'property_id' => 'du',
					'group_by'    => 'relative',
				),
				'relative',
			),
			'text by its first letter' => array(
				array(
					'property_id' => 'nt',
					'group_by'    => 'alphabet_prefix',
				),
				'alphabet_prefix',
			),
			'tags'                     => array( array( 'property_id' => 'tg' ), '' ),
			'people'                   => array( array( 'property_id' => 'ow' ), '' ),
		);
	}

	/**
	 * Groupings that gather values in buckets keep them on the view.
	 *
	 * @dataProvider bucket_groupings
	 *
	 * @param array $group_by Notion `group_by`.
	 * @param array $bucket   What the view's `groupBy` keeps of it.
	 */
	public function test_a_grouping_in_buckets_comes_in( array $group_by, array $bucket ): void {
		$result = $this->translate(
			array(
				'name'          => 'Grouped',
				'type'          => 'table',
				'configuration' => array(
					'type'     => 'table',
					'group_by' => $group_by + array(
						'sort' => array( 'type' => 'descending' ),
					),
				),
			)
		);

		$this->assertSame( 'desc', $result['view']['groupBy']['direction'] );
		$this->assertSame( $bucket, array_diff_key( $result['view']['groupBy'], array_flip( array( 'field', 'direction' ) ) ) );
		$this->assertSame( array(), $result['notes'] );
	}

	public static function bucket_groupings(): array {
		$date = array(
			'type'        => 'date',
			'property_id' => 'du',
		);
		return array(
			'a date by day'    => array( $date + array( 'group_by' => 'day' ), array( 'granularity' => 'day' ) ),
			'a date by week'   => array( $date + array( 'group_by' => 'week' ), array( 'granularity' => 'week' ) ),
			'a date by month'  => array( $date + array( 'group_by' => 'month' ), array( 'granularity' => 'month' ) ),
			'a date by year'   => array( $date + array( 'group_by' => 'year' ), array( 'granularity' => 'year' ) ),
			'numbers by range' => array(
				array(
					'type'        => 'number',
					'property_id' => 'hr',
					'group_by'    => 'range',
					'range_start' => 0,
					'range_end'   => 1000,
					'range_size'  => 10,
				),
				array(
					'range' => array(
						'start' => 0.0,
						'end'   => 1000.0,
						'size'  => 10.0,
					),
				),
			),
		);
	}

	public function test_a_subgrouping_under_a_grouping_cortext_cant_do_is_noted_too(): void {
		$result = $this->translate(
			array(
				'type'          => 'table',
				'configuration' => array(
					'type'         => 'table',
					'group_by'     => array(
						'type'        => 'date',
						'property_id' => 'du',
						'group_by'    => 'relative',
					),
					'sub_group_by' => array( 'property_id' => 'dn' ),
				),
			)
		);

		$this->assertSame( array( 'view_group', 'view_subgroup' ), array_column( $result['notes'], 'reason' ) );
	}

	public function test_a_subgrouping_on_a_board_is_noted(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'         => 'board',
					'group_by'     => array( 'property_id' => 'st%3Fx' ),
					'sub_group_by' => array( 'property_id' => 'tg' ),
				),
			)
		);

		$this->assertSame( 'board', $result['view']['type'] );
		$this->assertSame( array( 'view_subgroup' ), array_column( $result['notes'], 'reason' ) );
	}

	public function test_a_subgrouping_is_noted(): void {
		$result = $this->translate(
			array(
				'type'          => 'board',
				'configuration' => array(
					'type'         => 'board',
					'group_by'     => array( 'property_id' => 'dn' ),
					'sub_group_by' => array( 'property_id' => 'tg' ),
				),
			)
		);

		$this->assertSame( 'field-13', $result['view']['groupBy']['field'] );
		$this->assertSame( array( 'view_subgroup' ), array_column( $result['notes'], 'reason' ) );
	}

	public function test_a_board_by_a_property_cortext_cant_group_by_is_noted(): void {
		$result = $this->translate(
			array(
				'name'          => 'By project',
				'type'          => 'board',
				'configuration' => array(
					'type'     => 'board',
					'group_by' => array(
						'type'        => 'relation',
						'property_id' => 'pr',
					),
				),
			)
		);

		$this->assertNull( $result['view']['groupBy'] );
		$this->assertSame( array( 'view_group' ), array_column( $result['notes'], 'reason' ) );
		$this->assertSame( 'By project', $result['notes'][0]['property'] );
	}

	public function test_a_gallery_is_a_grid_of_covers(): void {
		$result = $this->translate(
			array(
				'type'          => 'gallery',
				'configuration' => array(
					'type'       => 'gallery',
					'cover'      => array( 'type' => 'page_cover' ),
					'properties' => array(
						array(
							'property_id' => 'title',
							'visible'     => true,
						),
						array(
							'property_id' => 'tg',
							'visible'     => true,
							'width'       => 200,
						),
					),
				),
			)
		);

		$this->assertSame( 'grid', $result['view']['type'] );
		$this->assertSame( 'cover', $result['view']['mediaField'] );
		$this->assertSame( array( 'grid' => array( 'field-12' ) ), $result['view']['fieldsByType'] );
		// The table it can switch to shows everything.
		$this->assertCount( 10, $result['view']['fields'] );
		$this->assertSame( array(), $result['view']['styles'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_gallery_of_images_from_a_files_property_shows_its_preview(): void {
		$result = $this->translate(
			array(
				'type'          => 'gallery',
				'configuration' => array(
					'type'  => 'gallery',
					'cover' => array(
						'type'        => 'property',
						'property_id' => 'ph',
					),
				),
			)
		);

		$this->assertSame( 'preview-field-19', $result['view']['mediaField'] );
		$this->assertSame( array(), $result['notes'] );
	}

	/**
	 * Each card image Cortext can't show.
	 *
	 * @dataProvider unshown_covers
	 *
	 * @param array $cover Notion card image setting.
	 */
	public function test_a_gallery_of_images_cortext_cant_show_is_noted( array $cover ): void {
		$result = $this->translate(
			array(
				'type'          => 'gallery',
				'configuration' => array(
					'type'  => 'gallery',
					'cover' => $cover,
				),
			)
		);

		$this->assertSame( 'cover', $result['view']['mediaField'] );
		$this->assertSame( array( 'view_cover' ), array_column( $result['notes'], 'reason' ) );
	}

	public static function unshown_covers(): array {
		return array(
			'the first image in the page' => array( array( 'type' => 'page_content' ) ),
			'a property not imported'     => array(
				array(
					'type'        => 'property',
					'property_id' => 'ar',
				),
			),
		);
	}

	public function test_a_list_shows_its_properties(): void {
		$result = $this->translate(
			array(
				'type'          => 'list',
				'configuration' => array(
					'type'       => 'list',
					'properties' => array(
						array(
							'property_id' => 'du',
							'visible'     => true,
						),
					),
				),
			)
		);

		$this->assertSame( 'list', $result['view']['type'] );
		$this->assertSame( array( 'list' => array( 'field-15' ) ), $result['view']['fieldsByType'] );
		$this->assertNull( $result['view']['mediaField'] );
	}

	public function test_a_layout_cortext_doesnt_have_comes_in_as_a_table(): void {
		$result = $this->translate(
			array(
				'name'          => 'Hours chart',
				'type'          => 'chart',
				'configuration' => array(
					'type'       => 'chart',
					'properties' => array(
						array(
							'property_id' => 'hr',
							'visible'     => true,
						),
					),
				),
			)
		);

		$this->assertSame( 'table', $result['view']['type'] );
		// Its settings don't make columns.
		$this->assertCount( 10, $result['view']['fields'] );
		$this->assertSame(
			array(
				array(
					'property' => 'Hours chart',
					'type'     => 'chart',
					'reason'   => 'view_layout',
					'detail'   => 'chart',
				),
			),
			$result['notes']
		);
	}

	public function test_a_timeline_comes_in_as_a_timeline_by_its_dates(): void {
		$result = ViewTranslator::translate(
			array(
				'name'          => 'Roadmap',
				'type'          => 'timeline',
				'configuration' => array(
					'type'                 => 'timeline',
					'date_property_id'     => 'du',
					'end_date_property_id' => 'et',
					'properties'           => array(
						array(
							'property_id' => 'hr',
							'visible'     => true,
						),
					),
				),
			),
			self::schema_with_times(),
			self::FIELDS,
			self::FIELD_IDS
		);

		$this->assertSame( 'timeline', $result['view']['type'] );
		$this->assertSame(
			array(
				'dateField' => 'field-15',
				'endField'  => 'modified_at',
			),
			$result['view']['timeline']
		);
		$this->assertSame( array( 'timeline' => array( 'field-14' ) ), $result['view']['fieldsByType'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_timeline_keeps_its_grouping(): void {
		$result = $this->translate(
			array(
				'type'          => 'timeline',
				'configuration' => array(
					'type'             => 'timeline',
					'date_property_id' => 'du',
					'group_by'         => array(
						'type'        => 'status',
						'property_id' => 'st%3Fx',
						'group_by'    => 'option',
					),
				),
			)
		);

		$this->assertSame( 'timeline', $result['view']['type'] );
		$this->assertSame( array( 'dateField' => 'field-15' ), $result['view']['timeline'] );
		$this->assertSame( 'field-11', $result['view']['groupBy']['field'] );
		// Nobody picked properties, so the side column shows the title.
		$this->assertSame( array( 'timeline' => array() ), $result['view']['fieldsByType'] );
	}

	public function test_a_timeline_ending_on_a_property_that_didnt_come_across_notes_it(): void {
		$result = $this->translate(
			array(
				'name'          => 'Roadmap',
				'type'          => 'timeline',
				'configuration' => array(
					'type'                 => 'timeline',
					'date_property_id'     => 'du',
					'end_date_property_id' => 'hr',
				),
			)
		);

		$this->assertSame( array( 'dateField' => 'field-15' ), $result['view']['timeline'] );
		$this->assertSame( array( 'view_timeline_end' ), array_column( $result['notes'], 'reason' ) );
	}

	public function test_a_timeline_ending_on_its_own_date_property_notes_nothing(): void {
		$result = $this->translate(
			array(
				'name'          => 'Roadmap',
				'type'          => 'timeline',
				'configuration' => array(
					'type'                 => 'timeline',
					'date_property_id'     => 'du',
					'end_date_property_id' => 'du',
				),
			)
		);

		$this->assertSame( array( 'dateField' => 'field-15' ), $result['view']['timeline'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_timeline_with_arrows_names_its_relation_as_dependencies(): void {
		$result = $this->translate(
			array(
				'type'          => 'timeline',
				'configuration' => array(
					'type'             => 'timeline',
					'date_property_id' => 'du',
					'arrows_by'        => array( 'property_id' => 'pr' ),
				),
			)
		);

		$this->assertSame( 'field-18', $result['view']['dependencies'] );
		$this->assertSame( array( 'dateField' => 'field-15' ), $result['view']['timeline'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_timeline_without_arrows_has_no_dependencies(): void {
		$result = $this->translate(
			array(
				'type'          => 'timeline',
				'configuration' => array(
					'type'             => 'timeline',
					'date_property_id' => 'du',
					'arrows_by'        => array( 'property_id' => null ),
				),
			)
		);

		$this->assertArrayNotHasKey( 'dependencies', $result['view'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_timeline_with_arrows_along_something_else_notes_it(): void {
		foreach ( array( 'hr', 'gone' ) as $property ) {
			$result = $this->translate(
				array(
					'name'          => 'Roadmap',
					'type'          => 'timeline',
					'configuration' => array(
						'type'             => 'timeline',
						'date_property_id' => 'du',
						'arrows_by'        => array( 'property_id' => $property ),
					),
				)
			);

			$this->assertArrayNotHasKey( 'dependencies', $result['view'], $property );
			$this->assertSame( array( 'view_timeline_dependencies' ), array_column( $result['notes'], 'reason' ), $property );
		}
	}

	public function test_a_timeline_by_a_date_that_didnt_come_across_comes_in_as_a_table(): void {
		$result = $this->translate(
			array(
				'name'          => 'Roadmap',
				'type'          => 'timeline',
				'configuration' => array(
					'type'             => 'timeline',
					'date_property_id' => 'nt',
				),
			)
		);

		$this->assertSame( 'table', $result['view']['type'] );
		$this->assertArrayNotHasKey( 'timeline', $result['view'] );
		$this->assertSame( array( 'view_timeline_date' ), array_column( $result['notes'], 'reason' ) );
	}

	public function test_a_calendar_comes_in_as_a_calendar_by_its_date(): void {
		$result = $this->translate(
			array(
				'name'          => 'Calendar',
				'type'          => 'calendar',
				'configuration' => array(
					'type'             => 'calendar',
					'date_property_id' => 'du',
					'view_range'       => 'week',
					'properties'       => array(
						array(
							'property_id' => 'hr',
							'visible'     => true,
						),
					),
				),
			)
		);

		$this->assertSame( 'calendar', $result['view']['type'] );
		$this->assertSame(
			array(
				'dateField' => 'field-15',
				'scale'     => 'week',
			),
			$result['view']['calendar']
		);
		$this->assertSame( array( 'calendar' => array( 'field-14' ) ), $result['view']['fieldsByType'] );
		$this->assertNull( $result['view']['mediaField'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_calendar_by_when_rows_were_created_keeps_it(): void {
		$result = ViewTranslator::translate(
			array(
				'type'          => 'calendar',
				'configuration' => array(
					'type'             => 'calendar',
					'date_property_id' => 'ct',
				),
			),
			self::schema_with_times(),
			self::FIELDS,
			self::FIELD_IDS
		);

		$this->assertSame( 'calendar', $result['view']['type'] );
		$this->assertSame( array( 'dateField' => 'created_at' ), $result['view']['calendar'] );
		// Nobody picked card properties, so cards show the title.
		$this->assertSame( array( 'calendar' => array() ), $result['view']['fieldsByType'] );
	}

	public function test_a_calendar_without_weekends_hides_them(): void {
		$result = $this->translate(
			array(
				'name'          => 'Workdays',
				'type'          => 'calendar',
				'configuration' => array(
					'type'             => 'calendar',
					'date_property_id' => 'du',
					'show_weekends'    => false,
				),
			)
		);

		$this->assertSame(
			array(
				'dateField' => 'field-15',
				'weekends'  => false,
			),
			$result['view']['calendar']
		);
		$this->assertSame( array(), $result['notes'] );
	}

	public function test_a_calendar_by_a_date_that_didnt_come_across_comes_in_as_a_table(): void {
		$result = $this->translate(
			array(
				'name'          => 'Calendar',
				'type'          => 'calendar',
				'configuration' => array(
					'type'             => 'calendar',
					'date_property_id' => 'hr',
					'show_weekends'    => false,
				),
			)
		);

		$this->assertSame( 'table', $result['view']['type'] );
		$this->assertArrayNotHasKey( 'calendar', $result['view'] );
		$this->assertCount( 10, $result['view']['fields'] );
		$this->assertSame(
			array(
				array(
					'property' => 'Calendar',
					'type'     => 'calendar',
					'reason'   => 'view_calendar_date',
				),
			),
			$result['notes']
		);
	}

	public function test_the_first_sort_cortext_can_do_is_kept_and_the_rest_noted(): void {
		$result = $this->translate(
			array(
				'type'  => 'table',
				'sorts' => array(
					array(
						'timestamp' => 'created_time',
						'direction' => 'ascending',
					),
					array(
						'property'  => 'tg',
						'direction' => 'ascending',
					),
					array(
						'property'  => 'Hours',
						'direction' => 'descending',
					),
					array(
						'property'  => 'title',
						'direction' => 'ascending',
					),
				),
			)
		);

		// Created time sorts by the built-in Created.
		$this->assertSame(
			array(
				'field'     => 'created_at',
				'direction' => 'asc',
			),
			$result['view']['sort']
		);
		$this->assertSame( 'view_sort', $result['notes'][0]['reason'] );
		$this->assertSame( 'Tags, Hours, Name', $result['notes'][0]['detail'] );
	}

	/**
	 * Each condition with an equivalent.
	 *
	 * @dataProvider translatable_conditions
	 *
	 * @param array $condition Notion condition.
	 * @param array $expected  Data view filter.
	 */
	public function test_a_condition_with_an_equivalent_comes_in( array $condition, array $expected ): void {
		$result = $this->translate(
			array(
				'type'   => 'table',
				'filter' => $condition,
			)
		);

		$this->assertSame( array( $expected ), $result['view']['filters'] );
		$this->assertSame( array(), $result['notes'] );
	}

	public static function translatable_conditions(): array {
		return array(
			'status equals'         => array(
				array(
					'property' => 'Status',
					'status'   => array( 'equals' => 'Done' ),
				),
				array(
					'field'    => 'field-11',
					'operator' => 'isAny',
					'value'    => array( 'Done' ),
				),
			),
			'status does not equal' => array(
				array(
					'property' => 'st%3Fx',
					'status'   => array( 'does_not_equal' => 'Done' ),
				),
				array(
					'field'    => 'field-11',
					'operator' => 'isNone',
					'value'    => array( 'Done' ),
				),
			),
			'multi-select contains' => array(
				array(
					'property'     => 'Tags',
					'multi_select' => array( 'contains' => 'Urgent' ),
				),
				array(
					'field'    => 'field-12',
					'operator' => 'isAny',
					'value'    => array( 'Urgent' ),
				),
			),
			'unchecked'             => array(
				array(
					'property' => 'Done',
					'checkbox' => array( 'does_not_equal' => true ),
				),
				array(
					'field'    => 'field-13',
					'operator' => 'is',
					'value'    => false,
				),
			),
			'more hours'            => array(
				array(
					'property' => 'Hours',
					'number'   => array( 'greater_than' => 2.5 ),
				),
				array(
					'field'    => 'field-14',
					'operator' => 'greaterThan',
					'value'    => 2.5,
				),
			),
			'due before'            => array(
				array(
					'property' => 'Due',
					'date'     => array( 'before' => '2026-12-31' ),
				),
				array(
					'field'    => 'field-15',
					'operator' => 'before',
					'value'    => '2026-12-31',
				),
			),
			'title starts with'     => array(
				array(
					'property'  => 'Name',
					'rich_text' => array( 'starts_with' => 'Fix' ),
				),
				array(
					'field'    => 'title',
					'operator' => 'startsWith',
					'value'    => 'Fix',
				),
			),
			'a group of one'        => array(
				array(
					'or' => array(
						array(
							'property'  => 'Notes',
							'rich_text' => array( 'does_not_contain' => 'draft' ),
						),
					),
				),
				array(
					'field'    => 'field-16',
					'operator' => 'notContains',
					'value'    => 'draft',
				),
			),
		);
	}

	public function test_an_and_of_conditions_that_all_translate_comes_in(): void {
		$result = $this->translate(
			array(
				'type'   => 'table',
				'filter' => array(
					'and' => array(
						array(
							'property' => 'Status',
							'status'   => array( 'equals' => 'Done' ),
						),
						array(
							'property' => 'Done',
							'checkbox' => array( 'equals' => true ),
						),
					),
				),
			)
		);

		$this->assertSame(
			array(
				array(
					'field'    => 'field-11',
					'operator' => 'isAny',
					'value'    => array( 'Done' ),
				),
				array(
					'field'    => 'field-13',
					'operator' => 'is',
					'value'    => true,
				),
			),
			$result['view']['filters']
		);
	}

	/**
	 * Each filter without one.
	 *
	 * @dataProvider untranslatable_filters
	 *
	 * @param array $filter Notion filter.
	 */
	public function test_a_filter_without_an_equivalent_is_left_out_whole( array $filter ): void {
		$result = $this->translate(
			array(
				'name'   => 'Mine',
				'type'   => 'table',
				'filter' => $filter,
			)
		);

		$this->assertSame( array(), $result['view']['filters'] );
		$this->assertSame( array( 'view_filter' ), array_column( $result['notes'], 'reason' ) );
	}

	public static function untranslatable_filters(): array {
		$done = array(
			'property' => 'Status',
			'status'   => array( 'equals' => 'Done' ),
		);
		return array(
			'an or of two'            => array( array( 'or' => array( $done, $done ) ) ),
			'a nested group'          => array( array( 'and' => array( $done, array( 'or' => array( $done ) ) ) ) ),
			'an and with one missing' => array(
				array(
					'and' => array(
						$done,
						array(
							'property' => 'Hours',
							'number'   => array( 'greater_than_or_equal_to' => 2 ),
						),
					),
				),
			),
			'is empty'                => array(
				array(
					'property'  => 'Notes',
					'rich_text' => array( 'is_empty' => true ),
				),
			),
			'a relative date'         => array(
				array(
					'property' => 'Due',
					'date'     => array( 'before' => 'today' ),
				),
			),
			'a date with a time'      => array(
				array(
					'property' => 'Due',
					'date'     => array( 'after' => '2026-12-05T10:00:00.000Z' ),
				),
			),
			'a week ago'              => array(
				array(
					'property' => 'Due',
					'date'     => array( 'past_week' => array() ),
				),
			),
			'people'                  => array(
				array(
					'property' => 'Owners',
					'people'   => array( 'contains' => 'user-uuid' ),
				),
			),
			'files'                   => array(
				array(
					'property' => 'Photos',
					'files'    => array( 'is_not_empty' => true ),
				),
			),
			'a property not imported' => array(
				array(
					'property' => 'Archive',
					'button'   => array( 'equals' => true ),
				),
			),
			'a timestamp'             => array(
				array(
					'timestamp'    => 'created_time',
					'created_time' => array( 'after' => '2026-01-01' ),
				),
			),
			'a status group'          => array(
				array(
					'property' => 'Status',
					'status'   => array( 'group_equals' => 'Complete' ),
				),
			),
		);
	}

	/**
	 * `SCHEMA` with a Created time after Done and a Last edited time last.
	 */
	private static function schema_with_times(): array {
		$properties = array();
		foreach ( self::SCHEMA['properties'] as $name => $prop ) {
			$properties[ $name ] = $prop;
			if ( 'Done' === $name ) {
				$properties['Created'] = array(
					'id'   => 'ct',
					'type' => 'created_time',
				);
			}
		}
		$properties['Edited'] = array(
			'id'   => 'et',
			'type' => 'last_edited_time',
		);
		return array( 'properties' => $properties );
	}

	private function translate( array $view ): array {
		return ViewTranslator::translate( $view, self::SCHEMA, self::FIELDS, self::FIELD_IDS );
	}
}
