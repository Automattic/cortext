<?php
/**
 * REST endpoints for document comments.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Comments\CommentStore;
use Cortext\Comments\DocumentComments;
use Cortext\Comments\WpCommentStore;
use Cortext\Mention\People;
use Cortext\PostType\DocumentWriteGuard;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;
use WP_User;

/**
 * Threads of comments on a page or row, either on the whole document or on
 * one of its blocks. A block thread only stores that it is anchored to a
 * block; the block points at the thread through its `metadata`, so the
 * anchor moves, copies and disappears with the block in the editor.
 *
 * Anyone who can open the document can read its comments, start a thread,
 * reply, and resolve or reopen a thread. Only the author can edit or delete
 * a comment. Deleting the first comment of a thread deletes the whole thread.
 *
 * Archived and trashed documents keep their comments but take no new ones. A
 * locked document still does: commenting doesn't change its content.
 */
final class CommentsController {

	private const NAMESPACE = 'cortext/v1';

	private const MAX_LENGTH = 10000;

	private CommentStore $store;

	public function __construct( ?CommentStore $store = null ) {
		$this->store = $store ?? new WpCommentStore();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		$id_arg      = array(
			'type'     => 'integer',
			'required' => true,
		);
		$content_arg = array(
			'type'      => 'string',
			'required'  => true,
			'minLength' => 1,
			'maxLength' => self::MAX_LENGTH,
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/comments',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_comments' ),
					'permission_callback' => array( $this, 'check_document' ),
					'args'                => array( 'id' => $id_arg ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'create_comment' ),
					'permission_callback' => array( $this, 'check_document' ),
					'args'                => array(
						'id'      => $id_arg,
						'content' => $content_arg,
						'parent'  => array(
							'type'    => 'integer',
							'default' => 0,
							'minimum' => 0,
						),
						'anchor'  => array(
							'type'    => 'string',
							'enum'    => array( 'document', 'block' ),
							'default' => 'document',
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/comments/(?P<id>\d+)',
			array(
				array(
					'methods'             => 'PATCH',
					'callback'            => array( $this, 'update_comment' ),
					'permission_callback' => array( $this, 'check_own_comment' ),
					'args'                => array(
						'id'      => $id_arg,
						'content' => $content_arg,
					),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => array( $this, 'delete_comment' ),
					'permission_callback' => array( $this, 'check_own_comment' ),
					'args'                => array( 'id' => $id_arg ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/comments/(?P<id>\d+)/resolve',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'resolve_thread' ),
					'permission_callback' => array( $this, 'check_comment' ),
					'args'                => array( 'id' => $id_arg ),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => array( $this, 'reopen_thread' ),
					'permission_callback' => array( $this, 'check_comment' ),
					'args'                => array( 'id' => $id_arg ),
				),
			)
		);
	}

	public function check_document( WP_REST_Request $request ) {
		return $this->check_document_access( (int) $request->get_param( 'id' ) );
	}

	public function check_comment( WP_REST_Request $request ) {
		$comment = $this->store->find( (int) $request->get_param( 'id' ) );
		if ( null === $comment ) {
			return $this->comment_not_found();
		}
		// Same answer as for a missing comment, so trying ids doesn't tell how
		// many there are.
		return true === $this->check_document_access( (int) $comment['document_id'] ) ? true : $this->comment_not_found();
	}

	public function check_own_comment( WP_REST_Request $request ) {
		$allowed = $this->check_comment( $request );
		if ( true !== $allowed ) {
			return $allowed;
		}

		$comment = $this->store->find( (int) $request->get_param( 'id' ) );
		if ( null === $comment || get_current_user_id() !== (int) $comment['author_id'] ) {
			return new WP_Error(
				'cortext_comment_not_yours',
				__( 'Only the person who wrote this comment can change it.', 'cortext' ),
				array( 'status' => 403 )
			);
		}
		return true;
	}

	public function get_comments( WP_REST_Request $request ): WP_REST_Response {
		$document_id = (int) $request->get_param( 'id' );
		return new WP_REST_Response( $this->threads_response( $document_id ) );
	}

	public function create_comment( WP_REST_Request $request ) {
		$document_id = (int) $request->get_param( 'id' );
		$blocked     = $this->write_error( $document_id );
		if ( null !== $blocked ) {
			return $blocked;
		}

		$content = $this->clean_content( (string) $request->get_param( 'content' ) );
		if ( '' === $content ) {
			return $this->empty_content();
		}

		$parent_id = (int) $request->get_param( 'parent' );
		if ( $parent_id > 0 ) {
			$thread = $this->store->find( $parent_id );
			// Replies always hang off the first comment, so threads stay flat.
			if ( null === $thread || (int) $thread['document_id'] !== $document_id || 0 !== (int) $thread['parent'] ) {
				return new WP_Error(
					'cortext_comment_thread_not_found',
					__( 'This thread no longer exists.', 'cortext' ),
					array( 'status' => 404 )
				);
			}
		}

		$id = $this->store->create(
			$document_id,
			$parent_id,
			get_current_user_id(),
			$content,
			(string) $request->get_param( 'anchor' )
		);
		if ( $id < 1 ) {
			return new WP_Error(
				'cortext_comment_not_saved',
				__( 'Couldn’t save the comment.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		// The editor needs the new thread's id to anchor it to a block.
		return new WP_REST_Response(
			array_merge( $this->threads_response( $document_id ), array( 'created' => $id ) ),
			201
		);
	}

	public function update_comment( WP_REST_Request $request ) {
		$comment = $this->store->find( (int) $request->get_param( 'id' ) );
		if ( null === $comment ) {
			return $this->comment_not_found();
		}
		$document_id = (int) $comment['document_id'];
		$blocked     = $this->write_error( $document_id );
		if ( null !== $blocked ) {
			return $blocked;
		}

		$content = $this->clean_content( (string) $request->get_param( 'content' ) );
		if ( '' === $content ) {
			return $this->empty_content();
		}

		$this->store->update_content( (int) $comment['id'], $content );
		return new WP_REST_Response( $this->threads_response( $document_id ) );
	}

	public function delete_comment( WP_REST_Request $request ) {
		$comment = $this->store->find( (int) $request->get_param( 'id' ) );
		if ( null === $comment ) {
			return $this->comment_not_found();
		}
		$document_id = (int) $comment['document_id'];
		$blocked     = $this->write_error( $document_id );
		if ( null !== $blocked ) {
			return $blocked;
		}

		$id = (int) $comment['id'];
		if ( 0 === (int) $comment['parent'] ) {
			foreach ( $this->store->for_document( $document_id ) as $reply ) {
				if ( $id === (int) $reply['parent'] ) {
					$this->store->delete( (int) $reply['id'] );
				}
			}
		}
		$this->store->delete( $id );

		return new WP_REST_Response( $this->threads_response( $document_id ) );
	}

	public function resolve_thread( WP_REST_Request $request ) {
		return $this->set_resolved( $request, get_current_user_id() );
	}

	public function reopen_thread( WP_REST_Request $request ) {
		return $this->set_resolved( $request, 0 );
	}

	private function set_resolved( WP_REST_Request $request, int $user_id ) {
		$comment = $this->store->find( (int) $request->get_param( 'id' ) );
		if ( null === $comment ) {
			return $this->comment_not_found();
		}
		if ( 0 !== (int) $comment['parent'] ) {
			return new WP_Error(
				'cortext_comment_not_thread',
				__( 'Only a whole thread can be resolved.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		$document_id = (int) $comment['document_id'];
		$blocked     = $this->write_error( $document_id );
		if ( null !== $blocked ) {
			return $blocked;
		}

		$this->store->set_resolved( (int) $comment['id'], $user_id );
		return new WP_REST_Response( $this->threads_response( $document_id ) );
	}

	/**
	 * Every write answers with the whole list, so the client never has to
	 * merge a change into its copy.
	 *
	 * @param int $document_id Document the comments belong to.
	 * @return array{threads:array<int,array<string,mixed>>,open:int,can_comment:bool}
	 */
	private function threads_response( int $document_id ): array {
		$comments = $this->store->for_document( $document_id );
		$people   = array();
		$threads  = array();
		$replies  = array();

		foreach ( $comments as $comment ) {
			$parent = (int) $comment['parent'];
			if ( 0 === $parent ) {
				$threads[ (int) $comment['id'] ] = $comment;
			} else {
				$replies[ $parent ][] = $comment;
			}
		}

		$open = 0;
		$out  = array();
		foreach ( $threads as $id => $thread ) {
			$resolved_by = (int) $thread['resolved_by'];
			if ( $resolved_by < 1 ) {
				++$open;
			}
			$out[] = array_merge(
				$this->format_comment( $thread, $people ),
				array(
					'anchor'   => (string) $thread['anchor'],
					'resolved' => $resolved_by > 0
						? array(
							'by' => $this->person( $resolved_by, $people ),
							'at' => $this->iso_date( (string) $thread['resolved_at'] ),
						)
						: null,
					'replies'  => array_map(
						fn( array $reply ): array => $this->format_comment( $reply, $people ),
						$replies[ $id ] ?? array()
					),
				)
			);
		}

		$post = get_post( $document_id );
		return array(
			'threads'     => $out,
			'open'        => $open,
			'can_comment' => $post instanceof WP_Post && null === DocumentWriteGuard::lifecycle_error( $post ),
		);
	}

	/**
	 * Shapes a stored comment for the client.
	 *
	 * @param array<string,mixed>                 $comment Stored comment.
	 * @param array<int,array<string,mixed>|null> $people  Authors seen so far.
	 * @return array<string,mixed>
	 */
	private function format_comment( array $comment, array &$people ): array {
		$author_id = (int) $comment['author_id'];
		return array(
			'id'       => (int) $comment['id'],
			'author'   => $this->person( $author_id, $people ),
			'content'  => (string) $comment['content'],
			'date'     => $this->iso_date( (string) $comment['date_gmt'] ),
			'can_edit' => $author_id > 0 && get_current_user_id() === $author_id,
		);
	}

	/**
	 * Name and avatar of a user, looked up once per response.
	 *
	 * @param int                                 $user_id User id.
	 * @param array<int,array<string,mixed>|null> $people  Authors seen so far.
	 * @return array<string,mixed>|null Null when the account was deleted.
	 */
	private function person( int $user_id, array &$people ): ?array {
		if ( ! array_key_exists( $user_id, $people ) ) {
			$user               = $user_id > 0 ? get_userdata( $user_id ) : false;
			$people[ $user_id ] = $user instanceof WP_User ? People::format( $user ) : null;
		}
		return $people[ $user_id ];
	}

	private function iso_date( string $date_gmt ): string {
		if ( '' === $date_gmt ) {
			return '';
		}
		return (string) mysql_to_rfc3339( $date_gmt ) . 'Z';
	}

	/**
	 * Comments are plain text and keep what was typed, `<` and `&` included;
	 * the store escapes it and the client shows it as text. Only invalid
	 * UTF-8 and Windows line endings go.
	 *
	 * @param string $content Content as sent.
	 */
	private function clean_content( string $content ): string {
		return trim( str_replace( "\r\n", "\n", wp_check_invalid_utf8( $content ) ) );
	}

	private function check_document_access( int $document_id ) {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! DocumentComments::can_take_part( get_current_user_id(), $document_id ) ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'Sorry, you are not allowed to see the comments on this document.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		return true;
	}

	private function write_error( int $document_id ): ?WP_Error {
		$post = get_post( $document_id );
		return $post instanceof WP_Post ? DocumentWriteGuard::lifecycle_error( $post ) : null;
	}

	private function comment_not_found(): WP_Error {
		return new WP_Error(
			'cortext_comment_not_found',
			__( 'Comment not found.', 'cortext' ),
			array( 'status' => 404 )
		);
	}

	private function empty_content(): WP_Error {
		return new WP_Error(
			'cortext_comment_empty',
			__( 'Write something before sending.', 'cortext' ),
			array( 'status' => 400 )
		);
	}
}
