<?php
/**
 * Leaves the author of a document out of WordPress's own public output.
 *
 * Public pages name who created or edited a document only where a view or the
 * document's properties show it, so feeds, author queries and the users
 * endpoint don't add it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_Error;
use WP_REST_Request;
use WP_REST_Users_Controller;

final class PublicAuthor {

	public function register(): void {
		add_filter( 'the_author', array( $this, 'name_the_site_in_feeds' ) );
		add_filter( 'get_the_author_user_url', array( $this, 'omit_url_in_feeds' ) );
		add_filter( 'request', array( $this, 'ignore_author_queries' ) );
		add_filter( 'rest_' . Document::POST_TYPE . '_query', array( $this, 'ignore_author_order' ) );
		add_filter( 'rest_user_query', array( $this, 'list_only_other_authors' ) );
		add_filter( 'rest_request_before_callbacks', array( $this, 'refuse_document_authors' ), 10, 3 );
	}

	/**
	 * Atom requires an author for every entry, so feeds name the site.
	 *
	 * @param string|null $name Author's display name.
	 */
	public function name_the_site_in_feeds( ?string $name ): ?string {
		return $this->is_document_in_feed() ? get_bloginfo( 'name' ) : $name;
	}

	/**
	 * Leaves the author's website out of feeds.
	 *
	 * @param string $url Author's website.
	 */
	public function omit_url_in_feeds( string $url ): string {
		return $this->is_document_in_feed() ? '' : $url;
	}

	/**
	 * Drops the author from front-end queries for documents, so filtering or
	 * sorting by author doesn't tell who wrote them.
	 *
	 * @param array<string,mixed> $query_vars Query variables of the request.
	 * @return array<string,mixed>
	 */
	public function ignore_author_queries( array $query_vars ): array {
		if ( ! is_admin() && in_array( Document::POST_TYPE, (array) ( $query_vars['post_type'] ?? array() ), true ) ) {
			unset( $query_vars['author'], $query_vars['author_name'] );

			// WP_Query takes `author date` or `[ 'author' => 'ASC' ]`, and decodes both.
			$orderby = $query_vars['orderby'] ?? '';
			$orderby = is_array( $orderby ) ? implode( ' ', array_keys( $orderby ) ) : (string) $orderby;
			if ( str_contains( urldecode( $orderby ), 'author' ) ) {
				unset( $query_vars['orderby'] );
			}
		}

		return $query_vars;
	}

	/**
	 * Sorts the documents endpoint by date when someone who can't edit posts
	 * asks for the author's order.
	 *
	 * @param array<string,mixed> $args WP_Query args built for the request.
	 * @return array<string,mixed>
	 */
	public function ignore_author_order( array $args ): array {
		if ( 'author' === ( $args['orderby'] ?? '' ) && ! current_user_can( 'edit_posts' ) ) {
			$args['orderby'] = 'date';
		}

		return $args;
	}

	/**
	 * WordPress lists everyone who published something. For people who can't
	 * edit posts, publishing a document doesn't count.
	 *
	 * @param array<string,mixed> $args WP_User_Query args built for the request.
	 * @return array<string,mixed>
	 */
	public function list_only_other_authors( array $args ): array {
		if ( current_user_can( 'edit_posts' ) || empty( $args['has_published_posts'] ) ) {
			return $args;
		}

		$post_types = array_diff( (array) $args['has_published_posts'], array( Document::POST_TYPE ) );
		// An empty list would turn the condition off and list every user.
		$args['has_published_posts'] = count( $post_types ) > 0 ? $post_types : array( '' );
		return $args;
	}

	/**
	 * Refuses the read of one user under the same rule as the list, with the
	 * error WordPress gives for people who haven't published anything.
	 *
	 * @param mixed               $response Result so far; an error stops the request.
	 * @param array<string,mixed> $handler  Route handler.
	 * @param WP_REST_Request     $request  The REST request.
	 */
	public function refuse_document_authors( mixed $response, array $handler, WP_REST_Request $request ): mixed {
		$callback = $handler['callback'] ?? null;
		if (
			is_wp_error( $response )
			|| ! is_array( $callback )
			|| ! $callback[0] instanceof WP_REST_Users_Controller
			|| 'get_item' !== $callback[1]
			|| current_user_can( 'edit_posts' )
		) {
			return $response;
		}

		$user_id = (int) $request['id'];
		if (
			get_current_user_id() === $user_id
			|| ! get_userdata( $user_id )
			|| current_user_can( 'list_users' )
			|| current_user_can( 'edit_user', $user_id )
		) {
			return $response;
		}

		$post_types = array_diff( get_post_types( array( 'show_in_rest' => true ) ), array( Document::POST_TYPE ) );
		if ( (int) count_user_posts( $user_id, $post_types ) > 0 ) {
			return $response;
		}

		return new WP_Error(
			'rest_user_cannot_view',
			__( 'Sorry, you are not allowed to list users.', 'cortext' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}

	private function is_document_in_feed(): bool {
		return is_feed() && Document::POST_TYPE === get_post_type();
	}
}
