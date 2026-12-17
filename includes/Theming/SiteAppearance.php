<?php
/**
 * The site's appearance settings: its document style, and how published
 * documents look.
 *
 * Both are site settings, for readers: the style is the one published
 * pages read in with the Cortext look. People who write pick their own. Published pages either keep the active WordPress theme, or take the
 * Cortext look: a published document then drops the active theme's styles
 * the way the canvas does, keeps its settings so presets resolve, and shows
 * the site's light or dark palette to match each reader. The rest of the
 * site is left alone either way. A filter can let readers pick another
 * look, and light or dark, for themselves.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

use Cortext\Frontend\Assets;
use Cortext\PostType\Document;

final class SiteAppearance {

	private bool $has_reader_controls = false;

	public const STYLE_OPTION = 'cortext_document_style';

	public const PUBLIC_OPTION = 'cortext_public_appearance';

	public const READER_CONTROLS_FILTER = 'cortext_reader_appearance_controls';

	/**
	 * Where a reader's pick is kept, in their browser only, so pages stay
	 * the same for every reader and can be cached.
	 */
	public const READER_STORAGE_KEY = 'cortext.readerAppearance';

	public function register(): void {
		add_action( 'init', array( $this, 'register_settings' ) );
		add_action( 'rest_api_init', array( $this, 'register_settings' ) );
		add_action( 'wp', array( $this, 'maybe_apply' ) );
	}

	public function register_settings(): void {
		register_setting(
			'cortext',
			self::STYLE_OPTION,
			array(
				'type'              => 'string',
				'default'           => Themes::DEFAULT_STYLE,
				'sanitize_callback' => array( self::class, 'sanitize_style' ),
				'show_in_rest'      => array(
					'schema' => array( 'enum' => array_keys( Themes::styles() ) ),
				),
			)
		);

		register_setting(
			'cortext',
			self::PUBLIC_OPTION,
			array(
				'type'              => 'object',
				'default'           => self::default_public(),
				'sanitize_callback' => array( self::class, 'sanitize_public' ),
				'show_in_rest'      => array(
					'schema' => array(
						'type'                 => 'object',
						'additionalProperties' => false,
						'properties'           => array(
							'mode'  => array(
								'type' => 'string',
								'enum' => array( 'site', 'cortext' ),
							),
							// A palette or one of its variants, as
							// `cortext-dark--teal`, which sanitize_public()
							// checks.
							'light' => array( 'type' => 'string' ),
							'dark'  => array( 'type' => 'string' ),
						),
					),
				),
			)
		);
	}

	/**
	 * A style that no longer exists means the default.
	 *
	 * @param mixed $value Submitted value.
	 */
	public static function sanitize_style( $value ): string {
		return is_string( $value ) && isset( Themes::styles()[ $value ] ) ? $value : Themes::DEFAULT_STYLE;
	}

	/**
	 * The published look, with palettes that are gone or for the wrong
	 * scheme replaced by the defaults. Built-in palettes only, with any of
	 * their accents and versions; palettes of your own stay yours.
	 *
	 * @param mixed $value Submitted value.
	 * @return array{mode: string, light: string, dark: string}
	 */
	public static function sanitize_public( $value ): array {
		$value = is_array( $value ) ? $value : array();
		$pick  = static function ( string $key, string $scheme, string $fallback ) use ( $value ): string {
			$id      = $value[ $key ] ?? '';
			$palette = is_string( $id ) ? Themes::palette( $id ) : null;
			return null !== $palette && $scheme === $palette['scheme'] ? $id : $fallback;
		};
		return array(
			'mode'  => 'site' === ( $value['mode'] ?? '' ) ? 'site' : 'cortext',
			'light' => $pick( 'light', 'light', Themes::DEFAULT_LIGHT ),
			'dark'  => $pick( 'dark', 'dark', Themes::DEFAULT_DARK ),
		);
	}

	/**
	 * Published pages take Cortext's look until someone picks the site's
	 * theme.
	 *
	 * @return array{mode: string, light: string, dark: string}
	 */
	private static function default_public(): array {
		return array(
			'mode'  => 'cortext',
			'light' => Themes::DEFAULT_LIGHT,
			'dark'  => Themes::DEFAULT_DARK,
		);
	}

	public static function style(): string {
		return self::sanitize_style( get_option( self::STYLE_OPTION, Themes::DEFAULT_STYLE ) );
	}

	/**
	 * How published documents look.
	 *
	 * @return array{mode: string, light: string, dark: string}
	 */
	public static function public_appearance(): array {
		return self::sanitize_public( get_option( self::PUBLIC_OPTION, self::default_public() ) );
	}

	public function maybe_apply(): void {
		if ( ! is_singular( Document::POST_TYPE ) || 'cortext' !== self::public_appearance()['mode'] ) {
			return;
		}

		CanvasStyles::start();
		add_filter( 'body_class', array( $this, 'add_body_class' ) );
		add_filter( 'render_block_core/post-title', array( $this, 'add_dateline' ), 10, 3 );
		// The canvas leaves out the Customizer's additional CSS too.
		remove_action( 'wp_head', 'wp_custom_css_cb', 101 );
		add_action( 'wp_enqueue_scripts', array( $this, 'add_cortext_look' ), 20 );
		add_filter( 'wp_preload_resources', array( $this, 'preload_fonts' ) );
		add_action( 'wp_enqueue_scripts', array( $this, 'dequeue_theme_stylesheets' ), PHP_INT_MAX );
		// Block stylesheets a theme registers join the queue while blocks
		// render, after the head.
		add_action( 'wp_footer', array( $this, 'dequeue_theme_stylesheets' ), 1 );

		$post = get_queried_object();
		/**
		 * Filters whether readers of a published document can pick its look
		 * and light or dark, for themselves. Off by default; it only
		 * applies to documents in the Cortext look.
		 *
		 * @param bool     $enabled Whether readers get the picker.
		 * @param \WP_Post $post    The published document.
		 */
		if ( $post instanceof \WP_Post && apply_filters( self::READER_CONTROLS_FILTER, false, $post ) ) {
			$this->has_reader_controls = true;
			add_action( 'wp_head', array( $this, 'print_reader_appearance' ), 1 );
			add_action( 'wp_enqueue_scripts', array( Assets::class, 'enqueue_frontend_runtime' ) );
			add_action( 'wp_footer', array( $this, 'print_reader_controls' ) );
		}
	}

	/**
	 * Stamps the reader's pick on `<html>` before the page paints, as the
	 * app does for the person writing (Preferences), and leaves what the
	 * picker needs on `window.cortextReaderAppearance`. The page's own look
	 * is the fallback for a reader who hasn't picked.
	 */
	public function print_reader_appearance(): void {
		$look = self::public_appearance();
		wp_print_inline_script_tag(
			'window.cortextReaderAppearance=' . wp_json_encode( Themes::reader_data( self::style(), $look['light'], $look['dark'] ) ) . ';'
			. '(function(a,d){var p={};try{p=JSON.parse(localStorage.getItem(' . wp_json_encode( self::READER_STORAGE_KEY ) . '))||{}}catch(e){}'
			. 'var l=a.looks.filter(function(x){return x.id===p.look})[0]||a.site,'
			. 's=p.scheme==="light"||p.scheme==="dark"?p.scheme:window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";'
			. 'd.setAttribute("data-cortext-scheme",s);d.setAttribute("data-cortext-palette",l.palettes[s]);d.setAttribute("data-cortext-style",l.style)'
			. '})(window.cortextReaderAppearance,document.documentElement);'
		);
	}

	/**
	 * Where the picker mounts (`src/frontend.js`).
	 */
	public function print_reader_controls(): void {
		echo '<div id="cortext-reader-appearance" class="cortext-reader-appearance"></div>';
	}

	/**
	 * Marks the page, so the published styles that read Cortext's tokens
	 * apply in the Cortext look only.
	 *
	 * @param string[] $classes Body classes.
	 * @return string[]
	 */
	public function add_body_class( array $classes ): array {
		$classes[] = 'cortext-public-page--cortext-look';
		return $classes;
	}

	/**
	 * Puts the document's date under its title, as the editor does
	 * (`src/blocks/dateline.js`). The document style shows it or not.
	 *
	 * @param string    $block_content The title's HTML.
	 * @param array     $block         The parsed block.
	 * @param \WP_Block $instance      The block, with its context.
	 */
	public function add_dateline( string $block_content, array $block, \WP_Block $instance ): string {
		$post_id = (int) ( $instance->context['postId'] ?? get_the_ID() );
		if ( '' === $block_content || ! $post_id ) {
			return $block_content;
		}
		return $block_content . sprintf(
			'<time class="cortext-dateline" datetime="%s">%s</time>',
			esc_attr( (string) get_the_date( 'c', $post_id ) ),
			esc_html( (string) get_the_date( '', $post_id ) )
		);
	}

	public function add_cortext_look(): void {
		$look = self::public_appearance();
		$css  = $this->has_reader_controls
			? Themes::reader_css( self::style(), $look['light'], $look['dark'] )
			: Themes::visitor_css( self::style(), $look['light'], $look['dark'] );
		// Collection links take the palette's accent, as in the app; the
		// admin blue they use otherwise is hard to read on dark surfaces.
		// The text is smoothed as in the editor, so macOS doesn't draw it
		// heavier for readers than for its writer.
		wp_add_inline_style(
			'cortext-frontend',
			'.cortext-cell-link{color:var(--cortext-accent-text)}.cortext-public-page--cortext-look{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}' . $css
		);
	}

	/**
	 * Fetches the document style's fonts from the head, so the text
	 * doesn't paint in a fallback and shift when they arrive.
	 *
	 * @param array<array<string, string>> $resources Preloads so far.
	 * @return array<array<string, string>>
	 */
	public function preload_fonts( array $resources ): array {
		return array_merge( $resources, Themes::look_font_preloads( self::style() ) );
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
