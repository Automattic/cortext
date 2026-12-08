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
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\SvgIcon;
use WP_Post;

final class MentionRenderer {

	public function register(): void {
		add_filter( 'the_content', array( $this, 'refresh_mentions' ), 12 );
	}

	public function refresh_mentions( string $content ): string {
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

		if ( ! $this->can_render_target( $post, $id ) ) {
			return sprintf(
				'<span class="cortext-mention cortext-mention--missing">%s</span>',
				esc_html( $snapshot )
			);
		}

		$title = get_the_title( $post );
		if ( '' === trim( $title ) ) {
			$title = __( '(untitled)', 'cortext' );
		}

		return sprintf(
			'<a class="cortext-mention" data-crtxt-mention="%1$d"%2$s data-crtxt-path="%3$s" href="%4$s">%5$s</a>',
			$id,
			$this->icon_attributes( $post ),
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

		if ( ! DocumentPlacement::is_in_tree( (int) $post->ID ) ) {
			return (string) wp_json_encode(
				array(
					'type' => 'wp',
					'name' => 'listItem',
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
		return current_user_can( 'read_post', $id );
	}
}
