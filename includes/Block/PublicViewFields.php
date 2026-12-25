<?php
/**
 * What a published view shows of a collection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\OptionGroups;
use Cortext\PostType\Document;

final class PublicViewFields {

	private const LAYOUT_TYPES = array( 'table', 'grid', 'list', 'board', 'calendar' );

	// Layouts that place rows by a date. Their cards show no image.
	private const DATE_LAYOUT_TYPES = array( 'calendar' );

	private const DATE_TYPES = array( 'date', 'datetime' );

	private const BOARD_GROUP_TYPES = array( 'select', 'multiselect' );

	// A card preview of a files property is `preview-field-<id>`, see
	// `src/components/fields/filesPreviewIds.js`.
	private const PREVIEW_PREFIX = 'preview-';

	/**
	 * Row key for how documents nest: which parent each one has, and how many
	 * sub-items.
	 */
	public const SUB_ITEMS = 'sub_items';

	/**
	 * Whether a saved view can show sub-items under their parent. Mirrors
	 * `canNestView`: a table or a list without groups or filters, which list
	 * every match on one level.
	 *
	 * @param array $view Saved view.
	 */
	public static function can_nest( array $view ): bool {
		return in_array( self::layout_type( $view ), array( 'table', 'list' ), true )
			&& empty( $view['groupBy']['field'] )
			&& empty( $view['filters'] );
	}

	private static function layout_type( array $view ): string {
		return in_array( $view['type'] ?? null, self::LAYOUT_TYPES, true ) ? $view['type'] : 'table';
	}

	/**
	 * Row keys one saved view shows, the title among them. Mirrors how
	 * `PublicDataView` reads the view.
	 *
	 * Keys are `field-<id>` plus the built-in `title`, `cover`, `created_at`,
	 * `created_by`, `modified_at` and `modified_by`, and SUB_ITEMS when the
	 * view can show sub-items under their parent. The properties a view only
	 * filters or sorts by stay out, since the server does that work. The one
	 * it groups by is on screen, as the name of each group.
	 *
	 * @param array  $view         Saved view.
	 * @param int[]  $field_ids    The collection's field IDs.
	 * @param string $children_key Key of the collection's Sub-items property, which starts hidden.
	 * @return array<string,true>
	 */
	public static function keys( array $view, array $field_ids, string $children_key = '' ): array {
		$type    = self::layout_type( $view );
		$columns = 'table' === $type ? ( $view['fields'] ?? null ) : ( $view['fieldsByType'][ $type ] ?? null );
		$columns = is_array( $columns ) ? $columns : array();
		if ( 'table' === $type && count( $columns ) === 0 ) {
			// A table with no saved columns shows the collection's own
			// properties, the ones it starts with in the editor.
			$columns = array_diff( array_map( static fn( int $id ): string => "field-{$id}", $field_ids ), array( $children_key ) );
		}

		$keys    = $columns;
		$by_date = in_array( $type, self::DATE_LAYOUT_TYPES, true );
		if ( 'table' !== $type && ! $by_date ) {
			$media  = $view['mediaField'] ?? ( in_array( $type, array( 'grid', 'board' ), true ) ? 'cover' : null );
			$keys[] = is_string( $media ) && str_starts_with( $media, self::PREVIEW_PREFIX )
				? substr( $media, strlen( self::PREVIEW_PREFIX ) )
				: $media;
			$keys[] = $view['descriptionField'] ?? null;
		}
		$keys[] = $view['groupBy']['field'] ?? null;
		if ( 'board' === $type ) {
			$keys[] = self::board_group_key( $view, $field_ids );
		}
		if ( self::can_nest( $view ) ) {
			$keys[] = self::SUB_ITEMS;
		}
		if ( $by_date ) {
			$keys[] = self::date_key( self::layout( $view, $type ), $field_ids );
		}

		return array( 'title' => true ) + array_fill_keys( array_filter( $keys, 'is_string' ), true );
	}

	/**
	 * A view's settings for its layout.
	 *
	 * @param array  $view Saved view.
	 * @param string $type Layout type.
	 */
	private static function layout( array $view, string $type ): array {
		$layout = $view['layout'] ?? $view['layoutByType'][ $type ] ?? null;
		return is_array( $layout ) ? $layout : array();
	}

	/**
	 * What a published board splits its rows by, as the rows endpoint takes
	 * it. Without a property that can, `field` is empty.
	 *
	 * @param array $view      Saved board view.
	 * @param int[] $field_ids The collection's field IDs.
	 * @return array{field:string,by:string}
	 */
	public static function board_columns( array $view, array $field_ids ): array {
		return array(
			'field' => 'board' === self::layout_type( $view ) ? (string) self::board_group_key( $view, $field_ids ) : '',
			'by'    => 'groups' === ( self::layout( $view, 'board' )['statusColumns'] ?? '' ) ? 'group' : 'option',
		);
	}

	/**
	 * The date a published calendar places its rows by, or empty for another
	 * layout.
	 *
	 * @param array $view      Saved calendar view.
	 * @param int[] $field_ids The collection's field IDs.
	 */
	public static function calendar_date( array $view, array $field_ids ): string {
		return 'calendar' === self::layout_type( $view ) ? self::date_key( self::layout( $view, 'calendar' ), $field_ids ) : '';
	}

	/**
	 * The date a layout places rows by: its saved one, otherwise the
	 * collection's first date property, otherwise when rows were created.
	 * Mirrors `resolveDateField`.
	 *
	 * @param array $layout    Settings of the layout.
	 * @param int[] $field_ids The collection's field IDs.
	 */
	private static function date_key( array $layout, array $field_ids ): string {
		if ( is_string( $layout['dateField'] ?? null ) ) {
			return $layout['dateField'];
		}
		foreach ( $field_ids as $field_id ) {
			if ( in_array( (string) get_post_meta( $field_id, 'type', true ), self::DATE_TYPES, true ) ) {
				return "field-{$field_id}";
			}
		}
		return 'created_at';
	}

	/**
	 * The property a board groups by: its saved one while it can group cards,
	 * otherwise the first Status, then the first select, then the first
	 * multiselect. Mirrors `resolveBoardGroupField`.
	 *
	 * @param array $view      Saved board view.
	 * @param int[] $field_ids The collection's field IDs.
	 */
	private static function board_group_key( array $view, array $field_ids ): ?string {
		$layout = self::layout( $view, 'board' );
		$saved  = $layout['groupField'] ?? null;
		$status = null;
		$select = null;
		$first  = null;
		foreach ( $field_ids as $field_id ) {
			$type = (string) get_post_meta( $field_id, 'type', true );
			if ( ! in_array( $type, self::BOARD_GROUP_TYPES, true ) ) {
				continue;
			}
			$key = "field-{$field_id}";
			if ( $key === $saved ) {
				return $key;
			}
			$first ??= $key;
			if ( 'select' === $type ) {
				$select ??= $key;
				if ( OptionGroups::is_status( $field_id ) ) {
					$status ??= $key;
				}
			}
		}
		return $status ?? $select ?? $first;
	}
}
