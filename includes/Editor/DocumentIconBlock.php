<?php
/**
 * Server-side registration and frontend render for the
 * `cortext/document-icon` block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Editor;

defined( 'ABSPATH' ) || exit;

use Cortext\Frontend\Assets;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\SvgIcon;

final class DocumentIconBlock {

	public const BLOCK_NAME = 'cortext/document-icon';

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		register_block_type(
			self::BLOCK_NAME,
			array(
				'api_version'     => 3,
				'title'           => __( 'Document icon', 'cortext' ),
				'category'        => 'widgets',
				'icon'            => 'smiley',
				'uses_context'    => array( 'postId', 'postType' ),
				'supports'        => array(
					'html'     => false,
					'reusable' => false,
					'multiple' => false,
					'inserter' => false,
				),
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * Frontend render: emits the emoji span or `<img>` for the document icon
	 * meta. Returns an empty string when the block is rendered outside a
	 * document context or the meta is empty, so themes don't have to guard.
	 *
	 * @param array  $attributes Block attributes (unused; meta is the source of truth).
	 * @param string $content    Inner HTML (none; block is dynamic).
	 * @param object $block      Parsed block instance, carrying context.
	 */
	public function render( $attributes, $content, $block ): string {
		$post_id = isset( $block->context['postId'] ) ? (int) $block->context['postId'] : 0;
		if ( $post_id <= 0 ) {
			return '';
		}

		$raw = (string) get_post_meta( $post_id, DocumentIdentity::META_KEY, true );
		if ( '' === $raw ) {
			return '';
		}

		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) || empty( $decoded['type'] ) ) {
			return '';
		}

		$markup = self::icon_markup( $decoded );
		return '' === $markup ? '' : '<div class="cortext-document-icon-block">' . $markup . '</div>';
	}

	/**
	 * Markup for one decoded icon value (see `DocumentIdentity::sanitize()` for
	 * the shapes). Shared with blocks that show an icon, so the public page
	 * renders and hydrates them the same way.
	 *
	 * @param array $decoded Decoded icon value.
	 */
	public static function icon_markup( array $decoded ): string {
		switch ( $decoded['type'] ?? '' ) {
			case 'emoji':
				$emoji = isset( $decoded['value'] ) ? (string) $decoded['value'] : '';
				if ( '' === $emoji ) {
					return '';
				}
				return sprintf(
					'<span class="cortext-document-icon cortext-document-icon--emoji" aria-hidden="true">%s</span>',
					esc_html( $emoji )
				);

			case 'image':
				$attachment_id = isset( $decoded['id'] ) ? (int) $decoded['id'] : 0;
				if ( $attachment_id <= 0 ) {
					return '';
				}
				return wp_get_attachment_image(
					$attachment_id,
					'thumbnail',
					false,
					array( 'class' => 'cortext-document-icon cortext-document-icon--image' )
				);

			case 'wp':
				// @wordpress/icons is JS-only, so the glyph isn't available in
				// PHP (tech-debt.md#td-icon-registry-coverage). Emit a marker carrying the icon name (and color) and let
				// the frontend runtime hydrate the SVG into it. Enqueue that
				// runtime here so it loads on pages that have no data-view block.
				$name = isset( $decoded['name'] ) ? (string) $decoded['name'] : '';
				if ( '' === $name ) {
					return '';
				}
				Assets::enqueue_frontend_runtime();
				$color = isset( $decoded['color'] ) ? (string) $decoded['color'] : '';
				// The glyph hydrates with `currentColor`, so the span's color
				// flows in.
				$style = isset( DocumentIdentity::ICON_COLORS[ $color ] )
					? sprintf( ' style="color:%s"', esc_attr( DocumentIdentity::ICON_COLORS[ $color ] ) )
					: '';
				return sprintf(
					'<span class="cortext-document-icon cortext-document-icon--wp" data-icon="%s"%s aria-hidden="true"></span>',
					esc_attr( $name ),
					$style
				);

			case 'svg':
				$svg = SvgIcon::clean( $decoded );
				if ( null === $svg ) {
					return '';
				}
				$style = isset( $svg['color'] )
					? sprintf( ' style="color:%s"', esc_attr( DocumentIdentity::ICON_COLORS[ $svg['color'] ] ) )
					: '';
				return '<span class="cortext-document-icon cortext-document-icon--svg"' . $style . ' aria-hidden="true">' . SvgIcon::markup( $svg ) . '</span>';
		}

		return '';
	}
}
