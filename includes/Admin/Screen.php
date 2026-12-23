<?php
/**
 * Wp-admin top-level page that hosts the Cortext React shell.
 *
 * Lives under `wp-admin/admin.php?page=cortext` so `is_admin()` is true and
 * the editor inherits admin defaults: `wp_should_load_separate_core_block_assets()`
 * is false (full block CSS lands on `wp-block-library` + `global-styles`),
 * the admin bar belongs to wp-admin chrome we hide via body class, and the
 * REST nonce / user context are already set up.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Admin;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\AiTools;
use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\Rest\SidebarTreePreferencesController;
use Cortext\Rest\TourController;
use Cortext\SampleContent;
use Cortext\Runtime\Features;
use Cortext\Runtime\Experiments;
use Cortext\Runtime\OpenStreetMap;
use Cortext\Runtime\UsageStats;
use Cortext\Theming\CanvasStyles;
use Cortext\Theming\Preferences;
use Cortext\Theming\Themes;

final class Screen {

	// Who can open the workspace. Mentions treat these users as members.
	public const CAPABILITY     = Document::CAPABILITY;
	public const MENU_SLUG      = 'cortext';
	public const HOOK_SUFFIX    = 'toplevel_page_' . self::MENU_SLUG;
	private const SCRIPT_HANDLE = 'cortext-shell';
	private const BODY_CLASS    = 'cortext-fullscreen';

	// What the sidebar tree asks for (preload_paths()).
	private const DOCUMENTS_PATH = '/wp/v2/crtxt_documents';
	private const TREE_STATUSES  = array( 'draft', 'private', 'publish' );
	private const TREE_FIELDS    = 'id,type,parent,menu_order,status,slug,title,meta,cortext_defines_trait,cortext_has_tree_children,cortext_frozen,modified_gmt';

	public function register(): void {
		add_action( 'admin_menu', array( $this, 'register_menu' ) );
		add_action( 'admin_head-' . self::HOOK_SUFFIX, array( $this, 'render_favicon' ) );
		add_action( 'admin_head-' . self::HOOK_SUFFIX, array( $this, 'render_preferences' ) );
		add_action( 'admin_head-' . self::HOOK_SUFFIX, array( $this, 'render_font_preloads' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_assets' ) );
		// tech-debt.md#td-command-palette-host-glue: core adds this late; run after it so this
		// screen only has one palette.
		add_action( 'admin_enqueue_scripts', array( $this, 'dequeue_core_command_palette' ), 100 );
		add_filter( 'admin_body_class', array( $this, 'add_body_class' ) );
	}

	public function register_menu(): void {
		add_menu_page(
			__( 'Cortext', 'cortext' ),
			__( 'Cortext', 'cortext' ),
			self::CAPABILITY,
			self::MENU_SLUG,
			array( $this, 'render' ),
			'dashicons-welcome-write-blog',
			'58.5'
		);
	}

	public function render(): void {
		echo '<div id="cortext-root" class="cortext-root"></div>';
	}

	/**
	 * The tab follows the browser's scheme, not the look. The light icon
	 * has no media query, so a browser that ignores media queries shows it.
	 */
	public function render_favicon(): void {
		printf(
			'<link rel="icon" href="%s" sizes="256x256" type="image/png" />' . "\n",
			esc_url( CORTEXT_URL . 'assets/brand/icon-light.png' )
		);
		printf(
			'<link rel="icon" href="%s" sizes="256x256" type="image/png" media="(prefers-color-scheme: dark)" />' . "\n",
			esc_url( CORTEXT_URL . 'assets/brand/icon-dark.png' )
		);
	}

	/**
	 * Stamps the look on `<html>` from the head. The app's scripts load in
	 * the footer, after the browser has painted the page once, so from
	 * there a dark look would first show wp-admin's light gray.
	 */
	public function render_preferences(): void {
		wp_print_inline_script_tag( ( new Preferences() )->get_bootstrap_js() );
	}

	/**
	 * Starts fetching the look's fonts from the head, so the app's first
	 * paint already has them instead of swapping them in and shifting.
	 * Printed here rather than through `wp_preload_resources`, whose other
	 * callbacks are written for the front end.
	 */
	public function render_font_preloads(): void {
		$appearance = Themes::user_appearance( get_current_user_id() );
		foreach ( Themes::look_font_preloads( $appearance['style'], $appearance['interface'] ) as $font ) {
			printf(
				'<link rel="preload" href="%s" as="font" type="font/woff2" crossorigin="anonymous" />' . "\n",
				esc_url( $font['href'] )
			);
		}
	}

	/**
	 * Returns the settings passed to the React shell at startup.
	 *
	 * @return array{adminUrl:string,aiTools:bool,capabilities:array{manageOptions:bool},experiments:array<string,bool>,features:array<string,bool>,menuSlug:string,openStreetMap:array{enabled:bool},sampleContent:bool,tour:array{off:bool,done:string[]},usageStats:array{enabled:bool,locked:bool,decided:bool,visitUrl:string|null,featuresToday:string[]}}
	 */
	public function client_settings(): array {
		$usage = new UsageStats();
		return array(
			'adminUrl'      => admin_url(),
			'aiTools'       => AiTools::is_available(),
			'aiActivity'    => null !== AiTools::command(),
			'capabilities'  => array(
				'manageOptions' => current_user_can( 'manage_options' ),
			),
			'experiments'   => ( new Experiments() )->to_client_settings(),
			'features'      => ( new Features() )->to_client_settings(),
			// The sidebar's Published row is there from the first paint.
			'hasPublished'  => ( new Documents() )->has_published(),
			'menuSlug'      => self::MENU_SLUG,
			'openStreetMap' => ( new OpenStreetMap() )->to_client_settings(),
			'sampleContent' => SampleContent::exists(),
			'tour'          => ( new TourController() )->get_state( get_current_user_id() ),
			'usageStats'    => $usage->to_client_settings() + array(
				'visitUrl'      => $usage->visit_url(),
				'featuresToday' => $usage->features_counted_today(),
			),
		);
	}

	/**
	 * Block editor settings for the canvas, including the assets its iframe
	 * loads.
	 *
	 * WordPress prints the session check (`wp_auth_check_html()`) with the
	 * footer scripts, and the iframe assets are captured from that output, so
	 * the canvas would get the "Session expired" markup without the styles
	 * that hide it, and flash it while it loads. The page prints its own copy.
	 *
	 * @return array Editor settings.
	 */
	public function block_editor_settings(): array {
		$priority = has_action( 'wp_print_footer_scripts', 'wp_auth_check_html' );
		if ( false !== $priority ) {
			remove_action( 'wp_print_footer_scripts', 'wp_auth_check_html', $priority );
		}

		$settings = CanvasStyles::apply(
			static fn () => get_block_editor_settings(
				array(),
				new \WP_Block_Editor_Context( array( 'name' => 'core/edit-post' ) )
			)
		);

		// The theme's editor stylesheets and the Customizer's additional CSS
		// style the site's look; the canvas takes the Cortext theme's
		// instead. Global styles (already without the theme's styles) stay.
		if ( isset( $settings['styles'] ) && is_array( $settings['styles'] ) ) {
			$settings['styles'] = array_values(
				array_filter(
					$settings['styles'],
					static fn ( $style ) => ! empty( $style['isGlobalStyles'] )
						|| ! in_array( $style['__unstableType'] ?? '', array( 'theme', 'user' ), true )
				)
			);
		}

		if ( false !== $priority ) {
			add_action( 'wp_print_footer_scripts', 'wp_auth_check_html', $priority );
		}
		return $settings;
	}

	public function enqueue_assets( string $hook_suffix ): void {
		if ( self::HOOK_SUFFIX !== $hook_suffix ) {
			return;
		}

		// Loads wp.media so MediaUpload (in the icon picker popover and the
		// core/post-featured-image block inside the editor iframe) can open
		// the WordPress media library.
		wp_enqueue_media();
		wp_enqueue_script( 'heartbeat' );
		wp_add_inline_script(
			'heartbeat',
			'if ( window.wp && wp.heartbeat ) { wp.heartbeat.interval( 10 ); }'
		);

		block_editor_rest_api_preload( self::preload_paths(), new \WP_Block_Editor_Context( array( 'name' => self::MENU_SLUG ) ) );

		$asset_path = CORTEXT_PATH . 'build/index.asset.php';
		if ( ! file_exists( $asset_path ) ) {
			// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped
			throw new \Exception( "Missing asset file at '$asset_path'" );
		}

		/**
		 * Script asset manifest emitted by @wordpress/scripts.
		 *
		 * @var array{dependencies: string[], version: string} $asset
		 */
		$asset = require $asset_path;

		// Core's inline formats (bold, link, text color, underline, inline
		// math and the rest) come from this script, which core's own
		// editor screens load themselves.
		wp_enqueue_script( 'wp-format-library' );
		wp_enqueue_style( 'wp-format-library' );

		// Document actions run through abilities. Core ships the abilities
		// client only as script modules, which the bundle imports on demand.
		wp_enqueue_script(
			self::SCRIPT_HANDLE,
			CORTEXT_URL . 'build/index.js',
			$asset['dependencies'],
			$asset['version'],
			array(
				'in_footer'           => true,
				'module_dependencies' => array(
					array(
						'id'     => '@wordpress/abilities',
						'import' => 'dynamic',
					),
					array(
						'id'     => '@wordpress/core-abilities',
						'import' => 'dynamic',
					),
				),
			)
		);

		wp_add_inline_script(
			self::SCRIPT_HANDLE,
			'window.cortextSettings = ' . wp_json_encode( $this->client_settings() ) . ';',
			'before'
		);

		wp_set_script_translations( self::SCRIPT_HANDLE, 'cortext' );

		// Resolve the stylesheets the iframe canvas needs (core block CSS,
		// theme.json global styles, etc.) and hand them to EditorProvider via
		// a global. In admin context `wp_should_load_separate_core_block_assets()`
		// is false, so `wp-block-library` is registered pointing at the full
		// `style.css` — no src-swap or theme.json loop needed here.
		$editor_settings = $this->block_editor_settings();

		if ( ! isset( $editor_settings['styles'] ) || ! is_array( $editor_settings['styles'] ) ) {
			$editor_settings['styles'] = array();
		}
		if ( ! isset( $editor_settings['postLock'] ) || ! is_array( $editor_settings['postLock'] ) ) {
			$editor_settings['postLock'] = array();
		}
		$editor_settings['postLock'] = array_merge(
			array( 'isLocked' => false ),
			$editor_settings['postLock']
		);
		if ( ! isset( $editor_settings['postLockUtils'] ) || ! is_array( $editor_settings['postLockUtils'] ) ) {
			$editor_settings['postLockUtils'] = array();
		}
		$editor_settings['postLockUtils'] = array_merge(
			array(
				'nonce'       => '',
				'unlockNonce' => '',
				'ajaxUrl'     => admin_url( 'admin-ajax.php' ),
			),
			$editor_settings['postLockUtils']
		);
		// One screen edits every document, so core can't tie block bindings to
		// a post and turns their picker off. Anyone who can edit documents may
		// bind their blocks; read-only documents stay locked by the editor.
		$editor_settings['canUpdateBlockBindings'] = current_user_can( 'edit_posts' );

		// The block editor iframe only sees stylesheets listed in
		// `editor_settings.styles`. Webpack splits Cortext's CSS into
		// `build/index.css` (shell chrome) and `build/editor.css` (editor
		// surfaces: column chrome, cell rendering, DataViews CSS, data-view
		// block). Both need to reach the iframe. `@import` inside the `css`
		// entry gets stripped by core's transformStyles, so inline each
		// file.
		// FIXME: the data-view block should declare its own `editorStyle`
		// in `block.json` so WP propagates it to the iframe natively. This
		// is the stop-gap until then.
		foreach ( array( 'build/index.css', 'build/editor.css' ) as $relative ) {
			$style_path = CORTEXT_PATH . $relative;
			if ( ! file_exists( $style_path ) ) {
				continue;
			}
			$style_css = file_get_contents( $style_path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
			if ( is_string( $style_css ) && '' !== $style_css ) {
				$editor_settings['styles'][] = array( 'css' => $style_css );
			}
		}

		// The canvas paints with the Cortext theme's tokens.
		$editor_settings['styles'][] = array( 'css' => Themes::user_css( get_current_user_id() ) );

		wp_add_inline_script(
			self::SCRIPT_HANDLE,
			'window.cortextEditorSettings = ' . wp_json_encode( $editor_settings ) . ';',
			'before'
		);

		// `wp-edit-blocks` ships `block-editor/content.css` (canvas styles);
		// `wp-block-editor` adds `block-editor/style.css` (toolbar popover).
		wp_enqueue_style( 'wp-edit-blocks' );
		wp_enqueue_style( 'wp-block-editor' );

		$style_path = CORTEXT_PATH . 'build/index.css';
		if ( file_exists( $style_path ) ) {
			wp_enqueue_style(
				self::SCRIPT_HANDLE,
				CORTEXT_URL . 'build/index.css',
				array(),
				$asset['version']
			);
			wp_add_inline_style( self::SCRIPT_HANDLE, Themes::user_css( get_current_user_id() ) );
		}
	}

	/**
	 * The requests the sidebar makes as it mounts, answered in the page so
	 * it paints filled in instead of waiting on each. apiFetch matches them
	 * by path and query, in any order, so each must ask what the app asks:
	 * the tree's branches and records (`buildSidebarTreeBranchPath()` and
	 * `buildSidebarTreeRecordPath()` in
	 * `src/components/sidebar/useSidebarTree.js`), with the branches the
	 * user left open, and the collections Favorites labels its items with
	 * (`COLLECTION_QUERY` in `src/collections.js`, behind the post types
	 * core-data reads first). A path that drifts from
	 * those only loses its head start.
	 *
	 * @return string[]
	 */
	public static function preload_paths(): array {
		$paths = array(
			'/cortext/v1/favorites',
			'/cortext/v1/recents',
			'/cortext/v1/workspace-home',
			'/cortext/v1/sidebar-tree-preferences',
			// core-data reads the post types before any list of documents.
			'/wp/v2/types?context=view',
			self::tree_branch_path( 0 ),
			self::DOCUMENTS_PATH . '?' . http_build_query(
				array(
					'context'             => 'edit',
					'per_page'            => 100,
					'status'              => self::TREE_STATUSES,
					'cortext_collections' => 1,
					'_fields'             => 'id,parent,slug,title,meta,cortext_defines_trait,crtxt_trait',
				)
			),
		);
		foreach ( ( new SidebarTreePreferencesController() )->resolve_stored_expanded( get_current_user_id() ) as $id ) {
			// The app finds top-level documents in the root branch.
			if ( get_post( $id )->post_parent ) {
				// A single record also says whether it's in the tree, as
				// the app asks for it.
				$paths[] = self::DOCUMENTS_PATH . '/' . $id . '?' . http_build_query(
					array(
						'context' => 'edit',
						'_fields' => self::TREE_FIELDS . ',cortext_in_tree',
					)
				);
			}
			$paths[] = self::tree_branch_path( $id );
		}
		return $paths;
	}

	private static function tree_branch_path( int $parent_id ): string {
		return self::DOCUMENTS_PATH . '?' . http_build_query(
			array(
				'context'            => 'edit',
				'parent'             => $parent_id,
				'page'               => 1,
				'per_page'           => 20,
				'status'             => self::TREE_STATUSES,
				'cortext_in_tree'    => 1,
				'cortext_tree_order' => 1,
				'orderby'            => 'menu_order',
				'order'              => 'asc',
				'_fields'            => self::TREE_FIELDS,
			)
		);
	}

	public function dequeue_core_command_palette( string $hook_suffix ): void {
		if ( self::HOOK_SUFFIX !== $hook_suffix ) {
			return;
		}

		// tech-debt.md#td-command-palette-host-glue: Cortext has its own palette here, so drop core's
		// wp-admin palette before global commands leak into the app.
		wp_dequeue_script( 'wp-core-commands' );
	}

	public function add_body_class( string $classes ): string {
		$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
		if ( $screen && self::HOOK_SUFFIX === $screen->id ) {
			// Core adds `wp-embed-responsive` only on its own block editor screens. The
			// canvas copies it from here, and embeds with an aspect ratio have no height without it.
			$classes .= ' ' . self::BODY_CLASS . ' wp-embed-responsive';
		}
		return $classes;
	}
}
