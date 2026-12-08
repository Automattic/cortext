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
		foreach ( $this->public_views( $attributes, $block ) as $index => $view_entry ) {
			$views[] = array(
				'slug'  => $view_entry['slug'],
				'title' => $view_entry['title'],
				'view'  => $view_entry['view'],
				'rows'  => self::rows_init( (int) $collection_id, $view_entry['view'], $row_query, $schema, 0 === $index ),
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
	 * @param int             $collection_id Collection post ID.
	 * @param array           $view          A saved view of the block.
	 * @param RowsFilterQuery $row_query     Row filter compiler.
	 * @param array           $schema        Field schema from RowsFilterQuery::field_schema_for().
	 * @param bool            $opens         Whether this view opens with the page.
	 * @return array{url:string,mode:string,query:array,firstPage:array|null}
	 */
	private static function rows_init( int $collection_id, array $view, RowsFilterQuery $row_query, array $schema, bool $opens ): array {
		$query = array(
			'trait'   => $collection_id,
			'context' => 'view',
		);

		$sort = self::server_order( $view['sort'] ?? null, $schema );
		if ( null !== $sort ) {
			$query['sort'] = $sort;
		}
		$group_by = $view['groupBy'] ?? null;
		$group    = self::server_order( $group_by, $schema );
		if ( null !== $group ) {
			$query['group'] = $group;
		}

		$saved_view = SavedViewToken::args_for( $collection_id, $view );
		$filters    = $row_query->expand_status_groups( $view['filters'] ?? array(), $schema );
		$loads_all  = 'board' === ( $view['type'] ?? '' )
			|| ( ! empty( $group_by['field'] ) && null === $group )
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
	private static function server_order( mixed $order, array $schema ): ?array {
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
	 * The views visitors can switch between, the first one opening. The
	 * collection's owner block keeps its views in collection meta, and a
	 * block outside Cortext, on a WordPress post or page, shows those same
	 * views, so they're managed in one place. Other blocks keep their views
	 * in their attributes; a block saved before named views has its single
	 * `view`.
	 *
	 * @param array         $attributes Block attributes.
	 * @param WP_Block|null $block      Block instance, for the post context.
	 * @return array<int,array{slug:string,title:string,view:array}>
	 */
	private function public_views( array $attributes, ?WP_Block $block ): array {
		$collection_id = (int) $attributes['collectionId'];
		$post_id       = (int) ( $block->context['postId'] ?? 0 );

		// A block on a WordPress post or page, or in a template or widget
		// area with no post, shows the collection's own views.
		$outside_cortext = null !== $block && ( 0 === $post_id || Document::POST_TYPE !== get_post_type( $post_id ) );
		if ( $collection_id === $post_id || $outside_cortext ) {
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
