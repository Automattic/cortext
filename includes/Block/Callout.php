<?php
/**
 * Server-side registration and rendering for the cortext/callout block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Editor\DocumentIconBlock;
use Cortext\PostType\DocumentIdentity;

final class Callout {

	public const BLOCK_NAME = 'cortext/callout';

	/**
	 * Named colors, mirroring `src/blocks/callout/constants.js`.
	 */
	public const COLORS = array( 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red' );

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		$block_path = CORTEXT_PATH . 'build/blocks/callout';
		if ( ! is_readable( $block_path . '/block.json' ) ) {
			$block_path = CORTEXT_PATH . 'src/blocks/callout';
		}

		register_block_type(
			$block_path,
			array(
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * Wraps the saved inner blocks with the tinted box and its icon. The
	 * editor builds the same structure in `src/blocks/callout/edit.js`.
	 *
	 * @param array  $attributes Block attributes.
	 * @param string $content    Rendered inner blocks.
	 */
	public function render( array $attributes, string $content ): string {
		$color = in_array( $attributes['color'] ?? '', self::COLORS, true ) ? $attributes['color'] : 'gray';

		$icon_markup = '';
		if ( is_array( $attributes['icon'] ?? null ) ) {
			// Reuse the document icon's validation, then keep the two kinds the
			// callout picker offers.
			$icon = json_decode( DocumentIdentity::sanitize( (string) wp_json_encode( $attributes['icon'], JSON_UNESCAPED_UNICODE ) ), true );
			if ( is_array( $icon ) && in_array( $icon['type'], array( 'emoji', 'wp' ), true ) ) {
				$icon_markup = DocumentIconBlock::icon_markup( $icon );
			}
		}

		$icon_html = '' === $icon_markup
			? ''
			: '<div class="wp-block-cortext-callout__icon" aria-hidden="true">' . $icon_markup . '</div>';

		return sprintf(
			'<div %1$s>%2$s<div class="wp-block-cortext-callout__content">%3$s</div></div>',
			get_block_wrapper_attributes( array( 'class' => 'has-callout-color-' . $color ) ),
			$icon_html,
			$content
		);
	}
}
