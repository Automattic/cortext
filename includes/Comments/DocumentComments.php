<?php
/**
 * The comment type behind document comments.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Comments;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_Comment;
use WP_Comment_Query;
use WP_Error;
use WP_REST_Comments_Controller;
use WP_REST_Request;

/**
 * Document comments live in `wp_comments` with their own type and their own
 * status. Everything core shows to visitors asks for approved comments, so
 * the status alone keeps these private, even with Cortext deactivated.
 *
 * The filters here cover people who are logged in: core's screens and
 * endpoints leave these comments out, and the Cortext comments endpoint is
 * the only way to read or change them.
 */
final class DocumentComments {

	public const COMMENT_TYPE = 'crtxt_comment';

	/** Saved in `comment_approved`, where core only treats `1` as public. */
	public const STATUS_PRIVATE = 'crtxt_private';

	/**
	 * Who takes part in a document's comments: reads them, starts threads,
	 * replies, and resolves or reopens. For now that's whoever the app opens
	 * the document for: people with access to Cortext who can edit it. Every
	 * comments endpoint asks here.
	 *
	 * @param int $user_id     User, or 0 for a visitor.
	 * @param int $document_id Document.
	 */
	public static function can_take_part( int $user_id, int $document_id ): bool {
		return user_can( $user_id, Document::CAPABILITY ) && user_can( $user_id, 'edit_post', $document_id );
	}

	public function register(): void {
		add_action( 'pre_get_comments', array( $this, 'exclude_from_other_queries' ) );
		add_filter( 'rest_comment_query', array( $this, 'exclude_from_rest_list' ) );
		add_filter( 'comments_list_table_query_args', array( $this, 'exclude_from_rest_list' ) );
		add_filter( 'rest_request_before_callbacks', array( $this, 'hide_from_rest_item' ), 10, 3 );
		add_filter( 'map_meta_cap', array( $this, 'deny_core_edits' ), 10, 4 );
	}

	public function exclude_from_other_queries( WP_Comment_Query $query ): void {
		$requested = array_merge(
			(array) $query->query_vars['type'],
			(array) $query->query_vars['type__in']
		);
		// The default is an empty string, which casts to `array( '' )`.
		$excluded = array_values( array_filter( (array) $query->query_vars['type__not_in'] ) );

		// Only Cortext asks for them by name; `all` still leaves them out.
		if (
			in_array( self::COMMENT_TYPE, $requested, true )
			|| in_array( self::COMMENT_TYPE, $excluded, true )
		) {
			return;
		}

		$excluded[]                        = self::COMMENT_TYPE;
		$query->query_vars['type__not_in'] = $excluded;
	}

	/**
	 * `GET /wp/v2/comments` and the Comments screen pass any `type` they are
	 * asked for to the query, so the type is excluded even when requested.
	 *
	 * @param array<string,mixed> $args Comment query args.
	 * @return array<string,mixed>
	 */
	public function exclude_from_rest_list( array $args ): array {
		$excluded             = array_filter( (array) ( $args['type__not_in'] ?? array() ) );
		$excluded[]           = self::COMMENT_TYPE;
		$args['type__not_in'] = array_values( $excluded );
		return $args;
	}

	/**
	 * `/wp/v2/comments/<id>` loads the comment by id, so a document comment
	 * answers as if it didn't exist, for reads and writes alike. Decided from
	 * the matched handler: core ignores case in the URL.
	 *
	 * @param mixed               $response Response so far; passed through.
	 * @param array<string,mixed> $handler  Matched route handler.
	 * @param WP_REST_Request     $request  Request.
	 * @return mixed
	 */
	public function hide_from_rest_item( $response, $handler, WP_REST_Request $request ) {
		$callback = $handler['callback'] ?? null;
		if (
			! is_array( $callback )
			|| ! $callback[0] instanceof WP_REST_Comments_Controller
			|| ! $this->is_document_comment( $request['id'] )
		) {
			return $response;
		}
		return new WP_Error(
			'rest_comment_invalid_id',
			__( 'Invalid comment ID.' ), // phpcs:ignore WordPress.WP.I18n.MissingArgDomain -- Core's own message, so the answer matches a missing comment.
			array( 'status' => 404 )
		);
	}

	/**
	 * Core lets anyone who can edit a post edit the comments on it, from
	 * wp-admin and XML-RPC. Here only the author can, through Cortext.
	 *
	 * @param string[] $caps    Capabilities the user needs.
	 * @param string   $cap     Capability being checked.
	 * @param int      $user_id User.
	 * @param mixed[]  $args    Arguments; the comment or its id comes first.
	 * @return string[]
	 */
	public function deny_core_edits( $caps, $cap, $user_id, $args ) {
		return 'edit_comment' === $cap && $this->is_document_comment( $args[0] ?? null )
			? array( 'do_not_allow' )
			: $caps;
	}

	/**
	 * Whether this is a document comment.
	 *
	 * @param mixed $comment Comment or id, as `get_comment()` takes it.
	 */
	private function is_document_comment( $comment ): bool {
		// Without a value, `get_comment()` returns the current global one.
		$comment = empty( $comment ) ? null : get_comment( $comment );
		return $comment instanceof WP_Comment && self::COMMENT_TYPE === $comment->comment_type;
	}
}
