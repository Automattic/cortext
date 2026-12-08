<?php
/**
 * Server-side registration and rendering for the cortext/data-view block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Admin\Screen;
use Cortext\Frontend\Assets;
use Cortext\PostType\Document;
use Cortext\Collections\ViewConfig;
use Cortext\Rest\RowsFilterQuery;
use Cortext\Rest\SavedViewToken;
use WP_Block;
use WP_REST_Request;

final class DataView {

	public const BLOCK_NAME = 'cortext/data-view';

	private const ROWS_ROUTE   = '/cortext/v1/rows';
	private const MAX_PER_PAGE = 100;

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
		add_action( 'enqueue_block_assets', array( $this, 'enqueue_post_editor_styles' ) );
	}

	/**
	 * Styles the block preview and its collection picker inside the canvas
	 * of WordPress block editors, which only receives assets enqueued on
	 * this hook. Core also fires the hook for the editor's own page, whose
	 * screens (Pages, Templates) draw DataViews with their own styles; it
	 * turns off editor styles only while it gathers the canvas assets, which
	 * is how the canvas is told apart. The widgets editors draw blocks on
	 * the page itself, with no canvas, so they get the styles there. The
	 * Cortext app ships its own editor styles, so it is skipped. Front-end
	 * pages get the stylesheet from `render()`.
	 */
	public function enqueue_post_editor_styles(): void {
		if ( ! is_admin() || Screen::is_current() ) {
			return;
		}
		$screen    = get_current_screen();
		$no_canvas = null !== $screen && in_array( $screen->id, array( 'widgets', 'customize' ), true );
		if ( wp_should_load_block_editor_scripts_and_styles() && ! $no_canvas ) {
			return;
		}
		Assets::enqueue_frontend_style();
		Assets::enqueue_wp_editor_style();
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
	 * of those is missed, and visitors of its public view see titles only,
	 * or no rows when the view filters by a property.
	 *
	 * @param string $content       Serialized block content.
	 * @param int    $collection_id Collection to match.
	 * @param bool   $shown_only    Whether to skip blocks hidden in the editor,
	 *                              which the public page leaves out.
	 * @return array[] Block attributes.
	 */
	public static function blocks_for_collection( string $content, int $collection_id, bool $shown_only = false ): array {
		$matches = array();
		$walk    = static function ( array $blocks ) use ( &$walk, &$matches, $collection_id, $shown_only ): void {
			foreach ( $blocks as $block ) {
				if ( $shown_only && false === ( $block['attrs']['metadata']['blockVisibility'] ?? null ) ) {
					continue;
				}
				if (
					self::BLOCK_NAME === ( $block['blockName'] ?? null )
					&& (int) ( $block['attrs']['collectionId'] ?? 0 ) === $collection_id
				) {
					$matches[] = $block['attrs'];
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
		$views     = array();
		$source_id = self::source_id( (int) $collection_id, (int) ( $block->context['postId'] ?? 0 ) );
		$source    = PublicViewFields::source_token( $source_id );
		$shown     = PublicViewFields::shown_schema(
			$schema,
			PublicViewFields::for_source( $source, (int) $collection_id, Document::collection_field_ids( (int) $collection_id ) )
		);
		foreach ( self::views_for_block( $attributes, $source_id ) as $index => $view_entry ) {
			$views[] = array(
				'slug'  => $view_entry['slug'],
				'title' => $view_entry['title'],
				'view'  => $view_entry['view'],
				'rows'  => self::rows_init( (int) $collection_id, $source, $view_entry['view'], $row_query, $schema, $shown, 0 === $index ),
			);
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
	 * `pages` asks the server for one page at a time, with the saved filters
	 * signed into `query`. `all` loads every row and leaves the
	 * rest to the browser: the board shows every row, and a group or filter
	 * the server can't run needs them all.
	 *
	 * For logged-out visitors the first page of the view that opens comes
	 * along, so it paints without waiting for the network. Logged-in visitors
	 * fetch it instead: rows can show relations they can read and visitors
	 * can't, and the page HTML may end up in a cache.
	 *
	 * The query names the document the block sits in as `source`, signed: the
	 * rows endpoint reads that document's blocks to know which properties
	 * visitors may see. It refuses a sort or group by any other, so the query
	 * leaves those out.
	 *
	 * @param int             $collection_id Collection post ID.
	 * @param string          $source        Signed document the block sits in, see PublicViewFields::source_token().
	 * @param array           $view          A saved view of the block.
	 * @param RowsFilterQuery $row_query     Row filter compiler.
	 * @param array           $schema        Field schema from RowsFilterQuery::field_schema_for().
	 * @param array           $shown         The part of the schema visitors may see.
	 * @param bool            $opens         Whether this view opens with the page.
	 * @return array{url:string,mode:string,query:array,firstPage:array|null}
	 */
	private static function rows_init( int $collection_id, string $source, array $view, RowsFilterQuery $row_query, array $schema, array $shown, bool $opens ): array {
		$query = array(
			'trait'   => $collection_id,
			'context' => 'view',
			'source'  => $source,
		);

		$sort = self::server_order( $view['sort'] ?? null, $shown );
		if ( null !== $sort ) {
			$query['sort'] = $sort;
		}
		$group_by = $view['groupBy'] ?? null;
		$group    = self::server_order( $group_by, $shown );
		if ( null !== $group ) {
			$query['group'] = $group;
		}

		$saved_view = SavedViewToken::args_for( $collection_id, $view );
		$filters    = $row_query->expand_status_groups( $view['filters'] ?? array(), $schema );
		$loads_all  = 'board' === ( $view['type'] ?? '' )
			|| ( ! empty( $group_by['field'] ) && null === self::server_order( $group_by, $schema ) )
			|| is_wp_error( $row_query->compile_filters( $filters, $schema, $collection_id ) );

		if ( $loads_all ) {
			return array(
				'url'       => rest_url( ltrim( self::ROWS_ROUTE, '/' ) ),
				'mode'      => 'all',
				'query'     => $query + array( 'per_page' => self::MAX_PER_PAGE ),
				'firstPage' => null,
			);
		}

		$query += $saved_view + array(
			'per_page' => min( self::MAX_PER_PAGE, max( 1, (int) ( $view['perPage'] ?? 25 ) ) ),
		);

		return array(
			'url'       => rest_url( ltrim( self::ROWS_ROUTE, '/' ) ),
			'mode'      => 'pages',
			'query'     => $query,
			'firstPage' => ! $opens || is_user_logged_in()
				? null
				: self::fetch_page( $query + array( 'page' => max( 1, (int) ( $view['page'] ?? 1 ) ) ) ),
		);
	}

	/**
	 * A saved sort or group as the rows endpoint takes it, or null when the
	 * server can't order by that field. Manual order is the default.
	 *
	 * @param mixed $order  Saved `sort` or `groupBy`.
	 * @param array $schema Field schema from RowsFilterQuery::field_schema_for().
	 * @return array{field:string,direction:string}|null
	 */
	public static function server_order( mixed $order, array $schema ): ?array {
		$field = is_array( $order ) ? (string) ( $order['field'] ?? '' ) : '';
		if ( '' === $field || 'manual' === $field || empty( $schema[ $field ]['sortable'] ) ) {
			return null;
		}

		return array(
			'field'     => $field,
			'direction' => 'desc' === ( $order['direction'] ?? '' ) ? 'desc' : 'asc',
		);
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
	 * The document whose blocks decide what the block shows: the post in
	 * context when the block sits in its content, otherwise the collection
	 * itself. A block in a template, a template part, a widget area or a
	 * Query Loop row gets a post that doesn't hold it, or none, so it shows
	 * the collection's own views and signs the collection as `source`. The
	 * rows endpoint then reads those views from the collection's own
	 * content, so a visitor gets what the collection's own page shows.
	 *
	 * @param int $collection_id Collection the block shows.
	 * @param int $post_id       Post in the block's context.
	 */
	private static function source_id( int $collection_id, int $post_id ): int {
		$content = $post_id > 0 ? (string) get_post_field( 'post_content', $post_id ) : '';
		return '' !== $content && count( self::blocks_for_collection( $content, $collection_id ) ) > 0
			? $post_id
			: $collection_id;
	}

	/**
	 * The views visitors can switch between, the first one opening. The
	 * collection's owner block keeps its views in collection meta, and a
	 * block on a WordPress post or page shows those same views, so they're
	 * managed in one place. Other blocks keep their views
	 * in their attributes; a block saved before named views has its single
	 * `view`.
	 *
	 * @param array $attributes Block attributes.
	 * @param int   $post_id    Document the block sits in.
	 * @return array<int,array{slug:string,title:string,view:array}>
	 */
	public static function views_for_block( array $attributes, int $post_id ): array {
		$collection_id = (int) $attributes['collectionId'];

		// A block on a WordPress post or page shows the collection's own views.
		if ( $collection_id === $post_id || Document::POST_TYPE !== get_post_type( $post_id ) ) {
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
