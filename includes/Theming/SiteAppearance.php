<?php
/**
 * How published Cortext pages look: the Cortext theme or the site's.
 *
 * A site setting, since visitors have no account preference. With the
 * Cortext theme, a published document drops the active theme's styles the
 * way the canvas does, keeps its settings so presets resolve, and follows
 * the visitor's light or dark preference. The rest of the site is left
 * alone either way.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;

final class SiteAppearance {

	public const OPTION = 'cortext_public_appearance';

	public const CORTEXT = 'cortext';

	public const SITE = 'site';

	public function register(): void {
		add_action( 'init', array( $this, 'register_setting' ) );
		add_action( 'wp', array( $this, 'maybe_apply' ) );
	}

	public function register_setting(): void {
		register_setting(
			'cortext',
			self::OPTION,
			array(
				'type'              => 'string',
				'default'           => self::SITE,
				'sanitize_callback' => array( self::class, 'sanitize' ),
				'show_in_rest'      => array(
					'schema' => array(
						'enum' => array( self::CORTEXT, self::SITE ),
					),
				),
			)
		);
	}

	/**
	 * Anything but the Cortext theme means the site's.
	 *
	 * @param mixed $value Submitted value.
	 */
	public static function sanitize( $value ): string {
		return self::CORTEXT === $value ? self::CORTEXT : self::SITE;
	}

	public static function uses_cortext_theme(): bool {
		return self::CORTEXT === get_option( self::OPTION, self::SITE );
	}

	public function maybe_apply(): void {
		if ( ! is_singular( Document::POST_TYPE ) || ! self::uses_cortext_theme() ) {
			return;
		}

		CanvasStyles::start();
		// The canvas leaves out the Customizer's additional CSS too.
		remove_action( 'wp_head', 'wp_custom_css_cb', 101 );
		add_action( 'wp_enqueue_scripts', array( $this, 'add_visitor_scheme' ), 20 );
		add_action( 'wp_enqueue_scripts', array( $this, 'dequeue_theme_stylesheets' ), PHP_INT_MAX );
		// Block stylesheets a theme registers join the queue while blocks
		// render, after the head.
		add_action( 'wp_footer', array( $this, 'dequeue_theme_stylesheets' ), 1 );
	}

	public function add_visitor_scheme(): void {
		// Collection links take the theme's accent, as in the app; the admin
		// blue they use otherwise is hard to read on the dark surface.
		wp_add_inline_style( 'cortext-frontend', '.cortext-cell-link{color:var(--cortext-accent)}' . Themes::visitor_css() );
	}

	/**
	 * Drops the stylesheets the active theme enqueues from its own folder,
	 * as the canvas drops the theme's editor stylesheets, so its link and
	 * heading colors don't land on the Cortext surface.
	 */
	public function dequeue_theme_stylesheets(): void {
		$theme_urls = array_unique( array( get_stylesheet_directory_uri(), get_template_directory_uri() ) );
		foreach ( wp_styles()->queue as $handle ) {
			$src = (string) ( wp_styles()->registered[ $handle ]->src ?? '' );
			foreach ( $theme_urls as $url ) {
				if ( str_starts_with( $src, $url . '/' ) ) {
					wp_dequeue_style( $handle );
				}
			}
		}
	}
}
