<?php
/**
 * Named views of a collection surface: the config shape, its defaults and
 * where a collection keeps it.
 *
 * The shape follows core's entity view config: `default_view`,
 * `default_layouts` and `view_list`, whose entries are `{ slug, title, view }`.
 * An embedded data-view block keeps it in its attributes; a collection's own
 * page keeps it in post meta. Which view is on screen belongs to each person
 * looking and isn't saved, so everyone opens on the first.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Collections;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\DataView;
use WP_Error;

final class ViewConfig {

	public const META_KEY = 'cortext_view_config';

	private const DEFAULT_VIEW_SLUG = 'default';

	/**
	 * The views a collection's own page shows: the saved ones, the single
	 * `view` its data-view block was saved with before named views, or the
	 * default views.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array
	 */
	public static function for_collection( int $collection_id ): array {
		$raw_config = self::saved( $collection_id ) ?? self::owner_block_config( $collection_id );
		if ( null === $raw_config ) {
			return self::defaults();
		}

		$view_config = self::normalize( $raw_config, false );
		return is_wp_error( $view_config ) ? self::defaults() : $view_config;
	}

	/**
	 * The views a collection has saved, as stored.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array|null Null when the collection has none saved.
	 */
	public static function saved( int $collection_id ): ?array {
		$raw     = get_post_meta( $collection_id, self::META_KEY, true );
		$decoded = is_string( $raw ) ? json_decode( $raw, true ) : null;
		return is_array( $decoded ) ? $decoded : null;
	}

	/**
	 * Names the views a collection has saved right now, so a later save can
	 * tell whether they changed in the meantime.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return string
	 */
	public static function version( int $collection_id ): string {
		return md5( (string) get_post_meta( $collection_id, self::META_KEY, true ) );
	}

	/**
	 * Saves a collection's views. Expects a config from `normalize()`.
	 *
	 * @param int         $collection_id Collection document ID.
	 * @param array       $view_config   Normalized view config.
	 * @param string|null $version       The `version()` the change started from. When the saved
	 *                                   views are no longer that one, nothing is saved. Null
	 *                                   saves over whatever is there.
	 * @return true|WP_Error
	 */
	public static function save( int $collection_id, array $view_config, ?string $version = null ): bool|WP_Error {
		$encoded = wp_json_encode( $view_config );
		if ( ! is_string( $encoded ) ) {
			return self::save_error();
		}

		if ( null === $version ) {
			update_post_meta( $collection_id, self::META_KEY, wp_slash( $encoded ) );
			return true;
		}

		$stored = (string) get_post_meta( $collection_id, self::META_KEY, true );
		if ( md5( $stored ) !== $version ) {
			return self::conflict();
		}
		if ( $stored === $encoded ) {
			return true;
		}

		// Only replaces the value just read: another save can land in between.
		$saved = '' === $stored
			? add_post_meta( $collection_id, self::META_KEY, wp_slash( $encoded ), true )
			: update_post_meta( $collection_id, self::META_KEY, wp_slash( $encoded ), $stored );
		return $saved ? true : self::conflict();
	}

	/**
	 * Cleans up a view config. In strict mode, a payload that can't be used
	 * fails with a 400 error, as for a save; otherwise it falls back to the
	 * default views, as for a read.
	 *
	 * @param array $payload View config to clean up.
	 * @param bool  $strict  Whether to reject what can't be used.
	 * @return array|WP_Error
	 */
	public static function normalize( array $payload, bool $strict ): array|WP_Error {
		$default_view = self::default_view();
		if ( array_key_exists( 'default_view', $payload ) ) {
			if (
				! is_array( $payload['default_view'] ) ||
				array_is_list( $payload['default_view'] )
			) {
				return $strict
					? self::invalid( 'cortext_collection_default_view_invalid', __( 'Default view must be an object.', 'cortext' ) )
					: self::defaults();
			}
			$default_view = self::json_safe_array( $payload['default_view'] );
			if ( is_wp_error( $default_view ) ) {
				return $default_view;
			}
			$default_view = self::strip_runtime_state( $default_view );
		}

		// Layouts added after a config was saved still show up in it.
		$default_layouts = self::default_layouts();
		if ( array_key_exists( 'default_layouts', $payload ) ) {
			if (
				! is_array( $payload['default_layouts'] ) ||
				array_is_list( $payload['default_layouts'] )
			) {
				return $strict
					? self::invalid( 'cortext_collection_default_layouts_invalid', __( 'Default layouts must be an object.', 'cortext' ) )
					: self::defaults();
			}
			$stored_layouts = self::json_safe_array( $payload['default_layouts'] );
			if ( is_wp_error( $stored_layouts ) ) {
				return $stored_layouts;
			}
			$default_layouts = array_merge( $default_layouts, $stored_layouts );
		}

		$views_payload = $payload['view_list'] ?? null;
		if (
			! is_array( $views_payload ) ||
			! array_is_list( $views_payload ) ||
			0 === count( $views_payload )
		) {
			return $strict
				? self::invalid( 'cortext_collection_view_list_required', __( 'At least one view is required.', 'cortext' ) )
				: self::defaults();
		}

		$view_list = array();
		$slugs     = array();

		foreach ( $views_payload as $raw_view ) {
			if ( ! is_array( $raw_view ) ) {
				if ( $strict ) {
					return self::invalid( 'cortext_collection_view_invalid', __( 'Each view must be an object.', 'cortext' ) );
				}
				continue;
			}

			$slug = isset( $raw_view['slug'] )
				? sanitize_key( (string) $raw_view['slug'] )
				: '';
			if ( '' === $slug ) {
				if ( $strict ) {
					return self::invalid( 'cortext_collection_view_slug_required', __( 'Each view needs a slug.', 'cortext' ) );
				}
				$slug = 0 === count( $view_list )
					? self::DEFAULT_VIEW_SLUG
					: self::next_fallback_slug( $slugs );
			}

			if ( isset( $slugs[ $slug ] ) ) {
				if ( $strict ) {
					return self::invalid( 'cortext_collection_view_slug_duplicate', __( 'View slugs must be unique.', 'cortext' ) );
				}
				$slug = self::next_fallback_slug( $slugs );
			}

			$view = isset( $raw_view['view'] ) && is_array( $raw_view['view'] )
				? $raw_view['view']
				: null;
			if ( ! is_array( $view ) || array_is_list( $view ) ) {
				if ( $strict ) {
					return self::invalid( 'cortext_collection_view_config_invalid', __( 'Each view needs a configuration object.', 'cortext' ) );
				}
				$view = $default_view;
			}

			$view = self::json_safe_array( $view );
			if ( is_wp_error( $view ) ) {
				return $view;
			}
			$view = self::strip_runtime_state( self::merge_view( $default_view, $view ) );

			$title = isset( $raw_view['title'] )
				? trim( sanitize_text_field( (string) $raw_view['title'] ) )
				: '';
			if ( '' === $title ) {
				$title = self::layout_title( (string) ( $view['type'] ?? '' ) );
			}

			$slugs[ $slug ] = true;
			$view_list[]    = array(
				'slug'  => $slug,
				'title' => $title,
				'view'  => $view,
			);
		}

		if ( count( $view_list ) < 1 ) {
			return $strict
				? self::invalid( 'cortext_collection_view_list_required', __( 'At least one view is required.', 'cortext' ) )
				: self::defaults();
		}

		return array(
			'default_view'    => $default_view,
			'default_layouts' => $default_layouts,
			'view_list'       => $view_list,
		);
	}

	/**
	 * The name of a layout, which a view without a name of its own takes.
	 *
	 * @param string $type View type.
	 * @return string
	 */
	public static function layout_title( string $type ): string {
		return match ( $type ) {
			'grid'     => __( 'Grid', 'cortext' ),
			'list'     => __( 'List', 'cortext' ),
			'board'    => __( 'Board', 'cortext' ),
			'calendar' => __( 'Calendar', 'cortext' ),
			default    => __( 'Table', 'cortext' ),
		};
	}

	/**
	 * The views a surface starts with: one table view.
	 *
	 * @return array
	 */
	public static function defaults(): array {
		$default_view = self::default_view();
		return array(
			'default_view'    => $default_view,
			'default_layouts' => self::default_layouts(),
			'view_list'       => array(
				array(
					'slug'  => self::DEFAULT_VIEW_SLUG,
					'title' => __( 'Table', 'cortext' ),
					'view'  => $default_view,
				),
			),
		);
	}

	/**
	 * Views of a collection saved before named views: the single `view` its
	 * own data-view block carries, as its only named view.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array|null Null when the block has no `view` of its own.
	 */
	private static function owner_block_config( int $collection_id ): ?array {
		$view = self::owner_block_view( $collection_id );
		if ( null === $view ) {
			return null;
		}

		return array(
			'view_list' => array(
				array(
					'slug' => self::DEFAULT_VIEW_SLUG,
					'view' => $view,
				),
			),
		);
	}

	/**
	 * The single `view` a collection's own data-view block was saved with
	 * before named views.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array|null Null when the block has no `view` of its own.
	 */
	public static function owner_block_view( int $collection_id ): ?array {
		foreach ( parse_blocks( (string) get_post_field( 'post_content', $collection_id ) ) as $block ) {
			if (
				DataView::BLOCK_NAME === $block['blockName'] &&
				(int) ( $block['attrs']['collectionId'] ?? 0 ) === $collection_id &&
				is_array( $block['attrs']['view'] ?? null )
			) {
				return $block['attrs']['view'];
			}
		}

		return null;
	}

	private static function next_fallback_slug( array $used_slugs ): string {
		$index = 1;
		$slug  = 'view-' . $index;
		while ( isset( $used_slugs[ $slug ] ) || self::DEFAULT_VIEW_SLUG === $slug ) {
			++$index;
			$slug = 'view-' . $index;
		}

		return $slug;
	}

	private static function json_safe_array( array $value ): array|WP_Error {
		$encoded = wp_json_encode( $value );
		if ( ! is_string( $encoded ) ) {
			return self::save_error();
		}

		$decoded = json_decode( $encoded, true );
		if ( ! is_array( $decoded ) || array_is_list( $decoded ) ) {
			return self::invalid( 'cortext_collection_view_config_invalid', __( 'View configuration must be an object.', 'cortext' ) );
		}

		return $decoded;
	}

	private static function strip_runtime_state( array $view ): array {
		// The current page and the search are not saved: every view opens on
		// its first page with no search.
		unset( $view['page'], $view['search'] );
		return $view;
	}

	private static function merge_view( array $default_view, array $view ): array {
		$merged = array_merge( $default_view, $view );
		// The default view's `layout` belongs to its own type (a table's
		// density, for instance), so it only fills in a view of that type.
		if ( ( $merged['type'] ?? null ) !== ( $default_view['type'] ?? null ) ) {
			if ( ! isset( $view['layout'] ) ) {
				unset( $merged['layout'] );
			}
			return $merged;
		}
		if (
			isset( $default_view['layout'], $view['layout'] ) &&
			is_array( $default_view['layout'] ) &&
			! array_is_list( $default_view['layout'] ) &&
			is_array( $view['layout'] ) &&
			! array_is_list( $view['layout'] )
		) {
			$merged['layout'] = array_merge( $default_view['layout'], $view['layout'] );
		}

		return $merged;
	}

	private static function invalid( string $code, string $message ): WP_Error {
		return new WP_Error( $code, $message, array( 'status' => 400 ) );
	}

	private static function conflict(): WP_Error {
		return new WP_Error(
			'cortext_collection_views_changed',
			__( "Couldn't save the views because they changed somewhere else. Try again.", 'cortext' ),
			array( 'status' => 409 )
		);
	}

	private static function save_error(): WP_Error {
		return self::invalid( 'cortext_collection_view_config_invalid', __( "Couldn't save the views.", 'cortext' ) );
	}

	/**
	 * Partial views applied when switching layout, in the shape DataViews
	 * `defaultLayouts` and core's entity view config use.
	 *
	 * @return array
	 */
	private static function default_layouts(): array {
		return array(
			'table' => array( 'layout' => array( 'density' => 'compact' ) ),
			'grid'  => array( 'layout' => array( 'previewSize' => 230 ) ),
			'list'  => array(),
		);
	}

	private static function default_view(): array {
		return array(
			'type'          => 'table',
			'fields'        => array(),
			'sort'          => null,
			'filters'       => array(),
			'calculations'  => array(),
			'perPage'       => 25,
			'layout'        => array( 'density' => 'compact' ),
			'rowDetailMode' => 'side',
		);
	}
}
