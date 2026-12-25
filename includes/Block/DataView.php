<?php
/**
 * Server-side registration and rendering for the cortext/data-view block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Frontend\Assets;
use Cortext\PostType\Document;
use Cortext\Collections\ViewConfig;
use Cortext\FieldValues\RelativeDate;
use Cortext\Rest\PublishedViewFilters;
use Cortext\Rest\RowsFilterQuery;
use Cortext\Rest\RowsGroups;
use Cortext\SubItems;
use WP_Block;
use WP_Block_Type_Registry;
use WP_REST_Request;

final class DataView {

	public const BLOCK_NAME = 'cortext/data-view';

	private const ROWS_ROUTE   = '/cortext/v1/rows';
	private const MAX_PER_PAGE = 100;

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		register_block_type(
			self::block_path(),
			array(
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * The view a data-view block shows when it doesn't store one.
	 */
	public static function default_view(): array {
		$metadata = wp_json_file_decode( self::block_path() . '/block.json', array( 'associative' => true ) );
		return (array) ( $metadata['attributes']['view']['default'] ?? array() );
	}

	/**
	 * Attributes of every data-view block in the content that shows the
	 * collection, nested blocks included.
	 *
	 * FIXME: parse_blocks does not follow dynamic block references: synced
	 * patterns (core/block), reusable blocks, and any future template-part-
	 * style indirection won't be walked. A collection shown only through one
	 * of those is missed, and visitors of its public view see titles only.
	 *
	 * @param string $content       Serialized block content.
	 * @param int    $collection_id Collection to match.
	 * @param bool   $shown_only    Whether to skip blocks hidden in the editor,
	 *                              which the public page leaves out.
	 * @return array[] Block attributes, with the defaults rendering adds.
	 */
	public static function blocks_for_collection( string $content, int $collection_id, bool $shown_only = false ): array {
		$matches    = array();
		$block_type = WP_Block_Type_Registry::get_instance()->get_registered( self::BLOCK_NAME );
		$walk       = static function ( array $blocks ) use ( &$walk, &$matches, $collection_id, $shown_only, $block_type ): void {
			foreach ( $blocks as $block ) {
				if ( $shown_only && false === ( $block['attrs']['metadata']['blockVisibility'] ?? null ) ) {
					continue;
				}
				if (
					self::BLOCK_NAME === ( $block['blockName'] ?? null )
					&& (int) ( $block['attrs']['collectionId'] ?? 0 ) === $collection_id
				) {
					$matches[] = null === $block_type ? $block['attrs'] : $block_type->prepare_attributes_for_render( $block['attrs'] );
				}
				if ( ! empty( $block['innerBlocks'] ) ) {
					$walk( $block['innerBlocks'] );
				}
			}
		};
		$walk( parse_blocks( $content ) );
		return $matches;
	}

	/**
	 * IDs of the collections the data-view blocks in some content show, at
	 * any depth, each once.
	 *
	 * Blocks reached only through another post, such as a synced pattern,
	 * aren't followed.
	 *
	 * @param string $content Serialized block content.
	 * @return int[]
	 */
	public static function collection_ids_in( string $content ): array {
		if ( ! str_contains( $content, '<!-- wp:' . self::BLOCK_NAME ) ) {
			return array();
		}

		$ids  = array();
		$walk = static function ( array $blocks ) use ( &$walk, &$ids ): void {
			foreach ( $blocks as $block ) {
				$collection_id = (int) ( $block['attrs']['collectionId'] ?? 0 );
				if ( self::BLOCK_NAME === ( $block['blockName'] ?? null ) && $collection_id > 0 ) {
					$ids[ $collection_id ] = $collection_id;
				}
				if ( ! empty( $block['innerBlocks'] ) ) {
					$walk( $block['innerBlocks'] );
				}
			}
		};
		$walk( parse_blocks( $content ) );

		return array_values( $ids );
	}

	/**
	 * Directory of the block's `block.json`: the build, or the source when
	 * there's no build.
	 */
	private static function block_path(): string {
		$block_path = CORTEXT_PATH . 'build/blocks/data-view';
		return is_readable( $block_path . '/block.json' ) ? $block_path : CORTEXT_PATH . 'src/blocks/data-view';
	}

	/**
	 * Renders the data-view block on the public frontend.
	 *
	 * Outputs a container div with the block attributes as inline JSON.
	 * The frontend JS hydrates an interactive DataViews instance into it.
	 *
	 * @param array         $attributes Block attributes.
	 * @param string        $content    Inner block content (unused).
	 * @param WP_Block|null $block      Block instance, for the post context.
	 * @return string HTML output.
	 */
	// phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundBeforeLastUsed
	public function render( array $attributes, string $content, ?WP_Block $block = null ): string {
		$collection_id = $attributes['collectionId'] ?? 0;
		if ( ! $collection_id ) {
			return '';
		}

		$collection = get_post( $collection_id );
		if ( ! $collection || ! Document::is_collection_post( $collection ) ) {
			return '';
		}

		if ( 'publish' !== $collection->post_status ) {
			return '';
		}

		Assets::enqueue_frontend_runtime();

		// Visitors can switch between every view of the block, as tabs. Only
		// the first, which opens, brings its first page of rows along.
		$row_query = new RowsFilterQuery();
		$schema    = $row_query->field_schema_for( (int) $collection_id );
		$has_tree  = SubItems::parent_field_id( (int) $collection_id ) > 0;
		$source_id = (int) ( $block->context['postId'] ?? 0 );
		$entries   = self::views_for_block( $attributes, $source_id );
		$signed    = PublishedView::for_views( (int) $collection_id, $source_id, array_column( $entries, 'view' ) );
		$views     = array();
		foreach ( $entries as $index => $entry ) {
			$rows = self::rows_init( (int) $collection_id, $signed[ $index ], $entry['view'], $row_query, $schema, $has_tree, 0 === $index );
			// The server applies the filters, and what they look for may not
			// be on the page.
			unset( $entry['view']['filters'] );
			if ( null === RowsGroups::from_view( $entry['view']['groupBy'] ?? null, $schema ) ) {
				// Its property can't group documents anymore.
				unset( $entry['view']['groupBy'] );
			}
			$views[] = $entry + array( 'rows' => $rows );
		}

		// Escape <, >, and & so a saved view or a row containing
		// `</script>` can't break out of the inline JSON island below.
		$init_data = wp_json_encode(
			array( 'views' => $views ),
			JSON_HEX_TAG | JSON_HEX_AMP
		);

		$wrapper_attributes = get_block_wrapper_attributes(
			array( 'data-cortext-data-view' => '' )
		);

		return sprintf(
			'<div %s><script type="application/json" class="cortext-dv-init">%s</script></div>',
			$wrapper_attributes,
			$init_data
		);
	}

	/**
	 * How the public view loads its rows, worked out here so the browser's
	 * first request is already the right one.
	 *
	 * The query names the view by its token, and the rows endpoint reads the
	 * filters, the sort, the grouping and the properties from that.
	 *
	 * `pages` asks the server for one page at a time, `columns` for a part of
	 * each column of a board, and `days` for the days a calendar has on screen.
	 * A board or a calendar whose property is gone shows pages. `error` shows a
	 * message instead of rows, for a view the server can't filter: showing it
	 * without its filters would give away rows it leaves out.
	 *
	 * For logged-out visitors the first page of the view that opens comes
	 * along, so it paints without waiting for the network. Logged-in visitors
	 * fetch it instead: rows can show relations they can read and visitors
	 * can't, and the page HTML may end up in a cache.
	 *
	 * A table or a list that shows sub-items under their parent asks for the top level
	 * only, and is `nested`: the browser asks for a row's sub-items, with the
	 * same query, when someone opens it.
	 *
	 * A view with dates that move with today is `daily`. The page may sit in a
	 * cache past midnight, so its rows also say when that day ends.
	 *
	 * @param int             $collection_id Collection post ID.
	 * @param array           $signed        The view's token and keys, see PublishedView::for_views().
	 * @param array           $view          A saved view of the block.
	 * @param RowsFilterQuery $row_query     Row filter compiler.
	 * @param array           $schema        Field schema from RowsFilterQuery::field_schema_for().
	 * @param bool            $has_tree      Whether the collection has sub-items.
	 * @param bool            $opens         Whether this view opens with the page.
	 * @return array{url:string,mode:string,nested:bool,daily:bool,query:array,firstPage:array|null}
	 */
	private static function rows_init( int $collection_id, array $signed, array $view, RowsFilterQuery $row_query, array $schema, bool $has_tree, bool $opens ): array {
		$url      = rest_url( ltrim( self::ROWS_ROUTE, '/' ) );
		$prepared = PublishedViewFilters::prepare( $view['filters'] ?? array(), $schema );
		$compiled = $row_query->compile_filters( $row_query->resolve_filters( $prepared['filters'], $schema ), $prepared['schema'], $collection_id );
		if ( '' === $signed['token'] || is_wp_error( $compiled ) ) {
			return array(
				'url'       => $url,
				'mode'      => 'error',
				'nested'    => false,
				'daily'     => false,
				'query'     => array(),
				'firstPage' => null,
			);
		}

		$query     = array(
			'trait'              => $collection_id,
			'context'            => 'view',
			PublishedView::PARAM => $signed['token'],
		);
		$field_ids = Document::collection_field_ids( $collection_id );
		$in_filter = RelativeDate::in_filters( $prepared['filters'] );
		$date      = $schema[ PublicViewFields::calendar_date( $view, $field_ids ) ] ?? null;
		$mode      = match ( true ) {
			'' !== PublicViewFields::board_columns( $view, $field_ids )['field'] => 'columns',
			in_array( $date['type'] ?? '', array( 'date', 'datetime' ), true ) => 'days',
			default => 'pages',
		};
		if ( 'pages' !== $mode ) {
			return array(
				'url'       => $url,
				'mode'      => $mode,
				'nested'    => false,
				'daily'     => $in_filter,
				'query'     => $query,
				'firstPage' => null,
			);
		}

		$daily  = $in_filter || RowsGroups::moves_with_today( RowsGroups::from_view( $view['groupBy'] ?? null, $schema ) );
		$nested = $has_tree && isset( $signed['keys'][ PublicViewFields::SUB_ITEMS ] );
		if ( $nested ) {
			$query['parent'] = '0';
		}
		$query['per_page'] = min( self::MAX_PER_PAGE, max( 1, (int) ( $view['perPage'] ?? 25 ) ) );

		$first_page = $opens && ! is_user_logged_in()
			? self::fetch_page( $query + array( 'page' => max( 1, (int) ( $view['page'] ?? 1 ) ) ) )
			: null;
		if ( $daily && null !== $first_page ) {
			$first_page['until'] = time() + RelativeDate::seconds_left_today();
		}

		return array(
			'url'       => $url,
			'mode'      => 'pages',
			'nested'    => $nested,
			'daily'     => $daily,
			'query'     => $query,
			'firstPage' => $first_page,
		);
	}

	/**
	 * A saved sort as the rows endpoint takes it, without the fields
	 * the server can't order by, or null when none is left. Manual order is
	 * the default.
	 *
	 * @param mixed $order  Saved `sort`.
	 * @param array $schema Field schema from RowsFilterQuery::field_schema_for().
	 * @return array{field:string,direction:string,then?:array}|null
	 */
	public static function server_order( mixed $order, array $schema ): ?array {
		$sorts = array_filter(
			RowsFilterQuery::sort_list( $order ),
			static fn( array $entry ): bool => 'manual' !== $entry['field'] && ! empty( $schema[ $entry['field'] ]['sortable'] )
		);
		return RowsFilterQuery::sort_from_list( array_values( $sorts ) );
	}


	/**
	 * One page of rows through the REST server, the way core preloads
	 * editor data, so it matches what the browser would get.
	 *
	 * @param array $query Rows request args.
	 * @return array|null The page, or null when the request fails.
	 */
	private static function fetch_page( array $query ): ?array {
		$request = new WP_REST_Request( 'GET', self::ROWS_ROUTE );
		$request->set_query_params( $query );
		$response = rest_do_request( $request );
		if ( $response->is_error() ) {
			return null;
		}

		$data = $response->get_data();
		return array(
			'page'       => $query['page'],
			'rows'       => $data['rows'] ?? array(),
			'total'      => $data['total'] ?? 0,
			'totalPages' => $data['totalPages'] ?? 0,
			'fields'     => $data['fields'] ?? array(),
		);
	}

	/**
	 * The views visitors can switch between, the first one opening. The
	 * collection's owner block keeps its views in collection meta; other
	 * blocks keep them in their attributes. A block saved before named views
	 * has its single `view`.
	 *
	 * @param array $attributes Block attributes.
	 * @param int   $post_id    Document the block sits in.
	 * @return array<int,array{slug:string,title:string,view:array}>
	 */
	public static function views_for_block( array $attributes, int $post_id ): array {
		$collection_id = (int) $attributes['collectionId'];

		if ( $collection_id === $post_id ) {
			return ViewConfig::for_collection( $collection_id )['view_list'];
		}
		if ( ! isset( $attributes['view_list'] ) && is_array( $attributes['view'] ?? null ) ) {
			// A search is only for the moment, here as in the editor.
			$view = $attributes['view'];
			unset( $view['search'] );
			return array(
				array(
					'slug'  => 'default',
					'title' => ViewConfig::layout_title( (string) ( $view['type'] ?? '' ) ),
					'view'  => $view,
				),
			);
		}

		$view_config = ViewConfig::normalize( $attributes, false );
		return ( is_wp_error( $view_config ) ? ViewConfig::defaults() : $view_config )['view_list'];
	}
}
