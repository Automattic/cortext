<?php
/**
 * Translations for the scripts webpack loads on demand.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

/**
 * Language packs have one file per script, and WordPress only loads the ones
 * for registered handles. Webpack requests its on-demand scripts itself, so
 * their translations load with the script that requests them.
 */
final class ScriptTranslations {

	/**
	 * Each registered script, with the on-demand scripts it can request that
	 * have texts. `scripts/check-script-translations.mjs` compares this list
	 * with the build.
	 */
	public const SCRIPTS = array(
		'cortext-shell'    => array(
			'entry'     => 'build/index.js',
			'on_demand' => array(
				'build/editor.js',
				'build/graph.js',
				'build/icon-library-picker.js',
				'build/src_components_appearance_SamplePage_js.js',
			),
		),
		'cortext-frontend' => array(
			'entry'     => 'build/frontend.js',
			'on_demand' => array(
				'build/public-peek.js',
				'build/reader-appearance.js',
			),
		),
	);

	public function register(): void {
		add_filter( 'load_script_translations', array( $this, 'add_on_demand_translations' ), 10, 4 );
	}

	/**
	 * Adds the on-demand scripts' translations to those of the script that
	 * requests them. WordPress only runs this filter when it found a file, so
	 * a site in English does nothing here.
	 *
	 * @param string|false $translations JSON-encoded translations.
	 * @param string|false $file         Path to the file they came from.
	 * @param string       $handle       Script handle.
	 * @param string       $domain       Text domain.
	 * @return string|false JSON-encoded translations.
	 */
	public function add_on_demand_translations( $translations, $file, $handle, $domain ) {
		$script = self::SCRIPTS[ $handle ] ?? null;
		if ( 'cortext' !== $domain || null === $script || ! $translations || ! $file ) {
			return $translations;
		}

		// Files are named after the md5 of the script's path.
		$suffix = md5( $script['entry'] ) . '.json';
		if ( ! str_ends_with( $file, $suffix ) ) {
			return $translations;
		}

		$data = json_decode( $translations, true );
		if ( ! isset( $data['locale_data']['messages'] ) ) {
			return $translations;
		}

		$base = substr( $file, 0, -strlen( $suffix ) );
		foreach ( $script['on_demand'] as $path ) {
			$on_demand_file = $base . md5( $path ) . '.json';
			if ( ! is_readable( $on_demand_file ) ) {
				continue;
			}
			$on_demand = wp_json_file_decode( $on_demand_file, array( 'associative' => true ) );

			$data['locale_data']['messages'] += $on_demand['locale_data']['messages'] ?? array();
		}

		return wp_json_encode( $data );
	}
}
