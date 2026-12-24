<?php
/**
 * What the data-view blocks of a document show of a collection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\OptionGroups;
use Cortext\PostType\Document;
use Cortext\Rest\RowsSystemFields;
use WP_Post;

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
	 * The `source` a public data-view block sends with its rows requests: the
	 * document it sits in, signed, for a viewer who can read that document
	 * (who knows its password, when it has one). The public page sends no
	 * cookies, so the rows endpoint trusts the signature instead of checking
	 * again. It covers the status and the password, so unpublishing the
	 * document or changing its password voids it.
	 *
	 * Blocks also render outside a document's content, such as in a template,
	 * a widget area or a Query Loop, with the document being shown as their
	 * `postId`, even while its content asks for the password. Hence the checks
	 * here rather than trust in the render.
	 *
	 * The blocks of an unpublished document, as in a preview, show more than
	 * titles only to viewers who can read the collection in the editor, and its
	 * signature works for that collection alone.
	 *
	 * @param int $source_id     Document holding the block.
	 * @param int $collection_id Collection the block shows.
	 * @return string Empty when the viewer can't read the document, or, while
	 *                it's unpublished, the collection.
	 */
	public static function source_token( int $source_id, int $collection_id = 0 ): string {
		$source = $source_id > 0 ? get_post( $source_id ) : null;
		if (
			! $source
			|| post_password_required( $source )
			|| ! ( is_post_publicly_viewable( $source )
				|| ( current_user_can( 'read_post', $source->ID )
					&& current_user_can( Document::CAPABILITY )
					&& current_user_can( 'read_post', $collection_id ) ) )
		) {
			return '';
		}
		return $source->ID . '.' . self::signature( $source, $collection_id );
	}

	/**
	 * Whether a source is signed for a document, which takes its password when
	 * it has one.
	 *
	 * @param string $source        Value from source_token().
	 * @param int    $document_id   Document it should name.
	 * @param int    $collection_id Collection the block shows.
	 */
	public static function is_signed_for( string $source, int $document_id, int $collection_id ): bool {
		$post = get_post( $document_id );
		return $post instanceof WP_Post
			&& hash_equals( $post->ID . '.' . self::signature( $post, $collection_id ), $source );
	}

	/**
	 * Row keys that the data-view blocks of a signed source show for a
	 * collection.
	 *
	 * Keys are `field-<id>` plus the built-in `title`, `cover`, `created_at`,
	 * `created_by`, `modified_at` and `modified_by`, and SUB_ITEMS when a view
	 * can show sub-items under their parent. A view also needs the
	 * properties it filters, sorts and groups by, since the public page does
	 * that work in the browser.
	 *
	 * @param string $source        Value from source_token().
	 * @param int    $collection_id Collection the blocks show.
	 * @param int[]  $field_ids     The collection's field IDs.
	 * @return array<string,true> Only `title` when the signature doesn't hold
	 *                            or the document doesn't show the collection.
	 */
	public static function for_source( string $source, int $collection_id, array $field_ids ): array {
		$keys      = array( 'title' => true );
		$source_id = (int) explode( '.', $source, 2 )[0];
		$post      = $source_id > 0 ? get_post( $source_id ) : null;
		if ( ! $post || ! self::is_signed_for( $source, $post->ID, $collection_id ) ) {
			return $keys;
		}

		// Visitors can switch between every view of a block, as tabs.
		foreach ( DataView::blocks_for_collection( $post->post_content, $collection_id, true ) as $attributes ) {
			foreach ( DataView::views_for_block( $attributes, $post->ID ) as $view_entry ) {
				$keys += self::view_keys( $view_entry['view'], $field_ids );
			}
		}
		return $keys;
	}

	/**
	 * The part of a collection's field schema a public read may filter, sort
	 * and group by. Like the manual order, the built-in dates stay sortable for
	 * any view without showing their values. That keeps a view that sorts by
	 * them working when its blocks can't be found.
	 *
	 * @param array              $schema Field schema from RowsFilterQuery::field_schema_for().
	 * @param array<string,true> $keys   Keys from for_source().
	 */
	public static function shown_schema( array $schema, array $keys ): array {
		$shown = array_intersect_key( $schema, $keys + array( 'manual' => true ) );
		foreach ( array( 'created_at', 'modified_at' ) as $key ) {
			$shown[ $key ] ??= array( 'filterable' => false ) + $schema[ $key ];
		}
		return $shown;
	}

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

	private static function signature( WP_Post $source, int $collection_id ): string {
		$scope = is_post_publicly_viewable( $source ) ? '' : '|' . $collection_id;
		return hash_hmac( 'sha256', 'source|' . $source->ID . '|' . $source->post_status . '|' . $source->post_password . $scope, wp_salt( 'auth' ) );
	}

	/**
	 * Row keys one saved view shows or works with. Mirrors how
	 * `PublicDataView` reads the view.
	 *
	 * @param array $view      Saved view.
	 * @param int[] $field_ids The collection's field IDs.
	 * @return array<string,true>
	 */
	private static function view_keys( array $view, array $field_ids ): array {
		$type    = self::layout_type( $view );
		$columns = 'table' === $type ? ( $view['fields'] ?? null ) : ( $view['fieldsByType'][ $type ] ?? null );
		$columns = is_array( $columns ) ? $columns : array();
		if ( 'table' === $type && count( $columns ) === 0 ) {
			// A table with no saved columns shows every property and built-in.
			$columns = array_merge(
				array_map( static fn( int $id ): string => "field-{$id}", $field_ids ),
				array_keys( RowsSystemFields::schema() )
			);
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
		$keys[] = $view['sort']['field'] ?? null;
		$keys[] = $view['groupBy']['field'] ?? null;
		$keys   = array_merge( $keys, self::filter_keys( $view['filters'] ?? array() ) );
		if ( 'board' === $type ) {
			$keys[] = self::board_group_key( $view, $field_ids );
		}
		if ( self::can_nest( $view ) ) {
			$keys[] = self::SUB_ITEMS;
		}
		if ( $by_date ) {
			$keys[] = self::date_key( self::layout( $view, $type ), $field_ids );
		}

		return array_fill_keys( array_filter( $keys, 'is_string' ), true );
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
	 * Fields a list of filters reads, nested filter groups included.
	 *
	 * @param mixed $filters Saved filters.
	 * @return mixed[]
	 */
	private static function filter_keys( mixed $filters ): array {
		if ( ! is_array( $filters ) ) {
			return array();
		}
		$keys = array();
		foreach ( $filters as $filter ) {
			$keys[] = $filter['field'] ?? null;
			$keys   = array_merge( $keys, self::filter_keys( $filter['filters'] ?? null ) );
		}
		return $keys;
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
