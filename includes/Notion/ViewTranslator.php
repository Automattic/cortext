<?php
/**
 * Turns a Notion database view into the settings of a Cortext data view.
 *
 * Only what a Cortext view can already show comes across: a table, list,
 * grid, board, calendar or timeline, the properties it shows with their
 * order and widths, one grouping, one sort and the filters the filter bar
 * can show and edit. A board grouped by a property Cortext's board can't
 * sort cards by comes in as a table grouped by it, a calendar or timeline by
 * a date that didn't come across as a table, and layouts Cortext doesn't
 * have as a table. A
 * filter comes across whole or not at all, since a filter that only partly
 * matches Notion's would hide rows Notion shows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\UniqueIdField;

final class ViewTranslator {

	/**
	 * Cortext layout for each Notion view type that has one. See
	 * tech-debt.md#td-dataviews-board-calendar-layouts.
	 */
	private const LAYOUTS = array(
		'table'    => 'table',
		'board'    => 'board',
		'list'     => 'list',
		'gallery'  => 'grid',
		'calendar' => 'calendar',
		'timeline' => 'timeline',
	);

	/**
	 * Notion view types that show only the title when their settings don't
	 * list any properties; a table shows them all.
	 */
	private const TITLE_ONLY_TYPES = array( 'board', 'list', 'gallery' );

	/**
	 * Cortext field types a board can sort cards into columns by, as
	 * `GROUP_FIELD_TYPES` in `src/components/board/boardColumns.js`.
	 */
	private const BOARD_FIELD_TYPES = array( 'select', 'multiselect' );

	/**
	 * Cortext field types a calendar or a timeline can place rows by, as
	 * `isDateField` in `src/components/dateLayouts/dateRows.js`.
	 */
	private const CALENDAR_FIELD_TYPES = array( 'date', 'datetime' );

	/**
	 * Notion groupings a data view can do, by Notion property type. An empty
	 * list takes any. Dates by day, week, month or year and numbers by range
	 * gather values in buckets (`granularity` and `range` on the view's
	 * `groupBy`); Notion's other ways, like dates relative to today or text
	 * by its first letter, don't come in. See
	 * tech-debt.md#td-dataviews-group-by-buckets.
	 */
	private const GROUPINGS = array(
		'select'       => array(),
		'checkbox'     => array(),
		'status'       => array( 'option' ),
		'rich_text'    => array( 'exact' ),
		'url'          => array( 'exact' ),
		'email'        => array( 'exact' ),
		'phone_number' => array( 'exact' ),
		'number'       => array( 'unique', 'range' ),
		'date'         => array( 'day', 'week', 'month', 'year' ),
	);

	/**
	 * Notion property types whose values come in as they are in Notion, so
	 * a filter on them means the same in Cortext. People, for one, are
	 * filtered by Notion user ids, which mean nothing on this site.
	 */
	private const FILTERABLE_NOTION_TYPES = array( 'title', 'rich_text', 'url', 'email', 'phone_number', 'number', 'unique_id', 'date', 'select', 'status', 'multi_select', 'checkbox' );

	/**
	 * Widest column a data view keeps, as `MAX_COLUMN_WIDTH` in
	 * `src/components/dataViewColumns.js`.
	 */
	private const MAX_COLUMN_WIDTH = 1200;

	/**
	 * Data view field of the row title.
	 */
	private const TITLE_FIELD = 'title';

	/**
	 * Notion property types Cortext's built-in properties stand for, with
	 * the data view field each shows as.
	 */
	public const BUILT_IN_COLUMNS = array(
		'created_time'     => 'created_at',
		'last_edited_time' => 'modified_at',
	);

	/**
	 * Prefix of the data view field that shows a files property's first
	 * image on cards, as in `src/components/fields/filesPreviewIds.js`.
	 */
	private const PREVIEW_PREFIX = 'preview-';

	/**
	 * Data view field of the row cover.
	 */
	private const COVER_FIELD = 'cover';

	/**
	 * Data view operators for each Notion condition, by the field's Cortext
	 * type. Only operators the filter bar offers for that type, so whatever
	 * comes in can be seen and changed there.
	 */
	private const OPERATORS = array(
		'text'        => array(
			'equals'           => 'is',
			'does_not_equal'   => 'isNot',
			'contains'         => 'contains',
			'does_not_contain' => 'notContains',
			'starts_with'      => 'startsWith',
		),
		'number'      => array(
			'equals'       => 'is',
			'greater_than' => 'greaterThan',
			'less_than'    => 'lessThan',
		),
		'date'        => array(
			'equals' => 'on',
			'before' => 'before',
			'after'  => 'after',
		),
		'select'      => array(
			'equals'         => 'isAny',
			'does_not_equal' => 'isNone',
		),
		'multiselect' => array(
			'contains'         => 'isAny',
			'does_not_contain' => 'isNone',
		),
	);

	/**
	 * The Cortext settings for a Notion view.
	 *
	 * @param array $view      Full `/views/{id}` payload.
	 * @param array $schema    The data source the view shows.
	 * @param array $fields    Cortext fields by decoded Notion property id,
	 *                         each `{ id, type }`.
	 * @param int[] $field_ids Every field of the collection, in order, for
	 *                         views that don't say which to show.
	 * @return array{view:array,notes:array[]} The settings, with `groupBy`
	 *                                         and `mediaField` null when the
	 *                                         view has none, `board` set for
	 *                                         a board, `calendar` for a
	 *                                         calendar and `timeline` for a
	 *                                         timeline, `dependencies` for
	 *                                         the relation a timeline draws
	 *                                         arrows along, and what didn't
	 *                                         come across, as import notes.
	 */
	public static function translate( array $view, array $schema, array $fields, array $field_ids ): array {
		$name   = (string) ( $view['name'] ?? '' );
		$type   = (string) ( $view['type'] ?? '' );
		$config = is_array( $view['configuration'] ?? null ) ? $view['configuration'] : array();
		$layout = self::LAYOUTS[ $type ] ?? 'table';
		$notes  = array();
		$board  = 'board' === $layout ? self::board( $config, $schema, $fields ) : null;
		if ( 'board' === $layout && null === $board ) {
			$layout = 'table';
		}
		$calendar = 'calendar' === $layout ? self::calendar( $config, $schema, $fields ) : null;
		$timeline = 'timeline' === $layout ? self::timeline( $config, $schema, $fields ) : null;

		$note = static function ( string $reason, string $detail = '' ) use ( &$notes, $name, $type ): void {
			$notes[] = array(
				'property' => $name,
				'type'     => $type,
				'reason'   => $reason,
			) + ( '' === $detail ? array() : array( 'detail' => $detail ) );
		};

		if ( ! isset( self::LAYOUTS[ $type ] ) ) {
			$note( 'view_layout', $type );
			// Its settings belong to a layout Cortext doesn't have.
			$config = array();
		} elseif ( 'calendar' === $layout && null === $calendar ) {
			$note( 'view_calendar_date' );
			$layout = 'table';
			$config = array();
		} elseif ( 'timeline' === $layout && null === $timeline ) {
			$note( 'view_timeline_date' );
			$layout = 'table';
			$config = array();
		}
		$end_id = (string) ( $config['end_date_property_id'] ?? '' );
		if ( null !== $timeline && '' !== $end_id && ( $config['date_property_id'] ?? '' ) !== $end_id && ! isset( $timeline['endField'] ) ) {
			$note( 'view_timeline_end' );
		}
		// A timeline draws arrows along a relation, which in Cortext is the
		// collection's dependencies.
		$arrows_by    = null !== $timeline && is_array( $config['arrows_by'] ?? null ) ? (string) ( $config['arrows_by']['property_id'] ?? '' ) : '';
		$dependencies = '' === $arrows_by ? null : self::field( $arrows_by, $schema, $fields );
		if ( '' !== $arrows_by && 'relation' !== ( $dependencies['type'] ?? '' ) ) {
			$note( 'view_timeline_dependencies' );
			$dependencies = null;
		}

		$resolve = static fn( $reference ): ?array => self::field( (string) $reference, $schema, $fields );

		$all     = self::columns( $schema, $fields, $field_ids );
		$visible = null;
		$styles  = array();
		// A view nobody configured lists no properties: a table, like a
		// database's first view, shows them all, and a list, board, gallery,
		// calendar or timeline only the title.
		if ( null !== $calendar || null !== $timeline || in_array( $type, self::TITLE_ONLY_TYPES, true ) ) {
			$visible = array();
		}
		if ( is_array( $config['properties'] ?? null ) && array() !== $config['properties'] ) {
			$visible = array();
			foreach ( $config['properties'] as $entry ) {
				$field = is_array( $entry ) ? $resolve( $entry['property_id'] ?? '' ) : null;
				if ( null === $field || false === ( $entry['visible'] ?? true ) ) {
					continue;
				}
				$visible[] = $field['id'];
				$width     = (int) ( $entry['width'] ?? 0 );
				if ( 'table' === $layout && $width > 0 ) {
					$styles[ $field['id'] ] = array( 'width' => min( $width, self::MAX_COLUMN_WIDTH ) );
				}
			}
			$visible = array_values( array_unique( array_diff( $visible, array( self::TITLE_FIELD ) ) ) );
		}

		$result = array(
			'type'       => $layout,
			'fields'     => array_merge( array( self::TITLE_FIELD ), 'table' === $layout ? ( $visible ?? $all ) : $all ),
			'sort'       => null,
			'filters'    => array(),
			'groupBy'    => null,
			'mediaField' => in_array( $layout, array( 'grid', 'board' ), true ) ? self::COVER_FIELD : null,
			'styles'     => $styles,
		);
		if ( null !== $board ) {
			$result['board'] = $board;
		}
		if ( null !== $calendar ) {
			$result['calendar'] = $calendar;
		}
		if ( null !== $timeline ) {
			$result['timeline'] = $timeline;
		}
		if ( null !== $dependencies ) {
			$result['dependencies'] = $dependencies['id'];
		}
		if ( 'table' !== $layout ) {
			$result['fieldsByType'] = array( $layout => $visible ?? $all );
		}

		// A board's grouping is its columns.
		$group_by = null === $board && is_array( $config['group_by'] ?? null ) ? $config['group_by'] : null;
		if ( null !== $group_by ) {
			$field = $resolve( $group_by['property_id'] ?? '' );
			$ways  = null === $field ? null : ( self::GROUPINGS[ $field['notion_type'] ] ?? null );
			if ( null !== $ways && ( array() === $ways || in_array( $group_by['group_by'] ?? '', $ways, true ) ) ) {
				$result['groupBy'] = array(
					'field'     => $field['id'],
					'direction' => 'descending' === ( $group_by['sort']['type'] ?? '' ) ? 'desc' : 'asc',
				) + self::group_bucket( $group_by );
			} else {
				// Which way of grouping didn't come in, when Cortext can group
				// by the property but not that way.
				$note( 'view_group', null !== $ways ? (string) ( $group_by['group_by'] ?? '' ) : '' );
			}
		}
		if ( null !== $board && 'descending' === ( $config['group_by']['sort']['type'] ?? '' ) ) {
			// Cortext's columns follow the order of the property's options.
			$note( 'view_column_order' );
		}
		if ( is_array( $config['sub_group_by'] ?? null ) ) {
			$note( 'view_subgroup' );
		}

		$cover = (string) ( $config['cover']['type'] ?? 'page_cover' );
		// Notion's board cards often show no image; a Cortext board's cards
		// show the cover, with nothing lost where there's none.
		$board_without_image = 'board' === $layout && 'none' === $cover;
		if ( in_array( $layout, array( 'grid', 'board' ), true ) && 'page_cover' !== $cover && ! $board_without_image ) {
			$field = 'property' === $cover ? $resolve( $config['cover']['property_id'] ?? '' ) : null;
			if ( null !== $field && 'files' === $field['type'] ) {
				// The card shows the first image of the files property.
				$result['mediaField'] = self::PREVIEW_PREFIX . $field['id'];
			} else {
				$note( 'view_cover' );
			}
		}

		$skipped_sorts = array();
		foreach ( (array) ( $view['sorts'] ?? array() ) as $sort ) {
			$field = null;
			if ( is_array( $sort ) && isset( $sort['property'] ) ) {
				$field = $resolve( $sort['property'] );
			} elseif ( is_array( $sort ) && isset( self::BUILT_IN_COLUMNS[ $sort['timestamp'] ?? '' ] ) ) {
				$field = self::built_in_field( (string) $sort['timestamp'] );
			}
			if ( null === $result['sort'] && null !== $field && ( self::TITLE_FIELD === $field['id'] || FieldTypeRegistry::is_sortable( $field['type'] ) ) ) {
				$result['sort'] = array(
					'field'     => $field['id'],
					'direction' => 'descending' === ( $sort['direction'] ?? '' ) ? 'desc' : 'asc',
				);
				continue;
			}
			$skipped_sorts[] = self::sort_label( (array) $sort, $schema );
		}
		if ( array() !== $skipped_sorts ) {
			$note( 'view_sort', implode( ', ', $skipped_sorts ) );
		}

		if ( is_array( $view['filter'] ?? null ) && array() !== $view['filter'] ) {
			$filters = self::filters( $view['filter'], $resolve );
			if ( null === $filters ) {
				$note( 'view_filter' );
			} else {
				$result['filters'] = $filters;
			}
		}

		return array(
			'view'  => $result,
			'notes' => $notes,
		);
	}

	/**
	 * The bucket a Notion grouping gathers values in, as the view's
	 * `groupBy` keeps it: `granularity` for dates by day, week, month or year,
	 * `range` for numbers by range. Nothing for a value per group.
	 *
	 * @param array $group_by Notion `group_by` configuration.
	 */
	private static function group_bucket( array $group_by ): array {
		$way = (string) ( $group_by['group_by'] ?? '' );
		if ( in_array( $way, array( 'day', 'week', 'month', 'year' ), true ) ) {
			return array( 'granularity' => $way );
		}
		if ( 'range' === $way ) {
			return array(
				'range' => array(
					'start' => (float) ( $group_by['range_start'] ?? 0 ),
					'end'   => (float) ( $group_by['range_end'] ?? 1000 ),
					'size'  => (float) ( $group_by['range_size'] ?? 100 ),
				),
			);
		}
		return array();
	}

	/**
	 * The board settings for a Notion board, or null when it groups by a
	 * property Cortext's board can't sort cards by. A Status grouped by its
	 * workflow groups gets one column per group.
	 *
	 * @param array $config Notion view configuration.
	 * @param array $schema The data source the view shows.
	 * @param array $fields Cortext fields by decoded Notion property id.
	 * @return array{groupField:string,statusColumns?:string}|null
	 */
	private static function board( array $config, array $schema, array $fields ): ?array {
		$group_by = is_array( $config['group_by'] ?? null ) ? $config['group_by'] : array();
		$field    = self::field( (string) ( $group_by['property_id'] ?? '' ), $schema, $fields );
		if ( null === $field || ! in_array( $field['type'], self::BOARD_FIELD_TYPES, true ) ) {
			return null;
		}
		$board = array( 'groupField' => $field['id'] );
		if ( 'status' === $field['notion_type'] ) {
			$board['statusColumns'] = 'group' === ( $group_by['group_by'] ?? '' ) ? 'groups' : 'options';
		}
		return $board;
	}

	/**
	 * The calendar settings for a Notion calendar, or null when the date it
	 * places rows by didn't come across. One that opens on a week, or hides
	 * weekends, keeps it.
	 *
	 * @param array $config Notion view configuration.
	 * @param array $schema The data source the view shows.
	 * @param array $fields Cortext fields by decoded Notion property id.
	 * @return array{dateField:string,scale?:string,weekends?:bool}|null
	 */
	private static function calendar( array $config, array $schema, array $fields ): ?array {
		$field = self::field( (string) ( $config['date_property_id'] ?? '' ), $schema, $fields );
		if ( null === $field || ! in_array( $field['type'], self::CALENDAR_FIELD_TYPES, true ) ) {
			return null;
		}
		$calendar = array( 'dateField' => $field['id'] );
		if ( 'week' === ( $config['view_range'] ?? '' ) ) {
			$calendar['scale'] = 'week';
		}
		if ( false === ( $config['show_weekends'] ?? true ) ) {
			$calendar['weekends'] = false;
		}
		return $calendar;
	}

	/**
	 * The timeline settings for a Notion timeline, or null when the date its
	 * bars start on didn't come across. Bars end on a second date property
	 * when Notion's do and it came across.
	 *
	 * @param array $config Notion view configuration.
	 * @param array $schema The data source the view shows.
	 * @param array $fields Cortext fields by decoded Notion property id.
	 * @return array{dateField:string,endField?:string}|null
	 */
	private static function timeline( array $config, array $schema, array $fields ): ?array {
		$start = self::field( (string) ( $config['date_property_id'] ?? '' ), $schema, $fields );
		if ( null === $start || ! in_array( $start['type'], self::CALENDAR_FIELD_TYPES, true ) ) {
			return null;
		}
		$timeline = array( 'dateField' => $start['id'] );
		$end      = self::field( (string) ( $config['end_date_property_id'] ?? '' ), $schema, $fields );
		if ( null !== $end && $end['id'] !== $start['id'] && in_array( $end['type'], self::CALENDAR_FIELD_TYPES, true ) ) {
			$timeline['endField'] = $end['id'];
		}
		return $timeline;
	}

	/**
	 * The data view filters for a Notion filter, or null when any part of
	 * it has no equivalent. A lone condition, a group holding one, or an
	 * `and` of conditions translate; an `or` of several or a nested group
	 * don't.
	 *
	 * @param array    $filter  Notion filter.
	 * @param callable $resolve Finds the field a property reference names.
	 * @return array[]|null
	 */
	private static function filters( array $filter, callable $resolve ): ?array {
		$conditions = array( $filter );
		foreach ( array( 'and', 'or' ) as $relation ) {
			if ( isset( $filter[ $relation ] ) ) {
				$conditions = (array) $filter[ $relation ];
				if ( 'or' === $relation && count( $conditions ) > 1 ) {
					return null;
				}
			}
		}

		$out = array();
		foreach ( $conditions as $condition ) {
			$leaf = is_array( $condition ) ? self::condition( $condition, $resolve ) : null;
			if ( null === $leaf ) {
				return null;
			}
			$out[] = $leaf;
		}
		return $out;
	}

	/**
	 * The data view filter for one Notion condition, or null.
	 *
	 * @param array    $condition Notion condition, `{ property, <type>: { <operator>: value } }`.
	 * @param callable $resolve   Finds the field a property reference names.
	 */
	private static function condition( array $condition, callable $resolve ): ?array {
		$field = isset( $condition['property'] ) ? $resolve( $condition['property'] ) : null;
		if ( null === $field || ! in_array( $field['notion_type'], self::FILTERABLE_NOTION_TYPES, true ) ) {
			return null;
		}
		// A title condition may come as `title` or `rich_text`.
		$key    = 'title' === $field['notion_type'] && isset( $condition['rich_text'] ) ? 'rich_text' : $field['notion_type'];
		$clause = $condition[ $key ] ?? null;
		if ( ! is_array( $clause ) || 1 !== count( $clause ) ) {
			return null;
		}
		$notion_operator = (string) array_key_first( $clause );
		$value           = $clause[ $notion_operator ];

		if ( 'checkbox' === $field['type'] ) {
			if ( ! is_bool( $value ) || ! in_array( $notion_operator, array( 'equals', 'does_not_equal' ), true ) ) {
				return null;
			}
			return array(
				'field'    => $field['id'],
				'operator' => 'is',
				'value'    => 'equals' === $notion_operator ? $value : ! $value,
			);
		}

		$family   = self::operator_family( $field['type'] );
		$operator = null === $family ? null : ( self::OPERATORS[ $family ][ $notion_operator ] ?? null );
		if ( null === $operator ) {
			return null;
		}

		switch ( $family ) {
			case 'select':
			case 'multiselect':
				if ( ! is_string( $value ) || '' === $value ) {
					return null;
				}
				$value = array( $value );
				break;
			case 'number':
				if ( ! is_int( $value ) && ! is_float( $value ) ) {
					return null;
				}
				break;
			case 'date':
				// Relative dates like `today` would freeze on the day of the
				// import, and a time would be lost on a date field.
				if ( ! is_string( $value ) || ! preg_match( '/^\d{4}-\d{2}-\d{2}$/', $value ) ) {
					return null;
				}
				break;
			default:
				if ( ! is_string( $value ) || '' === $value ) {
					return null;
				}
		}

		return array(
			'field'    => $field['id'],
			'operator' => $operator,
			'value'    => $value,
		);
	}

	/**
	 * Which of `OPERATORS` a Cortext field type takes, or null when its
	 * filters don't come across.
	 *
	 * @param string $type Cortext field type, or `title`.
	 */
	private static function operator_family( string $type ): ?string {
		switch ( $type ) {
			case 'title':
			case 'text':
			case 'email':
			case 'url':
			case 'phone':
				return 'text';
			case 'number':
			case UniqueIdField::TYPE:
				return 'number';
			case 'date':
				return 'date';
			case 'select':
				return 'select';
			case 'multiselect':
				return 'multiselect';
			default:
				return null;
		}
	}

	/**
	 * The data view field a Notion view's property reference names, as
	 * `{ id, type, notion_type }`, or null when it didn't come in. Notion
	 * refers to properties by id or by name; an id wins.
	 *
	 * @param string $reference Property id, encoded or not, or name.
	 * @param array  $schema    The data source.
	 * @param array  $fields    Cortext fields by decoded property id.
	 */
	private static function field( string $reference, array $schema, array $fields ): ?array {
		$properties = (array) ( $schema['properties'] ?? array() );
		$decoded    = rawurldecode( $reference );
		$prop       = null;
		foreach ( $properties as $candidate ) {
			if ( is_array( $candidate ) && rawurldecode( (string) ( $candidate['id'] ?? '' ) ) === $decoded ) {
				$prop = $candidate;
				break;
			}
		}
		$prop ??= is_array( $properties[ $reference ] ?? null ) ? $properties[ $reference ] : null;
		if ( null === $prop ) {
			return null;
		}

		if ( 'title' === ( $prop['type'] ?? '' ) ) {
			return array(
				'id'          => self::TITLE_FIELD,
				'type'        => 'title',
				'notion_type' => 'title',
			);
		}
		if ( isset( self::BUILT_IN_COLUMNS[ $prop['type'] ?? '' ] ) ) {
			return self::built_in_field( (string) $prop['type'] );
		}
		$field = $fields[ rawurldecode( (string) ( $prop['id'] ?? '' ) ) ] ?? null;
		return null === $field ? null : array(
			'id'          => 'field-' . $field['id'],
			'type'        => (string) $field['type'],
			'notion_type' => (string) ( $prop['type'] ?? '' ),
		);
	}

	/**
	 * The built-in data view field a Notion created or edited time shows as.
	 *
	 * @param string $notion_type `created_time` or `last_edited_time`.
	 * @return array{id:string,type:string,notion_type:string}
	 */
	private static function built_in_field( string $notion_type ): array {
		return array(
			'id'          => self::BUILT_IN_COLUMNS[ $notion_type ],
			'type'        => 'datetime',
			'notion_type' => $notion_type,
		);
	}

	/**
	 * The columns of a view that doesn't list its properties: every
	 * property of the collection, in its order, with Created and Last
	 * edited before the first property that comes after theirs in Notion.
	 *
	 * @param array $schema    The data source.
	 * @param array $fields    Cortext fields by decoded property id.
	 * @param int[] $field_ids Every field of the collection, in order.
	 * @return string[]
	 */
	private static function columns( array $schema, array $fields, array $field_ids ): array {
		$columns  = array_map( static fn( int $id ): string => 'field-' . $id, $field_ids );
		$position = array();
		foreach ( array_values( (array) ( $schema['properties'] ?? array() ) ) as $index => $prop ) {
			$field = is_array( $prop ) ? self::field( (string) ( $prop['id'] ?? '' ), $schema, $fields ) : null;
			if ( null !== $field ) {
				$position[ $field['id'] ] ??= $index;
			}
		}
		foreach ( self::BUILT_IN_COLUMNS as $built_in ) {
			if ( ! isset( $position[ $built_in ] ) ) {
				continue;
			}
			$at = count( $columns );
			foreach ( $columns as $index => $column ) {
				if ( ( $position[ $column ] ?? PHP_INT_MAX ) > $position[ $built_in ] ) {
					$at = $index;
					break;
				}
			}
			array_splice( $columns, $at, 0, array( $built_in ) );
		}
		return $columns;
	}

	/**
	 * What a Notion sort sorts by, for the import's notes.
	 *
	 * @param array $sort   Notion sort.
	 * @param array $schema The data source.
	 */
	private static function sort_label( array $sort, array $schema ): string {
		if ( isset( $sort['timestamp'] ) ) {
			return 'last_edited_time' === $sort['timestamp']
				? __( 'Last edited time', 'cortext' )
				: __( 'Created time', 'cortext' );
		}
		$reference = (string) ( $sort['property'] ?? '' );
		foreach ( (array) ( $schema['properties'] ?? array() ) as $name => $prop ) {
			if ( is_array( $prop ) && rawurldecode( (string) ( $prop['id'] ?? '' ) ) === rawurldecode( $reference ) ) {
				return (string) $name;
			}
		}
		return $reference;
	}
}
