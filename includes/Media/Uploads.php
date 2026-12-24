<?php
/**
 * Lets people whose role in Cortext lets them write add images and files to
 * their documents without being able to upload on the blog.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Media;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Template;
use WP_Post;
use WP_REST_Attachments_Controller;
use WP_REST_Request;
use WP_REST_Server;
use WP_User;

/**
 * WordPress asks for `upload_files` wherever it handles a file, and that
 * capability also opens the media library and wp-admin's uploads. So nobody
 * gets it for good: it's there only while WordPress answers one of the
 * requests Cortext makes, once the request turns out to be about a document
 * the person can edit or a file they added in Cortext. Everything else in
 * WordPress keeps saying no, and so does this once their role stops letting
 * them write.
 *
 * People who can upload on the blog don't need any of this.
 */
final class Uploads {

	private const MEDIA_ROUTE = '/wp/v2/media';

	/**
	 * What WordPress asks for to add a file.
	 */
	private const UPLOAD = array( 'upload_files' );

	/**
	 * Ajax requests of the media window about one file, and the parameter
	 * that names it.
	 */
	private const FILE_ACTIONS = array(
		'media-create-image-subsizes' => 'attachment_id',
		'save-attachment'             => 'id',
		'delete-post'                 => 'id',
		'image-editor'                => 'postid',
		'imgedit-preview'             => 'postid',
	);

	/**
	 * What the current user is lent, one entry per REST request in progress
	 * (one can run inside another) or a single one for an Ajax request. Only
	 * the last counts, and null lends nothing.
	 *
	 * @var array<int,array{user:int,caps:string[]}|null>
	 */
	private static array $open = array();

	public function register(): void {
		add_filter( 'user_has_cap', array( $this, 'lend_capabilities' ), 10, 4 );
		add_filter( 'map_meta_cap', array( $this, 'map_own_files' ), 10, 4 );

		add_filter( 'rest_request_before_callbacks', array( $this, 'open_for_rest' ), 10, 3 );
		add_filter( 'rest_request_after_callbacks', array( $this, 'close_after_rest' ), PHP_INT_MAX );
		// `rest_send_allow_header()`, which tells the editor whether to offer
		// uploads, asks for permission again at 10.
		add_filter( 'rest_post_dispatch', array( $this, 'open_for_allow_header' ), 9, 3 );
		add_filter( 'rest_post_dispatch', array( $this, 'close_after_rest' ), 11 );

		foreach ( array( 'upload-attachment', 'query-attachments', 'get-attachment', ...array_keys( self::FILE_ACTIONS ) ) as $action ) {
			add_action( "wp_ajax_$action", array( $this, 'open_for_ajax' ), 0 );
		}
		// The media window uploads through async-upload.php, which runs no
		// `wp_ajax_` action.
		add_action( 'admin_init', array( $this, 'open_for_async_upload' ), PHP_INT_MAX );
		add_filter( 'ajax_query_attachments_args', array( $this, 'list_own_files' ), PHP_INT_MAX );

		add_action( 'add_attachment', array( $this, 'tag' ) );
	}

	/**
	 * Whether the current user can add files from Cortext.
	 */
	public static function can_upload(): bool {
		return current_user_can( 'upload_files' ) || self::can_write();
	}

	/**
	 * Whether the current user adds files only through Cortext: their role
	 * here lets them write, and the blog doesn't let them upload.
	 */
	public static function is_limited_to_own_files(): bool {
		return self::can_write() && ! current_user_can( 'upload_files' );
	}

	/**
	 * Runs a callback that builds the app's settings with the answers someone
	 * who can upload gets, like the size limit.
	 *
	 * @template T
	 * @param callable():T $callback Builds the settings.
	 * @return T
	 */
	public static function with_uploads( callable $callback ) {
		self::open( self::is_limited_to_own_files() ? self::UPLOAD : null );
		try {
			return $callback();
		} finally {
			self::close();
		}
	}

	private static function can_write(): bool {
		$type = get_post_type_object( Document::POST_TYPE );
		return null !== $type && current_user_can( $type->cap->create_posts );
	}

	/**
	 * Starts lending to the current user.
	 *
	 * @param string[]|null $caps Capabilities to lend, or null for none.
	 */
	private static function open( ?array $caps ): void {
		self::$open[] = null === $caps
			? null
			: array(
				'user' => get_current_user_id(),
				'caps' => $caps,
			);
	}

	/**
	 * Goes back to what was lent before the last request started.
	 */
	public static function close(): void {
		array_pop( self::$open );
	}

	private static function is_open_for( int $user_id ): bool {
		$last = end( self::$open );
		return is_array( $last ) && $last['user'] === $user_id;
	}

	/**
	 * Adds what is lent to what the user has.
	 *
	 * @param array<string,bool> $allcaps Capabilities the user has.
	 * @param string[]           $caps    Primitive capabilities being checked.
	 * @param mixed[]            $args    The capability asked for, the user ID and any object ID.
	 * @param WP_User            $user    The user.
	 * @return array<string,bool>
	 */
	public function lend_capabilities( array $allcaps, array $caps, array $args, $user ): array {
		unset( $caps, $args );
		if ( self::is_open_for( (int) $user->ID ) ) {
			foreach ( end( self::$open )['caps'] as $cap ) {
				$allcaps[ $cap ] = true;
			}
		}
		return $allcaps;
	}

	/**
	 * During those requests, changing or deleting a file they added in
	 * Cortext takes being able to use it, not to edit posts. Other files
	 * keep WordPress's rules.
	 *
	 * @param string[] $caps    Primitive caps core mapped so far.
	 * @param string   $cap     Meta capability being checked.
	 * @param int      $user_id User being checked.
	 * @param mixed[]  $args    Extra arguments; the first is the post ID.
	 * @return string[]
	 */
	public function map_own_files( array $caps, string $cap, int $user_id, array $args ): array {
		if (
			in_array( $cap, array( 'edit_post', 'delete_post' ), true )
			&& isset( $args[0] )
			&& self::is_open_for( $user_id )
			&& self::is_own_file( $args[0], $user_id )
		) {
			return array( Document::CAPABILITY );
		}
		return $caps;
	}

	/**
	 * Runs right before WordPress checks a route's permissions.
	 *
	 * @param mixed               $response Result so far.
	 * @param array<string,mixed> $handler  Route handler.
	 * @param WP_REST_Request     $request  The request.
	 * @return mixed
	 */
	public function open_for_rest( $response, $handler, WP_REST_Request $request ) {
		self::open( is_wp_error( $response ) ? null : self::caps_for_rest( $handler['callback'] ?? null, $request ) );
		return $response;
	}

	/**
	 * Runs once the route has answered.
	 *
	 * @param mixed $response Response, returned as it came.
	 * @return mixed
	 */
	public function close_after_rest( $response ) {
		self::close();
		return $response;
	}

	/**
	 * Lets the `Allow` header of media routes say they can be used. Nothing
	 * runs from here but permission checks.
	 *
	 * @param mixed           $response Response.
	 * @param WP_REST_Server  $server   Server.
	 * @param WP_REST_Request $request  The request.
	 * @return mixed
	 */
	public function open_for_allow_header( $response, $server, WP_REST_Request $request ) {
		unset( $server );
		$is_media = 1 === preg_match( '#^' . self::MEDIA_ROUTE . '(/|$)#', $request->get_route() );
		self::open( $is_media && self::is_limited_to_own_files() ? self::UPLOAD : null );
		return $response;
	}

	/**
	 * What a REST request needs lent, or null when it isn't one of Cortext's
	 * or is about someone else's file or document.
	 *
	 * @param mixed           $callback The route's callback.
	 * @param WP_REST_Request $request  The request.
	 * @return string[]|null
	 */
	private static function caps_for_rest( $callback, WP_REST_Request $request ): ?array {
		if ( ! is_array( $callback ) ) {
			return null;
		}
		$is_media = $callback[0] instanceof WP_REST_Attachments_Controller;
		// The index has the image sizes the browser makes before it uploads.
		$is_index = $callback[0] instanceof WP_REST_Server && 'get_index' === $callback[1];
		if ( ! ( $is_media || $is_index ) || ! self::is_limited_to_own_files() ) {
			return null;
		}

		$is_allowed = $is_index || match ( $callback[1] ) {
			'create_item' => self::can_add_to( $request['post'] ),
			'get_items' => 'edit' === $request['context'],
			'get_item' => 'edit' === $request['context'] && self::is_own_file( $request['id'] ),
			'update_item', 'edit_media_item' => self::is_own_file( $request['id'] )
				&& ( ! isset( $request['post'] ) || self::can_add_to( $request['post'] ) ),
			'delete_item', 'post_process_item', 'sideload_item', 'finalize_item' => self::is_own_file( $request['id'] ),
			default => false,
		};
		if ( ! $is_allowed ) {
			return null;
		}
		// Lists for editing ask for `edit_posts`, then check each file.
		return 'get_items' === $callback[1] ? array( 'edit_posts' ) : self::UPLOAD;
	}

	public function open_for_ajax(): void {
		self::open( self::is_ajax_allowed( substr( (string) current_action(), strlen( 'wp_ajax_' ) ) ) ? self::UPLOAD : null );
	}

	public function open_for_async_upload(): void {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput -- WordPress checks the nonce before it uploads.
		$action = $_REQUEST['action'] ?? '';
		if ( 'async-upload.php' === ( $GLOBALS['pagenow'] ?? '' ) && 'upload-attachment' === $action ) {
			self::open( self::is_ajax_allowed( $action ) ? self::UPLOAD : null );
		}
	}

	/**
	 * Whether a request of the media window is about their own files or a
	 * document they can edit. WordPress checks its nonce afterwards.
	 *
	 * @param string $action Ajax action.
	 */
	private static function is_ajax_allowed( string $action ): bool {
		if ( ! self::is_limited_to_own_files() ) {
			return false;
		}
		// phpcs:disable WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput
		switch ( $action ) {
			case 'query-attachments':
				return true;
			case 'upload-attachment':
				// `post_data` can name another parent, which would win.
				return empty( $_REQUEST['post_data'] ) && self::can_add_to( $_REQUEST['post_id'] ?? 0 );
			case 'get-attachment':
				$id = absint( $_REQUEST['id'] ?? 0 );
				return self::is_cortext_file( $id ) && current_user_can( 'read_post', $id );
		}
		$parent = $_REQUEST['changes']['parent'] ?? null;
		return self::is_own_file( $_REQUEST[ self::FILE_ACTIONS[ $action ] ] ?? 0 )
			&& ( null === $parent || self::can_add_to( $parent ) );
		// phpcs:enable
	}

	/**
	 * Keeps the media window to the files they added in Cortext.
	 *
	 * @param array<string,mixed> $args Query arguments.
	 * @return array<string,mixed>
	 */
	public function list_own_files( array $args ): array {
		if ( self::is_open_for( get_current_user_id() ) ) {
			$args['author']                 = get_current_user_id();
			$args[ CortextMedia::TAXONOMY ] = CortextMedia::TERM;
		}
		return $args;
	}

	/**
	 * Marks every file made during those requests as Cortext's, since that's
	 * how it's known to be theirs later. A cropped copy has no document of its
	 * own to tell.
	 *
	 * @param int $attachment_id The new attachment's ID.
	 */
	public function tag( int $attachment_id ): void {
		if ( self::is_open_for( get_current_user_id() ) ) {
			( new CortextMedia() )->tag( $attachment_id );
		}
	}

	/**
	 * Whether the current user can add files to a post: a document or template
	 * of Cortext they can edit.
	 *
	 * @param mixed $post_id Post ID from the request.
	 */
	private static function can_add_to( $post_id ): bool {
		$post = is_scalar( $post_id ) && (int) $post_id > 0 ? get_post( (int) $post_id ) : null;
		return $post instanceof WP_Post
			&& ( post_type_supports( $post->post_type, 'cortext-document' ) || Template::POST_TYPE === $post->post_type )
			&& current_user_can( 'edit_post', $post->ID );
	}

	/**
	 * Whether a file was added in Cortext by this person.
	 *
	 * @param mixed    $attachment_id Attachment ID from the request.
	 * @param int|null $user_id       Whose file, or the current user's.
	 */
	private static function is_own_file( $attachment_id, ?int $user_id = null ): bool {
		$id = is_scalar( $attachment_id ) ? (int) $attachment_id : 0;
		return self::is_cortext_file( $id ) && (int) get_post_field( 'post_author', $id ) === ( $user_id ?? get_current_user_id() );
	}

	private static function is_cortext_file( int $id ): bool {
		return $id > 0 && 'attachment' === get_post_type( $id ) && true === has_term( CortextMedia::TERM, CortextMedia::TAXONOMY, $id );
	}
}
