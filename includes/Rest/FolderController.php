<?php
/**
 * REST routes for keeping documents in a folder.
 *
 * The desktop app uses them: it chooses the folder, reports the files it
 * saw change, and catches up when it starts. The app shows conflicts and
 * resolves them.
 *
 * - `GET    /cortext/v1/folder`               The folder and its conflicts.
 * - `POST   /cortext/v1/folder`               Chooses a folder and writes every file.
 * - `DELETE /cortext/v1/folder`               Stops keeping documents in it.
 * - `POST   /cortext/v1/folder/changes`       Reads the files at `paths`; says which
 *                                              `documents` they changed.
 * - `POST   /cortext/v1/folder/sync`          Looks at every file and catches up.
 * - `POST   /cortext/v1/folder/work`          Goes on with what the others left.
 * - `GET    /cortext/v1/folder/links/<id>`    Which wiki links (`targets`) in a
 *                                              document find no document.
 * - `POST   /cortext/v1/folder/links/<id>`    Makes the document `target` names.
 * - `POST   /cortext/v1/folder/hold/<id>`     Puts a document with unsaved edits in
 *                                              conflict with its changed file.
 * - `POST   /cortext/v1/folder/resolve/<id>`  Keeps the `file` or `cortext` side.
 *
 * The ones that read or write many files do some and answer with how many
 * are `left`; the desktop app asks for `work` until there are none.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderFiles;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FolderWork;
use Cortext\PostType\Document;
use Cortext\Runtime\Experiments;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class FolderController {

	private const NAMESPACE = 'cortext/v1';

	/** Header the app sends with a save: the file revision it last saw. */
	public const REVISION_HEADER = 'X-Cortext-File-Revision';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_action( 'rest_api_init', array( $this, 'register_rest_fields' ) );
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( self::class, 'check_revision' ), PHP_INT_MAX, 2 );
	}

	/**
	 * Refuses a save made from a version of the document older than its
	 * file's latest change, as when a save was already on its way when the
	 * file changed. The document goes into conflict instead, so the edits
	 * aren't lost and the file's change isn't overwritten. An autosave
	 * can't be refused here, since its controller ignores the error and
	 * drops the text, so it goes through once the file is held.
	 *
	 * @param \stdClass|WP_Error $prepared Prepared post.
	 * @param WP_REST_Request    $request  Request.
	 * @return \stdClass|WP_Error
	 */
	public static function check_revision( $prepared, WP_REST_Request $request ) {
		$seen = $request->get_header( self::REVISION_HEADER );
		$id   = (int) $request['id'];
		if ( is_wp_error( $prepared ) || null === $seen || $id <= 0 || ! Folder::enabled() ) {
			return $prepared;
		}
		if ( FolderSync::revision( $id ) === (int) $seen ) {
			( new FolderSync() )->look( $id );
			return $prepared;
		}
		( new FolderSync() )->hold( $id );
		if ( str_ends_with( $request->get_route(), '/autosaves' ) ) {
			return $prepared;
		}
		return new WP_Error(
			'cortext_file_changed',
			__( 'Its file changed while you were editing, so this wasn\'t saved yet. Pick which version to keep.', 'cortext' ),
			array( 'status' => 409 )
		);
	}

	public function register_routes(): void {
		if ( ! Folder::available() ) {
			return;
		}

		register_rest_route(
			self::NAMESPACE,
			'/folder',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_folder' ),
					'permission_callback' => array( $this, 'can_manage' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'choose' ),
					'permission_callback' => array( $this, 'can_manage' ),
					'args'                => array(
						'path' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => array( $this, 'stop' ),
					'permission_callback' => array( $this, 'can_manage' ),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/folder/changes',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'changes' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array(
					'paths' => array(
						'type'     => 'array',
						'items'    => array( 'type' => 'string' ),
						'required' => true,
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/folder/sync',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'sync' ),
				'permission_callback' => array( $this, 'can_manage' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/folder/work',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'work' ),
				'permission_callback' => array( $this, 'can_manage' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/folder/links/(?P<id>\d+)',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'missing_links' ),
					'permission_callback' => array( $this, 'can_create_linked' ),
					'args'                => array(
						'targets' => array(
							'type'     => 'array',
							'items'    => array( 'type' => 'string' ),
							'required' => true,
						),
					),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'make_linked' ),
					'permission_callback' => array( $this, 'can_create_linked' ),
					'args'                => array(
						'target' => array(
							'type'      => 'string',
							'required'  => true,
							'minLength' => 1,
						),
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/folder/hold/(?P<id>\d+)',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'hold' ),
				'permission_callback' => array( $this, 'can_edit_document' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/folder/resolve/(?P<id>\d+)',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'resolve' ),
				'permission_callback' => array( $this, 'can_resolve' ),
				'args'                => array(
					'keep' => array(
						'type'     => 'string',
						'enum'     => array( 'file', 'cortext' ),
						'required' => true,
					),
				),
			)
		);
	}

	/**
	 * Adds `cortext_file` to documents: their file's path and whether it's
	 * in conflict, or null without a folder.
	 */
	public function register_rest_fields(): void {
		register_rest_field(
			Document::POST_TYPE,
			'cortext_file',
			array(
				'get_callback' => static function ( array $post ): ?array {
					if ( ! Folder::enabled() ) {
						return null;
					}
					$path = ( new FolderPaths() )->stored( (int) $post['id'] );
					return '' === $path ? null : array(
						'path'     => $path,
						'conflict' => '' !== (string) get_post_meta( (int) $post['id'], FolderSync::CONFLICT, true ),
						'revision' => FolderSync::revision( (int) $post['id'] ),
						// Why it's in conflict: `git` when the file has a merge to fix.
						'reason'   => (string) get_post_meta( (int) $post['id'], FolderSync::HELD, true ),
					);
				},
				'schema'       => array(
					'description' => __( 'The document\'s Markdown file, when documents are kept in a folder.', 'cortext' ),
					'type'        => array( 'object', 'null' ),
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	public function can_edit_document( WP_REST_Request $request ): bool {
		return current_user_can( 'edit_post', (int) $request['id'] );
	}

	/**
	 * Picking a side takes editing the document. Writing it over its file
	 * only changes the folder, so its owner may do that with any document
	 * that's in it, like one whose file has changes they can't make.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function can_resolve( WP_REST_Request $request ): bool {
		$id = (int) $request['id'];
		return current_user_can( 'edit_post', $id )
			|| ( 'cortext' === $request['keep'] && get_current_user_id() > 0 && get_current_user_id() === Folder::owner() && Document::POST_TYPE === get_post_type( $id ) && Folder::can_read( $id ) );
	}

	/**
	 * Creating a linked document takes editing the one the link is in and
	 * creating documents, the same gate as `POST /wp/v2/crtxt_documents`.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function can_create_linked( WP_REST_Request $request ): bool {
		$type = get_post_type_object( Document::POST_TYPE );
		return $this->can_edit_document( $request ) && null !== $type && current_user_can( $type->cap->create_posts );
	}

	/**
	 * Which wiki links in a document find no document.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function missing_links( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		return new WP_REST_Response( array( 'missing' => ( new FolderSync() )->missing( (int) $request['id'], array_map( 'strval', (array) $request['targets'] ) ) ), 200 );
	}

	/**
	 * Makes the document a wiki link names.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function make_linked( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		$id = ( new FolderSync() )->make_linked( (int) $request['id'], (string) $request['target'] );
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		if ( ! current_user_can( 'read_post', $id ) ) {
			return new WP_Error( 'cortext_document_taken', __( 'Couldn\'t create the document: there\'s one with that name you can\'t open.', 'cortext' ), array( 'status' => 403 ) );
		}
		return new WP_REST_Response(
			array(
				'id'    => $id,
				'title' => get_post( $id )->post_title,
				'link'  => (string) get_permalink( $id ),
				'path'  => ( new FolderPaths() )->stored( $id ),
			),
			200
		);
	}

	public function get_folder(): WP_REST_Response {
		return new WP_REST_Response( $this->state(), 200 );
	}

	public function choose( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$path = untrailingslashit( (string) $request['path'] );
		if ( '' === $path || ! path_is_absolute( $path ) || ! wp_mkdir_p( $path ) || ! wp_is_writable( $path ) ) {
			return self::unwritable();
		}
		$fresh = Folder::root() !== $path || Folder::owner() !== get_current_user_id();
		if ( ! Folder::choose( $path, get_current_user_id() ) ) {
			return self::unwritable();
		}
		( new Experiments() )->update( array( Folder::EXPERIMENT => true ) );

		$sync = new FolderSync();
		$sync->start( $fresh, Folder::SLICE );
		return $this->done( $sync );
	}

	public function stop(): WP_REST_Response {
		Folder::stop();
		return new WP_REST_Response( $this->state(), 200 );
	}

	public function changes( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		$sync = new FolderSync();
		// The app hears about the files Cortext writes too: those are as
		// Cortext left them.
		$paths = array_map( 'strval', (array) $request['paths'] );

		FolderFiles::$unsettled = array();
		FolderWork::read( $sync->changed_among( $sync->with_folders( $paths ) ) );
		$sync->notice_own( $paths );
		$others = static fn( string $path ): bool => ! str_ends_with( strtolower( $path ), '.md' ) && null === Folder::own_part( $path );
		if ( array() !== array_filter( $paths, $others ) ) {
			// An image or another file, or a folder that may have some.
			FolderWork::look_at_files();
		}
		FolderWork::run( $sync, Folder::SLICE );
		return $this->done( $sync );
	}

	public function sync(): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		FolderWork::begin( 'scan' );
		return $this->work();
	}

	/** Goes on with the work earlier requests left. */
	public function work(): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		$sync = new FolderSync();
		FolderWork::run( $sync, Folder::SLICE );
		return $this->done( $sync );
	}

	/**
	 * What a request did and how much it left.
	 *
	 * @param FolderSync $sync Sync that did it.
	 */
	private function done( FolderSync $sync ): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'log'       => self::counts( $sync->log ),
				'documents' => array_values( array_unique( $sync->changed ) ),
				'images'    => array_values( array_unique( $sync->images ) ),
				'looks'     => array_values( array_diff( array_unique( $sync->looks ), $sync->changed ) ),
				// Someone may still be writing these: the app asks again.
				'unsettled' => array_values( FolderFiles::$unsettled ),
			) + $this->state(),
			200
		);
	}

	/**
	 * Marks a document as in conflict with its file because the editor has
	 * unsaved edits the file's latest change doesn't have.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function hold( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		return new WP_REST_Response( array( 'status' => ( new FolderSync() )->hold( (int) $request['id'] ) ), 200 );
	}

	public function resolve( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! Folder::enabled() ) {
			return self::not_enabled();
		}
		// Anyone who can edit the document may resolve it; the folder's
		// whereabouts and other conflicts aren't theirs to see.
		$status = ( new FolderSync() )->resolve( (int) $request['id'], (string) $request['keep'] );
		if ( ! in_array( $status, array( 'written', 'unchanged', 'applied' ), true ) ) {
			// The app drops the other side once this one is kept.
			return new WP_Error( 'cortext_folder_unresolved', __( 'Couldn\'t keep that version. Try again.', 'cortext' ), array( 'status' => 409 ) );
		}
		return new WP_REST_Response( array( 'status' => $status ), 200 );
	}

	/**
	 * The folder, whether it's on, and the conflicts.
	 *
	 * @return array{path:string,enabled:bool,missing:bool,left:int,doing:string,own:string[],types:string[],conflicts:array}
	 */
	private function state(): array {
		return array(
			'path'      => Folder::root(),
			'enabled'   => Folder::enabled(),
			'missing'   => Folder::enabled() && ! Folder::is_there(),
			'left'      => FolderWork::left(),
			'doing'     => FolderWork::doing(),
			// Names the desktop app watches too, though they may be hidden.
			'own'       => array( Folder::ORDER, Folder::TEMPLATES ),
			// And the kinds of files it reports.
			'types'     => FolderFiles::extensions(),
			'conflicts' => Folder::enabled() ? ( new FolderSync() )->conflicts() : array(),
		);
	}

	/**
	 * How many paths ended each way.
	 *
	 * @param array<string,string> $log What happened, by path.
	 * @return array<string,int>
	 */
	private static function counts( array $log ): array {
		$counts = array();
		foreach ( $log as $status ) {
			$counts[ $status ] = ( $counts[ $status ] ?? 0 ) + 1;
		}
		return $counts;
	}

	private static function unwritable(): WP_Error {
		return new WP_Error( 'cortext_folder_unwritable', __( 'Cortext can\'t write to that folder. Pick another one.', 'cortext' ), array( 'status' => 400 ) );
	}

	private static function not_enabled(): WP_Error {
		return new WP_Error( 'cortext_folder_off', __( 'Documents aren\'t kept in a folder.', 'cortext' ), array( 'status' => 409 ) );
	}
}
