<?php
/**
 * Updates Cortext mention links during public rendering.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Mention\Mention;
use Cortext\Mention\People;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\PublishedOnPages;
use Cortext\PostType\SvgIcon;
use Cortext\Runtime\Features;
use WP_Post;
use WP_User;

final class MentionRenderer {

	/**
	 * Creates a renderer for a published page, or for a read inside Cortext.
	 *
	 * @param bool $on_published_page Whether the text goes on a published
	 *                                page, which leaves out the titles of
	 *                                documents the reader can't open. Inside
	 *                                Cortext, a mention keeps its saved text.
	 */
	public function __construct( private bool $on_published_page = true ) {}

	public function register(): void {
		add_filter( 'the_content', array( $this, 'refresh_mentions' ), 12 );
	}

	public function refresh_mentions( string $content ): string {
		return $this->render_link_mention_icons(
			$this->refresh_person_mentions( $this->refresh_document_mentions( $content ) )
		);
	}

	/**
	 * Shows each link mention's site icon. The icon is saved as a data
	 * attribute, since a saved style would be stripped for authors who can't
	 * post unfiltered HTML, and set here as the variable the chip draws.
	 *
	 * @param string $content Post content.
	 */
	private function render_link_mention_icons( string $content ): string {
		if ( ! str_contains( $content, Mention::LINK_ICON_ATTRIBUTE ) ) {
			return $content;
		}

		$tags = new \WP_HTML_Tag_Processor( $content );
		while (
			$tags->next_tag(
				array(
					'tag_name'   => 'A',
					'class_name' => Mention::LINK_CLASS,
				)
			)
		) {
			$icon = $tags->get_attribute( Mention::LINK_ICON_ATTRIBUTE );
			$url  = is_string( $icon ) ? esc_url_raw( $icon, array( 'http', 'https' ) ) : '';
			if ( '' === $url ) {
				// Not a web address: show the link glyph instead.
				$tags->remove_attribute( Mention::LINK_ICON_ATTRIBUTE );
				continue;
			}
			$tags->set_attribute( 'style', sprintf( '--cortext-link-mention-icon: url("%s");', $url ) );
		}

		return $tags->get_updated_html();
	}

	private function refresh_document_mentions( string $content ): string {
		if ( ! str_contains( $content, Mention::ATTRIBUTE ) ) {
			return $content;
		}

		$ids = $this->extract_ids( $content );
		if ( count( $ids ) > 0 && function_exists( '_prime_post_caches' ) ) {
			_prime_post_caches( $ids, true, true );
		}

		// Titles and icons depend on the current viewer's read access. Do not
		// let a page cache reuse a signed-in render for someone who cannot read
		// the target document; that would leak the mention title.
		//
		// Only touch anchors emitted by Cortext. Mention markup does not put `>`
		// inside attribute values, so the regex can stay narrow.
		$pattern = '#<a\b(?=[^>]*\b' . Mention::ATTRIBUTE . '=(["\'])(?P<id>\d+)\1)[^>]*>(?P<inner>.*?)</a>#is';
		$next    = preg_replace_callback(
			$pattern,
			array( $this, 'replace_anchor' ),
			$content
		);

		return is_string( $next ) ? $next : $content;
	}

	private function refresh_person_mentions( string $content ): string {
		if ( ! str_contains( $content, Mention::PERSON_ATTRIBUTE ) ) {
			return $content;
		}

		$mode = ( new Features() )->public_person_mentions();
		if ( Features::PERSON_MENTIONS_TEXT === $mode ) {
			return $content;
		}

		if ( preg_match_all( Mention::USER_ID_PATTERN, $content, $matches ) ) {
			cache_users( array_values( array_unique( array_map( 'intval', $matches[2] ) ) ) );
		}

		// Rich text can nest span formats (underline) inside a mention, so
		// match balanced spans up to the mention's own closing tag.
		$balanced = '(?P<nested><span\b[^>]*>(?:[^<]++|<(?!/?span\b)|(?&nested))*</span>)';
		$pattern  = '#<span\b(?=[^>]*\b' . Mention::PERSON_ATTRIBUTE . '=(["\'])(?P<id>\d+)\1)[^>]*>(?P<inner>(?:[^<]++|<(?!/?span\b)|' . $balanced . ')*)</span>#is';
		$next     = preg_replace_callback(
			$pattern,
			fn( array $matches ): string => $this->replace_person( $matches, Features::PERSON_MENTIONS_AVATAR === $mode ),
			$content
		);

		return is_string( $next ) ? $next : $content;
	}

	/**
	 * Builds current markup for one person mention.
	 *
	 * @param array<string,string> $matches     Regex matches.
	 * @param bool                 $with_avatar Whether to add the avatar.
	 */
	private function replace_person( array $matches, bool $with_avatar ): string {
		$id   = (int) ( $matches['id'] ?? 0 );
		$user = get_userdata( $id );

		if ( ! $user instanceof WP_User || ! user_can( $user, People::MEMBER_CAPABILITY ) ) {
			return sprintf(
				'<span class="%1$s %1$s--missing" %2$s="%3$d">%4$s</span>',
				Mention::PERSON_CLASS,
				Mention::PERSON_ATTRIBUTE,
				$id,
				esc_html( wp_strip_all_tags( (string) ( $matches['inner'] ?? '' ) ) )
			);
		}

		$avatar = $with_avatar ? People::avatar_url( $id ) : '';
		$class  = Mention::PERSON_CLASS;
		$style  = '';
		if ( '' !== $avatar ) {
			$class .= ' ' . Mention::PERSON_CLASS . '--with-avatar';
			$style  = sprintf( ' style="--cortext-mention-avatar: url(\'%s\');"', esc_url( $avatar ) );
		}

		return sprintf(
			'<span class="%1$s" %2$s="%3$d"%4$s>%5$s</span>',
			$class,
			Mention::PERSON_ATTRIBUTE,
			$id,
			$style,
			esc_html( $user->display_name )
		);
	}

	/**
	 * Extracts distinct target ids from mention anchors.
	 *
	 * @param string $content Rendered HTML content.
	 * @return int[]
	 */
	private function extract_ids( string $content ): array {
		if ( ! preg_match_all( Mention::ID_PATTERN, $content, $matches ) ) {
			return array();
		}

		$ids = array_map( 'intval', $matches[2] );
		$ids = array_filter(
			$ids,
			static fn( int $id ): bool => $id > 0
		);
		return array_values( array_unique( $ids ) );
	}

	/**
	 * Builds current markup for one mention anchor.
	 *
	 * @param array<string,string> $matches Regex matches.
	 */
	private function replace_anchor( array $matches ): string {
		$id       = (int) ( $matches['id'] ?? 0 );
		$snapshot = wp_strip_all_tags( (string) ( $matches['inner'] ?? '' ) );
		$post     = get_post( $id );

		if (
			$this->on_published_page
			&& $post instanceof WP_Post
			&& post_type_supports( $post->post_type, 'cortext-document' )
			&& PrivateTitles::is_hidden( $post )
		) {
			// The saved label is the document's title, kept up to date while
			// it's private.
			return sprintf(
				'<span class="cortext-mention cortext-mention--private">%s</span>',
				esc_html( PrivateTitles::label() )
			);
		}

		if ( ! $this->can_render_target( $post, $id ) ) {
			return sprintf(
				'<span class="cortext-mention cortext-mention--missing">%s</span>',
				esc_html( $snapshot )
			);
		}

		// `get_the_title()` without its "Private:" and "Protected:"
		// prefixes, which the editor doesn't show: the same `the_title`
		// filters, so quotes still curl.
		$title = (string) apply_filters( 'the_title', $post->post_title, $post->ID );
		if ( '' === trim( $title ) ) {
			$title = __( '(untitled)', 'cortext' );
		}

		// A collection's mention, or a row's, is tinted with the collection's
		// color, as relation chips are.
		$color = Document::linked_color( $id );

		return sprintf(
			'<a class="cortext-mention" data-crtxt-mention="%1$d"%2$s data-crtxt-path="%3$s" href="%4$s">%5$s</a>',
			$id,
			$this->icon_attributes( $post ) . ( null === $color ? '' : sprintf( ' data-crtxt-collection-color="%d"', $color ) ),
			esc_attr( $this->path_for( $post ) ),
			esc_url( get_permalink( $post ) ),
			esc_html( $title )
		);
	}

	private function path_for( WP_Post $post ): string {
		$slug = trim( (string) $post->post_name );
		return '' === $slug ? (string) $post->ID : "{$slug}-{$post->ID}";
	}

	private function icon_attributes( WP_Post $post ): string {
		$raw     = $this->icon_meta_for( $post );
		$decoded = json_decode( $raw, true );

		if ( is_array( $decoded ) ) {
			if ( 'emoji' === ( $decoded['type'] ?? '' ) && is_string( $decoded['value'] ?? null ) && '' !== $decoded['value'] ) {
				return sprintf(
					' data-crtxt-icon-emoji="%s"',
					esc_attr( (string) $decoded['value'] )
				);
			}

			if ( 'image' === ( $decoded['type'] ?? '' ) ) {
				$image_id = (int) ( $decoded['id'] ?? 0 );
				$url      = '';
				if ( $image_id > 0 ) {
					$url = wp_get_attachment_image_url( $image_id, 'thumbnail' );
					if ( ! $url ) {
						$url = wp_get_attachment_url( $image_id );
					}
				}
				if ( $url ) {
					return sprintf(
						' data-crtxt-icon-image="true" style="--cortext-mention-icon-image: url(\'%s\');"',
						esc_url( $url )
					);
				}
			}

			// An SVG drawing is the mention's mask, like a library glyph,
			// painted in its color or the text's.
			$svg = 'svg' === ( $decoded['type'] ?? '' ) ? SvgIcon::clean( $decoded ) : null;
			if ( null !== $svg ) {
				return sprintf(
					' style="--cortext-mention-icon-mask: url(\'%s\');%s"',
					esc_attr( 'data:image/svg+xml,' . rawurlencode( SvgIcon::markup( $svg ) ) ),
					isset( $svg['color'] ) ? ' --cortext-mention-icon-color: ' . esc_attr( DocumentIdentity::ICON_COLORS[ $svg['color'] ] ) . ';' : ''
				);
			}

			if ( 'wp' === ( $decoded['type'] ?? '' ) && is_string( $decoded['name'] ?? null ) && '' !== $decoded['name'] ) {
				$color = is_string( $decoded['color'] ?? null ) ? (string) $decoded['color'] : '';
				$style = isset( DocumentIdentity::ICON_COLORS[ $color ] )
					? ' style="--cortext-mention-icon-color: ' . esc_attr( DocumentIdentity::ICON_COLORS[ $color ] ) . ';"'
					: '';
				return sprintf(
					' data-crtxt-icon-wp="%1$s"%2$s',
					esc_attr( (string) $decoded['name'] ),
					$style
				);
			}
		}

		return '';
	}

	private function icon_meta_for( WP_Post $post ): string {
		$icon = (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		if ( '' !== $icon ) {
			return $icon;
		}
		if ( Document::is_collection_post( $post ) ) {
			return (string) wp_json_encode(
				array(
					'type' => 'wp',
					'name' => 'collection',
				)
			);
		}

		return '';
	}

	private function can_render_target( ?WP_Post $post, int $id ): bool {
		if ( ! $post instanceof WP_Post ) {
			return false;
		}
		if ( in_array( $post->post_status, array( Documents::STATUS_TRASH, Documents::STATUS_ARCHIVED ), true ) ) {
			return false;
		}
		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return false;
		}
		// `read_post` maps a published post to the `read` capability, which
		// logged-out visitors lack, so check public visibility first.
		return PublishedOnPages::has_address( $post ) || current_user_can( 'read_post', $id );
	}
}
