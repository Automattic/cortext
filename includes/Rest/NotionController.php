<?php
/**
 * Notion REST surface for the Cortext importer.
 *
 * Every Notion call uses the current user's saved connection, so the
 * token never travels with a request after it is first saved.
 *
 *   - GET|PUT|DELETE /cortext/v1/notion/connection
 *       Reads, saves or removes the current user's Notion token. Responses
 *       report `{ connected, needs_token, workspace_name, connected_at }`
 *       and never include the token.
 *
 *   - GET  /cortext/v1/notion/collections
 *       Returns every data source the integration can reach as
 *       `{ collections: [ { id, title } ] }`. Used to populate the
 *       Import screen's list. The server owns the Notion API contract;
 *       the client never speaks Notion's protocol directly.
 *
 *   - GET  /cortext/v1/notion/pages
 *       One batch of the standalone pages the integration can reach, as
 *       `{ pages: [ { id, title, parent_id } ], next_cursor }`. The client
 *       asks again with `cursor` until `next_cursor` is null.
 *
 *   - POST /cortext/v1/notion/import/start
 *       Body: `{ data_source_ids }` or `{ page_id }`. Creates a Cortext
 *       collection and its fields for each data source, or updates the one
 *       an earlier import of the same data source created, or creates the
 *       document for the page, and returns `{ job_id, document_id, status }`,
 *       with each collection's own progress under `collections`.
 *
 *   - POST /cortext/v1/notion/import/{job_id}/tick
 *       Pages phase, for a page: fetches one page at a time and creates
 *       the documents and collections nested in it.
 *       Properties phase, once every collection of the job exists:
 *       creates the properties that read other collections, like
 *       relations.
 *       Views phase, once every property exists: brings each Notion
 *       database's views into its collection as named views.
 *       Rows phase: pulls one page of rows from Notion and writes them.
 *       Relations phase, once every row exists: links rows to the rows
 *       their Notion relations point to.
 *       Content phase, once every document exists: fetches page content
 *       for a few seconds and writes each document's body as it
 *       completes. Client loops until `has_more: false`.
 *
 *   - POST /cortext/v1/notion/paste
 *       Body: `{ blocks, document_id }`, where `blocks` is what Notion put
 *       on the clipboard. Returns `{ markup }`: the blocks as the editor
 *       pastes them, with the files Notion hosts still at its address. A
 *       copy Notion left blocks out of is turned away (422), for the
 *       editor to paste Notion's HTML.
 *
 *   - POST /cortext/v1/notion/paste/file
 *       Body: `{ url, document_id }`. Copies one of those files into the
 *       media library and returns the copy as `{ id, url }`.
 *
 * When a job stops, done or not, what it couldn't bring across is saved
 * in `ReportStore` for the Import screen's recent imports.
 *
 * No background queue: the client orchestrates the tick loop and shows
 * progress. If the tab closes mid-import what came in so far stays in
 * Cortext, and importing again picks it up: importing a data source again
 * updates its collection, and importing a page again updates its tree.
 * What's there already is updated, and only a run that saw everything
 * takes out what Notion no longer has: to Trash, or out of the collection
 * when a row lives on in another.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Import\Lock;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Notion\BlockConverter;
use Cortext\Notion\Client;
use Cortext\Notion\ClipboardBlocks;
use Cortext\Notion\Connection;
use Cortext\Notion\Export\Export;
use Cortext\Notion\Export\ExportSource;
use Cortext\Notion\Importer;
use Cortext\Notion\MediaLibrary;
use Cortext\Notion\NativeIcons;
use Cortext\Notion\Preview;
use Cortext\Notion\Source;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentPlacement;
use Cortext\Runtime\UsageStats;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class NotionController {

	private const NAMESPACE         = 'cortext/v1';
	private const TICK_PAGE_SIZE    = 50;
	private const JOB_OPTION_PREFIX = 'cortext_notion_import_';

	/**
	 * Where a job reads from, as the recent imports name it: Notion's API,
	 * or an export file someone uploaded.
	 */
	private const SOURCE_API    = 'notion';
	private const SOURCE_EXPORT = 'notion-export';

	/**
	 * Seconds after which a tick stops starting new steps and hands back to
	 * the client. The step under way still finishes, and the longest one is
	 * a Notion request (15 s at most) or an icon and cover download (two of
	 * 10 s at most), so a tick stays well under `TICK_LOCK_SECONDS`.
	 */
	private const CONTENT_TICK_SECONDS = 8;

	/**
	 * Rows read to find out what each formula or rollup returns.
	 */
	private const FORMULA_SAMPLE_SIZE = 25;

	/**
	 * Notion blocks whose children are separate pages, not part of this
	 * page's content.
	 */
	private const SEPARATE_PAGE_TYPES = array( 'child_page', 'child_database' );

	/**
	 * Notion blocks that show a file, which Notion may host.
	 */
	private const FILE_BLOCK_TYPES = array( 'image', 'video', 'audio', 'file', 'pdf' );

	/**
	 * Seconds a tick's lock on its job holds before another tick may take
	 * it over. Longer than any tick runs, so it only expires when a tick
	 * died without releasing it.
	 */
	private const TICK_LOCK_SECONDS = 60;

	/**
	 * Seconds the client waits before trying again while another tick of
	 * the same job is still running.
	 */
	private const BUSY_RETRY_SECONDS = 2;

	/**
	 * Rows Notion returns for one data source query at most. A run that
	 * reached it may not have seen every row, so it trashes none.
	 */
	private const NOTION_QUERY_LIMIT = 10000;

	/**
	 * Transient, followed by the user id, that keeps the parents of the
	 * Notion blocks the lists read, and how long after the last block read.
	 */
	private const BLOCK_PARENTS_TRANSIENT = 'cortext_notion_block_parents_';
	private const BLOCK_PARENTS_SECONDS   = 10 * MINUTE_IN_SECONDS;

	/**
	 * Position in the job's `collections` of the picked collection whose
	 * document the current step writes, so what it leaves out counts for
	 * that collection too; null otherwise.
	 *
	 * @var int|null
	 */
	private ?int $owner = null;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/notion/connection',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_connection' ),
					'permission_callback' => array( $this, 'can_import' ),
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'connect' ),
					'permission_callback' => array( $this, 'can_import' ),
					'args'                => array(
						'token' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => array( $this, 'disconnect' ),
					'permission_callback' => array( $this, 'can_import' ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/collections',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'list_collections' ),
				'permission_callback' => array( $this, 'can_import' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/pages',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'list_pages' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'cursor' => array(
						'type' => 'string',
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/start',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'start' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'data_source_ids' => array(
						'type'  => 'array',
						'items' => array( 'type' => 'string' ),
					),
					'page_id'         => array(
						'type' => 'string',
					),
					'export_id'       => array(
						'type' => 'string',
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/preview',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'preview' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'data_source_ids' => array(
						'type'     => 'array',
						'items'    => array( 'type' => 'string' ),
						'required' => true,
					),
					'arriving_ids'    => array(
						'type'  => 'array',
						'items' => array( 'type' => 'string' ),
					),
					'export_id'       => array(
						'type' => 'string',
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/(?P<job_id>[a-zA-Z0-9_-]+)/tick',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'tick' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'job_id' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/(?P<job_id>[a-zA-Z0-9_-]+)/finish',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'finish' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'job_id'  => array(
						'type'     => 'string',
						'required' => true,
					),
					'message' => array(
						'type'              => 'string',
						'sanitize_callback' => 'sanitize_text_field',
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/paste',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'paste' ),
				'permission_callback' => static fn( WP_REST_Request $request ): bool => current_user_can( 'edit_post', (int) $request['document_id'] ),
				'args'                => array(
					'blocks'      => array(
						'type'     => 'string',
						'required' => true,
					),
					'document_id' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/paste/file',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'paste_file' ),
				'permission_callback' => static fn( WP_REST_Request $request ): bool => current_user_can( 'edit_post', (int) $request['document_id'] ),
				'args'                => array(
					'url'         => array(
						'type'     => 'string',
						'required' => true,
					),
					'document_id' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);
	}

	/**
	 * POST /cortext/v1/notion/paste
	 *
	 * Converts blocks copied in Notion the way an import converts a page,
	 * for the editor to paste. Files Notion hosts keep its address, so the
	 * blocks don't wait for them; the editor asks for each copy afterwards.
	 * Callout icons are the exception: they're small, and a callout can't
	 * show one from Notion's address. Mentions only show documents the user
	 * can read.
	 *
	 * @param WP_REST_Request $request Request with `blocks` and `document_id`.
	 */
	public function paste( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$blocks = ClipboardBlocks::read( (string) $request['blocks'] );
		if ( null === $blocks ) {
			return new WP_Error(
				'cortext_notion_paste_unreadable',
				__( 'These aren’t blocks copied from Notion, or Notion left some out of the copy.', 'cortext' ),
				array( 'status' => 422 )
			);
		}

		self::fetch_callout_icons( $blocks, new MediaLibrary(), (int) $request['document_id'] );

		$importer  = new Importer();
		$converter = new BlockConverter(
			static function ( string $notion_id ) use ( $importer ): int {
				$document_id = $importer->find_imported_document( $notion_id );
				return $document_id > 0 && current_user_can( 'read_post', $document_id ) ? $document_id : 0;
			}
		);

		return new WP_REST_Response(
			array( 'markup' => $converter->to_markup( $blocks ) )
		);
	}

	/**
	 * Fetches the icons of pasted callouts, nested ones included, and marks
	 * each with its copy, as `copy_page_files()` does for a page.
	 *
	 * @param array[]      $blocks      Notion blocks, updated in place.
	 * @param MediaLibrary $library     Where image icons go.
	 * @param int          $document_id Document pasted into.
	 */
	private static function fetch_callout_icons( array &$blocks, MediaLibrary $library, int $document_id ): void {
		foreach ( $blocks as &$block ) {
			if ( array( 'callout', 'icon' ) === self::file_path( $block ) ) {
				$icon   = $block['callout']['icon'];
				$copied = NativeIcons::is_native( $icon ) ? NativeIcons::fetch( $icon ) : $library->copy( $icon, $document_id );
				if ( is_array( $copied ) ) {
					$block['callout']['icon']['cortext_svg'] = $copied;
				} elseif ( is_int( $copied ) ) {
					$block['callout']['icon']['cortext_attachment'] = $copied;
				}
			}
			self::fetch_callout_icons( $block['children'], $library, $document_id );
		}
		unset( $block );
	}

	/**
	 * POST /cortext/v1/notion/paste/file
	 *
	 * Copies a file of a pasted block into the media library, or finds the
	 * copy made earlier. Only the addresses a paste leaves in a document are
	 * taken.
	 *
	 * @param WP_REST_Request $request Request with `url` and `document_id`.
	 */
	public function paste_file( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$file = ClipboardBlocks::file_at( (string) $request['url'] );
		if ( null === $file ) {
			return new WP_Error(
				'cortext_notion_paste_not_a_file',
				__( 'This isn’t the address of a file pasted from Notion.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$copied = ( new MediaLibrary() )->copy( $file, (int) $request['document_id'] );
		if ( is_wp_error( $copied ) ) {
			$copied->add_data( array( 'status' => 'cortext_notion_media_not_allowed' === $copied->get_error_code() ? rest_authorization_required_code() : 502 ) );
			return $copied;
		}

		return new WP_REST_Response(
			array(
				'id'  => $copied,
				'url' => (string) wp_get_attachment_url( $copied ),
			)
		);
	}

	public function can_import(): bool {
		return current_user_can( Document::CAPABILITY );
	}

	// -----------------------------------------------------------------
	// /connection
	// -----------------------------------------------------------------

	/**
	 * GET /cortext/v1/notion/connection
	 */
	public function get_connection(): WP_REST_Response {
		return new WP_REST_Response( $this->connection()->to_response(), 200 );
	}

	/**
	 * PUT /cortext/v1/notion/connection
	 *
	 * Asks Notion who the token belongs to before saving it, so a typo
	 * fails here instead of on the first import. A rejected token
	 * leaves any previous connection in place.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function connect( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$token = trim( (string) $request->get_param( 'token' ) );
		if ( '' === $token ) {
			return new WP_Error(
				'cortext_notion_missing_token',
				__( 'Paste a Notion integration secret first.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$me = ( new Client( $token ) )->get( '/users/me' );
		if ( is_wp_error( $me ) ) {
			return $me;
		}

		$connection = $this->connection();
		$connection->save( $token, (string) ( $me['bot']['workspace_name'] ?? '' ) );
		$this->forget_block_parents();

		return new WP_REST_Response( $connection->to_response(), 200 );
	}

	/**
	 * DELETE /cortext/v1/notion/connection
	 */
	public function disconnect(): WP_REST_Response {
		$connection = $this->connection();
		$connection->delete();
		$this->forget_block_parents();

		return new WP_REST_Response( $connection->to_response(), 200 );
	}

	// -----------------------------------------------------------------
	// /collections
	// -----------------------------------------------------------------

	/**
	 * GET /cortext/v1/notion/collections
	 *
	 * Paginates Notion's `/search` filtered to data sources and returns
	 * what the Import screen needs to place and pick each one: its title,
	 * the page its database sits on, also through blocks like columns
	 * (`parent_id`, empty when it's elsewhere), the data sources its
	 * relations point to (`relation_targets`) and, when it was imported
	 * before, the collection importing again would update (`document_id`,
	 * `document_slug`). The schema itself isn't shipped; `start` fetches it
	 * fresh.
	 */
	public function list_collections(): WP_REST_Response|WP_Error {
		$client = $this->client();
		if ( is_wp_error( $client ) ) {
			return $client;
		}

		$raw = $client->paginate(
			'/search',
			array(
				'filter'    => array(
					'value'    => 'data_source',
					'property' => 'object',
				),
				'page_size' => 100,
			)
		);
		if ( is_wp_error( $raw ) ) {
			return $raw;
		}

		$collections = array();
		$parents     = $this->block_parents();
		foreach ( $raw as $data_source ) {
			$id        = (string) ( $data_source['id'] ?? '' );
			$parent_id = $this->parent_page( $client, (array) ( $data_source['database_parent'] ?? array() ), $parents );
			if ( is_wp_error( $parent_id ) ) {
				return $parent_id;
			}
			$targets = array();
			foreach ( (array) ( $data_source['properties'] ?? array() ) as $prop ) {
				$target = (string) ( $prop['relation']['data_source_id'] ?? '' );
				if ( 'relation' === ( $prop['type'] ?? '' ) && '' !== $target && $id !== $target ) {
					$targets[] = $target;
				}
			}
			$collections[] = array(
				'id'               => $id,
				'title'            => $this->data_source_title( $data_source ),
				'parent_id'        => $parent_id,
				'relation_targets' => array_values( array_unique( $targets ) ),
			);
		}

		return new WP_REST_Response( array( 'collections' => self::with_imported( $collections, false ) ), 200 );
	}

	/**
	 * Adds `document_id` and `document_slug` to the items an earlier import
	 * brought in, for the document importing again would update, when the
	 * current user can open it.
	 *
	 * @param array $items Items with a Notion `id`.
	 * @param bool  $pages Whether the items are pages, rather than data
	 *                     sources.
	 * @return array The items.
	 */
	public static function with_imported( array $items, bool $pages ): array {
		$found = ( new Importer() )->find_imported( array_column( $items, 'id' ), $pages );
		foreach ( $items as &$item ) {
			$document_id = $found[ $item['id'] ] ?? 0;
			if ( $document_id && current_user_can( 'read_post', $document_id ) ) {
				$item['document_id']   = $document_id;
				$item['document_slug'] = (string) get_post_field( 'post_name', $document_id );
			}
		}
		unset( $item );
		return $items;
	}

	/**
	 * The page an item sits on, from its Notion `parent`. An item in a
	 * column, toggle or synced block has the block as its parent, so this
	 * walks up the blocks to the page that holds them, one request per
	 * block it doesn't know yet.
	 *
	 * @param Client $client        Notion client.
	 * @param array  $notion_parent Notion `parent` (or `database_parent`).
	 * @param array  $parents       Parent of each block known so far, empty
	 *                              when it can't be read. Gains the blocks
	 *                              this reads.
	 * @return string|WP_Error Page id, empty when the item sits elsewhere,
	 *                         or the error a block failed with other than a
	 *                         403 or 404.
	 */
	private function parent_page( Client $client, array $notion_parent, array &$parents ): string|WP_Error {
		$parent = $notion_parent;
		while ( 'block_id' === ( $parent['type'] ?? '' ) ) {
			$block_id = (string) ( $parent['block_id'] ?? '' );
			if ( ! isset( $parents[ $block_id ] ) ) {
				$block = $client->get( '/blocks/' . rawurlencode( $block_id ) );
				if ( is_wp_error( $block ) ) {
					if ( ! $this->is_unreachable( $block ) ) {
						return $block;
					}
					// Asked again next time, since sharing it in Notion
					// makes it readable.
					$parents[ $block_id ] = array();
				} else {
					$parents[ $block_id ] = array_intersect_key(
						(array) ( $block['parent'] ?? array() ),
						array_flip( array( 'type', 'block_id', 'page_id' ) )
					);
					$this->save_block_parents( $parents );
				}
			}
			$parent = $parents[ $block_id ];
		}
		return 'page_id' === ( $parent['type'] ?? '' ) ? (string) ( $parent['page_id'] ?? '' ) : '';
	}

	/**
	 * Parent of each Notion block the current user's lists read lately, so
	 * a list that stops partway, whether Notion rate-limits it or the
	 * request runs out of time, picks up where it stopped when the client
	 * tries again.
	 *
	 * @return array Parents by block id.
	 */
	private function block_parents(): array {
		$parents = get_transient( self::BLOCK_PARENTS_TRANSIENT . get_current_user_id() );
		return is_array( $parents ) ? $parents : array();
	}

	/**
	 * Saves the parents `block_parents()` returns, leaving out the blocks
	 * that couldn't be read, as soon as a block is read.
	 *
	 * @param array $parents Parents by block id.
	 */
	private function save_block_parents( array $parents ): void {
		set_transient( self::BLOCK_PARENTS_TRANSIENT . get_current_user_id(), array_filter( $parents ), self::BLOCK_PARENTS_SECONDS );
	}

	/**
	 * Drops the block parents kept for the current user, for when the token
	 * changes and another integration may see other blocks.
	 */
	private function forget_block_parents(): void {
		delete_transient( self::BLOCK_PARENTS_TRANSIENT . get_current_user_id() );
	}

	// -----------------------------------------------------------------
	// /pages
	// -----------------------------------------------------------------

	/**
	 * GET /cortext/v1/notion/pages
	 *
	 * One batch of Notion's `/search` filtered to pages, without the pages
	 * that are rows of a database. A workspace can hold thousands of rows,
	 * so the client pages through this instead of waiting on one long
	 * request. `parent_id` is the page that holds the page, also through
	 * blocks like columns or toggles, or empty when the page sits at the top
	 * of the workspace or in a block the integration can't read. Only pages
	 * in a block cost requests of their own, and only for blocks no list
	 * read in the last ten minutes. `document_id` and
	 * `document_slug` name the document importing the page again would
	 * update.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function list_pages( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$client = $this->client();
		if ( is_wp_error( $client ) ) {
			return $client;
		}

		$body   = array(
			'filter'    => array(
				'value'    => 'page',
				'property' => 'object',
			),
			'page_size' => 100,
		);
		$cursor = (string) $request->get_param( 'cursor' );
		if ( '' !== $cursor ) {
			$body['start_cursor'] = $cursor;
		}

		$response = $client->post( '/search', $body );
		if ( is_wp_error( $response ) ) {
			return $response;
		}

		$importer = new Importer();
		$pages    = array();
		$parents  = $this->block_parents();
		foreach ( (array) ( $response['results'] ?? array() ) as $page ) {
			$parent = is_array( $page['parent'] ?? null ) ? $page['parent'] : array();
			if ( ! isset( $page['id'] ) || in_array( $parent['type'] ?? '', array( 'data_source_id', 'database_id' ), true ) ) {
				continue;
			}
			$parent_id = $this->parent_page( $client, $parent, $parents );
			if ( is_wp_error( $parent_id ) ) {
				return $parent_id;
			}
			$pages[] = array(
				'id'        => (string) $page['id'],
				'title'     => $importer->page_title( $page ),
				'parent_id' => $parent_id,
			);
		}
		$pages = self::with_imported( $pages, true );

		return new WP_REST_Response(
			array(
				'pages'       => $pages,
				'next_cursor' => empty( $response['has_more'] ) ? null : ( $response['next_cursor'] ?? null ),
			),
			200
		);
	}

	// -----------------------------------------------------------------
	// /import/start
	// -----------------------------------------------------------------

	/**
	 * POST /cortext/v1/notion/import/start
	 *
	 * For data sources, fetches their schemas and lets `Importer` create a
	 * Cortext collection and fields for each. For a page, creates the
	 * document it becomes at the top of the page tree. Either way it stamps a job
	 * record so the ticks that follow can carry on from it.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function start( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		Importer::follow_notion_edit_times();
		try {
			return $this->start_import( $request );
		} finally {
			Importer::stop_following_notion_edit_times();
		}
	}

	/**
	 * POST /cortext/v1/notion/import/preview
	 *
	 * What importing these data sources together would leave out of their
	 * properties, without writing anything; see `Cortext\Notion\Preview`.
	 * Answers with each collection, whether it would update one an earlier
	 * import made and why it can't when it can't, and the losses in the
	 * shape `GET /imports` gives a report, with each collection listed by
	 * its data source id.
	 *
	 * `arriving_ids` names the collections an import that runs first brings
	 * in, like one in a picked page: their schemas are read so relations
	 * and rollups that point at them come out as the import will make them,
	 * and what they leave out themselves isn't listed. One the source can't
	 * read, or an earlier copy that can't follow Notion, is left out, as if
	 * it weren't coming.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function preview( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$notion = $this->source( trim( (string) $request->get_param( 'export_id' ) ) );
		if ( is_wp_error( $notion ) ) {
			return $notion;
		}

		$ids         = static fn( string $param ): array => array_values( array_unique( array_filter( array_map( 'trim', array_map( 'strval', (array) $request->get_param( $param ) ) ) ) ) );
		$picked      = $ids( 'data_source_ids' );
		$importer    = new Importer();
		$sources     = array();
		$samples     = array();
		$collections = array();
		$context     = array();
		foreach ( array_merge( $picked, array_diff( $ids( 'arriving_ids' ), $picked ) ) as $data_source_id ) {
			$is_picked = in_array( $data_source_id, $picked, true );
			$schema    = $notion->data_source( $data_source_id );
			if ( is_wp_error( $schema ) ) {
				if ( $is_picked || ! $this->is_unreachable( $schema ) ) {
					return $schema;
				}
				continue;
			}
			$existing = $importer->find_collection( $data_source_id );
			// One that can't follow Notion stays as it is, so links to it
			// wait, as the relations phase decides.
			if ( ! $is_picked && $existing > 0 && ! $this->can_follow_notion( $existing ) ) {
				continue;
			}

			$sources[ $data_source_id ] = array(
				'collection_id' => $existing,
				'schema'        => $schema,
			);
			if ( $is_picked ) {
				$refused       = $existing > 0 ? $this->refuse_update( $existing, false ) : null;
				$collections[] = array(
					'data_source_id' => $data_source_id,
					'title'          => $this->data_source_title( $schema ),
					'updating'       => $existing > 0,
					'blocked'        => null === $refused ? null : $refused->get_error_message(),
				);
			} else {
				$context[] = $data_source_id;
			}

			// The rows a formula's or rollup's type is read from, as the
			// properties phase reads them.
			if ( self::has_calculated_properties( $schema ) ) {
				$sample = $notion->query( $data_source_id, self::FORMULA_SAMPLE_SIZE );
				if ( is_wp_error( $sample ) && ! $this->is_unreachable( $sample ) ) {
					return $sample;
				}
				$samples[ $data_source_id ] = is_wp_error( $sample ) ? array() : (array) ( $sample['results'] ?? array() );
			}
		}

		$report = new Report();
		$notes  = ( new Preview( $importer ) )->properties( $sources, $this->linkable_collections( $importer, $sources ), $samples, $report, $context );
		$titles = array();
		foreach ( $notes as $data_source_id => $source_notes ) {
			foreach ( $source_notes as $note ) {
				$this->report_property_note( $report, (string) $data_source_id, $note, $importer, $notion, $titles );
			}
		}

		$names = array_column( $collections, 'title', 'data_source_id' );
		return new WP_REST_Response(
			array(
				'collections' => $collections,
				'skipped'     => Report::for_display(
					$report->to_array(),
					static fn( $id ): array => array(
						'id'            => (string) $id,
						'title'         => (string) ( $names[ $id ] ?? '' ),
						'is_collection' => true,
					)
				),
			)
		);
	}

	/**
	 * Does the work of `start`.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	private function start_import( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$export_id = trim( (string) $request->get_param( 'export_id' ) );
		$notion    = $this->source( $export_id );
		if ( is_wp_error( $notion ) ) {
			return $notion;
		}

		$data_source_ids = array_values(
			array_unique( array_filter( array_map( 'trim', array_map( 'strval', (array) $request->get_param( 'data_source_ids' ) ) ) ) )
		);
		$page_id         = trim( (string) $request->get_param( 'page_id' ) );
		if ( array() === $data_source_ids && '' === $page_id ) {
			return new WP_Error(
				'cortext_notion_missing_data_source',
				/* translators: data_source_ids and page_id are Notion API property names and must remain unchanged. */
				__( 'Missing data_source_ids or page_id.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$importer = new Importer();
		$report   = new Report();
		$state    = self::empty_content_state();
		$existing = 0;
		$renamed  = false;

		if ( '' !== $page_id ) {
			$page = $notion->page( $page_id );
			if ( is_wp_error( $page ) ) {
				return $page;
			}
			$existing = $importer->find_page( (string) ( $page['id'] ?? $page_id ) );
			if ( $existing > 0 ) {
				$refused = $this->refuse_update( $existing, true );
				if ( null !== $refused ) {
					return $refused;
				}
				$renamed     = $importer->update_page( $existing, $importer->page_title( $page ), (int) get_post_field( 'post_parent', $existing ), (string) ( $page['last_edited_time'] ?? '' ) );
				$document_id = $existing;
			} else {
				$document_id = $importer->create_page(
					$importer->page_title( $page ),
					(string) ( $page['id'] ?? $page_id ),
					0,
					(string) ( $page['created_time'] ?? '' ),
					(string) ( $page['last_edited_time'] ?? '' )
				);
			}
			$kind        = 'page';
			$sources     = array();
			$collections = array();
			$phase       = 'pages';
		} else {
			// Every schema comes in, and every collection an earlier import
			// made is checked, before anything is written, so a data source
			// Notion won't give or a collection that can't be updated leaves
			// nothing behind.
			$schemas = array();
			foreach ( $data_source_ids as $data_source_id ) {
				$schema = $notion->data_source( $data_source_id );
				if ( is_wp_error( $schema ) ) {
					return $schema;
				}
				// The collection takes the look of the database that holds
				// the data source, as one nested in a page does.
				$identity    = self::identity_of( $schema );
				$database_id = (string) ( $schema['parent']['database_id'] ?? '' );
				if ( '' !== $database_id ) {
					$database = $notion->database( $database_id );
					if ( is_wp_error( $database ) && ! $this->is_unreachable( $database ) ) {
						return $database;
					}
					if ( ! is_wp_error( $database ) ) {
						$identity = self::identity_of( $database );
					}
				}
				$existing = $importer->find_collection( $data_source_id );
				if ( $existing > 0 ) {
					$refused = $this->refuse_update( $existing, false );
					if ( null !== $refused ) {
						return $refused;
					}
				}
				$schemas[ $data_source_id ] = array( $schema, $identity, $existing );
			}

			$kind        = 'database';
			$sources     = array();
			$collections = array();
			$phase       = 'rows';
			foreach ( $schemas as $data_source_id => list( $schema, $identity, $existing ) ) {
				$before      = $report->to_array();
				$document_id = $existing > 0
					? $importer->update_collection( $existing, $schema, $report )
					: $importer->create_collection( $schema, $report );
				if ( is_wp_error( $document_id ) ) {
					// A collection that fails takes the ones this start made
					// along. The ones it updated were there before.
					foreach ( $collections as $collection ) {
						if ( ! $collection['updating'] ) {
							$importer->discard_collection( $collection['document_id'] );
						}
					}
					break;
				}
				$sources[]                                    = array( (string) $data_source_id, (int) $document_id, $existing > 0 );
				$state['schemas'][ (string) $data_source_id ] = $schema;
				$collections[]                                = array(
					'data_source_id' => (string) $data_source_id,
					'document_id'    => (int) $document_id,
					'document_slug'  => (string) get_post_field( 'post_name', (int) $document_id ),
					'updating'       => $existing > 0,
					'processed'      => 0,
					'created'        => 0,
					'updated'        => 0,
					'trashed'        => 0,
					'left'           => 0,
					'content_total'  => 0,
					'content_done'   => 0,
					'skipped'        => self::add_counts( array(), self::report_gain( $before, $report->to_array() ) ),
				);
				if ( null !== $identity['icon'] || null !== $identity['cover'] ) {
					// Copied on the first tick, before the rows phase can
					// outlast Notion's file links.
					$state['pages'][] = array( 'identity', (int) $document_id, $identity['icon'], $identity['cover'] );
					$phase            = 'pages';
				}
			}
			if ( ! is_wp_error( $document_id ) ) {
				$document_id = $sources[0][1];
				if ( 'rows' === $phase ) {
					$phase = self::next_after_collections( $state );
				}
			}
		}

		if ( is_wp_error( $document_id ) ) {
			return new WP_Error(
				'cortext_notion_import_collection_failed',
				$document_id->get_error_message(),
				array( 'status' => 500 )
			);
		}

		if ( 'page' === $kind ) {
			// The page is in hand already, so the pages phase doesn't ask
			// Notion for it again.
			$state['pages'][] = array(
				'page',
				(string) ( $page['id'] ?? $page_id ),
				$document_id,
				self::identity_of( $page ),
				(string) ( $page['last_edited_time'] ?? '' ),
			);
		}

		// An export knows from the start how many documents it brings in;
		// Notion's API doesn't.
		$total = 0;
		if ( $notion instanceof ExportSource ) {
			$total = 'page' === $kind
				? $notion->documents_in( (string) ( $page['id'] ?? $page_id ) )
				: array_sum( array_map( static fn( array $collection ): int => $notion->documents_in( $collection['data_source_id'] ), $collections ) );
		}

		$job_id = wp_generate_uuid4();
		if ( 'page' === $kind ) {
			$importer->begin_run( (int) $document_id, $job_id );
		}
		foreach ( $collections as $collection ) {
			$importer->begin_run( $collection['document_id'], $job_id );
		}
		$this->save_job(
			$job_id,
			array(
				'user_id'       => get_current_user_id(),
				'kind'          => $kind,
				'source'        => '' === $export_id ? self::SOURCE_API : self::SOURCE_EXPORT,
				'export_id'     => $export_id,
				'document_id'   => (int) $document_id,
				'document_slug' => (string) get_post_field( 'post_name', (int) $document_id ),
				'sources'       => $sources,
				'updating'      => 'page' === $kind ? $existing > 0 : in_array( true, array_column( $collections, 'updating' ), true ),
				// The collections picked, each with its own progress; empty
				// for a page.
				'collections'   => $collections,
				'cursor'        => null,
				// The root page, or each collection picked, counts from the
				// start.
				'processed'     => 'page' === $kind ? 1 : count( $collections ),
				// Documents the import brings in, when known up front.
				'total'         => $total,
				// Rows Notion returned for the data source in progress, which
				// tells when its query limit was reached.
				'queried'       => 0,
				// Collections picked that this start made, as a new one
				// nested in a page counts.
				'created'       => count( array_filter( $collections, static fn( array $collection ): bool => ! $collection['updating'] ) ),
				'updated'       => $renamed ? 1 : 0,
				// Pages and collections counted as updated, so each counts
				// once.
				'touched'       => $renamed ? array( (int) $document_id ) : array(),
				'trashed'       => 0,
				// Rows that left a collection and live on in another.
				'left'          => 0,
				// Whether a page import has seen its whole tree, which it
				// needs before it can tell what Notion deleted.
				'complete'      => true,
				'phase'         => $phase,
				'content_total' => 0,
				'content_done'  => 0,
				'skipped'       => $report->to_array(),
				'notes'         => array(),
				'status'        => 'running',
				'message'       => null,
				'started_at'    => time(),
			)
		);
		$this->save_content_state( $job_id, $state );

		return $this->job_response( $job_id, $this->load_job( $job_id ) );
	}

	// -----------------------------------------------------------------
	// /import/{job_id}/tick
	// -----------------------------------------------------------------

	/**
	 * POST /cortext/v1/notion/import/{job_id}/tick
	 *
	 * Runs the next step of the import: one page of rows, or a few seconds
	 * of page content once every row exists. Returns the updated job state
	 * so the client knows whether to call again. When the collection is
	 * archived or trashed, the job stops with an `error` status and a
	 * message instead of writing.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function tick( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$job_id = (string) $request->get_param( 'job_id' );
		$job    = $this->load_job( $job_id );
		if ( null === $job ) {
			return new WP_Error(
				'cortext_notion_import_job_not_found',
				__( 'Import job not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$notion = $this->source( (string) ( $job['export_id'] ?? '' ) );
		if ( is_wp_error( $notion ) ) {
			return $notion;
		}

		// A retried tick can arrive while the one it replaces is still
		// running, for example after the connection dropped. Two ticks
		// working from the same saved state would write the same rows or
		// content twice, so the second one waits its turn.
		if ( ! $this->lock_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_busy',
				__( 'The import is still working on the previous step.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => self::BUSY_RETRY_SECONDS,
				)
			);
		}

		Importer::follow_notion_edit_times();
		try {
			// Read the job once holding the lock, so it includes whatever
			// the previous tick saved.
			return $this->run_tick( $notion, $job_id, (array) $this->load_job( $job_id ) );
		} finally {
			Importer::stop_following_notion_edit_times();
			$this->unlock_job( $job_id );
		}
	}

	/**
	 * Runs one tick of a job while holding its lock.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function run_tick( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		// Idempotency: ticking a finished job returns its terminal state.
		if ( 'running' !== $job['status'] ) {
			return $this->job_response( $job_id, $job );
		}

		$stopped_message = $this->hidden_document_message( $job ) ?? $this->overtaken_message( $job_id, $job );
		if ( null !== $stopped_message ) {
			$job['status']  = 'error';
			$job['message'] = $stopped_message;
			$this->save_job( $job_id, $job );

			return $this->job_response( $job_id, $job );
		}

		if ( 'pages' === $job['phase'] ) {
			return $this->tick_pages( $notion, $job_id, $job );
		}
		if ( 'properties' === $job['phase'] ) {
			return $this->tick_properties( $notion, $job_id, $job );
		}
		if ( 'views' === $job['phase'] ) {
			return $this->tick_views( $notion, $job_id, $job );
		}
		if ( 'relations' === $job['phase'] ) {
			return $this->tick_relations( $notion, $job_id, $job );
		}
		if ( 'content' === $job['phase'] ) {
			return $this->tick_content( $notion, $job_id, $job );
		}
		return $this->tick_rows( $notion, $job_id, $job );
	}

	/**
	 * Rows phase of a tick: imports one page of rows of the first data
	 * source still waiting. A source that turns out empty hands over to the
	 * next one in the same tick, so a tick that writes nothing means the
	 * import is stuck.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_rows( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$deadline = $this->tick_deadline();
		$importer = new Importer();

		while ( array() !== $job['sources'] ) {
			list( $data_source_id, $collection_id, $updating ) = $job['sources'][0];

			// A newer import of this collection took it over, and the rows
			// are its to stamp now.
			if ( get_post_meta( (int) $collection_id, Importer::META_COLLECTION_RUN, true ) !== $job_id ) {
				array_shift( $job['sources'] );
				$job['cursor']  = null;
				$job['queried'] = 0;
				continue;
			}

			$response = $notion->query( (string) $data_source_id, self::TICK_PAGE_SIZE, empty( $job['cursor'] ) ? null : (string) $job['cursor'] );
			if ( is_wp_error( $response ) ) {
				// Leave status=running so the client can retry the same
				// tick after backing off.
				$this->save_job( $job_id, $job );
				return $response;
			}

			$results        = is_array( $response['results'] ?? null ) ? $response['results'] : array();
			$has_more       = ! empty( $response['has_more'] ) && ! empty( $response['next_cursor'] );
			$report         = new Report( $job['skipped'] );
			$rows           = $importer->import_rows( (int) $collection_id, $results, $report, $job_id );
			$before         = $job['skipped'];
			$job['skipped'] = $report->to_array();
			// Nothing was left out, so it's a note, and one per job is enough.
			if ( $rows['people_by_name'] && ! in_array( 'people_by_name', array_column( $job['notes'] ?? array(), 'reason' ), true ) ) {
				$job['notes'][] = array(
					'collection_id' => (int) $collection_id,
					'collection'    => (string) get_post_field( 'post_title', (int) $collection_id ),
					'property'      => '',
					'reason'        => 'people_by_name',
				);
			}

			// Notion stops at a number of rows, and says so.
			if ( 'incomplete' === ( $response['request_status']['type'] ?? '' ) && ! in_array( array( (int) $collection_id, 'rows_limit' ), array_map( static fn( array $note ): array => array( $note['collection_id'] ?? 0, $note['reason'] ), $job['notes'] ?? array() ), true ) ) {
				$job['notes'][] = array(
					'collection_id' => (int) $collection_id,
					'collection'    => (string) get_post_field( 'post_title', (int) $collection_id ),
					'property'      => '',
					'reason'        => 'rows_limit',
				);
			}

			$state             = $this->load_content_state( $job_id );
			$state['queue']    = array_merge( $state['queue'], $rows['content'] );
			$state['identity'] = array_merge( $state['identity'], $importer->rows_needing_identity() );
			$index             = self::collection_index( $job, (int) $collection_id );
			foreach ( $importer->pending_links() as $link ) {
				$state['links'][] = $link + array(
					'collection_id' => (int) $collection_id,
					'owner'         => $index,
					'cursor'        => null,
				);
			}
			foreach ( $importer->pending_files() as $value ) {
				$state['files'][] = $value + array(
					'owner'  => $index,
					'files'  => null,
					'ids'    => array(),
					'trying' => false,
				);
			}
			if ( null !== $index ) {
				// Lets the content phase count each row for its collection.
				foreach ( $rows['content'] as $row_id ) {
					$state['owners'][ $row_id ] = $index;
				}
				$own                          = $job['collections'][ $index ];
				$own['processed']            += count( $rows['seen'] );
				$own['created']              += count( $rows['created'] );
				$own['updated']              += count( $rows['updated'] );
				$own['content_total']        += count( $rows['content'] );
				$own['skipped']               = self::add_counts( $own['skipped'], self::report_gain( $before, $job['skipped'] ) );
				$job['collections'][ $index ] = $own;
			}
			$this->save_content_state( $job_id, $state );

			$job['processed']     += count( $rows['seen'] );
			$job['queried']       += count( $results );
			$job['created']       += count( $rows['created'] );
			$job['updated']       += count( $rows['updated'] );
			$job['content_total'] += count( $rows['content'] );
			$job['cursor']         = $has_more ? (string) $response['next_cursor'] : null;
			if ( ! $has_more ) {
				array_shift( $job['sources'] );
				$state['templates'][] = array(
					'data_source_id' => (string) $data_source_id,
					'collection_id'  => (int) $collection_id,
					'found'          => array(),
					'cursor'         => null,
					'listed'         => false,
					'takes_default'  => Importer::takes_default_template( (int) $collection_id ),
				);
				$this->save_content_state( $job_id, $state );
				// With every row in, the rows still without an ID take the
				// next numbers.
				$importer->number_unnumbered_rows( (int) $collection_id );
				// Only a collection imported before has rows Notion may have
				// dropped since.
				if ( $updating && $job['queried'] < self::NOTION_QUERY_LIMIT ) {
					$retired         = $importer->retire_missing_rows( (int) $collection_id, $job_id );
					$job['trashed'] += $retired['trashed'];
					$job['left']    += $retired['left'];
					if ( null !== $index ) {
						$job['collections'][ $index ]['trashed'] += $retired['trashed'];
						$job['collections'][ $index ]['left']    += $retired['left'];
					}
				}
				// The next data source counts its own rows against the limit.
				$job['queried'] = 0;
			}

			if ( $has_more || array() !== $results || microtime( true ) >= $deadline ) {
				break;
			}
		}

		if ( array() === $job['sources'] ) {
			// Every row exists now, so links between them can resolve.
			$state = $this->load_content_state( $job_id );
			if ( array() !== $state['links'] ) {
				$job['phase'] = 'relations';
			} else {
				self::turn_on_sub_items( $job, $state, $importer );
				$this->save_content_state( $job_id, $state );
				$job['phase']  = 'content';
				$job['status'] = self::has_content( $state ) ? 'running' : 'done';
			}
		}
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * Properties phase of a tick: once every collection of the job exists,
	 * creates the properties that read another collection or another of
	 * these properties: relations, rollups, formulas, which can read both,
	 * then the rollups that read a formula. Then puts each collection's
	 * properties in Notion's order. What can't come in goes to the report,
	 * with why.
	 *
	 * Notion's schema doesn't say what a formula or rollup returns, and some
	 * can only come in as their values, so it first reads some rows of each
	 * data source with formulas or rollups, within the time budget.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_properties( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$state    = $this->load_content_state( $job_id );
		$importer = new Importer();
		$deadline = $this->tick_deadline();
		$worked   = false;

		foreach ( $state['schemas'] as $data_source_id => $schema ) {
			if ( isset( $state['samples'][ $data_source_id ] ) || ! self::has_calculated_properties( $schema ) ) {
				continue;
			}
			if ( $worked && microtime( true ) >= $deadline ) {
				$this->save_content_state( $job_id, $state );
				return $this->job_response( $job_id, $job );
			}
			$sample = $notion->query( (string) $data_source_id, self::FORMULA_SAMPLE_SIZE );
			$worked = true;
			if ( is_wp_error( $sample ) && ! $this->is_unreachable( $sample ) ) {
				$this->save_content_state( $job_id, $state );
				return $sample;
			}
			$state['samples'][ $data_source_id ] = is_wp_error( $sample ) ? array() : (array) ( $sample['results'] ?? array() );
		}
		// Kept, so a retry after a failure below doesn't read them again.
		$this->save_content_state( $job_id, $state );

		$sources = array();
		foreach ( $job['sources'] as list( $data_source_id, $collection_id ) ) {
			// Before the formulas, which can return a date they read.
			$importer->add_times( (int) $collection_id, $state['samples'][ $data_source_id ] ?? array() );
			$sources[ (string) $data_source_id ] = array(
				'collection_id' => (int) $collection_id,
				'schema'        => (array) ( $state['schemas'][ $data_source_id ] ?? array() ),
			);
		}

		// Rollups read through relations, and formulas can read rollups and
		// each other. A rollup can read a formula too, so one that does
		// waits for the formulas.
		$notes = $importer->create_relations( $sources, $this->linkable_collections( $importer, $sources ) );
		if ( is_wp_error( $notes ) ) {
			return $notes;
		}
		$samples = $state['samples'] ?? array();
		foreach ( array( 'rollups', 'formulas', 'rollups_after' ) as $step ) {
			$step_notes = 'formulas' === $step
				? $importer->create_formulas( $sources, $samples )
				: $importer->create_rollups( $sources, $samples, 'rollups_after' === $step );
			if ( is_wp_error( $step_notes ) ) {
				return $step_notes;
			}
			$notes = array_merge_recursive( $notes, $step_notes );
		}

		$report = new Report( $job['skipped'] );
		$titles = array();
		foreach ( $sources as $data_source_id => $source ) {
			$index = self::collection_index( $job, $source['collection_id'] );
			// A collection imported before keeps the order it has in
			// Cortext, with what Notion gained since at the end.
			if ( null === $index || ! $job['collections'][ $index ]['updating'] ) {
				$importer->order_fields( $source['collection_id'], $source['schema'] );
			}
			foreach ( $notes[ $data_source_id ] as $note ) {
				$reason = $this->report_property_note( $report, $source['collection_id'], $note, $importer, $notion, $titles );
				if ( null !== $index ) {
					$job['collections'][ $index ]['skipped'] = self::add_counts(
						$job['collections'][ $index ]['skipped'],
						array( $reason => array( $note['type'] => 1 ) )
					);
				}
			}
		}
		$job['skipped'] = $report->to_array();

		// The rows read aren't needed any more, and the schemas only by the
		// views phase.
		$job['phase']     = self::after_properties( $state );
		$state['samples'] = array();
		if ( 'rows' === $job['phase'] ) {
			$state['schemas'] = array();
		}
		$this->save_content_state( $job_id, $state );
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * The phase that follows once every property of the job exists: the
	 * views phase when a data source belongs to a database, which is where
	 * Notion keeps views, the rows phase otherwise.
	 *
	 * @param array $state Content state, with the schemas.
	 */
	private static function after_properties( array $state ): string {
		foreach ( $state['schemas'] as $schema ) {
			if ( '' !== (string) ( $schema['parent']['database_id'] ?? '' ) ) {
				return 'views';
			}
		}
		return 'rows';
	}

	/**
	 * Views phase of a tick: brings each Notion database's views into its
	 * collection as named views, now that every property exists, and notes
	 * the dashboards, which don't come in. Asks Notion for the database's
	 * views, then for each of them, within the time budget, and brings them
	 * in once every one is read; the views of a data source this import
	 * doesn't bring in are passed over.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_views( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$state    = $this->load_content_state( $job_id );
		$importer = new Importer();
		$deadline = $this->tick_deadline();
		$worked   = false;

		foreach ( $job['sources'] as list( $data_source_id, $collection_id ) ) {
			$data_source_id = (string) $data_source_id;
			$schema         = (array) ( $state['schemas'][ $data_source_id ] ?? array() );
			$database_id    = (string) ( $schema['parent']['database_id'] ?? '' );
			$progress       = $state['views'][ (string) $collection_id ] ?? array(
				'ids'      => array(),
				'listed'   => false,
				'complete' => true,
				'cursor'   => null,
				'read'     => array(),
				'done'     => '' === $database_id,
			);
			$add_notes      = static function ( array $notes ) use ( &$job, $collection_id ): void {
				foreach ( $notes as $note ) {
					$job['notes'][] = array(
						'collection_id' => (int) $collection_id,
						'collection'    => (string) get_post_field( 'post_title', (int) $collection_id ),
					) + $note;
				}
			};

			while ( ! $progress['done'] ) {
				if ( $worked && microtime( true ) >= $deadline ) {
					$state['views'][ (string) $collection_id ] = $progress;
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $this->job_response( $job_id, $job );
				}

				$response = $progress['listed']
					? $notion->view( (string) $progress['ids'][ count( $progress['read'] ) ] )
					: $notion->views( $database_id, $progress['cursor'] );
				$worked   = true;
				if ( is_wp_error( $response ) && self::is_transient( $response ) ) {
					// Kept running, so the client retries this step.
					$state['views'][ (string) $collection_id ] = $progress;
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $response;
				}

				// Any other error keeps the views as they are, or leaves that
				// view out: a view is never worth stopping the rows for.
				if ( ! $progress['listed'] ) {
					$results              = is_wp_error( $response ) ? array() : (array) ( $response['results'] ?? array() );
					$progress['ids']      = array_merge( $progress['ids'], array_column( $results, 'id' ) );
					$progress['complete'] = $progress['complete'] && ! is_wp_error( $response );
					$progress['cursor']   = ! is_wp_error( $response ) && ! empty( $response['has_more'] ) ? ( $response['next_cursor'] ?? null ) : null;
					$progress['listed']   = null === $progress['cursor'];
				} else {
					$view_data_source   = is_wp_error( $response ) ? null : (string) ( $response['data_source_id'] ?? '' );
					$progress['read'][] = $view_data_source === $data_source_id ? $response : null;
					if ( null === $view_data_source ) {
						$add_notes(
							array(
								array(
									'property' => '',
									'type'     => '',
									'reason'   => 'view_unreadable',
								),
							)
						);
					} elseif ( '' === $view_data_source ) {
						// A dashboard shows no data source of its own.
						$add_notes(
							array(
								array(
									'property' => (string) ( $response['name'] ?? '' ),
									'type'     => (string) ( $response['type'] ?? '' ),
									'reason'   => 'view_not_imported',
								),
							)
						);
					}
				}
				// A list Notion didn't give whole leaves the views as they are,
				// so there's nothing to read.
				$progress['done'] = $progress['listed'] && ( ! $progress['complete'] || count( $progress['read'] ) === count( $progress['ids'] ) );
				if ( $progress['done'] ) {
					if ( $progress['complete'] ) {
						$sub_items = Importer::sub_items_property( array_filter( $progress['read'] ) );
						if ( '' !== $sub_items ) {
							$state['sub_items'][ (string) $collection_id ] = $sub_items;
						}
						$add_notes( $importer->apply_views( (int) $collection_id, array_values( array_filter( $progress['read'] ) ), $progress['ids'], $schema ) );
					}
					// Not needed once the views are in.
					$progress['ids']  = array();
					$progress['read'] = array();
				}
			}
			$state['views'][ (string) $collection_id ] = $progress;
		}

		// The schemas and the views' progress aren't needed any more.
		$state['schemas'] = array();
		$state['views']   = array();
		$this->save_content_state( $job_id, $state );
		$job['phase'] = 'rows';
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * The phase that follows once every collection of the job exists: the
	 * properties phase when a schema has properties that read another
	 * collection, what follows the properties phase otherwise.
	 *
	 * @param array $state Content state, with the schemas.
	 */
	private static function next_after_collections( array $state ): string {
		foreach ( $state['schemas'] as $schema ) {
			$types = array_column( (array) ( $schema['properties'] ?? array() ), 'type' );
			if ( array_intersect( $types, Importer::PROPERTIES_PHASE_TYPES ) ) {
				return 'properties';
			}
		}
		return self::after_properties( $state );
	}

	/**
	 * Relations phase of a tick: links each row to the rows its Notion
	 * relations point to, now that every row of the import exists. A list
	 * Notion cut short is fetched in full first, which can take several
	 * requests and several ticks. Writing links shares the time budget with
	 * the requests.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_relations( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$state    = $this->load_content_state( $job_id );
		$deadline = $this->tick_deadline();
		$worked   = false;
		$importer = new Importer();

		while ( array() !== $state['links'] ) {
			if ( $worked && microtime( true ) >= $deadline ) {
				break;
			}
			$worked = true;
			$link   = $state['links'][0];

			// Writing a link fills in the other side too, so a collection
			// that can't follow Notion keeps its links as they are.
			if ( ! $this->can_follow_notion( (int) get_post_meta( (int) $link['field_id'], 'related_collection_id', true ) ) ) {
				array_shift( $state['links'] );
				continue;
			}

			if ( null === $link['more'] ) {
				$changed  = $importer->import_relation( (int) $link['row_id'], (int) $link['field_id'], $link['page_ids'] );
				$again    = is_wp_error( $changed ) && empty( $link['again'] );
				$left_out = $again ? 0 : $importer->links_left_out();
				if ( $left_out > 0 ) {
					$this->owner = $link['owner'];
					$this->add_loss( $job, Report::RELATION_LINK_NOT_IMPORTED, 'relation', (int) ( $link['collection_id'] ?? $link['row_id'] ), '', '', (string) get_post_field( 'post_title', (int) $link['field_id'] ), $left_out );
					$this->owner = null;
				}
				if ( $again ) {
					// It may only fit once the other links are in, like two
					// rows that swapped places in a hierarchy.
					$state['links'][] = array( 'again' => true ) + $link;
				} elseif ( is_wp_error( $changed ) ) {
					$this->owner = $link['owner'];
					$this->add_loss( $job, Report::SAVE_FAILED, 'relation', (int) $link['row_id'], Report::CAUSE_SAVE_ERROR, $changed->get_error_message() );
					$this->owner = null;
				} elseif ( $changed && empty( $link['counted'] ) && ! in_array( (int) $link['row_id'], $state['relinked'], true ) ) {
					// A row whose only change in Notion is its links counts
					// as updated, once.
					$state['relinked'][] = (int) $link['row_id'];
					++$job['updated'];
					if ( null !== $link['owner'] ) {
						++$job['collections'][ $link['owner'] ]['updated'];
					}
				}
				array_shift( $state['links'] );
				continue;
			}

			$response = $notion->property_items(
				(string) get_post_meta( (int) $link['row_id'], Importer::META_ROW_PAGE_ID, true ),
				(string) $link['more'],
				$link['cursor']
			);
			if ( is_wp_error( $response ) ) {
				if ( ! $this->is_unreachable( $response ) ) {
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $response;
				}
				// Keep the links that came with the row.
				$state['links'][0]['more'] = null;
				continue;
			}

			$page_ids = array();
			foreach ( (array) ( $response['results'] ?? array() ) as $item ) {
				if ( isset( $item['relation']['id'] ) ) {
					$page_ids[] = (string) $item['relation']['id'];
				}
			}
			// The first page starts the list over, since it repeats the
			// links the row came with.
			$state['links'][0]['page_ids'] = null === $link['cursor'] ? $page_ids : array_merge( $link['page_ids'], $page_ids );
			if ( ! empty( $response['has_more'] ) && ! empty( $response['next_cursor'] ) ) {
				$state['links'][0]['cursor'] = (string) $response['next_cursor'];
			} else {
				$state['links'][0]['more'] = null;
			}
		}

		if ( array() === $state['links'] ) {
			self::turn_on_sub_items( $job, $state, $importer );
			$job['phase']  = 'content';
			$job['status'] = self::has_content( $state ) ? 'running' : 'done';
		}
		$this->save_content_state( $job_id, $state );
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * Turns on the sub-items of the collections whose views nest them in
	 * Notion, now that their links are in, and notes the ones that stay as
	 * plain relations.
	 *
	 * @param array    $job      Job state.
	 * @param array    $state    Content state.
	 * @param Importer $importer Importer.
	 */
	private static function turn_on_sub_items( array &$job, array &$state, Importer $importer ): void {
		foreach ( $state['sub_items'] as $collection_id => $property_id ) {
			$reason = $importer->turn_on_sub_items( (int) $collection_id, (string) $property_id );
			if ( '' !== $reason ) {
				$job['notes'][] = array(
					'collection_id' => (int) $collection_id,
					'collection'    => (string) get_post_field( 'post_title', (int) $collection_id ),
					'property'      => '',
					'reason'        => $reason,
				);
			}
		}
		$state['sub_items'] = array();
	}

	/**
	 * Pages phase of a tick, for a page import. Takes the pages waiting in
	 * line one at a time: fetches the page, its icon and cover, and its
	 * whole block tree, then looks up the databases on it. Once all that is
	 * in, it creates a document for every child page and a collection for
	 * every data source of those databases, in the order they sit on the
	 * page, and queues them: child pages for this phase, collections for
	 * the rows phase, and the page itself for the content phase, which
	 * writes it from the tree kept until then in an option of the job. Like the content phase
	 * it works until the time budget runs out and saves where it stopped.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_pages( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$state    = $this->load_content_state( $job_id );
		$deadline = $this->tick_deadline();
		$worked   = false;
		$importer = new Importer();

		while ( true ) {
			if ( null === $state['page'] ) {
				if ( array() === $state['pages'] ) {
					// Rows holding documents come back to this phase, but
					// the tree only needs sweeping the first time.
					if ( 'page' === $job['kind'] && $job['updating'] && $job['complete'] && empty( $state['swept'] ) ) {
						$job['trashed'] += $importer->trash_missing_pages( (int) $job['document_id'], $job_id );
						$state['swept']  = true;
					}
					$job['phase'] = array() === $job['sources'] ? 'content' : self::next_after_collections( $state );
					break;
				}

				$item = $state['pages'][0];
				if ( 'identity' === $item[0] ) {
					// A collection's icon and cover, from its database.
					if ( $worked && microtime( true ) >= $deadline ) {
						break;
					}
					$this->owner = self::collection_index( $job, (int) $item[1] );
					$this->add_identity_losses( $job, (int) $item[1], $importer->apply_identity( (int) $item[1], $item[2], $item[3] ) );
					$this->owner = null;
					$worked      = true;
					array_shift( $state['pages'] );
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					continue;
				}

				$state['page']  = self::new_page_state( (int) $item[2], (string) $item[1] );
				$state['page'] += array(
					// The page's icon and cover, once known and until applied.
					'identity' => $item[3] ?? null,
					'edited'   => (string) ( $item[4] ?? '' ),
					'info'     => isset( $item[3] ),
					'lookups'  => null,
					'found'    => array(),
					// The row a page inside a row answers to.
					'owner'    => $item[5] ?? null,
				);
			}

			$page = &$state['page'];

			if ( ! $page['info'] ) {
				if ( $worked && microtime( true ) >= $deadline ) {
					break;
				}
				$response = $notion->page( (string) $page['root'] );
				$worked   = true;
				if ( is_wp_error( $response ) ) {
					if ( ! $this->is_unreachable( $response ) ) {
						$this->save_content_state( $job_id, $state );
						$this->save_job( $job_id, $job );
						return $response;
					}
					// Gone or no longer shared: the document keeps its
					// title and nothing more, and what's under it can't
					// be told apart from what Notion deleted.
					$this->add_loss( $job, Report::UNREADABLE, 'page', (int) $item[2], self::unreadable_cause( $response, $job ) );
					$job['complete'] = false;
					unset( $page );
					array_shift( $state['pages'] );
					$state['page'] = null;
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					continue;
				}
				$page['identity'] = self::identity_of( $response );
				$page['edited']   = (string) ( $response['last_edited_time'] ?? '' );
				$page['info']     = true;
				$this->save_content_state( $job_id, $state );
			}

			if ( null !== $page['identity'] ) {
				if ( $worked && microtime( true ) >= $deadline ) {
					break;
				}
				// Like a row's, a page's icon and cover follow Notion once
				// the page was edited there.
				$document_id = (int) $page['row_id'];
				if ( $importer->note_edited_time( $document_id, $page['edited'] ) ) {
					$icon  = $page['identity']['icon'];
					$cover = $page['identity']['cover'];
					if ( $importer->follow_notion_identity( $document_id, '', null === $icon, null === $cover ) && $job['updating'] ) {
						self::count_update( $job, $document_id );
					}
					if ( null !== $icon || null !== $cover ) {
						$this->add_identity_losses( $job, $document_id, $importer->apply_identity( $document_id, $icon, $cover ) );
					}
				}
				$worked           = true;
				$page['identity'] = null;
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
			}

			$fetched = $this->fetch_tree( $notion, $page, $job, $deadline, $worked );
			if ( is_wp_error( $fetched ) ) {
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				return $fetched;
			}
			if ( ! $fetched ) {
				break;
			}

			// The tree waits for the content phase, so its files are copied
			// now, while their links still work.
			if ( ! $this->copy_page_files( $job_id, $state, $page, $job, $deadline, $worked ) ) {
				break;
			}

			$looked = $this->look_up_databases( $notion, $page, $deadline, $worked );
			if ( is_wp_error( $looked ) ) {
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				return $looked;
			}
			if ( ! $looked ) {
				break;
			}

			$tree = $this->block_tree( $page, (string) $page['root'] );
			$this->place_children( $tree, $page, $state, $job, $importer, $job_id );
			$this->save_page_blocks( $job_id, (int) $page['row_id'], $tree );
			$state['queue'][] = (int) $page['row_id'];
			++$job['content_total'];

			unset( $page );
			array_shift( $state['pages'] );
			$state['page'] = null;
			// Save right away: a retried tick must not create the same
			// documents twice.
			$this->save_content_state( $job_id, $state );
			$this->save_job( $job_id, $job );
		}

		unset( $page );
		$this->save_content_state( $job_id, $state );
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * Asks Notion about the databases in a page or row: each one's data
	 * sources, and the first view of one linked inline, which
	 * `place_children()` reads from `$page['found']`.
	 *
	 * @param Source $notion   Where the content comes from.
	 * @param array  $page     Page state with its fetched blocks; keeps the
	 *                         lookups left and what they found.
	 * @param float  $deadline When the tick's time is up.
	 * @param bool   $worked   Whether the tick did something yet.
	 * @return bool|WP_Error Whether every lookup is done, or the error to
	 *                       retry the tick with.
	 */
	private function look_up_databases( Source $notion, array &$page, float $deadline, bool &$worked ): bool|WP_Error {
		if ( null === ( $page['lookups'] ?? null ) ) {
			$page['lookups'] = array();
			$page['found']   = array();
			foreach ( $page['blocks'] as $block ) {
				if ( 'child_database' === $block['type'] ) {
					$page['lookups'][] = array( 'databases', (string) $block['id'] );
				}
			}
		}

		while ( array() !== $page['lookups'] ) {
			if ( $worked && microtime( true ) >= $deadline ) {
				return false;
			}
			list( $kind, $id ) = $page['lookups'][0];
			$response          = self::look_up( $notion, $kind, $id );
			$worked            = true;
			$is_view           = in_array( $kind, array( 'view_list', 'views' ), true );
			// A view is never worth stopping the page for: only a
			// transient error is retried.
			if ( is_wp_error( $response ) && ( $is_view ? self::is_transient( $response ) : ! $this->is_unreachable( $response ) ) ) {
				return $response;
			}
			array_shift( $page['lookups'] );
			// A database the integration can't open, such as a linked
			// view of one it can't see, keeps its title on the page.
			if ( is_wp_error( $response ) ) {
				continue;
			}
			if ( 'databases' === $kind ) {
				$sources = array();
				foreach ( (array) ( $response['data_sources'] ?? array() ) as $source ) {
					if ( isset( $source['id'] ) ) {
						$sources[]         = (string) $source['id'];
						$page['lookups'][] = array( 'data_sources', (string) $source['id'] );
					}
				}
				$page['found'][ $id ] = array(
					'is_inline'    => ! empty( $response['is_inline'] ),
					'data_sources' => $sources,
					'icon'         => is_array( $response['icon'] ?? null ) ? $response['icon'] : null,
					'cover'        => is_array( $response['cover'] ?? null ) ? $response['cover'] : null,
					'view'         => null,
				);
			} elseif ( 'view_list' === $kind ) {
				$first = (string) ( $response['results'][0]['id'] ?? '' );
				if ( '' !== $first ) {
					$page['lookups'][] = array( 'views', $first );
				}
			} elseif ( 'views' === $kind ) {
				$database_id = (string) ( $response['parent']['database_id'] ?? '' );
				if ( isset( $page['found'][ $database_id ] ) ) {
					$page['found'][ $database_id ]['view'] = array_intersect_key( $response, array_flip( array( 'name', 'type', 'data_source_id', 'filter', 'sorts', 'configuration' ) ) );
				}
			} else {
				$page['found'][ $id ] = $response;
				// A database linked inline shows a data source another
				// database keeps, through a view of its own: its first.
				$owner = (string) ( $response['parent']['database_id'] ?? '' );
				foreach ( $page['found'] as $database_id => $database ) {
					if ( ! empty( $database['is_inline'] ) && $database_id !== $owner && in_array( $id, (array) ( $database['data_sources'] ?? array() ), true ) ) {
						$page['lookups'][] = array( 'view_list', (string) $database_id );
					}
				}
			}
		}
		return true;
	}

	/**
	 * Creates the documents nested in a page, walking its block tree in
	 * page order, and marks each child page and database block with what
	 * it became, so the page's content can link to them. When the page was
	 * imported before, a child page or database that came in then is
	 * updated and moved here instead, unless it's in Trash, archived or
	 * locked, and each one that's there is stamped with the run, so the run
	 * can tell at the end what Notion deleted.
	 *
	 * @param array    $blocks   Block tree, marked in place.
	 * @param array    $page     Page state with the databases it found.
	 * @param array    $state    Content state; queues new pages.
	 * @param array    $job      Job state; queues new data sources.
	 * @param Importer $importer Importer.
	 * @param string   $run_id   Id of the run.
	 */
	private function place_children( array &$blocks, array $page, array &$state, array &$job, Importer $importer, string $run_id ): void {
		$parent_id = (int) $page['row_id'];
		// What the import answers for here: the page it started from, or
		// the row the page sits in.
		$owner = (int) ( $page['owner'] ?? $job['document_id'] );
		foreach ( $blocks as &$block ) {
			$type = (string) $block['type'];

			if ( 'child_page' === $type ) {
				$title       = (string) ( $block['child_page']['title'] ?? '' );
				$document_id = $job['updating'] ? $importer->find_page( (string) $block['id'], $owner ) : 0;
				if ( $document_id > 0 ) {
					$block['child_page']['cortext_document'] = $document_id;
					if ( ! $this->can_follow_notion( $document_id ) ) {
						// Left as it is, with what's under it.
						continue;
					}
					if ( $importer->update_page( $document_id, $title, $parent_id, $block['last_edited_time'] ?? '' ) ) {
						self::count_update( $job, $document_id );
					}
				} else {
					$document_id = $importer->create_page( $title, (string) $block['id'], $parent_id, $block['created_time'] ?? '', $block['last_edited_time'] ?? '' );
					if ( is_wp_error( $document_id ) ) {
						$this->add_save_failed( $job, $parent_id, $title, $document_id );
						continue;
					}
					$block['child_page']['cortext_document'] = $document_id;
					++$job['created'];
				}
				$importer->stamp( $document_id, $run_id, $owner );
				$state['pages'][] = isset( $page['owner'] )
					? array( 'page', (string) $block['id'], $document_id, null, '', $owner )
					: array( 'page', (string) $block['id'], $document_id );
				++$job['processed'];
				continue;
			}

			if ( 'child_database' === $type ) {
				$database = $page['found'][ (string) $block['id'] ] ?? null;
				if ( null === $database ) {
					continue;
				}
				$collections = array();
				foreach ( $database['data_sources'] as $data_source_id ) {
					$schema = $page['found'][ $data_source_id ] ?? null;
					if ( null === $schema ) {
						continue;
					}
					// A database linked on the page shows a data source
					// another database keeps: it brings in no collection of
					// its own.
					if ( (string) ( $schema['parent']['database_id'] ?? '' ) !== (string) $block['id'] ) {
						$block['child_database']['cortext_data_source'] = $data_source_id;
						if ( self::SOURCE_EXPORT === ( $job['source'] ?? '' ) ) {
							$this->add_loss( $job, Report::VIEWS_NOT_IN_EXPORT, 'view', $parent_id, '' );
						}
						continue;
					}
					$existing = $job['updating'] ? $importer->find_collection( $data_source_id, $owner ) : 0;
					if ( $existing > 0 && ! $this->can_follow_notion( $existing ) ) {
						$collections[] = $existing;
						continue;
					}
					$report        = new Report( $job['skipped'] );
					$collection_id = $existing > 0
						? $importer->update_collection( $existing, $schema, $report )
						: $importer->create_collection( $schema, $report, $parent_id );
					if ( is_wp_error( $collection_id ) ) {
						// The half-built collection is gone, so its
						// properties aren't reported, only that it failed.
						$this->add_save_failed( $job, $parent_id, $this->data_source_title( $schema ), $collection_id );
						continue;
					}
					if ( $existing <= 0 ) {
						++$job['created'];
					} elseif ( $importer->move_under( $collection_id, $parent_id ) ) {
						self::count_update( $job, $collection_id );
					}
					++$job['processed'];
					// This run writes its rows; a newer import of the
					// collection takes them over.
					$importer->begin_run( $collection_id, $run_id );
					$importer->stamp( $collection_id, $run_id, $owner );
					$job['skipped']                      = $report->to_array();
					$collections[]                       = $collection_id;
					$job['sources'][]                    = array( $data_source_id, $collection_id, $existing > 0 );
					$state['schemas'][ $data_source_id ] = $schema;
					if ( null !== $database['icon'] || null !== $database['cover'] ) {
						$state['pages'][] = array( 'identity', $collection_id, $database['icon'], $database['cover'] );
					}
				}
				$block['child_database']['cortext_collections'] = $collections;
				$block['child_database']['cortext_inline']      = $database['is_inline'];

				// A database of its own shows its collection's view.
				$view = $database['view'] ?? null;
				if ( null !== $view && isset( $block['child_database']['cortext_data_source'] ) ) {
					$block['child_database']['cortext_view'] = $view;
					// What the view needs to name its properties.
					$block['child_database']['cortext_properties'] = array_map(
						static fn( $prop ): array => array(
							'id'   => (string) ( $prop['id'] ?? '' ),
							'type' => (string) ( $prop['type'] ?? '' ),
						),
						(array) ( $page['found'][ $block['child_database']['cortext_data_source'] ]['properties'] ?? array() )
					);
				}
				continue;
			}

			if ( array() !== $block['children'] ) {
				$this->place_children( $block['children'], $page, $state, $job, $importer, $run_id );
			}
		}
	}

	/**
	 * Reads what a page's lookup names: a database, a data source, the first
	 * of a database's views, or one view.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $kind   `databases`, `data_sources`, `view_list` or `views`.
	 * @param string $id     What to read.
	 * @return array|WP_Error
	 */
	private static function look_up( Source $notion, string $kind, string $id ) {
		switch ( $kind ) {
			case 'databases':
				return $notion->database( $id );
			case 'data_sources':
				return $notion->data_source( $id );
			case 'view_list':
				return $notion->views( $id, null, 1 );
			default:
				return $notion->view( $id );
		}
	}

	/**
	 * Counts a page or collection as updated, once however many of its parts
	 * changed.
	 *
	 * @param array $job         Job state.
	 * @param int   $document_id Page or collection.
	 */
	private static function count_update( array &$job, int $document_id ): void {
		if ( ! in_array( $document_id, $job['touched'], true ) ) {
			$job['touched'][] = $document_id;
			++$job['updated'];
		}
	}

	/**
	 * Whether an import may update a page or collection an earlier import
	 * made: it isn't in Trash, archived or locked, and the user can edit it.
	 *
	 * @param int $document_id Page or collection.
	 */
	private function can_follow_notion( int $document_id ): bool {
		return Documents::is_live_status( (string) get_post_status( $document_id ) )
			&& ! DocumentFreeze::is_frozen( $document_id )
			&& current_user_can( 'edit_post', $document_id );
	}

	/**
	 * Whether another import is bringing in the collection's rows, so they
	 * may not all exist yet: every row is in once it writes links or
	 * content. Linking waits for the next import then.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private function rows_pending_elsewhere( int $collection_id ): bool {
		$other = $this->load_job( (string) get_post_meta( $collection_id, Importer::META_COLLECTION_RUN, true ) );
		return null !== $other
			&& 'running' === $other['status']
			&& ! in_array( $other['phase'], array( 'relations', 'content' ), true );
	}

	/**
	 * Content phase of a tick: copies the files rows' files values still
	 * need, then writes the queued documents' Notion content, until the
	 * time budget runs out. A page's tree was kept in the pages
	 * phase; a row's is fetched here, and written
	 * once all of it is in. Progress through a row is saved when the tick
	 * ends, also on an error, so a rate limit or a long page picks up where
	 * it stopped on the next tick.
	 *
	 * @param Source $notion Where the content comes from.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_content( Source $notion, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$state    = $this->load_content_state( $job_id );
		$deadline = $this->tick_deadline();
		$worked   = false;
		$importer = new Importer();
		// An export has no users to ask Notion about.
		if ( $notion instanceof Client ) {
			$importer->look_up_users_with( $notion );
		}

		$copied = $this->copy_files_values( $notion, $job_id, $job, $state, $importer, $deadline, $worked );
		if ( is_wp_error( $copied ) ) {
			return $copied;
		}
		$ready = $copied ? $this->import_templates( $notion, $job_id, $job, $state, $importer, $deadline, $worked ) : false;
		if ( is_wp_error( $ready ) ) {
			return $ready;
		}

		while ( $ready ) {
			// What the document being written leaves out also counts for
			// the collection it belongs to, if the import picked it.
			$this->owner = $state['owners'][ (int) ( $state['queue'][0] ?? 0 ) ] ?? null;
			if ( null === $state['page'] ) {
				if ( array() === $state['queue'] ) {
					$job['status'] = 'done';
					break;
				}
				if ( $worked && microtime( true ) >= $deadline ) {
					break;
				}
				$row_id = (int) $state['queue'][0];
				$blocks = $this->load_page_blocks( $job_id, $row_id );
				if ( null !== $blocks ) {
					$notes   = array();
					$links   = array();
					$skipped = $importer->import_content( $row_id, $blocks, $notes, $links );
					self::add_view_notes( $job, $notes );
					if ( ! in_array( $row_id, $state['partial'] ?? array(), true ) ) {
						$this->sweep_row( $importer, $job, $job_id, $row_id );
					}
					$this->finish_content( $job_id, $job, $state, $row_id, $skipped, $links );
					delete_option( self::blocks_option( $job_id, $row_id ) );
					$worked = true;
					continue;
				}
				$page_id       = (string) get_post_meta( $row_id, Importer::META_ROW_PAGE_ID, true );
				$state['page'] = self::new_page_state( $row_id, $page_id ) + array(
					'refetch' => '' !== $page_id && in_array( $row_id, $state['identity'], true ),
				);
			}

			if ( ! empty( $state['page']['refetch'] ) ) {
				if ( $worked && microtime( true ) >= $deadline ) {
					break;
				}
				// The row's icon or cover is a download, and the link that
				// came with the row may have expired by now.
				$response = $notion->page( (string) $state['page']['root'] );
				$worked   = true;
				if ( is_wp_error( $response ) && ! $this->is_unreachable( $response ) ) {
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $response;
				}
				// A page that's gone is counted when its content is fetched.
				if ( ! is_wp_error( $response ) ) {
					$identity = self::identity_of( $response );
					// An emoji icon came in with the row.
					$icon = 'emoji' === ( $identity['icon']['type'] ?? '' ) ? null : $identity['icon'];
					$this->add_identity_losses( $job, (int) $state['page']['row_id'], $importer->apply_identity( (int) $state['page']['row_id'], $icon, $identity['cover'] ) );
				}
				$state['page']['refetch'] = false;
				$state['identity']        = array_values( array_diff( $state['identity'], array( (int) $state['page']['row_id'] ) ) );
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
			}

			$fetched = $this->fetch_tree( $notion, $state['page'], $job, $deadline, $worked );
			if ( is_wp_error( $fetched ) ) {
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				return $fetched;
			}
			if ( ! $fetched ) {
				break;
			}

			if ( ! $this->copy_page_files( $job_id, $state, $state['page'], $job, $deadline, $worked ) ) {
				break;
			}

			$row_id = (int) $state['page']['row_id'];
			$tree   = null;
			// A row with pages or databases inside places them under it, as
			// a page does, and the pages phase brings their content in
			// before the row's, which then links to them.
			$holds   = empty( $state['page']['unreachable'] ) && self::holds_documents( $state['page']['blocks'] );
			$is_row  = ! DocumentPlacement::is_in_tree( $row_id );
			$is_full = empty( $state['page']['unreachable'] ) && empty( $state['page']['partial'] );
			// A row that no longer holds anything goes back to being fetched
			// only when it changes, unless part of it couldn't be read.
			if ( ! $holds && $is_row && $is_full ) {
				delete_post_meta( $row_id, Importer::META_ROW_HOLDS_DOCUMENTS );
			}
			if ( $holds ) {
				// What's inside belongs to the row, which a later import
				// sweeps from.
				$state['page']['owner'] = $row_id;

				$looked = $this->look_up_databases( $notion, $state['page'], $deadline, $worked );
				if ( is_wp_error( $looked ) ) {
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $looked;
				}
				if ( ! $looked ) {
					break;
				}
				$tree    = $this->block_tree( $state['page'], (string) $state['page']['root'] );
				$queued  = array( count( $state['pages'] ), count( $job['sources'] ) );
				$partial = ! empty( $state['page']['partial'] );
				$this->place_children( $tree, $state['page'], $state, $job, $importer, $job_id );
				// Only pages and collections of the row's own are fetched
				// on every import; a linked view of a database kept
				// elsewhere isn't inside the row.
				if ( $is_row && self::owns_documents( $tree ) ) {
					update_post_meta( $row_id, Importer::META_ROW_HOLDS_DOCUMENTS, '1' );
				} elseif ( $is_row && $is_full ) {
					delete_post_meta( $row_id, Importer::META_ROW_HOLDS_DOCUMENTS );
				}
				if ( array( count( $state['pages'] ), count( $job['sources'] ) ) !== $queued ) {
					$this->save_page_blocks( $job_id, $row_id, $tree );
					if ( $partial ) {
						$state['partial'][] = $row_id;
					}
					$state['page'] = null;
					$job['phase']  = 'pages';
					break;
				}
			}

			// A page Notion didn't answer for keeps the body it has.
			$notes   = array();
			$links   = array();
			$skipped = empty( $state['page']['unreachable'] )
				? $importer->import_content(
					$row_id,
					$tree ?? $this->block_tree( $state['page'], (string) $state['page']['root'] ),
					$notes,
					$links
				)
				: array();
			// Only a row's marked tree shows views, which can leave notes.
			self::add_view_notes( $job, $notes );
			if ( empty( $state['page']['unreachable'] ) && empty( $state['page']['partial'] ) ) {
				$this->sweep_row( $importer, $job, $job_id, $row_id );
			}
			$this->finish_content( $job_id, $job, $state, $row_id, $skipped, $links );
		}

		$this->save_content_state( $job_id, $state );
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * Whether the content phase has anything to do.
	 *
	 * @param array $state Content state.
	 */
	private static function has_content( array $state ): bool {
		return array() !== $state['queue'] || array() !== $state['files'] || array() !== $state['templates'];
	}

	/**
	 * Brings in the templates of each Notion database whose rows are in, as
	 * templates of its collection. Each one is a page, read like a row's:
	 * the page for its property values, then its blocks and their files.
	 * What a template leaves out is listed under its collection. A page or
	 * database inside a template isn't imported, since every row made from
	 * it would need its own.
	 *
	 * @param Source   $notion   Where the content comes from.
	 * @param string   $job_id   Job identifier.
	 * @param array    $job      Job state.
	 * @param array    $state    Content state.
	 * @param Importer $importer Importer.
	 * @param float    $deadline When the tick's time budget runs out.
	 * @param bool     $worked   Whether the tick did anything yet.
	 * @return bool|WP_Error Whether every template is in, or the error that
	 *                       stopped the tick.
	 */
	private function import_templates( Source $notion, string $job_id, array &$job, array &$state, Importer $importer, float $deadline, bool &$worked ): bool|WP_Error {
		while ( array() !== $state['templates'] ) {
			if ( $worked && microtime( true ) >= $deadline ) {
				return false;
			}
			$source        = &$state['templates'][0];
			$collection_id = (int) $source['collection_id'];
			$this->owner   = self::collection_index( $job, $collection_id );

			if ( ! $source['listed'] ) {
				$response = $notion->templates( $source['data_source_id'], $source['cursor'] );
				$worked   = true;
				if ( is_wp_error( $response ) && self::is_transient( $response ) ) {
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $response;
				}
				if ( is_wp_error( $response ) ) {
					$this->add_loss( $job, Report::UNREADABLE, 'database_template', $collection_id, self::unreadable_cause( $response, $job ) );
					$response = array();
				}
				array_push( $source['found'], ...(array) ( $response['templates'] ?? array() ) );
				$source['cursor'] = empty( $response['has_more'] ) ? null : ( $response['next_cursor'] ?? null );
				$source['listed'] = null === $source['cursor'];
				if ( $source['listed'] ) {
					// The New menu shows the newest template first, so
					// starting from the last keeps Notion's order.
					$source['found'] = array_reverse( $source['found'] );
				}
				continue;
			}

			$template = $source['found'][0] ?? null;
			if ( null === $template ) {
				unset( $source );
				array_shift( $state['templates'] );
				continue;
			}

			if ( null === $state['template'] ) {
				$page   = $notion->page( (string) ( $template['id'] ?? '' ) );
				$worked = true;
				if ( is_wp_error( $page ) && ! $this->is_unreachable( $page ) ) {
					$this->save_content_state( $job_id, $state );
					$this->save_job( $job_id, $job );
					return $page;
				}
				if ( is_wp_error( $page ) || ! $importer->needs_template( $collection_id, $page ) ) {
					if ( is_wp_error( $page ) ) {
						$this->add_loss( $job, Report::UNREADABLE, 'database_template', $collection_id, self::unreadable_cause( $page, $job ) );
					}
					array_shift( $source['found'] );
					continue;
				}
				$state['template'] = self::new_page_state( $collection_id, (string) $page['id'] ) + array( 'info' => $page );
			}

			$fetched = $this->fetch_tree( $notion, $state['template'], $job, $deadline, $worked );
			if ( true === $fetched ) {
				$fetched = $this->copy_page_files( $job_id, $state, $state['template'], $job, $deadline, $worked );
			}
			if ( true !== $fetched ) {
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				return $fetched;
			}

			if ( ! empty( $state['template']['unreachable'] ) ) {
				// Counted when its blocks were asked for.
				array_shift( $source['found'] );
				$state['template'] = null;
				continue;
			}

			$links   = array();
			$skipped = $importer->import_template(
				$collection_id,
				$state['template']['info'],
				$this->block_tree( $state['template'], (string) $state['template']['root'] ),
				$source['takes_default'] && ! empty( $template['is_default'] ),
				$links
			);
			if ( is_wp_error( $skipped ) ) {
				$this->add_loss( $job, Report::SAVE_FAILED, 'database_template', $collection_id, Report::CAUSE_SAVE_ERROR, $skipped->get_error_message(), (string) ( $template['name'] ?? '' ) );
			} else {
				$this->add_skipped( $job, $collection_id, $skipped );
				foreach ( $links as list( $kind, $page_id ) ) {
					$this->add_loss( $job, Report::LINK_NOT_IMPORTED, $kind, $collection_id, Report::CAUSE_PAGE_NOT_IMPORTED, $page_id );
				}
			}
			array_shift( $source['found'] );
			$state['template'] = null;
			$this->save_content_state( $job_id, $state );
			$this->save_job( $job_id, $job );
		}
		$this->owner = null;
		return true;
	}

	/**
	 * Copies the files of the rows' files values that weren't in the media
	 * library when the rows came in, and writes those values. Notion is asked
	 * for each row's page again, since the file links that came with the row
	 * may have expired. Like `copy_page_files`, it saves before each download
	 * so a tick that dies mid-copy doesn't copy the file twice.
	 *
	 * @param Source   $notion   Where the content comes from.
	 * @param string   $job_id   Job identifier.
	 * @param array    $job      Job state.
	 * @param array    $state    Content state.
	 * @param Importer $importer Importer.
	 * @param float    $deadline When the tick's time budget runs out.
	 * @param bool     $worked   Whether the tick did anything yet.
	 * @return bool|WP_Error Whether every value is in, or the error that
	 *                       stopped the tick.
	 */
	private function copy_files_values( Source $notion, string $job_id, array &$job, array &$state, Importer $importer, float $deadline, bool &$worked ): bool|WP_Error {
		$library = new MediaLibrary();

		while ( array() !== $state['files'] ) {
			$value       = $state['files'][0];
			$row_id      = (int) $value['row_id'];
			$this->owner = $value['owner'];

			if ( null === $value['files'] ) {
				if ( $worked && microtime( true ) >= $deadline ) {
					return false;
				}
				$response = $notion->page( (string) get_post_meta( $row_id, Importer::META_ROW_PAGE_ID, true ) );
				$worked   = true;
				if ( is_wp_error( $response ) ) {
					if ( ! $this->is_unreachable( $response ) ) {
						$this->owner = null;
						$this->save_content_state( $job_id, $state );
						$this->save_job( $job_id, $job );
						return $response;
					}
					// A page Notion no longer answers for keeps the files
					// it has.
					$state['files'] = array_values(
						array_filter( $state['files'], static fn( array $other ): bool => (int) $other['row_id'] !== $row_id )
					);
					$this->save_content_state( $job_id, $state );
					continue;
				}
				// One answer has the files of every property of the row.
				foreach ( $state['files'] as $i => $other ) {
					if ( (int) $other['row_id'] === $row_id && null === $other['files'] ) {
						$state['files'][ $i ]['files'] = self::page_property_files( $response, (string) $other['prop_id'] );
					}
				}
				$this->save_content_state( $job_id, $state );
				continue;
			}

			if ( array() !== $value['files'] ) {
				$file = (array) $value['files'][0];
				if ( $value['trying'] ) {
					$copied = $library->find( $file );
				} else {
					if ( $worked && microtime( true ) >= $deadline ) {
						return false;
					}
					$state['files'][0]['trying'] = true;
					$this->save_content_state( $job_id, $state );
					$copied = $library->copy( $file, $row_id );
					$worked = true;
				}

				if ( is_int( $copied ) && $copied > 0 ) {
					$state['files'][0]['ids'][] = $copied;
				} else {
					$this->add_file_not_copied( $job, $row_id, (string) $value['label'], $copied );
				}
				array_shift( $state['files'][0]['files'] );
				$state['files'][0]['trying'] = false;
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				continue;
			}

			$changed = $importer->write_files( $row_id, (int) $value['field_id'], $value['ids'] );
			if ( $changed && empty( $value['counted'] ) && ! in_array( $row_id, $state['relinked'], true ) ) {
				// A row whose only change in Notion is its files counts as
				// updated, once.
				$state['relinked'][] = $row_id;
				++$job['updated'];
				if ( null !== $value['owner'] ) {
					++$job['collections'][ $value['owner'] ]['updated'];
				}
			}
			array_shift( $state['files'] );
			$this->save_content_state( $job_id, $state );
			$this->save_job( $job_id, $job );
		}

		$this->owner = null;
		return true;
	}

	/**
	 * The files of one property of a Notion page.
	 *
	 * @param array  $page    Notion page object.
	 * @param string $prop_id Property id, as Notion sends it.
	 * @return array[] Notion file objects.
	 */
	private static function page_property_files( array $page, string $prop_id ): array {
		foreach ( (array) ( $page['properties'] ?? array() ) as $prop ) {
			if ( is_array( $prop ) && (string) ( $prop['id'] ?? '' ) === $prop_id ) {
				return Importer::property_files( $prop );
			}
		}
		return array();
	}

	/**
	 * Records a file of a files value that couldn't be copied, with the
	 * property's name, so the report says where it was missed.
	 *
	 * @param array        $job    Job state.
	 * @param int          $row_id Row the file belongs to.
	 * @param string       $label  Property name.
	 * @param WP_Error|int $copied What copying it answered.
	 */
	private function add_file_not_copied( array &$job, int $row_id, string $label, $copied ): void {
		// The property is named once per row, however many of its files
		// weren't copied.
		$listed                 = (array) ( $job['skipped'][ Report::FILE_NOT_COPIED ]['documents'][ $row_id ]['labels'] ?? array() );
		list( $cause, $detail ) = self::file_cause( $copied );
		$this->add_loss( $job, Report::FILE_NOT_COPIED, 'files', $row_id, $cause, $detail, in_array( $label, $listed, true ) ? '' : $label );
	}

	/**
	 * Why a file wasn't copied, as a `Report` cause and its detail. Without
	 * an error, the copy was cut short by a tick that died partway, most
	 * often over a file too big or slow for one request.
	 *
	 * @param mixed $copied What copying it answered.
	 * @return array{0:string,1:string}
	 */
	private static function file_cause( $copied ): array {
		return $copied instanceof WP_Error ? MediaLibrary::cause_of( $copied ) : array( Report::CAUSE_FILE_FAILED, '' );
	}

	/**
	 * Moves past the document whose content was just written, and saves
	 * right away: if the tick dies later on, the document isn't written
	 * twice when the import tries again.
	 *
	 * @param string         $job_id      Job identifier.
	 * @param array          $job         Job state.
	 * @param array          $state       Content state.
	 * @param int            $document_id Document whose content was written.
	 * @param array|WP_Error $skipped     What the content left out, or the
	 *                                    save error.
	 * @param array          $links       Links to Notion pages that weren't
	 *                                    imported, from
	 *                                    `BlockConverter::links()`.
	 */
	private function finish_content( string $job_id, array &$job, array &$state, int $document_id, $skipped, array $links ): void {
		if ( is_wp_error( $skipped ) ) {
			$this->add_loss( $job, Report::SAVE_FAILED, 'content', $document_id, Report::CAUSE_SAVE_ERROR, $skipped->get_error_message() );
		} else {
			$this->add_skipped( $job, $document_id, $skipped );
			// Each with the page it links to, so it can be imported later.
			foreach ( $links as list( $kind, $page_id ) ) {
				$this->add_loss( $job, Report::LINK_NOT_IMPORTED, $kind, $document_id, Report::CAUSE_PAGE_NOT_IMPORTED, $page_id );
			}
		}
		if ( null !== $this->owner ) {
			++$job['collections'][ $this->owner ]['content_done'];
		}
		unset( $state['owners'][ (int) array_shift( $state['queue'] ) ] );
		$this->owner   = null;
		$state['page'] = null;
		++$job['content_done'];
		$this->save_content_state( $job_id, $state );
		$this->save_job( $job_id, $job );
	}

	/**
	 * Fetches the rest of a page's block tree, one request after another,
	 * until it's complete or the time budget runs out. A block Notion no
	 * longer shows, like a row deleted after the rows came in or the
	 * original of a synced block on a page that isn't shared, is counted
	 * and left out.
	 *
	 * @param Source $notion    Where the content comes from.
	 * @param array  $page      In-progress page state, updated in place.
	 * @param array  $job       Job state, for the skipped counts.
	 * @param float  $deadline When to stop starting new requests.
	 * @param bool   $worked   Whether this tick did a step already; it
	 *                         always does at least one.
	 * @return bool|WP_Error True once the tree is complete, false when time
	 *                       ran out, or the error of a request to retry.
	 */
	private function fetch_tree( Source $notion, array &$page, array &$job, float $deadline, bool &$worked ) {
		while ( array() !== $page['pending'] ) {
			if ( $worked && microtime( true ) >= $deadline ) {
				return false;
			}

			$fetch                     = array_pop( $page['pending'] );
			list( $block_id, $cursor ) = $fetch;
			$parent_id                 = (string) ( $fetch[2] ?? $block_id );

			$response = $notion->children( (string) $block_id, $cursor );
			$worked   = true;
			if ( is_wp_error( $response ) ) {
				if ( $this->is_unreachable( $response ) ) {
					if ( $parent_id === $page['root'] ) {
						$page['unreachable'] = true;
					}
					// What's under this block can't be told apart from what
					// Notion deleted, so nothing under the page is swept.
					$page['partial'] = true;
					if ( 'pages' === $job['phase'] ) {
						// A child page under this block can't be seen, so
						// it can't be told apart from one Notion deleted.
						$job['complete'] = false;
					}
					$type = $parent_id === $page['root']
						? 'page'
						: (string) ( $page['blocks'][ $parent_id ]['type'] ?? 'unsupported' );
					if ( 'meeting_notes_section' === $type ) {
						$type = 'meeting_notes';
					}
					$this->add_loss( $job, Report::UNREADABLE, $type, (int) $page['row_id'], self::unreadable_cause( $response, $job ) );
					continue;
				}
				// Put the request back so the retried tick repeats it.
				$page['pending'][] = $fetch;
				return $response;
			}

			$this->add_fetched_children( $page, $parent_id, $response, (string) $block_id );
		}
		return true;
	}

	/**
	 * Copies the files Notion hosts in a page's fetched blocks into the
	 * media library, one at a time until the time budget runs out, and
	 * marks each block with its copy (`cortext_attachment`), or a callout's
	 * Notion icon with its drawing (`cortext_svg`). A file that
	 * can't be copied is counted as `media` and its block keeps Notion's
	 * address.
	 *
	 * The file is marked as in flight and saved before the download. A
	 * tick that finds that mark was preceded by one that died halfway, for
	 * instance on a file too big to handle in one request. It takes the
	 * copy if that tick got to make it and counts the file as not copied
	 * otherwise, instead of trying again without end.
	 *
	 * @param string $job_id   Job identifier.
	 * @param array  $state    Content state, saved as the copies advance.
	 * @param array  $page     The page's state within `$state`, updated in
	 *                         place.
	 * @param array  $job      Job state, for the skipped counts.
	 * @param float  $deadline When to stop starting new downloads.
	 * @param bool   $worked   Whether this tick did a step already; it
	 *                         always does at least one.
	 * @return bool True once every file is done, false when time ran out.
	 */
	private function copy_page_files( string $job_id, array &$state, array &$page, array &$job, float $deadline, bool &$worked ): bool {
		if ( null === $page['media'] ) {
			$page['media'] = array();
			foreach ( $page['blocks'] as $id => $block ) {
				if ( array() !== self::file_path( $block ) ) {
					$page['media'][] = (string) $id;
				}
			}
		}

		$library = new MediaLibrary();
		while ( array() !== $page['media'] ) {
			$id   = (string) $page['media'][0];
			$path = self::file_path( $page['blocks'][ $id ] );
			$file = $page['blocks'][ $id ];
			foreach ( $path as $key ) {
				$file = $file[ $key ];
			}
			$file        = (array) $file;
			$interrupted = $id === $page['trying'];

			$native = NativeIcons::is_native( $file );

			if ( $interrupted ) {
				// Notion's own icons aren't kept anywhere until they're
				// marked on the block, so one cut short wasn't brought in.
				$copied = $native ? null : $library->find( $file );
			} else {
				if ( $worked && microtime( true ) >= $deadline ) {
					return false;
				}
				$page['trying'] = $id;
				$this->save_content_state( $job_id, $state );
				$copied = $native ? NativeIcons::fetch( $file ) : $library->copy( $file, (int) $page['row_id'] );
				$worked = true;
			}

			if ( ( is_int( $copied ) && $copied > 0 ) || is_array( $copied ) ) {
				$target = &$page['blocks'][ $id ];
				foreach ( $path as $key ) {
					$target = &$target[ $key ];
				}
				$target[ is_array( $copied ) ? 'cortext_svg' : 'cortext_attachment' ] = $copied;
				unset( $target );
			} elseif ( 'callout' !== $path[0] ) {
				// A callout icon that wasn't copied is counted as an icon
				// when the callout is converted.
				list( $cause, $detail ) = self::file_cause( $copied );
				$this->add_loss( $job, Report::FILE_NOT_COPIED, $path[0], (int) $page['row_id'], $cause, $detail );
			}
			array_shift( $page['media'] );
			$page['trying'] = null;
			$this->save_content_state( $job_id, $state );
			$this->save_job( $job_id, $job );
		}
		return true;
	}

	/**
	 * Where a block keeps a file to bring in: a file Notion hosts in a
	 * media block, or an image icon on a callout, which is copied wherever
	 * it lives since a callout can only show an icon from the media
	 * library, or one of Notion's own icons on a callout, kept as its SVG
	 * drawing. Empty when there's nothing to bring in.
	 *
	 * @param array $block Notion block object.
	 * @return string[] Keys leading to the file object within the block.
	 */
	private static function file_path( array $block ): array {
		$type = (string) ( $block['type'] ?? '' );
		if ( in_array( $type, self::FILE_BLOCK_TYPES, true ) && MediaLibrary::is_hosted( $block[ $type ] ?? null ) ) {
			return array( $type );
		}
		$icon = $block['callout']['icon'] ?? null;
		if ( 'callout' === $type && is_array( $icon ) && ( '' !== MediaLibrary::file_url( $icon ) || NativeIcons::is_native( $icon ) ) ) {
			return array( 'callout', 'icon' );
		}
		return array();
	}

	/**
	 * Takes out what Notion deleted from inside a row imported before, once
	 * its content is in. Pages are swept from the top of the import.
	 *
	 * @param Importer $importer Importer.
	 * @param array    $job      Job state; counts what went to Trash.
	 * @param string   $job_id   Job identifier, the run.
	 * @param int      $row_id   Document whose content was just written.
	 */
	private function sweep_row( Importer $importer, array &$job, string $job_id, int $row_id ): void {
		if ( $job['updating'] && $job['complete'] && ! DocumentPlacement::is_in_tree( $row_id ) ) {
			$job['trashed'] += $importer->trash_missing_under( $row_id, $job_id );
		}
	}

	/**
	 * Adds the notes the views in a document's content left, naming the
	 * collection each one shows.
	 *
	 * @param array   $job   Job state.
	 * @param array[] $notes Notes from `Importer::import_content()`.
	 */
	private static function add_view_notes( array &$job, array $notes ): void {
		foreach ( $notes as $note ) {
			$job['notes'][] = array( 'collection' => (string) get_post_field( 'post_title', (int) $note['collection_id'] ) ) + $note;
		}
	}

	/**
	 * Whether a marked block tree holds pages or collections the import
	 * placed under the document, at any depth.
	 *
	 * @param array[] $blocks Block tree marked by `place_children()`.
	 */
	private static function owns_documents( array $blocks ): bool {
		foreach ( $blocks as $block ) {
			if (
				! empty( $block['child_page']['cortext_document'] )
				|| ! empty( $block['child_database']['cortext_collections'] )
				|| self::owns_documents( (array) ( $block['children'] ?? array() ) )
			) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether fetched blocks hold a page or database of their own.
	 *
	 * @param array[] $blocks Fetched blocks, nested ones included.
	 */
	private static function holds_documents( array $blocks ): bool {
		foreach ( $blocks as $block ) {
			if ( in_array( $block['type'] ?? '', array( 'child_page', 'child_database' ), true ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * State for fetching one page's block tree.
	 *
	 * @param int    $document_id Document the page was imported as.
	 * @param string $page_id     Notion page id, or empty when unknown.
	 */
	private static function new_page_state( int $document_id, string $page_id ): array {
		return array(
			'row_id'   => $document_id,
			'root'     => $page_id,
			'pending'  => '' === $page_id ? array() : array( array( $page_id, null ) ),
			'blocks'   => array(),
			'children' => array(),
			'media'    => null,
			'trying'   => null,
		);
	}

	/**
	 * The icon and cover of a Notion page, as `apply_identity` takes them.
	 *
	 * @param array $page Notion page object.
	 * @return array{icon:array|null,cover:array|null}
	 */
	private static function identity_of( array $page ): array {
		return array(
			'icon'  => is_array( $page['icon'] ?? null ) ? $page['icon'] : null,
			'cover' => is_array( $page['cover'] ?? null ) ? $page['cover'] : null,
		);
	}

	/**
	 * Adds what didn't come across in one document to the job's report, and
	 * to the counts of the picked collection whose document is being
	 * written, if any.
	 *
	 * @param array                           $job         Job state.
	 * @param int                             $document_id Where it happened.
	 * @param array<string,array<string,int>> $skipped     Counts by `Report`
	 *                                                     reason, then kind.
	 */
	private function add_skipped( array &$job, int $document_id, array $skipped ): void {
		$report = new Report( $job['skipped'] );
		$report->add_counts( $document_id, $skipped );
		$job['skipped'] = $report->to_array();
		if ( null !== $this->owner ) {
			$job['collections'][ $this->owner ]['skipped'] = self::add_counts( $job['collections'][ $this->owner ]['skipped'], $skipped );
		}
	}

	/**
	 * Adds one thing that didn't come across, with why, to the job's report
	 * and to the counts of the picked collection being written, if any.
	 *
	 * @param array  $job         Job state.
	 * @param string $reason      `Report` reason.
	 * @param string $kind        What it was.
	 * @param int    $document_id Where it happened.
	 * @param string $cause       `Report` cause.
	 * @param string $detail      What the cause refers to.
	 * @param string $label       Name to show next to the document.
	 * @param int    $count       How many.
	 */
	private function add_loss( array &$job, string $reason, string $kind, int $document_id, string $cause, string $detail = '', string $label = '', int $count = 1 ): void {
		$report = new Report( $job['skipped'] );
		$report->add( $reason, $kind, $document_id, $count, $label, $cause, $detail );
		$job['skipped'] = $report->to_array();
		if ( null !== $this->owner ) {
			$job['collections'][ $this->owner ]['skipped'] = self::add_counts( $job['collections'][ $this->owner ]['skipped'], array( $reason => array( $kind => $count ) ) );
		}
	}

	/**
	 * Adds the icon or cover a document couldn't get, from
	 * `Importer::apply_identity()`.
	 *
	 * @param array                                  $job         Job state.
	 * @param int                                    $document_id The document.
	 * @param array<string,array{0:string,1:string}> $losses      Cause and
	 *                                                            detail by
	 *                                                            `icon` or
	 *                                                            `cover`.
	 */
	private function add_identity_losses( array &$job, int $document_id, array $losses ): void {
		foreach ( $losses as $kind => list( $cause, $detail ) ) {
			$this->add_loss( $job, Report::FILE_NOT_COPIED, $kind, $document_id, $cause, $detail );
		}
	}

	/**
	 * Adds counts by `Report` reason, then kind, to a picked collection's
	 * own counts, kept in the shape of `skipped_counts()`.
	 *
	 * @param array                           $counts A collection's counts.
	 * @param array<string,array<string,int>> $added  Counts to add.
	 * @return array<string,array{count:int,kinds:array<string,int>}>
	 */
	private static function add_counts( array $counts, array $added ): array {
		foreach ( $added as $reason => $kinds ) {
			foreach ( $kinds as $kind => $count ) {
				$counts[ $reason ]['count']          = ( $counts[ $reason ]['count'] ?? 0 ) + $count;
				$counts[ $reason ]['kinds'][ $kind ] = ( $counts[ $reason ]['kinds'][ $kind ] ?? 0 ) + $count;
			}
		}
		return $counts;
	}

	/**
	 * What a report gained between two of its states, by reason, then
	 * kind, for steps that write to the report themselves.
	 *
	 * @param array $before `Report::to_array()` before the step.
	 * @param array $after  `Report::to_array()` after it.
	 * @return array<string,array<string,int>>
	 */
	private static function report_gain( array $before, array $after ): array {
		$gain = array();
		foreach ( $after as $reason => $entry ) {
			foreach ( $entry['kinds'] as $kind => $count ) {
				$added = $count - (int) ( $before[ $reason ]['kinds'][ $kind ] ?? 0 );
				if ( $added > 0 ) {
					$gain[ $reason ][ $kind ] = $added;
				}
			}
		}
		return $gain;
	}

	/**
	 * Records a document nested in an imported page that couldn't be
	 * created, under the page it belongs in.
	 *
	 * @param array    $job       Job state.
	 * @param int      $parent_id Page the document belongs in.
	 * @param string   $title     Its title.
	 * @param WP_Error $error     Why it couldn't be created.
	 */
	private function add_save_failed( array &$job, int $parent_id, string $title, WP_Error $error ): void {
		$report = new Report( $job['skipped'] );
		$report->add( Report::SAVE_FAILED, 'document', $parent_id, 1, '' === $title ? __( '(untitled)', 'cortext' ) : $title, Report::CAUSE_SAVE_ERROR, $error->get_error_message() );
		$job['skipped'] = $report->to_array();
	}

	/**
	 * Position of a collection the import picked in the job's
	 * `collections`, or null for one a page import found.
	 *
	 * @param array $job           Job state.
	 * @param int   $collection_id Collection document ID.
	 */
	private static function collection_index( array $job, int $collection_id ): ?int {
		foreach ( $job['collections'] as $index => $collection ) {
			if ( (int) $collection['document_id'] === $collection_id ) {
				return (int) $index;
			}
		}
		return null;
	}

	/**
	 * When the current tick has to hand back to the client.
	 */
	private function tick_deadline(): float {
		/**
		 * Filters how many seconds one tick keeps fetching from Notion. It
		 * always makes at least one request.
		 *
		 * @param int $seconds Time budget per tick.
		 */
		return microtime( true ) + (float) apply_filters( 'cortext_notion_content_tick_seconds', self::CONTENT_TICK_SECONDS );
	}

	/**
	 * Records one page of fetched children and queues the fetches they
	 * need: the next page of the same parent, and the children of any
	 * block that has some.
	 *
	 * @param array  $page      In-progress page state, updated in place.
	 * @param string $parent_id Block the fetched children belong under.
	 * @param array  $response  Notion list response.
	 * @param string $fetch_id  Block whose children were fetched, when it
	 *                          differs from `$parent_id` (a synced block's
	 *                          original).
	 */
	private function add_fetched_children( array &$page, string $parent_id, array $response, string $fetch_id = '' ): void {
		$fetch_id = '' === $fetch_id ? $parent_id : $fetch_id;
		foreach ( (array) ( $response['results'] ?? array() ) as $block ) {
			if ( ! is_array( $block ) || ! isset( $block['id'], $block['type'] ) ) {
				continue;
			}
			$id   = (string) $block['id'];
			$type = (string) $block['type'];
			// The original of a synced block and its copies on the same
			// page share their nested blocks; fetch those children once.
			$seen = isset( $page['blocks'][ $id ] );

			// Keep only what conversion reads; the state is stored between
			// ticks.
			$page['blocks'][ $id ] = array(
				'id'   => $id,
				'type' => $type,
				$type  => $block[ $type ] ?? array(),
			);
			if ( 'child_page' === $type ) {
				// The page it becomes takes its dates.
				$page['blocks'][ $id ] += array(
					'created_time'     => (string) ( $block['created_time'] ?? '' ),
					'last_edited_time' => (string) ( $block['last_edited_time'] ?? '' ),
				);
			}
			$page['children'][ $parent_id ][] = $id;

			$synced_from = (string) ( $block['synced_block']['synced_from']['block_id'] ?? '' );
			if ( 'synced_block' === $type && '' !== $synced_from ) {
				// A copy of a synced block shows the original's content.
				$page['pending'][] = array( $synced_from, null, $id );
			} elseif ( 'meeting_notes' === $type ) {
				if ( ! $seen ) {
					self::add_meeting_sections( $page, $id, (array) ( $block['meeting_notes']['children'] ?? array() ) );
				}
			} elseif ( ! $seen && ! empty( $block['has_children'] ) && ! in_array( $type, self::SEPARATE_PAGE_TYPES, true ) ) {
				$page['pending'][] = array( $id, null );
			}
		}

		if ( ! empty( $response['has_more'] ) && ! empty( $response['next_cursor'] ) ) {
			$page['pending'][] = array( $fetch_id, (string) $response['next_cursor'], $parent_id );
		}
	}

	/**
	 * Nests a meeting note's sections under it, each as a
	 * `meeting_notes_section` block holding the content of the block
	 * Notion names for it, fetched like any other children.
	 *
	 * @param array  $page     Page state, updated in place.
	 * @param string $id       The `meeting_notes` block id.
	 * @param array  $sections The block's `children`, with
	 *                         `summary_block_id` and the like.
	 */
	private static function add_meeting_sections( array &$page, string $id, array $sections ): void {
		foreach ( array( 'summary', 'notes', 'transcript' ) as $section ) {
			$source = (string) ( $sections[ $section . '_block_id' ] ?? '' );
			if ( '' === $source ) {
				continue;
			}
			$section_id                    = $id . ':' . $section;
			$page['blocks'][ $section_id ] = array(
				'id'                    => $section_id,
				'type'                  => 'meeting_notes_section',
				'meeting_notes_section' => array( 'section' => $section ),
			);
			$page['children'][ $id ][]     = $section_id;
			$page['pending'][]             = array( $source, null, $section_id );
		}
	}

	/**
	 * Whether Notion answered that the block doesn't exist for this
	 * integration, as opposed to a failure worth retrying. A bad token is a
	 * 401, so it still stops the import.
	 *
	 * @param WP_Error $error Client error.
	 */
	private function is_unreachable( WP_Error $error ): bool {
		$status = (int) ( $error->get_error_data()['status'] ?? 0 );
		return 403 === $status || 404 === $status;
	}

	/**
	 * Why a page or block the source answered for couldn't be read. Notion
	 * answers 404 for what isn't shared with the integration as well as for
	 * what's gone, and 403 for what it isn't allowed to read; an export
	 * answers 404 for whatever it doesn't include.
	 *
	 * @param WP_Error $error Error from `is_unreachable()`.
	 * @param array    $job   Job state.
	 * @return string `Report` cause.
	 */
	private static function unreadable_cause( WP_Error $error, array $job ): string {
		if ( self::SOURCE_EXPORT === ( $job['source'] ?? '' ) ) {
			return Report::CAUSE_NOT_IN_EXPORT;
		}
		return 403 === (int) ( $error->get_error_data()['status'] ?? 0 ) ? Report::CAUSE_NO_ACCESS : Report::CAUSE_NOT_SHARED;
	}

	/**
	 * Collections earlier imports made of the data sources the relations of
	 * an import point to outside it, that a relation can pair with: they
	 * can follow Notion and their rows are in.
	 *
	 * @param Importer $importer Importer.
	 * @param array    $sources  The import's collections and their Notion
	 *                           schemas, keyed by data source id.
	 * @return array<string,int> Collection ids keyed by data source id.
	 */
	private function linkable_collections( Importer $importer, array $sources ): array {
		$linkable = array();
		foreach ( $sources as $source ) {
			foreach ( (array) ( $source['schema']['properties'] ?? array() ) as $prop ) {
				$target_ds = (string) ( $prop['relation']['data_source_id'] ?? '' );
				if ( '' === $target_ds || isset( $sources[ $target_ds ] ) || isset( $linkable[ $target_ds ] ) ) {
					continue;
				}
				$existing = $importer->find_collection( $target_ds );
				if ( $existing > 0 && $this->can_follow_notion( $existing ) && ! $this->rows_pending_elsewhere( $existing ) ) {
					$linkable[ $target_ds ] = $existing;
				}
			}
		}
		return $linkable;
	}

	/**
	 * Whether a Notion schema has formulas or rollups, whose rows are read
	 * for the type of their values.
	 *
	 * @param array $schema Notion data source.
	 */
	private static function has_calculated_properties( array $schema ): bool {
		return array() !== array_intersect( array( 'formula', 'rollup' ), array_column( (array) ( $schema['properties'] ?? array() ), 'type' ) );
	}

	/**
	 * Records a property the properties phase couldn't bring in, or brought
	 * in as values.
	 *
	 * @param Report               $report   The import's report.
	 * @param int|string           $key      Where it's listed: the collection,
	 *                                       or its data source in a preview.
	 * @param array                $note     Note from the properties phase.
	 * @param Importer             $importer Importer.
	 * @param Source               $notion   Where the content comes from.
	 * @param array<string,string> $titles   Titles of left-out data sources
	 *                                       read so far.
	 * @return string The reason it was recorded under.
	 */
	private function report_property_note( Report $report, int|string $key, array $note, Importer $importer, Source $notion, array &$titles ): string {
		// Formulas and rollups came in as their values; relations didn't
		// come in.
		$reason = 'relation' === $note['type'] ? Report::PROPERTY_NOT_IMPORTED : Report::VALUES_ONLY;
		$cause  = $note['reason'];
		$detail = (string) ( $note['detail'] ?? '' );
		if ( isset( $note['target'] ) ) {
			// A collection an earlier import made of the target is there,
			// but can't take links now: archived, locked, paired with
			// another copy or still bringing its rows in.
			$existing = $importer->find_collection( $note['target'] );
			$cause    = $existing > 0 ? 'relation_target_unavailable' : $cause;
			$detail   = $existing > 0 ? (string) get_post_field( 'post_title', $existing ) : $this->left_out_title( $notion, $note['target'], $titles );
		}
		$report->add( $reason, $note['type'], $key, 1, $note['property'], $cause, $detail );
		return $reason;
	}

	/**
	 * Title of a data source the import left out, so the report can name
	 * it. Empty when the source can't read it.
	 *
	 * @param Source               $notion         Where the content comes from.
	 * @param string               $data_source_id Data source id.
	 * @param array<string,string> $titles         Titles read so far.
	 */
	private function left_out_title( Source $notion, string $data_source_id, array &$titles ): string {
		if ( ! isset( $titles[ $data_source_id ] ) ) {
			$data_source               = '' === $data_source_id ? null : $notion->data_source( $data_source_id );
			$titles[ $data_source_id ] = is_array( $data_source ) ? $this->data_source_title( $data_source ) : '';
		}
		return $titles[ $data_source_id ];
	}

	/**
	 * Whether a client error may go away when the request is tried again:
	 * a rate limit, or one of the server errors the client retries
	 * (`TRANSIENT_STATUSES` in `src/components/notionImport.js`).
	 *
	 * @param WP_Error $error Client error.
	 */
	private static function is_transient( WP_Error $error ): bool {
		return in_array( (int) ( $error->get_error_data()['status'] ?? 0 ), array( 429, 500, 502, 503, 504 ), true );
	}

	/**
	 * Nests a page's fetched blocks under their parents, starting at
	 * `$parent_id`.
	 *
	 * @param array  $page      Page state with `blocks` and `children`.
	 * @param string $parent_id Block or page id.
	 * @return array[] Notion blocks with their `children`.
	 */
	private function block_tree( array $page, string $parent_id ): array {
		$tree = array();
		foreach ( $page['children'][ $parent_id ] ?? array() as $id ) {
			$block             = $page['blocks'][ $id ];
			$block['children'] = $this->block_tree( $page, (string) $id );
			$tree[]            = $block;
		}
		return $tree;
	}

	// -----------------------------------------------------------------
	// /import/{job_id}/finish
	// -----------------------------------------------------------------

	/**
	 * POST /cortext/v1/notion/import/{job_id}/finish
	 *
	 * Best-effort cleanup: deletes the job record once the client is done
	 * with it. A job still running is one the client gave up on, after an
	 * error it couldn't get past: it's stopped as an `error` with the
	 * client's `message`, so it shows in the recent imports with what it
	 * skipped so far. A 404 means the job is already gone, which the
	 * client should treat as success.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function finish( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$job_id = (string) $request->get_param( 'job_id' );
		if ( null === $this->load_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_job_not_found',
				__( 'Import job not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		// A tick still running would save the job again after it's gone.
		if ( ! $this->lock_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_busy',
				__( 'The import is still working on the previous step.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => self::BUSY_RETRY_SECONDS,
				)
			);
		}

		$job = (array) $this->load_job( $job_id );
		if ( 'running' === $job['status'] ) {
			$message        = trim( (string) $request->get_param( 'message' ) );
			$job['status']  = 'error';
			$job['message'] = '' === $message ? __( 'The import stopped before it finished.', 'cortext' ) : $message;
			$this->save_job( $job_id, $job );
		}

		// A job stopped halfway can leave pages whose content never came in.
		foreach ( $this->load_content_state( $job_id )['queue'] as $document_id ) {
			delete_option( self::blocks_option( $job_id, (int) $document_id ) );
		}
		delete_option( self::JOB_OPTION_PREFIX . $job_id );
		delete_option( self::content_option( $job_id ) );
		$this->unlock_job( $job_id );

		/**
		 * TODO: Avoid zombie jobs if something goes wrong. One simple
		 * mitigation would be to periodically find them by querying the
		 * options table and deleting those older than X.
		 *
		 * @example
		 * $wpdb->get_results("SELECT * FROM {$wpdb->options} WHERE `option_name` LIKE 'cortext_notion_import_%'")
		 */

		return new WP_REST_Response( array( 'finished' => true ), 200 );
	}

	// -----------------------------------------------------------------
	// Internals
	// -----------------------------------------------------------------

	/**
	 * The current user's saved Notion connection.
	 */
	private function connection(): Connection {
		return new Connection( get_current_user_id() );
	}

	/**
	 * Build a Notion client from the current user's saved connection, or
	 * return a WP_Error when they haven't connected Notion yet.
	 *
	 * @return Client|WP_Error Client instance, or WP_Error when not connected.
	 */
	private function client() {
		$connection = $this->connection();
		$token      = $connection->token();
		if ( null === $token ) {
			if ( $connection->needs_token() ) {
				return new WP_Error(
					'cortext_notion_secret_unreadable',
					__( 'Couldn’t read your saved Notion secret. Go to Import and paste it again.', 'cortext' ),
					array( 'status' => 400 )
				);
			}
			return new WP_Error(
				'cortext_notion_not_connected',
				__( 'Connect Notion first.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		return new Client( $token );
	}

	/**
	 * Where an import reads from: an export the current user uploaded, or
	 * Notion through their connection.
	 *
	 * @param string $export_id Uploaded export, or empty for Notion's API.
	 * @return Source|WP_Error
	 */
	private function source( string $export_id ) {
		if ( '' === $export_id ) {
			return $this->client();
		}
		$export = Export::load( $export_id );
		if ( null === $export || 'ready' !== $export->status() ) {
			return new WP_Error(
				'cortext_notion_export_not_found',
				__( 'The uploaded export is gone. Upload it again to import it.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		$export->touch();
		return new ExportSource( $export );
	}

	/**
	 * Serialise a job record into the wire shape the client renders.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state from the option store.
	 */
	private function job_response( string $job_id, array $job ): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'job_id'        => $job_id,
				'document_id'   => (int) $job['document_id'],
				'document_slug' => (string) $job['document_slug'],
				'updating'      => (bool) $job['updating'],
				'processed'     => (int) $job['processed'],
				'total'         => (int) $job['total'],
				'created'       => (int) $job['created'],
				'updated'       => (int) $job['updated'],
				'trashed'       => (int) $job['trashed'],
				'left'          => (int) $job['left'],
				'phase'         => (string) $job['phase'],
				'content_total' => (int) $job['content_total'],
				'content_done'  => (int) $job['content_done'],
				'skipped'       => (object) self::skipped_counts( $job['skipped'] ),
				'notes'         => array_values( $job['notes'] ?? array() ),
				'collections'   => array_map(
					static fn( array $collection ): array => array(
						'data_source_id' => (string) $collection['data_source_id'],
						'document_id'    => (int) $collection['document_id'],
						'document_slug'  => (string) $collection['document_slug'],
						'updating'       => (bool) $collection['updating'],
						'processed'      => (int) $collection['processed'],
						'created'        => (int) $collection['created'],
						'updated'        => (int) $collection['updated'],
						'trashed'        => (int) $collection['trashed'],
						'left'           => (int) $collection['left'],
						'content_total'  => (int) $collection['content_total'],
						'content_done'   => (int) $collection['content_done'],
						'skipped'        => (object) $collection['skipped'],
					),
					$job['collections']
				),
				'status'        => (string) $job['status'],
				'has_more'      => 'running' === $job['status'],
				'message'       => $job['message'] ?? null,
			),
			200
		);
	}

	/**
	 * A job's report without its documents, which only the recent imports
	 * list needs, so tick responses stay small.
	 *
	 * @param array $skipped `Report::to_array()`.
	 * @return array<string,array{count:int,kinds:array<string,int>}>
	 */
	private static function skipped_counts( array $skipped ): array {
		$counts = array();
		foreach ( $skipped as $reason => $entry ) {
			$counts[ $reason ] = array(
				'count' => $entry['count'],
				'kinds' => $entry['kinds'],
			);
		}
		return $counts;
	}

	/**
	 * Explains why an import stops when the collection or page it writes
	 * into is archived or trashed, or returns null while it's active.
	 *
	 * @param array $job Job state.
	 */
	private function hidden_document_message( array $job ): ?string {
		$is_page = 'page' === $job['kind'];
		$ids     = array_merge( array( (int) $job['document_id'] ), array_column( $job['collections'], 'document_id' ) );
		foreach ( array_unique( $ids ) as $document_id ) {
			$status = get_post_status( (int) $document_id );
			if ( Documents::STATUS_ARCHIVED === $status ) {
				return $is_page
					? __( 'The page was archived, so the import stopped.', 'cortext' )
					: sprintf(
						/* translators: %s: collection title */
						__( '%s was archived, so the import stopped.', 'cortext' ),
						get_post_field( 'post_title', (int) $document_id )
					);
			}
			if ( Documents::STATUS_TRASH === $status ) {
				return $is_page
					? __( 'The page was moved to Trash, so the import stopped.', 'cortext' )
					: sprintf(
						/* translators: %s: collection title */
						__( '%s was moved to Trash, so the import stopped.', 'cortext' ),
						get_post_field( 'post_title', (int) $document_id )
					);
			}
		}

		return null;
	}

	/**
	 * Explains why an import stops when a newer import of its page, or of
	 * one of the collections it picked, has started, or returns null while
	 * it's the current one. Stopping keeps it from stamping documents after
	 * the newer run did, which would make the newer run take them for
	 * deleted.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function overtaken_message( string $job_id, array $job ): ?string {
		if ( 'page' === $job['kind'] ) {
			return get_post_meta( (int) $job['document_id'], Importer::META_COLLECTION_RUN, true ) === $job_id
				? null
				: __( 'A newer import of this page started, so this one stopped.', 'cortext' );
		}
		$ids = array_merge( array( (int) $job['document_id'] ), array_column( $job['collections'], 'document_id' ) );
		foreach ( array_unique( $ids ) as $document_id ) {
			if ( get_post_meta( (int) $document_id, Importer::META_COLLECTION_RUN, true ) !== $job_id ) {
				return sprintf(
					/* translators: %s: collection title */
					__( 'A newer import of %s started, so this one stopped.', 'cortext' ),
					get_post_field( 'post_title', (int) $document_id )
				);
			}
		}

		return null;
	}

	/**
	 * The error that stops an import from updating what an earlier import
	 * of the same page or collection made, or null when it can: the user
	 * has to be able to edit it, and it can't be archived or locked.
	 *
	 * @param int  $document_id Page or collection an earlier import made.
	 * @param bool $is_page     Whether it's a page.
	 */
	private function refuse_update( int $document_id, bool $is_page ): ?WP_Error {
		// An import can pick several collections, so the message names the
		// one that stops it.
		$title = (string) get_post_field( 'post_title', $document_id );
		if ( ! current_user_can( 'edit_post', $document_id ) ) {
			return new WP_Error(
				'cortext_notion_import_forbidden',
				$is_page
					? __( 'This page was imported before, and you can’t edit it.', 'cortext' )
					/* translators: %s: collection title */
					: sprintf( __( '“%s” was imported before, and you can’t edit it.', 'cortext' ), $title ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		$message = null;
		if ( Documents::STATUS_ARCHIVED === get_post_status( $document_id ) ) {
			$message = $is_page
				? __( 'This page was imported before and is archived. Unarchive it to import it again.', 'cortext' )
				/* translators: %s: collection title */
				: sprintf( __( '“%s” was imported before and is archived. Unarchive it to import it again.', 'cortext' ), $title );
		} elseif ( DocumentFreeze::is_frozen( $document_id ) ) {
			$message = $is_page
				? __( 'This page was imported before and is locked. Unlock it to import it again.', 'cortext' )
				/* translators: %s: collection title */
				: sprintf( __( '“%s” was imported before and is locked. Unlock it to import it again.', 'cortext' ), $title );
		}

		return null === $message ? null : new WP_Error( 'cortext_notion_import_collection_blocked', $message, array( 'status' => 409 ) );
	}

	private function load_job( string $job_id ): ?array {
		$value = get_option( self::JOB_OPTION_PREFIX . $job_id, null );
		// Another user's job reads as missing.
		if ( ! is_array( $value ) || get_current_user_id() !== (int) ( $value['user_id'] ?? 0 ) ) {
			return null;
		}
		// A job started by an earlier version lacks the newer keys.
		return $value + array(
			'collections' => array(),
			'total'       => 0,
		);
	}

	/**
	 * Saves the job, and the first time it's saved stopped, adds it to the
	 * recent imports. The job's own option goes away on `/finish`, which the
	 * client may never send, so the report can't wait for it.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function save_job( string $job_id, array $job ): void {
		if ( 'running' !== $job['status'] && empty( $job['reported'] ) ) {
			ReportStore::add(
				array(
					'id'          => $job_id,
					'source'      => (string) ( $job['source'] ?? self::SOURCE_API ),
					'kind'        => (string) $job['kind'],
					'document_id' => (int) $job['document_id'],
					'status'      => (string) $job['status'],
					'message'     => $job['message'] ?? null,
					'processed'   => (int) $job['processed'],
					'updating'    => (bool) $job['updating'],
					'created'     => (int) $job['created'],
					'updated'     => (int) $job['updated'],
					'trashed'     => (int) $job['trashed'],
					'left'        => (int) $job['left'],
					'skipped'     => $job['skipped'],
				)
			);
			( new UsageStats() )->send(
				array( UsageStats::GROUP_IMPORT => array( (string) ( $job['source'] ?? self::SOURCE_API ) . '-' . $job['status'] ) )
			);
			$job['reported'] = true;
		}
		update_option( self::JOB_OPTION_PREFIX . $job_id, $job, false );
	}

	/**
	 * The pages and content phases' working state, kept apart from the job
	 * record because it holds fetched blocks and can grow large:
	 *   - pages: what the pages phase still has to do, first one first:
	 *            `['page', notion_id, document_id, identity?]` to fetch a
	 *            page and create what's nested in it, with its icon and
	 *            cover when they're known already, `['identity', document_id,
	 *            icon, cover]` to give a collection its database's look.
	 *   - queue: document ids still waiting for content, current one first.
	 *   - owners: for rows of picked collections, the collection's position
	 *            in the job's `collections`, by row id, so what the content
	 *            phase does counts for that collection too.
	 *   - schemas: the Notion schema of each data source, by id, until the
	 *            properties and views phases are done with them.
	 *   - samples: rows of each data source with formulas, by id, read in
	 *            the properties phase to find out what each formula
	 *            returns.
	 *   - views: for each collection the views phase started on, by id,
	 *            the `ids` of every view Notion listed, whether they're
	 *            all `listed` or the `cursor` to list the rest from,
	 *            whether the list came `complete`, the views `read` so far
	 *            (null for one that couldn't be read or shows another data
	 *            source) and whether the source is `done`.
	 *   - links: rows' relation values waiting to be written, as
	 *            `{ row_id, field_id, page_ids, more, cursor, owner }`, where
	 *            `more` is the Notion property id while Notion still has
	 *            links that didn't come with the row, and `owner` the
	 *            picked collection the row belongs to, and `counted` whether
	 *            the row already counts as created or updated.
	 *   - relinked: rows counted as updated because only their links or
	 *            files changed.
	 *   - files: rows' files values with files still to copy, as `{ row_id,
	 *            field_id, prop_id, label, counted, owner, files, ids,
	 *            trying }`, where `files` is null until the page is fetched
	 *            again and then holds the Notion file objects still to copy,
	 *            `ids` the copies made so far and `trying` whether the first
	 *            file's download is in flight.
	 *   - identity: rows whose icon or cover the content phase still has to
	 *            bring in, asking Notion for the page again first.
	 *   - page:  the page being fetched (`row_id` document, `root` page id,
	 *            `pending` `[block_id, cursor, parent_id?]` fetches, where
	 *            the parent differs only for synced copies, fetched `blocks`
	 *            by id, `children` ids by parent, `unreachable` once Notion
	 *            answered the page itself with a 403 or 404, the block ids
	 *            whose files are still to copy in `media` (null until the
	 *            tree is complete) and the one in flight in `trying`; for a
	 *            row in the content phase also whether it needs a `refetch`
	 *            for its icon and cover; in the pages phase also whether its
	 *            `info` is in, its `identity` still to apply, `lookups` still
	 *            to make and what they `found`), or null between pages.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function load_content_state( string $job_id ): array {
		$value = json_decode( (string) get_option( self::content_option( $job_id ), '' ), true );
		// A job started by an earlier version lacks the newer keys.
		return is_array( $value ) ? $value + self::empty_content_state() : self::empty_content_state();
	}

	/**
	 * Saves the working state as JSON, which escapes everything outside
	 * ASCII, so emoji and other text from Notion come back intact whatever
	 * the character set of the options table.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $state  Working state.
	 */
	private function save_content_state( string $job_id, array $state ): void {
		update_option( self::content_option( $job_id ), (string) wp_json_encode( $state ), false );
	}

	/**
	 * Takes the job's tick lock, or returns false while another tick holds
	 * it.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function lock_job( string $job_id ): bool {
		return Lock::take( self::lock_option( $job_id ), self::TICK_LOCK_SECONDS );
	}

	private function unlock_job( string $job_id ): void {
		Lock::release( self::lock_option( $job_id ) );
	}

	private static function lock_option( string $job_id ): string {
		return self::JOB_OPTION_PREFIX . $job_id . '_lock';
	}

	/**
	 * Keeps a page's block tree, fetched in the pages phase, until the
	 * content phase writes it.
	 *
	 * @param string $job_id      Job identifier.
	 * @param int    $document_id Document the page was imported as.
	 * @param array  $blocks      Notion blocks with their `children`.
	 */
	private function save_page_blocks( string $job_id, int $document_id, array $blocks ): void {
		update_option( self::blocks_option( $job_id, $document_id ), (string) wp_json_encode( $blocks ), false );
	}

	/**
	 * The block tree kept for a page, or null for a row, whose content is
	 * fetched in the content phase.
	 *
	 * @param string $job_id      Job identifier.
	 * @param int    $document_id Document ID.
	 */
	private function load_page_blocks( string $job_id, int $document_id ): ?array {
		$value = get_option( self::blocks_option( $job_id, $document_id ), null );
		if ( null === $value ) {
			return null;
		}
		$blocks = json_decode( (string) $value, true );
		return is_array( $blocks ) ? $blocks : array();
	}

	private static function blocks_option( string $job_id, int $document_id ): string {
		return self::JOB_OPTION_PREFIX . $job_id . '_blocks_' . $document_id;
	}

	private static function empty_content_state(): array {
		return array(
			'pages'     => array(),
			'queue'     => array(),
			'identity'  => array(),
			'page'      => null,
			'owners'    => array(),
			'schemas'   => array(),
			'samples'   => array(),
			'views'     => array(),
			'links'     => array(),
			'relinked'  => array(),
			'files'     => array(),
			// Collections whose templates still have to come in, and the
			// template being read.
			'templates' => array(),
			'template'  => null,
			// Notion property each collection nests its sub-items by.
			'sub_items' => array(),
		);
	}

	private static function content_option( string $job_id ): string {
		return self::JOB_OPTION_PREFIX . $job_id . '_content';
	}

	private function data_source_title( array $data_source ): string {
		$fragments = $data_source['title'] ?? array();
		if ( ! is_array( $fragments ) ) {
			return '';
		}
		$parts = array();
		foreach ( $fragments as $fragment ) {
			if ( isset( $fragment['plain_text'] ) ) {
				$parts[] = (string) $fragment['plain_text'];
			}
		}
		return implode( '', $parts );
	}
}
