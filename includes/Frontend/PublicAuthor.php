<?php
/**
 * Leaves the author of a document out of WordPress's own public output.
 *
 * Public pages name who created or edited a document only where a view or the
 * document's properties show it, so feeds and author queries don't add it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;

final class PublicAuthor {

	public function register(): void {
		add_filter( 'the_author', array( $this, 'name_the_site_in_feeds' ) );
		add_filter( 'get_the_author_user_url', array( $this, 'omit_url_in_feeds' ) );
		add_filter( 'request', array( $this, 'ignore_author_queries' ) );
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
	 * Drops the author from front-end queries for documents, so filtering by
	 * author doesn't tell who wrote them.
	 *
	 * @param array<string,mixed> $query_vars Query variables of the request.
	 * @return array<string,mixed>
	 */
	public function ignore_author_queries( array $query_vars ): array {
		if ( ! is_admin() && in_array( Document::POST_TYPE, (array) ( $query_vars['post_type'] ?? array() ), true ) ) {
			unset( $query_vars['author'], $query_vars['author_name'] );
		}

		return $query_vars;
	}

	private function is_document_in_feed(): bool {
		return is_feed() && Document::POST_TYPE === get_post_type();
	}
}
