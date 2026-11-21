<?php
/**
 * Server-side registration and rendering for the cortext/bookmark block.
 *
 * The block stores the link's details (title, description, image, icon,
 * site name) as attributes when it's made in the editor, so this render
 * only prints them. The markup matches `src/blocks/bookmark/BookmarkCard.js`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

final class Bookmark {

	public const BLOCK_NAME = 'cortext/bookmark';

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		$block_path = CORTEXT_PATH . 'build/blocks/bookmark';
		if ( ! is_readable( $block_path . '/block.json' ) ) {
			$block_path = CORTEXT_PATH . 'src/blocks/bookmark';
		}

		register_block_type(
			$block_path,
			array(
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * Renders the bookmark card.
	 *
	 * The image and icon load from the linked site, as stored. With no
	 * referrer, hotlink-protected hosts are more likely to serve them.
	 *
	 * @param array  $attributes Block attributes.
	 * @param string $content    Inner block content (unused).
	 * @return string HTML output.
	 */
	// phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
	public function render( array $attributes, string $content ): string {
		$url = esc_url( (string) ( $attributes['url'] ?? '' ) );
		if ( '' === $url ) {
			return '';
		}

		$title       = (string) ( $attributes['title'] ?? '' );
		$description = (string) ( $attributes['description'] ?? '' );
		$site_name   = (string) ( $attributes['siteName'] ?? '' );
		$image       = esc_url( (string) ( $attributes['image'] ?? '' ) );
		$icon        = esc_url( (string) ( $attributes['icon'] ?? '' ) );
		$raw_url     = (string) $attributes['url'];

		$text = sprintf(
			'<span class="cortext-bookmark__title">%s</span>',
			esc_html( '' !== $title ? $title : $raw_url )
		);
		if ( '' !== $description ) {
			$text .= sprintf(
				'<span class="cortext-bookmark__description">%s</span>',
				esc_html( $description )
			);
		}
		$text .= sprintf(
			'<span class="cortext-bookmark__site">%s<span class="cortext-bookmark__site-name">%s</span></span>',
			'' !== $icon
				? sprintf( '<img class="cortext-bookmark__icon" src="%s" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />', $icon )
				: '',
			esc_html( '' !== $site_name ? $site_name : $raw_url )
		);

		$image_html = '' !== $image
			? sprintf(
				'<span class="cortext-bookmark__image"><img src="%s" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" /></span>',
				$image
			)
			: '';

		return sprintf(
			'<div %s><a class="cortext-bookmark" href="%s" target="_blank" rel="noopener noreferrer"><span class="cortext-bookmark__text">%s</span>%s</a></div>',
			get_block_wrapper_attributes(),
			$url,
			$text,
			$image_html
		);
	}
}
