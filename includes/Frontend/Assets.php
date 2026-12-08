<?php
/**
 * Enqueues styles for public-facing Cortext pages.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;

final class Assets {

	public function register(): void {
		add_action( 'wp_enqueue_scripts', array( $this, 'enqueue' ) );
		add_action( 'enqueue_block_editor_assets', array( $this, 'enqueue_wp_editor' ) );
	}

	public function enqueue(): void {
		if ( ! is_singular( Document::POST_TYPE ) ) {
			return;
		}

		// Core block styles (paragraphs, headings, images, lists, etc.).
		wp_enqueue_style( 'wp-block-library' );

		self::enqueue_frontend_style();
	}

	/**
	 * Enqueues the public frontend runtime (script + style) from a block
	 * render callback. The page-level `enqueue()` already adds the style on
	 * singular documents, but the script only ships where a block needs it
	 * (the data-view block, or a WordPress-icon variant that hydrates its
	 * glyph). Safe to call more than once; WordPress dedupes by handle.
	 */
	public static function enqueue_frontend_runtime(): void {
		$asset_path = CORTEXT_PATH . 'build/frontend.asset.php';
		$asset      = file_exists( $asset_path )
			? require $asset_path
			: array(
				'dependencies' => array(),
				'version'      => CORTEXT_VERSION,
			);

		wp_enqueue_script(
			'cortext-frontend',
			CORTEXT_URL . 'build/frontend.js',
			$asset['dependencies'] ?? array(),
			$asset['version'] ?? CORTEXT_VERSION,
			true
		);

		wp_set_script_translations( 'cortext-frontend', 'cortext' );

		self::enqueue_frontend_style();
	}

	/**
	 * Enqueues only the public frontend stylesheet. Block editors use it to
	 * style the data-view preview, where the frontend script has nothing to
	 * hydrate.
	 */
	public static function enqueue_frontend_style(): void {
		$asset_path = CORTEXT_PATH . 'build/frontend.asset.php';
		$version    = file_exists( $asset_path )
			? ( require $asset_path )['version'] ?? CORTEXT_VERSION
			: CORTEXT_VERSION;

		wp_enqueue_style(
			'cortext-frontend',
			CORTEXT_URL . 'build/frontend.css',
			array( 'wp-block-library', 'wp-components' ),
			$version
		);
	}

	/**
	 * Enqueues the script for the WordPress post and site editors: the
	 * `cortext/property` bindings source and the Collection Query Loop. The
	 * Cortext app doesn't fire this hook, so it never loads there.
	 */
	public function enqueue_wp_editor(): void {
		$asset_path = CORTEXT_PATH . 'build/wp-editor.asset.php';
		if ( ! file_exists( $asset_path ) ) {
			return;
		}
		$asset = require $asset_path;
		wp_enqueue_script(
			'cortext-wp-editor',
			CORTEXT_URL . 'build/wp-editor.js',
			$asset['dependencies'] ?? array(),
			$asset['version'] ?? CORTEXT_VERSION,
			true
		);
		wp_set_script_translations( 'cortext-wp-editor', 'cortext' );
		self::enqueue_wp_editor_style();
	}

	/**
	 * Enqueues the styles of the WordPress editor additions, such as the
	 * collection picker.
	 */
	public static function enqueue_wp_editor_style(): void {
		$asset_path = CORTEXT_PATH . 'build/wp-editor.asset.php';
		wp_enqueue_style(
			'cortext-wp-editor',
			CORTEXT_URL . 'build/wp-editor.css',
			array( 'wp-components' ),
			file_exists( $asset_path ) ? ( require $asset_path )['version'] ?? CORTEXT_VERSION : CORTEXT_VERSION
		);
	}
}
