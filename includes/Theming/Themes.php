<?php
/**
 * Registry of Cortext palettes and document styles, and the CSS they paint
 * with.
 *
 * A palette is colors only, made for one scheme: light or dark. People pick
 * one palette for each, plus whether Cortext shows light, dark or follows
 * the system. Palettes come in families, one JSON file each in
 * `palettes/`; a family's light and dark palettes pair up, and the picker
 * suggests the pair. A style is how documents read: fonts
 * and headings. Each person writes in one of their own; the site's is the
 * default and the one readers see on published documents.
 *
 * Tokens become `--cortext-<name>` custom properties keyed off attributes on
 * `<html>`: `data-cortext-palette` (the palette for the scheme shown),
 * `data-cortext-scheme` (`light` or `dark`), `data-cortext-style` and
 * `data-cortext-interface`.
 * Without attributes, the default light palette and style apply, so
 * documents that never get stamped still resolve every token.
 *
 * Tokens derived from these (button and control surfaces) and layout values
 * stay in `src/styles/_tokens.scss`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

use Cortext\OptionPalette;

defined( 'ABSPATH' ) || exit;

final class Themes {

	public const DEFAULT_LIGHT = 'cortext-light';

	public const DEFAULT_DARK = 'cortext-dark';

	public const DEFAULT_STYLE = 'cortext';

	public const DEFAULT_INTERFACE = 'cortext';

	public const COLOR_SCHEMES = array( 'auto', 'light', 'dark' );

	/**
	 * Separates a palette's id from the accent and version picked for it.
	 * Palette slugs can't hold it, since they never repeat a hyphen.
	 */
	public const VARIANT_SEPARATOR = '--';

	/**
	 * The colors someone picks for a palette of their own.
	 */
	public const PALETTE_COLORS = array( 'surface', 'sidebar', 'text', 'accent' );

	/**
	 * The colors each palette of a family names.
	 */
	private const FAMILY_COLORS = array( 'surface', 'sidebar', 'strong', 'text', 'muted', 'line', 'accent', 'on-accent' );

	/**
	 * Colors a palette of a family may add: the tint behind the selected
	 * sidebar item, a pair for primary buttons other than the accent, and
	 * its red for destructive actions and errors.
	 */
	private const OPTIONAL_COLORS = array( 'selection', 'primary', 'on-primary', 'danger' );

	/**
	 * The red for destructive actions and errors where a palette names none,
	 * by scheme: WordPress's own, which reads at 4.5:1 on its grays.
	 */
	private const DANGER = array(
		'light' => '#cc1818',
		'dark'  => '#f86368',
	);

	/**
	 * The colors of a sidebar and top bar painted apart from the palette.
	 */
	private const SIDEBAR_COLORS = array( 'surface', 'strong', 'text', 'muted', 'line', 'hover', 'selected' );


	/**
	 * Ids of people's own palettes: `custom-` and a short key.
	 */
	public const CUSTOM_ID_PATTERN = '^custom-[a-z0-9]{1,24}$';

	private const SYSTEM_FONT = '-apple-system, system-ui, "Segoe UI", Roboto, Oxygen-Sans, Ubuntu, Cantarell, "Helvetica Neue", sans-serif';

	private const INTER_TIGHT = '"Inter Tight", ' . self::SYSTEM_FONT;

	private const INTER = 'Inter, ' . self::SYSTEM_FONT;

	private const NEWSREADER = 'Newsreader, Charter, Georgia, serif';

	private const UI_SANS = 'ui-sans-serif, ' . self::SYSTEM_FONT;

	private const VIRGIL = 'Virgil, "Comic Sans MS", "Segoe Print", ' . self::SYSTEM_FONT;

	/**
	 * What a palette's versions may change, for the picker's label.
	 */
	private const VERSION_KINDS = array( 'background', 'contrast', 'flavor', 'style' );

	private const MONONOKI = 'mononoki, ui-monospace, "SF Mono", Menlo, Consolas, monospace';

	private const MANROPE = 'Manrope, ' . self::SYSTEM_FONT;

	/**
	 * The bundled font files: family, style, weights and file name, in
	 * `assets/fonts/`.
	 */
	private const FONT_FILES = array(
		array( 'Inter', 'normal', '100 900', 'inter-latin-wght-normal' ),
		array( 'Inter', 'italic', '100 900', 'inter-latin-wght-italic' ),
		array( 'Inter Tight', 'normal', '100 900', 'inter-tight-latin-wght-normal' ),
		array( 'Inter Tight', 'italic', '100 900', 'inter-tight-latin-wght-italic' ),
		array( 'Newsreader', 'normal', '200 800', 'newsreader-latin-wght-normal' ),
		array( 'Newsreader', 'italic', '200 800', 'newsreader-latin-wght-italic' ),
		array( 'Manrope', 'normal', '200 800', 'manrope-latin-wght-normal' ),
		array( 'Virgil', 'normal', '400', 'virgil-latin-400-normal' ),
		array( 'mononoki', 'normal', '400', 'mononoki-latin-400-normal' ),
		array( 'mononoki', 'normal', '700', 'mononoki-latin-700-normal' ),
		array( 'mononoki', 'italic', '400', 'mononoki-latin-400-italic' ),
	);

	/**
	 * Every built-in palette, keyed by id, with its tokens.
	 *
	 * @return array<string, array{label: string, family: string, scheme: string, pair: string, tokens: array<string, string>, sidebar?: array<string, string>}>
	 */
	public static function palettes(): array {
		$palettes = array();
		foreach ( self::palette_sources() as $slug => $source ) {
			$palettes[ $slug ] = self::from_source( $source, $source['palette'] );
		}
		return $palettes;
	}

	/**
	 * A built-in palette by id, or one of its variants: the palette's id,
	 * then the accent and the version picked, each after `--`, as in
	 * `cortext-dark--teal--deep`. Null for anything else.
	 *
	 * @param string $id Palette id.
	 * @return array<string, mixed>|null
	 */
	public static function palette( string $id ): ?array {
		$parts  = explode( self::VARIANT_SEPARATOR, $id );
		$source = self::palette_sources()[ array_shift( $parts ) ] ?? null;
		if ( null === $source || count( $parts ) > 2 ) {
			return null;
		}

		$palette = $source['palette'];
		$accent  = isset( $parts[0], $palette['accents'][ $parts[0] ] ) ? array_shift( $parts ) : null;
		$version = isset( $parts[0], $palette['versions'][ $parts[0] ] ) ? array_shift( $parts ) : null;
		// Anything left over isn't the palette's, or is out of order.
		if ( array() !== $parts ) {
			return null;
		}

		// The version first, since some repaint the accent too, as Cortext
		// light's Gray; the accent picked wins over it.
		if ( null !== $version ) {
			$palette['colors'] = $palette['versions'][ $version ]['colors'] + $palette['colors'];
		}
		if ( null !== $accent ) {
			$palette['colors'] = $palette['accents'][ $accent ] + $palette['colors'];
		}
		return self::from_source( $source, $palette );
	}

	/**
	 * The built-in palettes as their families name them, keyed by slug,
	 * with the family's name and group and the palette's pair.
	 *
	 * @return array<string, array{palette: array<string, mixed>, family: string, group: string, pair: string}>
	 */
	private static function palette_sources(): array {
		$sources = array();
		foreach ( self::families() as $family ) {
			$schemes = array_column( $family['palettes'], 'scheme' );
			foreach ( $family['palettes'] as $palette ) {
				// A family with one palette for each scheme pairs them.
				$other = 'light' === $palette['scheme'] ? 'dark' : 'light';
				$pair  = 2 === count( $schemes ) && in_array( $other, $schemes, true )
					? $family['palettes'][ array_search( $other, $schemes, true ) ]['slug']
					: '';

				$sources[ $palette['slug'] ] = array(
					'palette' => $palette,
					'family'  => $family['name'],
					'group'   => $family['group'],
					'pair'    => $pair,
				);
			}
		}
		return $sources;
	}

	/**
	 * A palette derived from its family's source, with the accents and
	 * versions it offers.
	 *
	 * @param array<string, mixed> $source  Entry from palette_sources().
	 * @param array<string, mixed> $palette Its palette, maybe with an accent or version applied.
	 * @return array<string, mixed>
	 */
	private static function from_source( array $source, array $palette ): array {
		return self::derive( $palette, $source['family'], $source['pair'] ) + array_filter(
			array(
				'group'           => $source['group'],
				'official'        => $palette['official'] ?? '',
				'accents'         => $palette['accents'] ?? array(),
				'versions'        => $palette['versions'] ?? array(),
				'versionsKind'    => $palette['versionsKind'] ?? '',
				'versionsDefault' => $palette['versionsDefault'] ?? '',
			)
		);
	}

	/**
	 * The palette families: the files in `palettes/`, one family each, and
	 * any other plugins add through the `cortext_palette_families` filter.
	 * Cortext's own family comes first and stays out of the filter, since
	 * every document falls back to it. Entries that don't validate are left
	 * out, and so are palettes whose slug is already taken.
	 *
	 * @return array<int, array{name: string, palettes: array<int, array{slug: string, name: string, scheme: string, colors: array<string, string>}>}>
	 */
	public static function families(): array {
		/**
		 * Filters the palette families people can pick from.
		 *
		 * Each family is an array shaped like the files in Cortext's
		 * `palettes/` folder: a `name` and a list of `palettes`, each with a
		 * `slug`, a `name` and eight `colors`, plus optional `selection`,
		 * `primary`, `on-primary` and `danger`, and optional `sidebarColors`,
		 * `accents` and `versions`. Whether a palette is light or dark follows
		 * from its surface.
		 *
		 * @param array $families Families, as decoded from their JSON.
		 */
		$files = self::family_files();
		$core  = $files['cortext'];
		unset( $files['cortext'] );
		$families = apply_filters( 'cortext_palette_families', array_values( $files ) );

		$taken = array();
		$clean = array();
		foreach ( array_merge( array( $core ), is_array( $families ) ? $families : array() ) as $family ) {
			$family = self::sanitize_family( $family, $taken );
			if ( null !== $family ) {
				$clean[] = $family;
			}
		}
		return $clean;
	}

	/**
	 * The families in `palettes/`, keyed by file name, decoded once per
	 * request.
	 *
	 * @return array<string, mixed>
	 */
	private static function family_files(): array {
		static $files = null;
		if ( null === $files ) {
			$files = array();
			$paths = glob( CORTEXT_PATH . 'palettes/*.json' );
			foreach ( false === $paths ? array() : $paths as $path ) {
				$files[ basename( $path, '.json' ) ] = wp_json_file_decode( $path, array( 'associative' => true ) );
			}
		}
		return $files;
	}

	/**
	 * A family with only the palettes that validate, or null when it has
	 * none. Claims each kept palette's slug in `$taken`.
	 *
	 * @param mixed               $family Family as decoded.
	 * @param array<string, true> $taken  Slugs already in use.
	 * @return array{name: string, palettes: array<int, array<string, mixed>>}|null
	 */
	private static function sanitize_family( $family, array &$taken ): ?array {
		if ( ! is_array( $family ) || ! is_string( $family['name'] ?? null ) || ! is_array( $family['palettes'] ?? null ) ) {
			_doing_it_wrong( __METHOD__, esc_html__( 'A palette family needs a name and a list of palettes.', 'cortext' ), '0.8.0' );
			return null;
		}

		$palettes = array();
		foreach ( $family['palettes'] as $palette ) {
			$clean = self::sanitize_family_palette( $palette );
			if ( null === $clean || isset( $taken[ $clean['slug'] ] ) ) {
				_doing_it_wrong(
					__METHOD__,
					/* translators: %s: palette family name. */
					esc_html( sprintf( __( 'A palette in the %s family is invalid or reuses a slug, so it was left out.', 'cortext' ), $family['name'] ) ),
					'0.8.0'
				);
				continue;
			}
			$taken[ $clean['slug'] ] = true;
			$palettes[]              = $clean;
		}

		return array() === $palettes ? null : array(
			'name'     => sanitize_text_field( $family['name'] ),
			// Cortext's own families, or classic editor themes.
			'group'    => in_array( $family['group'] ?? null, array( 'cortext', 'classic' ), true ) ? $family['group'] : 'classic',
			'palettes' => $palettes,
		);
	}

	/**
	 * One palette of a family, or null if anything is off: a lowercase
	 * slug (not a `custom-` one), a name, every color, and colors that are
	 * hex or `rgba()`. The ones the color math mixes, and the primary pair,
	 * must be hex.
	 *
	 * @param mixed $palette Palette as decoded.
	 * @return array{slug: string, name: string, scheme: string, colors: array<string, string>, sidebarColors?: array<string, string>}|null
	 */
	private static function sanitize_family_palette( $palette ): ?array {
		if (
			! is_array( $palette )
			|| ! is_string( $palette['slug'] ?? null )
			|| ! preg_match( '/^[a-z0-9]+(-[a-z0-9]+)*$/', $palette['slug'] )
			|| str_starts_with( $palette['slug'], 'custom-' )
			|| ! is_string( $palette['name'] ?? null )
		) {
			return null;
		}

		$colors   = self::sanitize_colors( $palette['colors'] ?? null, self::FAMILY_COLORS, array( 'surface', 'strong', 'accent' ) );
		$optional = array_intersect_key( (array) ( $palette['colors'] ?? array() ), array_flip( self::OPTIONAL_COLORS ) );
		$extra    = self::sanitize_colors( $optional, array_keys( $optional ), array( 'primary', 'on-primary', 'danger' ) );
		// The primary pair comes whole or not at all.
		if ( null === $colors || null === $extra || isset( $extra['primary'] ) !== isset( $extra['on-primary'] ) ) {
			return null;
		}
		$colors += $extra;

		$clean = array(
			'slug'   => $palette['slug'],
			'name'   => sanitize_text_field( $palette['name'] ),
			'scheme' => self::scheme_of( $colors['surface'] ),
			'colors' => $colors,
		);
		// A classic theme's own name for this side, like "Latte".
		if ( is_string( $palette['official'] ?? null ) ) {
			$clean['official'] = sanitize_text_field( $palette['official'] );
		}

		foreach ( array( 'accents', 'versions' ) as $key ) {
			if ( isset( $palette[ $key ] ) ) {
				$options = self::sanitize_palette_options( $key, $palette[ $key ] );
				if ( null === $options ) {
					return null;
				}
				$clean[ $key ] = $options;
			}
		}
		// What its versions change, so the picker can name the choice: the
		// background, the contrast, a flavor or a style; and what the side
		// itself is called among them, like "Mocha".
		if ( isset( $clean['versions'] ) ) {
			if ( in_array( $palette['versionsKind'] ?? null, self::VERSION_KINDS, true ) ) {
				$clean['versionsKind'] = $palette['versionsKind'];
			}
			if ( is_string( $palette['versionsDefault'] ?? null ) ) {
				$clean['versionsDefault'] = sanitize_text_field( $palette['versionsDefault'] );
			}
		}
		// Six hues for collections, in order: pink, amber, green, cyan, blue,
		// violet.
		if ( isset( $palette['spectrum'] ) ) {
			$spectrum = is_array( $palette['spectrum'] ) && 6 === count( $palette['spectrum'] )
				? self::sanitize_colors( array_values( $palette['spectrum'] ), range( 0, 5 ), range( 0, 5 ) )
				: null;
			if ( null === $spectrum ) {
				return null;
			}
			$clean['spectrum'] = array_values( $spectrum );
		}
		// Its colors for select chips, a background and a text color for
		// each name a chip may take, all of them.
		if ( isset( $palette['options'] ) ) {
			$chips = array();
			foreach ( OptionPalette::names() as $name ) {
				$chip = self::sanitize_colors( $palette['options'][ $name ] ?? null, array( 'bg', 'fg' ), array( 'bg', 'fg' ) );
				if ( null === $chip ) {
					return null;
				}
				$chips[ $name ] = $chip;
			}
			$clean['options'] = $chips;
		}
		// A variant's id names an accent and a version by name alone.
		if ( array() !== array_intersect_key( $clean['accents'] ?? array(), $clean['versions'] ?? array() ) ) {
			return null;
		}

		if ( isset( $palette['sidebarColors'] ) ) {
			$names   = array_merge( self::SIDEBAR_COLORS, isset( $palette['sidebarColors']['danger'] ) ? array( 'danger' ) : array() );
			$sidebar = self::sanitize_colors( $palette['sidebarColors'], $names, array( 'surface', 'strong', 'danger' ) );
			if ( null === $sidebar ) {
				return null;
			}
			$clean['sidebarColors'] = $sidebar;
		}

		return $clean;
	}

	/**
	 * The accents a palette offers, each an `accent` and `on-accent` pair in
	 * hex, or its versions, each a `label` and the colors it repaints; keyed
	 * by a lowercase name. Null if any is off.
	 *
	 * @param string $key     `accents` or `versions`.
	 * @param mixed  $options Options as decoded.
	 * @return array<string, array<string, mixed>>|null
	 */
	private static function sanitize_palette_options( string $key, $options ): ?array {
		if ( ! is_array( $options ) ) {
			return null;
		}
		$clean = array();
		foreach ( $options as $name => $option ) {
			if ( ! is_string( $name ) || ! preg_match( '/^[a-z]+$/', $name ) || ! is_array( $option ) ) {
				return null;
			}
			if ( 'accents' === $key ) {
				$colors = self::sanitize_colors( $option, array( 'accent', 'on-accent' ), array( 'accent', 'on-accent' ) );
				if ( null === $colors ) {
					return null;
				}
				$clean[ $name ] = $colors;
				continue;
			}
			$colors = is_array( $option['colors'] ?? null ) ? $option['colors'] : array();
			$names  = array_intersect( array_merge( self::FAMILY_COLORS, self::OPTIONAL_COLORS ), array_keys( $colors ) );
			$colors = array() === $names ? null : self::sanitize_colors( $colors, $names, array( 'surface', 'sidebar', 'strong', 'accent', 'danger' ) );
			if ( null === $colors || ! is_string( $option['label'] ?? null ) ) {
				return null;
			}
			$clean[ $name ] = array(
				'label'  => sanitize_text_field( $option['label'] ),
				'colors' => $colors,
			);
		}
		return $clean;
	}

	/**
	 * Exactly the named colors, each hex or `rgba()`, and hex where the
	 * color math needs it; null otherwise.
	 *
	 * @param mixed         $colors Colors as decoded.
	 * @param array<string> $names  Every color expected.
	 * @param array<string> $hex    Colors that must be hex.
	 * @return array<string, string>|null
	 */
	private static function sanitize_colors( $colors, array $names, array $hex ): ?array {
		if ( ! is_array( $colors ) || array() !== array_diff( $names, array_keys( $colors ) ) ) {
			return null;
		}
		$clean = array();
		foreach ( $names as $name ) {
			$value   = $colors[ $name ];
			$is_hex  = is_string( $value ) && preg_match( '/^#([0-9a-f]{3}|[0-9a-f]{6})$/i', $value );
			$is_rgba = is_string( $value ) && preg_match( '/^rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\)$/', $value );
			if ( ! $is_hex && ( in_array( $name, $hex, true ) || ! $is_rgba ) ) {
				return null;
			}
			$clean[ $name ] = strtolower( $value );
		}
		return $clean;
	}

	/**
	 * The document styles, keyed by id.
	 *
	 * @return array<string, array{label: string, description: string, tokens: array<string, string>}>
	 */
	public static function styles(): array {
		$styles = array(
			self::DEFAULT_STYLE => array(
				'label'       => __( 'Cortext', 'cortext' ),
				'description' => __( 'Inter to read, Inter Tight for titles and properties', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::INTER,
					'font-display'     => self::INTER_TIGHT,
					'label-font'       => 'display',
					'heading-weight'   => '600',
					'heading-tracking' => '-0.015em',
					'heading-leading'  => '1.15',
					'body-size'        => '16px',
					'data-size'        => '13px',
					'line-height'      => '1.6',
					'h1-size'          => '2em',
					'h2-size'          => '1.45em',
					'h3-size'          => '1.2em',
					'block-gap'        => '1em',
					'image-radius'     => '8px',
					'link-underline'   => 'accent',
					'quote-style'      => 'accent',
					'quote-font'       => 'body',
					'code-style'       => 'tint',
					'list-marker'      => 'disc',
					'separator-style'  => 'line',
					'accent-details'   => 'on',
					'table-style'      => 'rules',
					'caption-style'    => 'muted',
					'dropcap-style'    => 'plain',
					'opening'          => 'plain',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'plain',
					'dateline'         => 'none',
					'button-block'     => 'fill',
					'chip-style'       => 'fill',
				),
			),
			// Ipsum's documents, WordPress 7.2's default theme, with Inter
			// Tight for its Inter: medium headings, quotes in a soft box with
			// a large mark, links in the text color, light bullets. Its
			// citations and bullets are in Manrope, as in Ipsum.
			'wordpress'         => array(
				'label'       => __( 'WordPress', 'cortext' ),
				'description' => __( 'Like Ipsum, WordPress 7.2’s default theme', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::INTER_TIGHT,
					'font-display'     => self::INTER_TIGHT,
					'label-font'       => 'body',
					'heading-weight'   => '500',
					'heading-tracking' => '-0.02rem',
					'heading-leading'  => '1.15',
					'body-size'        => '18px',
					'data-size'        => '13px',
					'line-height'      => '1.6',
					'h1-size'          => '1.94em',
					'h2-size'          => '1.56em',
					'h3-size'          => '1.28em',
					'block-gap'        => '1.5em',
					'image-radius'     => '5px',
					'link-underline'   => 'text',
					'quote-style'      => 'mark-box',
					'quote-font'       => 'body',
					'code-style'       => 'outline',
					'list-marker'      => 'bullet',
					'separator-style'  => 'line',
					'accent-details'   => 'off',
					'table-style'      => 'grid',
					'caption-style'    => 'muted',
					'dropcap-style'    => 'plain',
					'opening'          => 'plain',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'plain',
					'dateline'         => 'none',
					'button-block'     => 'fill',
					'chip-style'       => 'fill',
				),
			),
			'editorial'         => array(
				'label'       => __( 'Editorial', 'cortext' ),
				'description' => __( 'Newsreader titles, Inter Tight text', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::INTER_TIGHT,
					'font-display'     => self::NEWSREADER,
					'label-font'       => 'body',
					'heading-weight'   => '500',
					'heading-tracking' => '0',
					'heading-leading'  => '1.15',
					'body-size'        => '16px',
					'data-size'        => '13px',
					'line-height'      => '1.65',
					'h1-size'          => '2.6em',
					'h2-size'          => '1.7em',
					'h3-size'          => '1.3em',
					'block-gap'        => '1.1em',
					'image-radius'     => '0',
					'link-underline'   => 'muted',
					'quote-style'      => 'marks',
					'quote-font'       => 'display',
					'code-style'       => 'tint',
					'list-marker'      => 'dash',
					'separator-style'  => 'short',
					'accent-details'   => 'off',
					'table-style'      => 'rules',
					'caption-style'    => 'italic',
					'dropcap-style'    => 'display',
					'opening'          => 'plain',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'plain',
					'dateline'         => 'none',
					'button-block'     => 'outline',
					'chip-style'       => 'fill',
				),
			),
			'margin'            => array(
				'label'       => __( 'Margin', 'cortext' ),
				'description' => __( 'Plain sans, semibold titles', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::UI_SANS,
					'font-display'     => self::UI_SANS,
					'label-font'       => 'body',
					'heading-weight'   => '600',
					'heading-tracking' => '0',
					'heading-leading'  => '1.15',
					'body-size'        => '16px',
					'data-size'        => '13px',
					'line-height'      => '1.5',
					'h1-size'          => '1.875em',
					'h2-size'          => '1.5em',
					'h3-size'          => '1.25em',
					'block-gap'        => '0.6em',
					'image-radius'     => '4px',
					'link-underline'   => 'muted',
					'quote-style'      => 'bar',
					'quote-font'       => 'body',
					'code-style'       => 'tint',
					'list-marker'      => 'disc',
					'separator-style'  => 'line',
					'accent-details'   => 'off',
					'table-style'      => 'grid',
					'caption-style'    => 'muted',
					'dropcap-style'    => 'plain',
					'opening'          => 'plain',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'plain',
					'dateline'         => 'none',
					'button-block'     => 'fill',
					'chip-style'       => 'fill',
				),
			),
			'doodle'            => array(
				'label'       => __( 'Doodle', 'cortext' ),
				'description' => __( 'Virgil throughout, with wavy links and rules', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::VIRGIL,
					'font-display'     => self::VIRGIL,
					'label-font'       => 'display',
					'heading-weight'   => '400',
					'heading-tracking' => '0',
					'heading-leading'  => '1.15',
					'body-size'        => '17px',
					'data-size'        => '15px',
					'line-height'      => '1.5',
					'h1-size'          => '2.2em',
					'h2-size'          => '1.6em',
					'h3-size'          => '1.3em',
					'block-gap'        => '1em',
					'image-radius'     => '10px',
					'link-underline'   => 'wavy',
					'quote-style'      => 'box',
					'quote-font'       => 'display',
					'code-style'       => 'outline',
					'list-marker'      => 'display',
					'separator-style'  => 'wavy',
					'accent-details'   => 'off',
					'table-style'      => 'grid',
					'caption-style'    => 'display',
					'dropcap-style'    => 'plain',
					'opening'          => 'plain',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'plain',
					'dateline'         => 'none',
					'button-block'     => 'outline',
					'chip-style'       => 'drawn',
				),
			),
			'console'           => array(
				'label'       => __( 'Console', 'cortext' ),
				'description' => __( 'mononoki throughout', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::MONONOKI,
					'font-display'     => self::MONONOKI,
					'label-font'       => 'body',
					'heading-weight'   => '700',
					'heading-tracking' => '0',
					'heading-leading'  => '1.15',
					'body-size'        => '15px',
					'data-size'        => '13px',
					'line-height'      => '1.65',
					'h1-size'          => '1.6em',
					'h2-size'          => '1.3em',
					'h3-size'          => '1.1em',
					'block-gap'        => '1em',
					'image-radius'     => '0',
					'link-underline'   => 'accent',
					'quote-style'      => 'indent',
					'quote-font'       => 'body',
					'code-style'       => 'outline',
					'list-marker'      => 'dash',
					'separator-style'  => 'dashed',
					'accent-details'   => 'on',
					'table-style'      => 'grid',
					'caption-style'    => 'muted',
					'dropcap-style'    => 'plain',
					'opening'          => 'plain',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'plain',
					'dateline'         => 'none',
					'button-block'     => 'outline',
					'chip-style'       => 'bracket',
				),
			),
			'gazette'           => array(
				'label'       => __( 'Gazette', 'cortext' ),
				'description' => __( 'Newsreader throughout, heavy headlines, a drop cap to open', 'cortext' ),
				'tokens'      => array(
					'font-body'        => self::NEWSREADER,
					'font-display'     => self::NEWSREADER,
					'label-font'       => 'body',
					'heading-weight'   => '800',
					'heading-tracking' => '-0.02em',
					'heading-leading'  => '1.05',
					'body-size'        => '17px',
					'data-size'        => '14px',
					'line-height'      => '1.55',
					'h1-size'          => '2.8em',
					'h2-size'          => '1.75em',
					'h3-size'          => '1.25em',
					'block-gap'        => '0.9em',
					'image-radius'     => '0',
					'link-underline'   => 'muted',
					'quote-style'      => 'rule',
					'quote-font'       => 'display',
					'code-style'       => 'plain',
					'list-marker'      => 'disc',
					'separator-style'  => 'asterism',
					'accent-details'   => 'off',
					'table-style'      => 'rules',
					'caption-style'    => 'label',
					'dropcap-style'    => 'display',
					'opening'          => 'lead-in',
					'paragraph-style'  => 'gap',
					'headline-style'   => 'rule',
					'dateline'         => 'date',
					'button-block'     => 'outline',
					'chip-style'       => 'outline',
				),
			),

		);

		// Doodle's handwriting on titles only: the document's title, its
		// headings and quotes stay hand-lettered, its text and labels take a
		// sans that reads at length. A version of Doodle, picked under it.
		$styles['doodle']['versionsLabel']   = __( 'Handwriting', 'cortext' );
		$styles['doodle']['versionsDefault'] = __( 'Everything', 'cortext' );
		$styles['doodle--titles']            = array(
			'label'       => __( 'Doodle', 'cortext' ),
			'description' => __( 'Hand-lettered titles and quotes, plain text', 'cortext' ),
			'base'        => 'doodle',
			'version'     => __( 'Titles', 'cortext' ),
			'tokens'      => array_merge(
				$styles['doodle']['tokens'],
				array(
					'font-body'   => self::INTER_TIGHT,
					'label-font'  => 'body',
					'data-size'   => '13px',
					'body-size'   => '16px',
					'line-height' => '1.6',
				)
			),
		);

		// Gazette's classic headlines: the title in capitals, smaller, as
		// an old front page sets them, and paragraphs indented with no gap
		// between them, as print does. The first line of text stays as it
		// is, so the capitals don't pile up. A version of Gazette.
		$styles['gazette']['versionsLabel']   = __( 'Headlines', 'cortext' );
		$styles['gazette']['versionsDefault'] = __( 'Modern', 'cortext' );
		$styles['gazette--classic']           = array(
			'label'       => __( 'Gazette', 'cortext' ),
			'description' => __( 'Headlines in capitals, a drop cap to open', 'cortext' ),
			'base'        => 'gazette',
			'version'     => __( 'Classic', 'cortext' ),
			'tokens'      => array_merge(
				$styles['gazette']['tokens'],
				array(
					'opening'         => 'drop-cap',
					'paragraph-style' => 'indent',
					'headline-style'  => 'rule-caps',
				)
			),
		);

		return $styles;
	}

	/**
	 * The looks, keyed by id: a palette pair, an interface and a document
	 * style made to go together, named alike. Only the layers are stored;
	 * the picker infers the look from them.
	 *
	 * @return array<string, array{label: string, description: string, palettes: array{light: string, dark: string}, interface: string, style: string}>
	 */
	public static function looks(): array {
		$look = static fn ( string $label, string $description, string $id, string $style ): array => array(
			'label'       => $label,
			'description' => $description,
			'palettes'    => array(
				'light' => $id . '-light',
				'dark'  => $id . '-dark',
			),
			'interface'   => $id,
			'style'       => $style,
		);
		return array(
			'cortext'   => $look( __( 'Cortext', 'cortext' ), __( 'The default: quiet grays and one blue', 'cortext' ), 'cortext', 'cortext' ),
			'wordpress' => $look( __( 'WordPress', 'cortext' ), __( 'Feels like the rest of wp-admin', 'cortext' ), 'wordpress', 'wordpress' ),
			'margin'    => $look( __( 'Margin', 'cortext' ), __( 'A calm notes app: warm grays, soft corners', 'cortext' ), 'margin', 'margin' ),
			'doodle'    => $look( __( 'Doodle', 'cortext' ), __( 'A whiteboard: drawn lines and handwriting', 'cortext' ), 'doodle', 'doodle' ),
			'console'   => $look( __( 'Console', 'cortext' ), __( 'A terminal: monospace, phosphor green, square corners', 'cortext' ), 'console', 'console' ),
			'gazette'   => $look( __( 'Gazette', 'cortext' ), __( 'An old newspaper: newsprint, ink, ruled lines', 'cortext' ), 'gazette', 'gazette' ),
		);
	}

	/**
	 * The interface styles, keyed by id: how the tool around documents
	 * looks, for each person. `corners` is the WordPress design system's
	 * corner preset, which reaches the WordPress components that read it.
	 *
	 * @return array<string, array{label: string, description: string, corners: string, tokens: array<string, string>}>
	 */
	public static function interfaces(): array {
		$interfaces = array(
			self::DEFAULT_INTERFACE => array(
				'label'       => __( 'Cortext', 'cortext' ),
				'description' => __( 'Inter Tight, soft corners, filled secondary buttons', 'cortext' ),
				'corners'     => 'moderate',
				'tokens'      => array(
					'shell-font-family'       => self::INTER_TIGHT,
					'shell-font-size'         => '13.5px',
					'title-font-family'       => self::INTER_TIGHT,
					'title-weight'            => '650',
					'shell-radius'            => '6px',
					'checkbox-radius'         => '50%',
					'checkbox-shadow'         => 'none',
					'control-height'          => '32px',
					'surface-radius'          => '10px',
					'row-radius'              => '6px',
					'button-radius'           => '6px',
					'topbar-height'           => '52px',
					'row-height'              => '32px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'ink',
					'topbar-divider'          => 'none',
					'selected-style'          => 'fill',
					'selected-weight'         => '600',
					'selected-icon'           => 'accent',
					'section-title-transform' => 'none',
					'section-title-size'      => '13px',
					'section-title-weight'    => '600',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'muted',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'tint',
					'button-weight'           => '500',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'outline',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-popover-border), 0 4px 12px rgba(0, 0, 0, 0.06), 0 12px 32px rgba(0, 0, 0, 0.08)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-popover-border), 0 16px 48px rgba(0, 0, 0, 0.16)',
					'scrim'                   => 'rgba(0, 0, 0, 0.3)',
				),
			),
			'wordpress'             => array(
				'label'       => __( 'WordPress', 'cortext' ),
				'description' => __( 'Like the Site Editor: a dark sidebar, the current item in a lighter gray', 'cortext' ),
				'corners'     => 'none',
				'tokens'      => array(
					'shell-font-family'       => self::SYSTEM_FONT,
					'shell-font-size'         => '13px',
					'title-font-family'       => self::SYSTEM_FONT,
					'title-weight'            => '500',
					'shell-radius'            => '2px',
					'checkbox-radius'         => '2px',
					'checkbox-shadow'         => 'none',
					'control-height'          => '40px',
					'surface-radius'          => '4px',
					'row-radius'              => '2px',
					'button-radius'           => '2px',
					'topbar-height'           => '46px',
					'row-height'              => '32px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'ink',
					'topbar-divider'          => 'none',
					'selected-style'          => 'fill',
					'selected-weight'         => '600',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'none',
					'section-title-size'      => '13px',
					'section-title-weight'    => '500',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'muted',
					'control-label'           => 'caps',
					'panel-title'             => 'plain',
					'button-secondary'        => 'outline-accent',
					'button-weight'           => '500',
					'button-toggle'           => 'fill',
					'button-shadow'           => 'none',
					'field-style'             => 'outline',
					'menu-highlight'          => 'accent-text',
					'popover-shadow'          => '0 0 0 1px var(--cortext-popover-border), 0 3px 8px rgba(0, 0, 0, 0.1)',
					'modal-shadow'            => '0 5px 15px rgba(0, 0, 0, 0.08), 0 15px 27px rgba(0, 0, 0, 0.07), 0 30px 36px rgba(0, 0, 0, 0.04), 0 50px 43px rgba(0, 0, 0, 0.02)',
					'scrim'                   => 'rgba(0, 0, 0, 0.35)',
				),
			),
			'margin'                => array(
				'label'       => __( 'Margin', 'cortext' ),
				'description' => __( 'Soft and quiet: filled fields, outlined buttons, gray selection', 'cortext' ),
				'corners'     => 'moderate',
				'tokens'      => array(
					'shell-font-family'       => self::UI_SANS,
					'shell-font-size'         => '14px',
					'title-font-family'       => self::UI_SANS,
					'title-weight'            => '600',
					'shell-radius'            => '6px',
					'checkbox-radius'         => '4px',
					'checkbox-shadow'         => 'none',
					'control-height'          => '32px',
					'surface-radius'          => '10px',
					'row-radius'              => '6px',
					'button-radius'           => '6px',
					'topbar-height'           => '44px',
					'row-height'              => '30px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'none',
					'selected-style'          => 'fill',
					'selected-weight'         => '500',
					'selected-icon'           => 'accent',
					'section-title-transform' => 'none',
					'section-title-size'      => '12px',
					'section-title-weight'    => '500',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'muted',
					'control-label'           => 'sentence',
					'panel-title'             => 'plain',
					'button-secondary'        => 'outline-soft',
					'button-weight'           => '500',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'fill',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-popover-border), 0 3px 6px rgba(15, 15, 15, 0.1), 0 9px 24px rgba(15, 15, 15, 0.2)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-popover-border), 0 5px 10px rgba(15, 15, 15, 0.1), 0 15px 40px rgba(15, 15, 15, 0.2)',
					'scrim'                   => 'rgba(15, 15, 15, 0.6)',
				),
			),
			'doodle'                => array(
				'label'       => __( 'Doodle', 'cortext' ),
				'description' => __( 'Drawn lines: thick outlines, hard shadows, hand-lettered titles only', 'cortext' ),
				'corners'     => 'moderate',
				'tokens'      => array(
					'shell-font-family'       => self::SYSTEM_FONT,
					'shell-font-size'         => '14px',
					'title-font-family'       => self::VIRGIL,
					'title-weight'            => '400',
					'shell-radius'            => '8px',
					'checkbox-radius'         => '4px',
					'checkbox-shadow'         => '2px 2px 0 var(--cortext-text-strong)',
					'control-height'          => '36px',
					'surface-radius'          => '12px',
					'row-radius'              => '8px',
					'button-radius'           => '8px',
					'topbar-height'           => '56px',
					'row-height'              => '32px',
					'shell-border-width'      => '2px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'line',
					'selected-style'          => 'outline-accent',
					'selected-weight'         => '400',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'none',
					'section-title-size'      => '14px',
					'section-title-weight'    => '400',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'strong',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'outline',
					'button-weight'           => '600',
					'button-toggle'           => 'tint',
					'button-shadow'           => '2px 2px 0 var(--cortext-text-strong)',
					'field-style'             => 'outline',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 2px var(--cortext-text-strong), 3px 3px 0 2px var(--cortext-text-strong)',
					'modal-shadow'            => '0 0 0 2px var(--cortext-text-strong), 6px 6px 0 2px var(--cortext-text-strong)',
					'scrim'                   => 'color-mix(in srgb, var(--cortext-shell-surface) 70%, transparent)',
				),
			),
			'console'               => array(
				'label'       => __( 'Console', 'cortext' ),
				'description' => __( 'Monospace, square corners, a tint on the current item', 'cortext' ),
				'corners'     => 'none',
				'tokens'      => array(
					'shell-font-family'       => self::MONONOKI,
					'shell-font-size'         => '13px',
					'title-font-family'       => self::MONONOKI,
					'title-weight'            => '700',
					'shell-radius'            => '0',
					'checkbox-radius'         => '0',
					'checkbox-shadow'         => 'none',
					'control-height'          => '32px',
					'surface-radius'          => '0',
					'row-radius'              => '0',
					'button-radius'           => '0',
					'topbar-height'           => '40px',
					'row-height'              => '26px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'line',
					'selected-style'          => 'fill',
					'selected-weight'         => '700',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'none',
					'section-title-size'      => '13px',
					'section-title-weight'    => '700',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'muted',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'outline',
					'button-weight'           => '700',
					'button-toggle'           => 'fill',
					'button-shadow'           => 'none',
					'field-style'             => 'outline',
					'menu-highlight'          => 'accent',
					'popover-shadow'          => '0 0 0 1px var(--cortext-text-muted)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-text-muted), 6px 6px 0 rgba(0, 0, 0, 0.25)',
					'scrim'                   => 'color-mix(in srgb, var(--cortext-shell-surface) 75%, transparent)',
				),
			),
			'gazette'               => array(
				'label'       => __( 'Gazette', 'cortext' ),
				'description' => __( 'Serif type, ruled lines, underlined current item', 'cortext' ),
				'corners'     => 'none',
				'tokens'      => array(
					'shell-font-family'       => self::NEWSREADER,
					'shell-font-size'         => '15px',
					'title-font-family'       => self::NEWSREADER,
					'title-weight'            => '700',
					'shell-radius'            => '0',
					'checkbox-radius'         => '0',
					'checkbox-shadow'         => 'none',
					'control-height'          => '32px',
					'surface-radius'          => '0',
					'row-radius'              => '0',
					'button-radius'           => '0',
					'topbar-height'           => '56px',
					'row-height'              => '32px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'double',
					'selected-style'          => 'underline',
					'selected-weight'         => '600',
					'selected-icon'           => 'accent',
					'section-title-transform' => 'uppercase',
					'section-title-size'      => '11px',
					'section-title-weight'    => '600',
					'section-title-tracking'  => '0.14em',
					'section-title-color'     => 'strong',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'outline',
					'button-weight'           => '600',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'underline',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-text-strong), 4px 4px 0 var(--cortext-chrome-border)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-text-strong), 0 0 0 5px var(--cortext-shell-surface), 0 0 0 6px var(--cortext-text-strong)',
					'scrim'                   => 'rgba(20, 18, 15, 0.45)',
				),
			),
		);

		// Doodle's handwriting everywhere, not on titles only: menus, buttons and
		// labels hand-lettered too. A version of Doodle, picked under it.
		$interfaces['doodle']['versionsLabel']   = __( 'Handwriting', 'cortext' );
		$interfaces['doodle']['versionsDefault'] = __( 'Titles', 'cortext' );
		$interfaces['doodle--everything']        = array(
			'label'       => __( 'Doodle', 'cortext' ),
			'description' => __( 'Drawn lines and handwriting everywhere', 'cortext' ),
			'corners'     => $interfaces['doodle']['corners'],
			'base'        => 'doodle',
			'version'     => __( 'Everything', 'cortext' ),
			'tokens'      => array_merge( $interfaces['doodle']['tokens'], array( 'shell-font-family' => self::VIRGIL ) ),
		);

		// Gazette with a sans for menus, buttons and labels, which read
		// better small; titles stay in Newsreader. A version of Gazette.
		$interfaces['gazette']['versionsLabel']   = __( 'Type', 'cortext' );
		$interfaces['gazette']['versionsDefault'] = __( 'Serif', 'cortext' );
		$interfaces['gazette--sans']              = array(
			'label'       => __( 'Gazette', 'cortext' ),
			'description' => __( 'Ruled lines, serif titles, sans everywhere else', 'cortext' ),
			'corners'     => $interfaces['gazette']['corners'],
			'base'        => 'gazette',
			'version'     => __( 'Sans', 'cortext' ),
			'tokens'      => array_merge(
				$interfaces['gazette']['tokens'],
				array(
					'shell-font-family' => self::INTER_TIGHT,
					'shell-font-size'   => '13.5px',
				)
			),
		);
		return $interfaces;
	}

	/**
	 * A palette's own select chip colors, as the tokens option_tokens() sets
	 * for palettes without them.
	 *
	 * @param array<string, array{bg: string, fg: string}> $options Chip colors by name.
	 * @return array<string, string>
	 */
	private static function chip_tokens( array $options ): array {
		$tokens = array();
		foreach ( $options as $name => $chip ) {
			$tokens[ "option-$name-bg" ] = $chip['bg'];
			$tokens[ "option-$name-fg" ] = $chip['fg'];
		}
		return $tokens;
	}

	/**
	 * Option chip colors for palettes without their own, such as the ones
	 * people make. Names mirror OptionPalette::names() and the JS
	 * `OPTION_COLOR_NAMES`; `default` is the neutral chip, a dark gray.
	 *
	 * @param bool $dark Dark scheme.
	 * @return array<string, string>
	 */
	private static function option_tokens( bool $dark ): array {
		if ( $dark ) {
			return array(
				'option-default-bg' => 'var(--cortext-gray-700)',
				'option-default-fg' => 'var(--cortext-canvas-surface)',
				'option-gray-bg'    => '#3a3a3a',
				'option-gray-fg'    => '#b4b4b4',
				'option-brown-bg'   => '#4a3a30',
				'option-brown-fg'   => '#d0a58a',
				'option-orange-bg'  => '#54402c',
				'option-orange-fg'  => '#e5a366',
				'option-yellow-bg'  => '#544a2a',
				'option-yellow-fg'  => '#e0c068',
				'option-green-bg'   => '#2b4a40',
				'option-green-fg'   => '#7cc4a8',
				'option-blue-bg'    => '#2a4256',
				'option-blue-fg'    => '#82b6e0',
				'option-purple-bg'  => '#3f3456',
				'option-purple-fg'  => '#b59ae0',
				'option-pink-bg'    => '#4f3443',
				'option-pink-fg'    => '#e092b8',
				'option-red-bg'     => '#553433',
				'option-red-fg'     => '#ec8f8a',
			);
		}
		return array(
			'option-default-bg' => 'var(--cortext-gray-700)',
			'option-default-fg' => 'var(--cortext-canvas-surface)',
			'option-gray-bg'    => '#ebeced',
			'option-gray-fg'    => '#5a5a5a',
			'option-brown-bg'   => '#f4eee5',
			'option-brown-fg'   => '#774f3a',
			'option-orange-bg'  => '#fbecdd',
			'option-orange-fg'  => '#a8642a',
			'option-yellow-bg'  => '#fbf3db',
			'option-yellow-fg'  => '#8a6018',
			'option-green-bg'   => '#ddedea',
			'option-green-fg'   => '#2a6b5b',
			'option-blue-bg'    => '#ddebf1',
			'option-blue-fg'    => '#2a5a82',
			'option-purple-bg'  => '#eae4f2',
			'option-purple-fg'  => '#5e4691',
			'option-pink-bg'    => '#f4dfeb',
			'option-pink-fg'    => '#94476c',
			'option-red-bg'     => '#fbe4e4',
			'option-red-fg'     => '#98403d',
		);
	}

	/**
	 * A full palette from its named colors: surface, sidebar, strong ink,
	 * body text, muted text, line, accent and the color on the accent.
	 * Grays and opaque hover surfaces mix the strong ink into the surface;
	 * hover and selected overlays come from the scheme and the accent,
	 * unless the palette names its `selection`. Primary buttons take the
	 * accent, or the palette's `primary` pair. A sidebar and top bar in
	 * colors of their own, such as a dark sidebar on a light palette, come
	 * in `sidebarColors`.
	 *
	 * @param array{name: string, scheme: string, colors: array<string, string>, sidebarColors?: array<string, string>} $palette Palette with its scheme.
	 * @param string                                                                                                    $family  Family name.
	 * @param string                                                                                                    $pair    Its pair in the other scheme, or ''.
	 * @return array{label: string, family: string, scheme: string, pair: string, tokens: array<string, string>, sidebar?: array<string, string>}
	 */
	private static function derive( array $palette, string $family, string $pair ): array {
		$derived            = array(
			'label'  => $palette['name'],
			'family' => $family,
			'scheme' => $palette['scheme'],
			'pair'   => $pair,
			'tokens' => self::tokens( $palette['colors'], 'dark' === $palette['scheme'], $palette['options'] ?? array() ),
		);
		$derived['tokens'] += self::collection_tokens( $palette['spectrum'] ?? self::chip_spectrum( $derived['tokens'] ) );

		if ( isset( $palette['sidebarColors'] ) ) {
			$ink   = $palette['sidebarColors'];
			$light = Color::is_light( $ink['surface'] );

			$derived['sidebar'] = array(
				'sidebar-surface'          => $ink['surface'],
				'text-strong'              => $ink['strong'],
				'on-strong'                => $ink['surface'],
				'text'                     => $ink['text'],
				'text-muted'               => $ink['muted'],
				'button-text'              => $ink['muted'],
				'chrome-border'            => $ink['line'],
				'state-hover'              => $ink['hover'],
				'state-hover-strong'       => Color::scale_alpha( $ink['hover'], 1.4 ),
				'state-selected'           => $ink['selected'],
				'state-selected-hover'     => Color::scale_alpha( $ink['selected'], 1.5 ),
				// As the sidebar's own color asks, not the palette's scheme:
				// a dark sidebar takes the faint highlight.
				'state-selected-highlight' => $light ? 'rgba(255, 255, 255, 0.6)' : 'rgba(255, 255, 255, 0.06)',
				'scrollbar-thumb'          => $light ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.16)',
				'control-surface'          => Color::mix( $ink['strong'], $ink['surface'], 8 ),
				'keycap-surface'           => Color::mix( $ink['strong'], $ink['surface'], 12 ),
			);
			// A red of its own where the palette's doesn't read on this
			// surface.
			if ( isset( $ink['danger'] ) ) {
				$derived['sidebar'] += self::danger_tokens( $ink['danger'], $ink['strong'] );
			}
			$derived['sidebar']['brand-mark-lines'] = self::brand_mark_lines( $palette['colors']['accent'], array( $ink['surface'] ), $ink['strong'] );
		}

		// Without colors of its own, the sidebar takes the root's, so the
		// mark's lines have to read there too. Its color may be an overlay.
		$colors   = $palette['colors'];
		$surfaces = array( $colors['surface'] );
		if ( ! isset( $palette['sidebarColors'] ) ) {
			$surfaces[] = Color::over( $colors['sidebar'], $colors['surface'] );
		}
		$derived['tokens']['brand-mark-lines'] = self::brand_mark_lines( $colors['accent'], $surfaces, $colors['strong'] );

		return $derived;
	}

	/**
	 * The color of the mark's lines: the accent where it reads as a graphic
	 * (3:1) on every surface the mark sits on, the strong ink where it
	 * doesn't.
	 *
	 * @param string             $accent   Accent color.
	 * @param array<int, string> $surfaces Surfaces the mark sits on.
	 * @param string             $ink      Strong ink on those surfaces.
	 */
	private static function brand_mark_lines( string $accent, array $surfaces, string $ink ): string {
		foreach ( $surfaces as $surface ) {
			if ( Color::contrast( $accent, $surface ) < 3 ) {
				return $ink;
			}
		}
		return $accent;
	}

	/**
	 * Tokens for a derived palette.
	 *
	 * @param array<string, string>                        $colors  Named colors, as in derive().
	 * @param bool                                         $dark    Dark scheme.
	 * @param array<string, array{bg: string, fg: string}> $options Its select chip colors, or none.
	 * @return array<string, string>
	 */
	private static function tokens( array $colors, bool $dark, array $options = array() ): array {
		$surface  = $colors['surface'];
		$strong   = $colors['strong'];
		$text     = $colors['text'];
		$muted    = $colors['muted'];
		$line     = $colors['line'];
		$hover    = $dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)';
		$selected = $colors['selection'] ?? Color::rgba( $colors['accent'], $dark ? 0.18 : 0.14 );
		$primary  = $colors['primary'] ?? $colors['accent'];
		$on       = $colors['on-primary'] ?? $colors['on-accent'];
		$danger   = $colors['danger'] ?? self::DANGER[ $dark ? 'dark' : 'light' ];

		$mix = static fn ( int $percent ): string => Color::mix( $strong, $surface, $percent );
		// A gray that carries text or a control's outline takes more of the
		// ink until it reads as those must on the surface, 4.5:1 and 3:1,
		// where the ink sits close to it, as in Rosé Pine light.
		$readable = static function ( int $percent, float $minimum ) use ( $mix, $surface ): string {
			while ( $percent < 100 && Color::contrast( $mix( $percent ), $surface ) < $minimum ) {
				++$percent;
			}
			return $mix( $percent );
		};
		$outline  = $readable( 48, 3 );
		// The accent as text, as links: taking some of the ink until it reads
		// at 4.5:1 on what it sits on, where the accent alone is a little light.
		$accent_text = static function ( string $ground ) use ( $colors, $strong ): string {
			$color   = $colors['accent'];
			$percent = 0;
			while ( $percent < 100 && Color::contrast( $color, $ground ) < 4.5 ) {
				$color = Color::mix( $strong, $colors['accent'], ++$percent );
			}
			return $color;
		};
		// Selected text, in the strong ink on the accent's tint, lighter
		// where the ink would no longer read on it.
		$alpha = 0.3;
		while ( $alpha > 0.1 && Color::contrast( $strong, Color::over( Color::rgba( $colors['accent'], $alpha ), $surface ) ) < 4.5 ) {
			$alpha -= 0.02;
		}

		return array(
			'accent'                       => $colors['accent'],
			'accent-contrast'              => $colors['on-accent'],
			'accent-text'                  => $accent_text( $surface ),
			// Inline code in the accent sits on a tint of it.
			'code-accent-text'             => $accent_text( Color::over( Color::rgba( $colors['accent'], self::CODE_TINT / 100 ), $surface ) ),
			'text-selection'               => Color::rgba( $colors['accent'], round( $alpha, 2 ) ),
			'button-primary-surface'       => $primary,
			'button-primary-hover-surface' => Color::mix( $on, $primary, 12 ),
			'button-primary-text'          => $on,
			'shell-surface'                => $surface,
			'sidebar-surface'              => $colors['sidebar'],
			'canvas-surface'               => $surface,
			'canvas-border'                => $line,
			'canvas-frame-surface'         => $surface,
			'chrome-border'                => $line,
			// The outline of popovers and modals: the border color, or a
			// lighter gray in dark schemes, where shadows hardly show.
			'popover-border'               => $dark ? $outline : $line,
			'text'                         => $text,
			'text-muted'                   => $muted,
			'text-strong'                  => $strong,
			// What reads on the strong ink, as on a toggle that's on.
			'on-strong'                    => $surface,
			'button-text'                  => $muted,
			'shadow-color'                 => $dark ? 'rgba(0, 0, 0, 0.4)' : 'rgba(0, 0, 0, 0.12)',
			'state-hover'                  => $hover,
			'state-hover-strong'           => Color::scale_alpha( $hover, 1.4 ),
			'state-selected'               => $selected,
			'state-selected-hover'         => Color::scale_alpha( $selected, 1.5 ),
			'state-selected-highlight'     => $dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.6)',
			'gray-100'                     => $mix( 6 ),
			'gray-200'                     => $mix( 14 ),
			'gray-300'                     => $mix( 15 ),
			'gray-400'                     => $mix( 23 ),
			'gray-600'                     => $outline,
			'gray-700'                     => $readable( 61, 4.5 ),
			'gray-800'                     => $mix( 92 ),
			// The hover and selected overlays laid on the surface, for rows,
			// cells and properties, which need an opaque color: sticky
			// columns hide what scrolls under them. Selected rows take half
			// the selection tint, since many can be selected at once.
			'surface-hover'                => Color::over( $hover, $surface ),
			'surface-hover-strong'         => Color::over( Color::scale_alpha( $hover, 1.4 ), $surface ),
			'surface-selected'             => Color::over( Color::scale_alpha( $selected, 0.5 ), $surface ),
			'surface-open'                 => $mix( 5 ),
			'scrollbar-thumb'              => $dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
			'scrollbar-thumb-hover'        => $dark ? 'rgba(255, 255, 255, 0.32)' : 'rgba(0, 0, 0, 0.28)',
			// A document's properties read as its collection's table does.
			'row-detail-text'              => $text,
			'row-detail-muted'             => $muted,
			'row-detail-border'            => $line,
		) + self::danger_tokens( $danger, $strong ) + ( $options ? self::chip_tokens( $options ) : self::option_tokens( $dark ) );
	}

	/**
	 * A collection's color for each of the palette's six hues.
	 *
	 * @param array<int, string> $spectrum Six hex colors.
	 * @return array<string, string>
	 */
	private static function collection_tokens( array $spectrum ): array {
		$tokens = array();
		foreach ( $spectrum as $index => $hue ) {
			$tokens[ 'collection-' . $index ] = $hue;
		}
		return $tokens;
	}

	/**
	 * Six hues for collections, for a palette that doesn't pick its own,
	 * from the text of its select chips, made to read on it: pink, yellow
	 * for amber, green, green and blue mixed for cyan, blue, and purple for
	 * violet.
	 *
	 * @param array<string, string> $tokens The palette's tokens, its chips' included.
	 * @return array<int, string>
	 */
	private static function chip_spectrum( array $tokens ): array {
		$hue = static fn( string $name ): string => $tokens[ "option-$name-fg" ];
		return array( $hue( 'pink' ), $hue( 'yellow' ), $hue( 'green' ), Color::mix( $hue( 'green' ), $hue( 'blue' ), 50 ), $hue( 'blue' ), $hue( 'purple' ) );
	}

	/**
	 * The red for destructive actions and errors, and its hover: the red
	 * with some of the strong ink, which moves it away from the surface in
	 * either scheme, so its contrast only goes up.
	 *
	 * @param string $danger Red, hex.
	 * @param string $strong Strong ink, hex.
	 * @return array<string, string>
	 */
	private static function danger_tokens( string $danger, string $strong ): array {
		return array(
			'danger'        => $danger,
			'danger-strong' => Color::mix( $strong, $danger, 15 ),
		);
	}

	/**
	 * Someone's own palettes, keyed by id. Each holds a name and the four
	 * colors they picked; its scheme follows from the surface.
	 *
	 * @param int $user_id User to read.
	 * @return array<string, array{label: string, scheme: string, pair: string, tokens: array<string, string>, colors: array<string, string>}>
	 */
	public static function user_palettes( int $user_id ): array {
		$stored   = get_user_meta( $user_id, Preferences::PALETTES_META_KEY, true );
		$palettes = array();
		foreach ( is_array( $stored ) ? $stored : array() as $palette ) {
			$clean = self::sanitize_palette( $palette );
			if ( null !== $clean ) {
				$palettes[ $clean['id'] ] = self::custom_palette( $clean );
			}
		}
		return $palettes;
	}

	/**
	 * A palette of someone's own with a valid id, a name and every color a
	 * `#rrggbb` hex, or null. The mode it's for comes along when it says
	 * one.
	 *
	 * @param mixed $palette Raw palette.
	 * @return array{id: string, name: string, surface: string, sidebar: string, text: string, accent: string, scheme?: string}|null
	 */
	public static function sanitize_palette( $palette ): ?array {
		if ( ! is_array( $palette ) || ! is_string( $palette['id'] ?? null ) || ! preg_match( '/' . self::CUSTOM_ID_PATTERN . '/', $palette['id'] ) ) {
			return null;
		}
		$clean = array(
			'id'   => $palette['id'],
			'name' => sanitize_text_field( (string) ( $palette['name'] ?? '' ) ),
		);
		if ( in_array( $palette['scheme'] ?? null, array( 'light', 'dark' ), true ) ) {
			$clean['scheme'] = $palette['scheme'];
		}
		foreach ( self::PALETTE_COLORS as $color ) {
			$value = $palette[ $color ] ?? '';
			if ( ! is_string( $value ) || ! preg_match( '/^#[0-9a-f]{6}$/i', $value ) ) {
				return null;
			}
			$clean[ $color ] = strtolower( $value );
		}
		return $clean;
	}

	/**
	 * A palette from four picked colors: the text is the strong ink; body
	 * and muted text and lines are mixes of it into the surface; the color
	 * on the accent is whichever of near-white and near-black reads better,
	 * and so is the sidebar's ink where the text doesn't read on it.
	 * It's for the mode it says, or the one its background suits.
	 *
	 * @param array{id: string, name: string, surface: string, sidebar: string, text: string, accent: string, scheme?: string} $palette Sanitized palette.
	 * @return array{label: string, scheme: string, pair: string, tokens: array<string, string>, colors: array<string, string>}
	 */
	public static function custom_palette( array $palette ): array {
		$surface = $palette['surface'];
		$ink     = $palette['text'];
		$sidebar = $palette['sidebar'];
		$scheme  = $palette['scheme'] ?? self::scheme_of( $surface );
		$own     = array();
		if ( Color::contrast( $ink, $sidebar ) < 4.5 ) {
			$strong               = Color::readable_on( $sidebar );
			$own['sidebarColors'] = array(
				'surface'  => $sidebar,
				'strong'   => $strong,
				'text'     => Color::mix( $strong, $sidebar, 88 ),
				'muted'    => Color::mix( $strong, $sidebar, 62 ),
				'line'     => Color::mix( $strong, $sidebar, 12 ),
				'hover'    => Color::rgba( $strong, 0.05 ),
				'selected' => Color::rgba( $strong, 0.12 ),
			);
		}
		$derived = self::derive(
			$own + array(
				'name'   => '' === $palette['name'] ? __( 'Your palette', 'cortext' ) : $palette['name'],
				'scheme' => $scheme,
				'colors' => array(
					'surface'   => $surface,
					'sidebar'   => $sidebar,
					'strong'    => $ink,
					'text'      => Color::mix( $ink, $surface, 88 ),
					'muted'     => Color::mix( $ink, $surface, 62 ),
					'line'      => Color::mix( $ink, $surface, 12 ),
					'accent'    => $palette['accent'],
					'on-accent' => Color::readable_on( $palette['accent'] ),
				),
			),
			'',
			''
		);

		$derived['colors'] = array_intersect_key( $palette, array_flip( self::PALETTE_COLORS ) );
		return $derived;
	}

	/**
	 * The mode a background suits: light from an OKLCH lightness of 0.6 up.
	 *
	 * @param string $surface The background, as hex.
	 */
	public static function scheme_of( string $surface ): string {
		return Color::is_light( $surface ) ? 'light' : 'dark';
	}

	/**
	 * The CSS every document starts from: the fonts, the default palette,
	 * every document style and every interface style. Other palettes come
	 * on their own (palettes_css()), only where they're shown, so the CSS
	 * stays the same size however many palettes there are.
	 */
	public static function css(): string {
		$css    = self::font_faces() . self::palette_css( self::DEFAULT_LIGHT, self::palettes()[ self::DEFAULT_LIGHT ] );
		$scopes = array();
		$roots  = array();
		foreach ( self::styles() as $id => $style ) {
			$selector     = ':root[data-cortext-style="' . $id . '"]';
			$roots[ $id ] = $selector;
			$css         .= ( self::DEFAULT_STYLE === $id ? ':root,' . $selector : $selector ) . '{' . self::declarations( self::style_tokens( $style['tokens'] ) ) . '}';
			// Blocks in the canvas, the sample document and its previews.
			$scopes[ $id ] = $selector . ' .editor-styles-wrapper';
		}
		$css .= self::block_css( $scopes );
		// Chips sit in collections, in the app and in the canvas alike.
		$css .= self::chip_css( $roots );
		foreach ( self::interfaces() as $id => $interface ) {
			// Declared again on the sidebar and the top bar, so tokens that
			// point at palette colors resolve against the ones a palette
			// gives them of their own.
			$selector = ':root[data-cortext-interface="' . $id . '"]';
			$selector = $selector . ',' . $selector . ' :is(.cortext-sidebar,.cortext-topbar)';
			$css     .= ( self::DEFAULT_INTERFACE === $id ? ':root,' . $selector : $selector ) . '{' . self::declarations( self::interface_tokens( $interface['tokens'] ) ) . '}';
		}
		return $css;
	}

	/**
	 * The CSS a public page starts from: the fonts, and the default
	 * palette, document style and interface style on `:root`, which
	 * Cortext's blocks read. Nothing stamps the attributes css() keys the
	 * others off on a public page; the Cortext look brings its own palettes
	 * and style (visitor_css()).
	 */
	public static function public_css(): string {
		return self::font_faces() . ':root{'
			. self::declarations( self::palettes()[ self::DEFAULT_LIGHT ]['tokens'] )
			. self::declarations( self::style_tokens( self::styles()[ self::DEFAULT_STYLE ]['tokens'] ) )
			. self::declarations( self::interface_tokens( self::interfaces()[ self::DEFAULT_INTERFACE ]['tokens'] ) )
			. '}';
	}

	/**
	 * CSS for some palettes, keyed by id: built-in ones and the user's own.
	 * Ids that don't exist, and the default palette css() already has, are
	 * left out.
	 *
	 * @param array<string> $ids     Palette ids.
	 * @param int           $user_id User whose own palettes may be asked for.
	 * @return array<string, string>
	 */
	public static function palettes_css( array $ids, int $user_id ): array {
		$own = self::user_palettes( $user_id );
		$css = array();
		foreach ( array_unique( $ids ) as $id ) {
			$palette = $own[ $id ] ?? self::palette( $id );
			if ( self::DEFAULT_LIGHT !== $id && null !== $palette ) {
				$css[ $id ] = self::palette_css( $id, $palette );
			}
		}
		return $css;
	}

	/**
	 * The palettes a user's documents show, with the default one css()
	 * always has. The app prints these; the Appearance view asks for the
	 * rest when it shows them.
	 *
	 * @param int $user_id User to read.
	 * @return array<string>
	 */
	public static function printed_palettes( int $user_id ): array {
		$appearance = self::user_appearance( $user_id );
		return array_values( array_unique( array( self::DEFAULT_LIGHT, $appearance['lightPalette'], $appearance['darkPalette'] ) ) );
	}

	/**
	 * The CSS the app prints for a user: css() and the palettes they show.
	 *
	 * @param int $user_id User to read.
	 */
	public static function user_css( int $user_id ): string {
		return self::css() . implode( '', self::palettes_css( self::printed_palettes( $user_id ), $user_id ) );
	}

	/**
	 * The rules for one palette, keyed off its id on `<html>`.
	 *
	 * @param string               $id      Palette id.
	 * @param array<string, mixed> $palette Palette from palettes() or custom_palette().
	 */
	public static function palette_css( string $id, array $palette ): string {
		$selector = ':root[data-cortext-palette="' . $id . '"]';
		$css      = ( self::DEFAULT_LIGHT === $id ? ':root,' . $selector : $selector ) . '{' . self::declarations( $palette['tokens'] ) . '}';
		$css     .= $selector . '{color-scheme:' . $palette['scheme'] . '}';
		if ( isset( $palette['sidebar'] ) ) {
			// The sidebar and the top bar share their surface. Tokens derived
			// from the overridden ones are declared again so they resolve
			// against the sidebar's values.
			$css .= $selector . ' :is(.cortext-sidebar,.cortext-topbar){color-scheme:' . ( Color::is_light( $palette['sidebar']['sidebar-surface'] ) ? 'light' : 'dark' ) . ';'
				. self::declarations( $palette['sidebar'] )
				. '--cortext-button-hover-surface:var(--cortext-state-hover);--cortext-button-pressed-surface:var(--cortext-state-selected);--cortext-control-hover-surface:var(--cortext-control-surface);--cortext-control-highlight:var(--cortext-state-selected-highlight)}';
		}
		return $css;
	}

	/**
	 * CSS for a published page in the Cortext look: the site's style, its
	 * light palette, and its dark palette behind the reader's own light or
	 * dark preference, since readers have no account choice to stamp.
	 *
	 * @param string $style Style id.
	 * @param string $light Light palette id.
	 * @param string $dark  Dark palette id.
	 */
	public static function visitor_css( string $style, string $light, string $dark ): string {
		return self::visitor_palettes_css( $light, $dark )
			. ':root{' . self::declarations( self::style_tokens( self::styles()[ $style ]['tokens'] ) ) . '}'
			. self::block_css( array( $style => '.cortext-public-page__body' ) )
			. self::chip_css( array( $style => '.cortext-public-page__body' ) );
	}

	/**
	 * CSS for a published page whose readers pick its look: the site's
	 * look as visitor_css() draws it, and every look's palettes and style
	 * keyed off `<html>` as in the app, so stamping a reader's pick there
	 * switches the page. The site's style also applies while nothing is
	 * stamped, as without JavaScript.
	 *
	 * @param string $style Style id.
	 * @param string $light Light palette id.
	 * @param string $dark  Dark palette id.
	 */
	public static function reader_css( string $style, string $light, string $dark ): string {
		$css    = self::visitor_palettes_css( $light, $dark );
		$scopes = array();
		foreach ( self::reader_styles( $style ) as $id ) {
			$root          = $style === $id
				? ':root:is(:not([data-cortext-style]),[data-cortext-style="' . $id . '"])'
				: ':root[data-cortext-style="' . $id . '"]';
			$css          .= $root . '{' . self::declarations( self::style_tokens( self::styles()[ $id ]['tokens'] ) ) . '}';
			$scopes[ $id ] = $root . ' .cortext-public-page__body';
		}
		$css .= self::block_css( $scopes ) . self::chip_css( $scopes );
		// Not palette_css(): it also puts the default palette on `:root`,
		// over the site's.
		foreach ( self::reader_palettes( $light, $dark ) as $id ) {
			$palette = self::palette( $id );
			$css    .= ':root[data-cortext-palette="' . $id . '"]{color-scheme:' . $palette['scheme'] . ';' . self::declarations( $palette['tokens'] ) . '}';
		}
		return $css;
	}

	/**
	 * What the readers' picker needs: the site's look, each look, and the
	 * swatches and fonts their tiles are drawn with. The site's look takes
	 * the id of the look it matches, or `site`.
	 *
	 * @param string $style Style id.
	 * @param string $light Light palette id.
	 * @param string $dark  Dark palette id.
	 * @return array{site: array<string, mixed>, looks: array<int, array<string, mixed>>, palettes: array<string, array<string, mixed>>, fonts: array<string, string>}
	 */
	public static function reader_data( string $style, string $light, string $dark ): array {
		$site  = array(
			'id'       => 'site',
			'label'    => __( 'This site', 'cortext' ),
			'palettes' => array(
				'light' => $light,
				'dark'  => $dark,
			),
			'style'    => $style,
		);
		$looks = array();
		foreach ( self::looks() as $id => $look ) {
			if ( $look['palettes'] === $site['palettes'] && $look['style'] === $style ) {
				$site['id'] = $id;
			}
			$looks[] = array(
				'id'       => $id,
				'label'    => $look['label'],
				'palettes' => $look['palettes'],
				'style'    => $look['style'],
			);
		}
		$palettes = array();
		foreach ( self::reader_palettes( $light, $dark ) as $id ) {
			$palettes[ $id ] = self::palette_preview( self::palette( $id ) );
		}
		$fonts = array();
		foreach ( self::reader_styles( $style ) as $id ) {
			$fonts[ $id ] = self::styles()[ $id ]['tokens']['font-display'];
		}
		return array(
			'site'     => $site,
			'looks'    => $looks,
			'palettes' => $palettes,
			'fonts'    => $fonts,
		);
	}

	/**
	 * The site's light palette on `:root`, its dark one behind the reader's
	 * device preference, and the design tokens, which point at the
	 * palette's so they follow either side. The ids come sanitized, so each
	 * names a palette or a variant.
	 *
	 * @param string $light Light palette id.
	 * @param string $dark  Dark palette id.
	 */
	private static function visitor_palettes_css( string $light, string $dark ): string {
		return ':root{color-scheme:light;' . self::declarations( self::palette( $light )['tokens'] ) . self::design_token_declarations() . '}'
			. '@media (prefers-color-scheme: dark){:root{color-scheme:dark;' . self::declarations( self::palette( $dark )['tokens'] ) . '}}';
	}

	/**
	 * The styles readers can switch between: the site's and the looks'.
	 *
	 * @param string $style The site's style id.
	 * @return array<string>
	 */
	private static function reader_styles( string $style ): array {
		return array_values( array_unique( array_merge( array( $style ), array_column( self::looks(), 'style' ) ) ) );
	}

	/**
	 * The palettes readers can switch between: the site's and the looks'.
	 *
	 * @param string $light The site's light palette id.
	 * @param string $dark  The site's dark palette id.
	 * @return array<string>
	 */
	private static function reader_palettes( string $light, string $dark ): array {
		$ids = array( $light, $dark );
		foreach ( self::looks() as $look ) {
			array_push( $ids, $look['palettes']['light'], $look['palettes']['dark'] );
		}
		return array_values( array_unique( $ids ) );
	}

	/**
	 * How a palette's tile is drawn: its swatches, and its primary button
	 * where it has one of its own, as Cortext light's cyan.
	 *
	 * @param array<string, mixed> $palette A derived palette.
	 * @return array{swatches: array<int, string>, primary?: string}
	 */
	private static function palette_preview( array $palette ): array {
		$preview = array( 'swatches' => self::swatches( $palette ) );
		$tokens  = $palette['tokens'];
		if ( $tokens['button-primary-surface'] !== $tokens['accent'] ) {
			$preview['primary'] = Color::long_hex( $tokens['button-primary-surface'] );
		}
		return $preview;
	}

	/**
	 * A palette's five swatches, written out in full since they seed new
	 * palettes, which store `#rrggbb`: surface, sidebar, ink, accent, and the
	 * sidebar's ink, which differs where the palette paints its sidebar apart.
	 *
	 * @param array<string, mixed> $palette A derived palette.
	 * @return array<int, string>
	 */
	private static function swatches( array $palette ): array {
		$tokens = $palette['tokens'];
		return array_map( array( Color::class, 'long_hex' ), array( $tokens['canvas-surface'], $palette['sidebar']['sidebar-surface'] ?? $tokens['sidebar-surface'], $tokens['text-strong'], $tokens['accent'], $palette['sidebar']['text-strong'] ?? $tokens['text-strong'] ) );
	}

	/**
	 * What the pickers show: each palette with its family, group, scheme,
	 * pair, official name and five swatches (surface, sidebar, ink,
	 * accent, and the sidebar's ink, which differs where the palette paints
	 * its sidebar apart), the palettes whose CSS the page printed, each
	 * style with the
	 * fonts for its specimen, each interface with its tokens for its
	 * thumbnail, and the looks.
	 *
	 * @param int $user_id User whose own palettes come along.
	 * @return array{palettes: array<int, array<string, mixed>>, printedPalettes: array<string>, styles: array<int, array<string, string>>, interfaces: array<int, array<string, mixed>>, looks: array<int, array<string, mixed>>}
	 */
	public static function client_data( int $user_id ): array {
		$palettes = array();
		foreach ( self::palettes() + self::user_palettes( $user_id ) as $id => $palette ) {
			$entry = array(
				'id'       => $id,
				'label'    => $palette['label'],
				'family'   => $palette['family'],
				'scheme'   => $palette['scheme'],
				'pair'     => $palette['pair'],
				'group'    => $palette['group'] ?? '',
				'official' => $palette['official'] ?? '',
			) + self::palette_preview( $palette );
			if ( isset( $palette['colors'] ) ) {
				$entry['colors'] = $palette['colors'];
			}
			// What a variant changes, for the picker and its swatches.
			foreach ( $palette['accents'] ?? array() as $name => $accent ) {
				$entry['accents'][] = array(
					'name'  => $name,
					'color' => Color::long_hex( $accent['accent'] ),
				);
			}
			if ( isset( $palette['versionsKind'] ) ) {
				$entry['versionsKind'] = $palette['versionsKind'];
			}
			if ( isset( $palette['versionsDefault'] ) ) {
				$entry['versionsDefault'] = $palette['versionsDefault'];
			}
			// A version may repaint any color, as Cortext light's Gray does
			// its accent, so its swatches come from the version itself.
			foreach ( $palette['versions'] ?? array() as $name => $version ) {
				$entry['versions'][] = array(
					'name'     => $name,
					'label'    => $version['label'],
					'swatches' => self::swatches( self::palette( $id . self::VARIANT_SEPARATOR . $name ) ),
				);
			}
			$palettes[] = $entry;
		}

		$styles = array();
		foreach ( self::styles() as $id => $style ) {
			$styles[] = array(
				'id'          => $id,
				'label'       => $style['label'],
				'description' => $style['description'],
				'fontDisplay' => $style['tokens']['font-display'],
				'weight'      => $style['tokens']['heading-weight'],
			) + array_filter(
				array(
					// A version of another style, and what it's called
					// among that style's versions.
					'base'            => $style['base'] ?? '',
					'version'         => $style['version'] ?? '',
					'versionsLabel'   => $style['versionsLabel'] ?? '',
					'versionsDefault' => $style['versionsDefault'] ?? '',
				)
			);
		}

		$interfaces = array();
		foreach ( self::interfaces() as $id => $interface ) {
			$interfaces[] = array(
				'id'          => $id,
				'label'       => $interface['label'],
				'description' => $interface['description'],
				'corners'     => $interface['corners'],
				'tokens'      => $interface['tokens'],
			) + array_filter(
				array(
					'base'            => $interface['base'] ?? '',
					'version'         => $interface['version'] ?? '',
					'versionsLabel'   => $interface['versionsLabel'] ?? '',
					'versionsDefault' => $interface['versionsDefault'] ?? '',
				)
			);
		}

		$looks = array();
		foreach ( self::looks() as $id => $look ) {
			$looks[] = array( 'id' => $id ) + $look;
		}

		return array(
			'palettes'        => $palettes,
			'printedPalettes' => self::printed_palettes( $user_id ),
			'styles'          => $styles,
			'interfaces'      => $interfaces,
			'looks'           => $looks,
		);
	}

	/**
	 * The bundled fonts the themes use. Declaring a face doesn't download
	 * it; browsers fetch a file only when a theme puts it to use.
	 */
	private static function font_faces(): string {
		$css = '';
		foreach ( self::FONT_FILES as list( $family, $style, $weight, $file ) ) {
			$css .= '@font-face{font-family:"' . $family . '";font-style:' . $style . ';font-weight:' . $weight . ';font-display:swap;src:url(' . self::font_url( $file ) . ') format("woff2")}';
		}
		return $css;
	}

	/**
	 * Preloads for the upright files of the fonts that lead some font
	 * stacks, in the shape `wp_preload_resources` takes. Browsers fetch a
	 * font only once text in it is laid out, so without these the page
	 * paints in the fallback first and shifts when the font arrives.
	 *
	 * @param array<string> $stacks CSS font stacks.
	 * @return array<array{href: string, as: string, type: string, crossorigin: string}>
	 */
	private static function font_preloads( array $stacks ): array {
		$families = array_map(
			static fn( string $stack ): string => trim( explode( ',', $stack )[0], ' "' ),
			$stacks
		);
		$preloads = array();
		foreach ( self::FONT_FILES as list( $family, $style, , $file ) ) {
			if ( 'normal' === $style && in_array( $family, $families, true ) ) {
				$preloads[] = array(
					'href'        => self::font_url( $file ),
					'as'          => 'font',
					'type'        => 'font/woff2',
					'crossorigin' => 'anonymous',
				);
			}
		}
		return $preloads;
	}

	/**
	 * Preloads for the fonts a document style and an interface style read.
	 *
	 * @param string $style        Document style id.
	 * @param string $interface_id Interface style id, or '' for none.
	 * @return array<array{href: string, as: string, type: string, crossorigin: string}>
	 */
	public static function look_font_preloads( string $style, string $interface_id = '' ): array {
		$tokens = self::styles()[ $style ]['tokens'];
		$stacks = array( $tokens['font-body'], $tokens['font-display'] );
		if ( '' !== $interface_id ) {
			$tokens = self::interfaces()[ $interface_id ]['tokens'];
			array_push( $stacks, $tokens['shell-font-family'], $tokens['title-font-family'] );
		}
		return self::font_preloads( $stacks );
	}

	private static function font_url( string $file ): string {
		return CORTEXT_URL . 'assets/fonts/' . $file . '.woff2';
	}

	/**
	 * The WordPress design tokens published collection views read, pointed
	 * at the theme. The app gets them from ThemeProvider; a public page has
	 * no React root to host one, and the defaults are light.
	 */
	private static function design_token_declarations(): string {
		$map = array(
			'background-surface-neutral'                 => 'canvas-surface',
			'background-surface-neutral-strong'          => 'canvas-surface',
			'foreground-content-neutral'                 => 'text',
			'foreground-content-neutral-weak'            => 'text-muted',
			'foreground-interactive-neutral'             => 'text',
			'foreground-interactive-neutral-active'      => 'text-strong',
			'background-interactive-neutral-weak-active' => 'surface-hover',
			'stroke-surface-neutral'                     => 'canvas-border',
			'stroke-surface-neutral-weak'                => 'canvas-border',
		);
		$css = '';
		foreach ( $map as $wpds => $token ) {
			$css .= '--wpds-color-' . $wpds . ':var(--cortext-' . $token . ');';
		}
		return $css;
	}

	/**
	 * The stored appearance for a user, with defaults filled in. A palette
	 * that's gone, or that's for the other scheme, falls back to the
	 * default for its scheme.
	 *
	 * @param int $user_id User to read.
	 * @return array{lightPalette: string, darkPalette: string, interface: string, style: string, colorScheme: string, stored: bool}
	 */
	public static function user_appearance( int $user_id ): array {
		$stored    = get_user_meta( $user_id, Preferences::META_KEY, true );
		$stored    = is_array( $stored ) ? $stored : array();
		$own       = self::user_palettes( $user_id );
		$pick      = static function ( string $key, string $scheme, string $fallback ) use ( $stored, $own ): string {
			$id      = $stored[ $key ] ?? '';
			$palette = is_string( $id ) ? ( $own[ $id ] ?? self::palette( $id ) ) : null;
			return null !== $palette && $scheme === $palette['scheme'] ? $id : $fallback;
		};
		$scheme    = $stored['colorScheme'] ?? '';
		$interface = $stored['interface'] ?? '';
		$style     = $stored['style'] ?? '';

		return array(
			'lightPalette' => $pick( 'lightPalette', 'light', self::DEFAULT_LIGHT ),
			'darkPalette'  => $pick( 'darkPalette', 'dark', self::DEFAULT_DARK ),
			'interface'    => is_string( $interface ) && isset( self::interfaces()[ $interface ] ) ? $interface : self::DEFAULT_INTERFACE,
			// The document style to write in. Each person picks their own;
			// the site's is for readers.
			'style'        => is_string( $style ) && isset( self::styles()[ $style ] ) ? $style : self::DEFAULT_STYLE,
			'colorScheme'  => in_array( $scheme, self::COLOR_SCHEMES, true ) ? $scheme : 'auto',
			'stored'       => array() !== $stored,
		);
	}

	/**
	 * How much of the accent tints inline code in the styles that draw it
	 * in the accent, in percent.
	 */
	private const CODE_TINT = 12;

	/**
	 * Which of a document style's tokens are choices about blocks, drawn as
	 * rules by block_css(), rather than values.
	 */
	private const BLOCK_CHOICES = array( 'link-underline', 'quote-style', 'quote-font', 'code-style', 'list-marker', 'separator-style', 'accent-details', 'table-style', 'caption-style', 'dropcap-style', 'opening', 'paragraph-style', 'headline-style', 'dateline', 'button-block', 'chip-style' );

	/**
	 * A document style's values as tokens: its choices about blocks stay
	 * out, except the link's colors, which theme.json styles read, and the
	 * font of labels in collections.
	 *
	 * @param array<string, string> $tokens A document style's tokens.
	 * @return array<string, string>
	 */
	private static function style_tokens( array $tokens ): array {
		// Links in the accent with a matching underline, or in the text color
		// with the underline in the accent (`muted`), wavy in the accent
		// (`wavy`) or in the text color too (`text`).
		$links = array(
			'accent' => array( 'var(--cortext-accent-text)', 'currentcolor', 'solid' ),
			'muted'  => array( 'var(--cortext-text-strong)', 'var(--cortext-accent)', 'solid' ),
			'wavy'   => array( 'var(--cortext-text-strong)', 'var(--cortext-accent)', 'wavy' ),
			'text'   => array( 'var(--cortext-text-strong)', 'currentcolor', 'solid' ),
		);
		list( $link_color, $link_decoration, $link_style ) = $links[ $tokens['link-underline'] ];
		return array_diff_key( $tokens, array_flip( array_merge( self::BLOCK_CHOICES, array( 'label-font' ) ) ) ) + array(
			'link-color'            => $link_color,
			'link-decoration'       => $link_decoration,
			'link-decoration-style' => $link_style,
			// Row titles and chips in collections: short labels that are
			// the writer's own, in the body font or the display one.
			'label-font-family'     => 'display' === $tokens['label-font'] ? 'var(--cortext-font-display)' : 'var(--cortext-font-body)',
		);
	}

	/**
	 * How each document style draws blocks: quotes, code, lists,
	 * separators, tables, captions, the drop cap and buttons, as rules
	 * under a scope. Styles that make the same choice share a rule. Blocks
	 * that carry a style variation the author picked keep it: the rules
	 * skip them, and the variations are drawn in the document's colors.
	 *
	 * @param array<string, string> $scopes Selector of the document's root, by style id.
	 */
	private static function block_css( array $scopes ): string {
		$strong = 'var(--cortext-text-strong)';
		$muted  = 'var(--cortext-text-muted)';
		$accent = 'var(--cortext-accent)';
		$line   = 'var(--cortext-chrome-border)';
		$tint   = static fn ( int $percent ): string => "color-mix(in srgb,$strong $percent%,transparent)";
		// Only blocks: collection views in the canvas draw their own
		// tables, lists and links.
		$quote  = '.wp-block-quote:not([class*="is-style-"])';
		$hr     = '.wp-block-separator:not([class*="is-style-"])';
		$pre    = '.wp-block-code';
		$inline = ':not(pre)>code:not(.dataviews-wrapper *)';
		$cell   = '.wp-block-table :is(th,td)';
		// Cells without an alignment of their own follow the table's. Browsers
		// center header cells otherwise.
		$loose = $cell . ':not([class*="has-text-align-"])';
		// The document's own paragraphs, in the canvas and on the published
		// page, not those in groups, columns or collection views.
		$top_p = 'p:is(.is-root-container>*,.cortext-public-page__body>*)';
		// The first, but not while it's empty: its placeholder isn't text.
		$first = "$top_p:first-of-type:not(:focus,[data-empty=\"true\"])";
		// The drop cap's shape, and how a style that draws it in its
		// display font sizes and colors it.
		$drop_cap = 'float:left;font-size:3.3em;line-height:.85;margin:.06em .1em 0 0;font-weight:var(--cortext-heading-weight)';
		$display  = "font-family:var(--cortext-font-display);color:$accent;font-size:3.8em";
		$wave     = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='8'%3E%3Cpath d='M0 4q6-6 12 0t12 0' fill='none' stroke='black' stroke-width='1.5'/%3E%3C/svg%3E\") repeat-x center/auto 100%";

		// Choice => value => array( selector under the scope => declarations ).
		$rules = array(
			'quote-font'      => array(
				'display' => array( $quote => 'font-family:var(--cortext-font-display);font-style:italic;font-size:1.15em' ),
			),
			'quote-style'     => array(
				'bar'      => array( $quote => "padding-left:1em;border-left:3px solid $strong" ),
				'accent'   => array( $quote => "padding-left:1em;border-left:2px solid $accent" ),
				'marks'    => array(
					$quote           => 'position:relative;padding-left:1.4em',
					"$quote::before" => "content:\"\\201C\";position:absolute;left:0;top:-.15em;font-family:var(--cortext-font-display);font-size:2.6em;line-height:1;color:$accent;font-style:normal",
				),
				'indent'   => array(
					$quote           => "position:relative;padding-left:1.5em;color:$muted",
					"$quote::before" => "content:\">\";position:absolute;left:0;top:0;color:$accent",
				),
				'box'      => array( $quote => "padding:.8em 1em;border:2px solid $strong;border-radius:var(--cortext-image-radius)" ),
				'rule'     => array( $quote => "padding:.7em 0;border-block:1px solid $strong;text-align:center" ),
				// Ipsum's, WordPress 7.2's default theme: a soft box with a
				// large quote mark, and the citation in Manrope after a dash.
				'mark-box' => array(
					$quote                => 'padding:1.5em 1em;border-radius:5px;background:' . $tint( 4 ),
					"$quote::before"      => 'content:"\\275D"/"";display:block;font-size:1.95em;line-height:1;color:' . $tint( 20 ),
					"$quote cite"         => 'font-family:' . self::MANROPE . ';font-size:.78em;font-style:normal;font-weight:600',
					"$quote cite::before" => 'content:"\\2014  "/""',
				),
			),
			'code-style'      => array(
				'tint'    => array(
					":is($inline,$pre)" => 'background:' . $tint( 7 ),
					$inline             => 'padding:.1em .35em;border-radius:4px',
				),
				'outline' => array(
					$pre    => "border:1px solid $line",
					$inline => "padding:0 .3em;border:1px solid $line",
				),
				'plain'   => array( $pre => "padding-inline:0;border-block:1px solid $line" ),
			),
			'list-marker'     => array(
				'dash'    => array( 'ul.wp-block-list' => 'list-style:"\\2013  "' ),
				// In the display font, as Doodle's hand-drawn dots.
				'display' => array( 'ul.wp-block-list>li::marker' => 'font-family:var(--cortext-font-display)' ),
				// Ipsum's: a light bullet in Manrope, a little air between items.
				'bullet'  => array(
					'ul.wp-block-list'            => 'list-style:"\\2022  "',
					'ul.wp-block-list>li::marker' => 'font-family:' . self::MANROPE . ';color:' . $tint( 20 ),
					'.wp-block-list>li+li'        => 'margin-top:.5rem',
				),
			),
			'separator-style' => array(
				'line'     => array( $hr => "border-top:1px solid $line" ),
				'short'    => array( $hr => "width:4em;margin-inline:auto;border-top:2px solid $strong" ),
				'dashed'   => array( $hr => "border-top:1px dashed $muted" ),
				// A drawn wave, in the muted ink.
				'wavy'     => array( $hr => "height:.5em;border:0;background:$muted;-webkit-mask:$wave;mask:$wave" ),
				'asterism' => array(
					$hr           => "height:auto;text-align:center;color:$muted;line-height:1",
					"$hr::before" => 'content:"\\2042";font-size:1.4em',
				),
			),
			// Inline code, list markers and separators in the accent, for
			// styles that already write their links in it.
			'accent-details'  => array(
				'on' => array(
					$inline                               => 'background:color-mix(in srgb,' . $accent . ' ' . self::CODE_TINT . '%,transparent);color:var(--cortext-code-accent-text)',
					$hr                                   => "border-top-color:$accent",
					// Numbers are text, so markers take the accent that reads.
					':is(ul,ol).wp-block-list>li::marker' => 'color:var(--cortext-accent-text)',
				),
			),
			'table-style'     => array(
				'rules' => array(
					$cell                => "border:0;border-bottom:1px solid $line;padding-inline:0 1em",
					'.wp-block-table th' => "border-bottom:2px solid $strong",
				),
				'grid'  => array( $cell => "border:1px solid $line" ),
			),
			'caption-style'   => array(
				'italic'  => array( '.wp-element-caption' => 'font-style:italic;font-family:var(--cortext-font-display)' ),
				'display' => array( '.wp-element-caption' => 'font-family:var(--cortext-font-display)' ),
				'label'   => array( '.wp-element-caption' => 'text-transform:uppercase;letter-spacing:.1em;font-size:.72em;font-weight:600' ),
			),
			'dropcap-style'   => array(
				'display' => array( '.has-drop-cap:not(:focus)::first-letter' => $display ),
			),
			// The document opens with a drop cap without the author asking,
			// held in its paragraph so a one-line one doesn't push into the
			// next. With `lead-in`, its first line in capitals too, which
			// shrinks the line, so the letter makes up for it. Off while
			// the paragraph is edited, as WordPress does its own.
			'opening'         => array(
				'drop-cap' => array(
					$first                 => 'display:flow-root',
					"$first::first-letter" => "$drop_cap;$display",
				),
				'lead-in'  => array(
					$first                 => 'display:flow-root',
					"$first::first-letter" => "$drop_cap;$display;font-size:calc(3.8em / .82);letter-spacing:0",
					"$first::first-line"   => 'text-transform:uppercase;font-size:.82em;letter-spacing:.06em;font-weight:600',
				),
			),
			// Paragraphs that follow one another indent their first line
			// instead of leaving a gap, as print does.
			'paragraph-style' => array(
				'indent' => array( "$top_p+p" => 'margin-block-start:0;text-indent:1.2em' ),
			),
			// The title over a double rule, in capitals and smaller with
			// `rule-caps`, and headings balanced over their lines.
			'headline-style'  => array(
				'rule'      => array(
					'.wp-block-post-title' => "padding-bottom:.25em;border-bottom:4px double $strong",
					':is(.wp-block-post-title,.wp-block-heading)' => 'text-wrap:balance',
				),
				'rule-caps' => array(
					'.wp-block-post-title' => "padding-bottom:.3em;border-bottom:4px double $strong;text-transform:uppercase;letter-spacing:.02em;font-size:1.8em;line-height:1.1",
					':is(.wp-block-post-title,.wp-block-heading)' => 'text-wrap:balance',
				),
			),
			// The document's date under its title, small and spaced. The
			// title gives up its margin so the date sits close under it.
			'dateline'        => array(
				'date' => array(
					'.cortext-dateline' => "display:block;margin-block:.55em 1.6em;font-size:.72em;letter-spacing:.14em;text-transform:uppercase;font-weight:600;color:$muted",
					'.wp-block-post-title:has(+.cortext-dateline)' => 'margin-block-end:0',
				),
			),
			'button-block'    => array(
				'outline' => array( ':not(.is-style-fill)>.wp-block-button__link' => "background:transparent;color:$strong;border-color:$strong" ),
			),
		);

		// What every style shares, then the choices, then the variations.
		$base       = array(
			// Room under the document's title before its first block.
			'.wp-block-post-title'                    => 'margin-block-end:.75em',
			// The dateline is there for the styles that show it.
			'.cortext-dateline'                       => 'display:none',
			$quote                                    => "margin-inline:0;border:0;padding:0;color:$strong",
			":is($inline,$pre)"                       => 'font-family:' . self::MONONOKI . ';font-size:.88em',
			$pre                                      => 'padding:.8em 1em;overflow:auto;border-radius:min(var(--cortext-image-radius),6px)',
			"$pre code"                               => 'font-size:1em;padding:0;background:none;border:0',
			'.wp-block-list ::marker'                 => "color:$muted",
			$hr                                       => "border:0;height:0;margin-block:1.6em;color:$line;background:none;opacity:1",
			'.wp-block-table table'                   => 'border-collapse:collapse;width:100%;font-size:.92em',
			$cell                                     => 'padding:.45em .6em',
			$loose                                    => 'text-align:inherit',
			'.wp-block-table th'                      => "color:$strong;font-weight:600",
			'.wp-element-caption'                     => "margin-top:.5em;font-size:.85em;color:$muted",
			'.wp-block-image img'                     => 'border-radius:var(--cortext-image-radius)',
			'.has-drop-cap:not(:focus)::first-letter' => $drop_cap,
			'.wp-block-button__link'                  => 'display:inline-block;padding:.55em 1.2em;font-weight:600;text-decoration:none;border:2px solid var(--cortext-button-primary-surface);background:var(--cortext-button-primary-surface);color:var(--cortext-button-primary-text);border-radius:min(var(--cortext-image-radius),6px)',
			// Links are always underlined, so they never rely on color.
			// Chips and the titles of rows in collection views draw their own.
			'a:where(:not(.wp-element-button,.wp-block-button__link,.cortext-property__relation,.cortext-relation-ref,.cortext-public-row-link,.cortext-url-link)):not(.dataviews-wrapper *)' => 'text-decoration:underline;text-decoration-color:var(--cortext-link-decoration);text-decoration-style:var(--cortext-link-decoration-style);text-decoration-thickness:1px;text-underline-offset:.18em',
		);
		$variations = array(
			'.wp-block-quote.is-style-plain'              => 'border:0;padding:0;margin-inline:0;text-align:inherit;font-style:normal;color:var(--cortext-text)',
			'.wp-block-quote.is-style-large'              => "border:0;padding:0;font-family:var(--cortext-font-display);font-size:1.5em;line-height:1.3;color:$strong",
			'.wp-block-separator.is-style-wide'           => "border:0;border-top:1px solid $line;width:100%;height:0;margin-block:1.6em",
			'.wp-block-separator.is-style-dots'           => "border:0;height:auto;margin-block:1.6em;text-align:center;line-height:1;color:$muted",
			'.wp-block-table.is-style-stripes tbody tr:nth-child(odd)' => 'background:' . $tint( 5 ),
			'.wp-block-table.is-style-stripes :is(th,td)' => 'border:0',
			'.wp-block-image.is-style-rounded img'        => 'border-radius:9999px',
			'.wp-block-button.is-style-outline .wp-block-button__link' => "background:transparent;color:$strong;border-color:currentColor",
			'.wp-block-button.is-style-fill .wp-block-button__link' => 'background:var(--cortext-button-primary-surface);border-color:var(--cortext-button-primary-surface);color:var(--cortext-button-primary-text)',
		);

		$under = static fn ( array $roots, string $selector ): string => implode(
			',',
			array_map( static fn ( string $root ): string => $root . ' ' . $selector, $roots )
		);
		$all   = array_values( $scopes );
		$css   = '';
		foreach ( $base as $selector => $declarations ) {
			$css .= $under( $all, $selector ) . '{' . $declarations . '}';
		}
		foreach ( $rules as $choice => $values ) {
			foreach ( $values as $value => $selectors ) {
				$roots = array();
				foreach ( self::styles() as $id => $style ) {
					if ( isset( $scopes[ $id ] ) && $value === $style['tokens'][ $choice ] ) {
						$roots[] = $scopes[ $id ];
					}
				}
				foreach ( $roots ? $selectors : array() as $selector => $declarations ) {
					$css .= $under( $roots, $selector ) . '{' . $declarations . '}';
				}
			}
		}
		foreach ( $variations as $selector => $declarations ) {
			$css .= $under( $all, $selector ) . '{' . $declarations . '}';
		}
		return $css;
	}

	/**
	 * How each document style draws chips under its scopes: filled, the
	 * default, filled and drawn round in a faint line, outlined, or in
	 * brackets. Select chips draw the line in their text color
	 * (`--cortext-chip-fg`); linked documents, whose text is the row's, in
	 * their collection's color (`--cortext-ref-color`), so both kinds take
	 * the same shape.
	 *
	 * @param array<string, string> $scopes Style id => selector chips sit under.
	 */
	private static function chip_css( array $scopes ): string {
		$refs   = '.cortext-relation-ref,.cortext-relation-edit__toggle-ref,.cortext-relation-edit__selected-pill';
		$line   = 'var(--cortext-ref-color,currentcolor)';
		$shapes = array(
			'drawn'   => array(
				'.cortext-chip' => 'box-shadow:inset 0 0 0 1px color-mix(in srgb,currentcolor 45%,transparent)',
				$refs           => "box-shadow:inset 0 0 0 1px color-mix(in srgb,$line 45%,transparent)",
			),
			'outline' => array(
				'.cortext-chip' => 'background:transparent;box-shadow:inset 0 0 0 1px currentcolor',
				$refs           => "background:transparent;box-shadow:inset 0 0 0 1px $line",
			),
			'bracket' => array(
				'.cortext-chip'                 => 'background:transparent;padding-inline:0;border-radius:0',
				'.cortext-chip::before'         => 'content:"["',
				'.cortext-chip::after'          => 'content:"]"',
				$refs                           => 'background:transparent;padding-inline:0;border-radius:0',
				self::each( $refs, '::before' ) => 'content:"["',
				self::each( $refs, '::after' )  => 'content:"]"',
			),
		);
		$css    = '';
		foreach ( self::styles() as $id => $style ) {
			foreach ( isset( $scopes[ $id ] ) ? $shapes[ $style['tokens']['chip-style'] ] ?? array() : array() as $selector => $declarations ) {
				$css .= self::each( $selector, '', $scopes[ $id ] . ' ' ) . '{' . $declarations . '}';
			}
		}
		return $css;
	}

	/**
	 * A selector list with a prefix and a suffix on each of its selectors.
	 *
	 * @param string $selectors Comma-separated selectors.
	 * @param string $suffix    Appended to each, as a pseudo-element.
	 * @param string $prefix    Prepended to each, as a scope.
	 */
	private static function each( string $selectors, string $suffix, string $prefix = '' ): string {
		return implode( ',', array_map( static fn ( string $selector ): string => $prefix . $selector . $suffix, explode( ',', $selectors ) ) );
	}

	/**
	 * What an interface style's choices draw, as tokens. The interface names
	 * a choice ("the current item takes a bar"); the shell and the
	 * WordPress components it restyles read the values it stands for, so
	 * no choice needs an attribute of its own.
	 *
	 * @param array<string, string> $tokens An interface style's tokens.
	 * @return array<string, string>
	 */
	private static function interface_tokens( array $tokens ): array {
		$line   = 'var(--cortext-shell-border-width)';
		$strong = 'var(--cortext-text-strong)';
		$accent = 'var(--cortext-accent)';

		$selected = array(
			'fill'           => array( 'var(--cortext-state-selected)', $strong, 'inset 0 1px 0 var(--cortext-state-selected-highlight)', 'none' ),
			'underline'      => array( 'transparent', $strong, 'none', 'underline 2px ' . $accent ),
			'outline'        => array( 'transparent', $strong, "inset 0 0 0 $line $strong", 'none' ),
			// Drawn round in the accent, with nothing behind it.
			'outline-accent' => array( 'transparent', $strong, "inset 0 0 0 $line $accent", 'none' ),
		);
		// Secondary buttons: their surface, text, outline and hover. A tint
		// alone barely shows against the surface, so it carries a fine line;
		// its hover deepens the tint, and bare ones take a light one.
		$mix       = static fn ( int $percent ): string => "color-mix(in srgb, var(--cortext-text-strong) $percent%, transparent)";
		$secondary = array(
			'tint'           => array( $mix( 6 ), $strong, 'inset 0 0 0 1px var(--cortext-chrome-border)', $mix( 10 ) ),
			'outline'        => array( 'transparent', $strong, "inset 0 0 0 $line $strong", $mix( 8 ) ),
			'outline-accent' => array( 'transparent', 'var(--cortext-accent-text)', "inset 0 0 0 $line $accent", $mix( 8 ) ),
			'outline-soft'   => array( 'transparent', $strong, 'inset 0 0 0 1px ' . $mix( 16 ), $mix( 8 ) ),
		);
		// A destructive one keeps its role's shape: drawn outlines turn red,
		// a tint or a soft outline keeps its own line, and its text is red.
		$danger_rings = array(
			'outline'        => "inset 0 0 0 $line var(--cortext-danger)",
			'outline-accent' => "inset 0 0 0 $line var(--cortext-danger)",
		);
		// A toggle that's on: filled in the strong ink, or tinted with a ring
		// and icon in the accent, since a tint alone doesn't reach the 3:1 a
		// state needs against the surface.
		$toggles  = array(
			'fill' => array( $strong, 'color-mix(in srgb, var(--cortext-text-strong) 85%, var(--cortext-on-strong))', 'var(--cortext-on-strong)', 'none', 'currentcolor' ),
			'tint' => array( 'color-mix(in srgb, var(--cortext-accent) 12%, transparent)', 'color-mix(in srgb, var(--cortext-accent) 20%, transparent)', $strong, 'inset 0 0 0 1.5px ' . $accent, $accent ),
		);
		$labels   = array(
			'sentence' => array( 'var(--cortext-shell-font-size)', 'none' ),
			'caps'     => array( '11px', 'uppercase' ),
		);
		$fields   = array(
			'outline'   => array( 'transparent', 'var(--cortext-gray-600)', $line, 'var(--cortext-shell-radius)' ),
			'fill'      => array( 'color-mix(in srgb, var(--cortext-text-strong) 6%, transparent)', 'transparent', $line, 'var(--cortext-shell-radius)' ),
			'underline' => array( 'transparent', 'var(--cortext-gray-600)', "0 0 $line", '0' ),
		);
		$menu     = array(
			// The palette's selection tint, as the sidebar's current item.
			'tint'        => array( 'var(--cortext-state-selected)', $strong ),
			'accent'      => array( $accent, 'var(--cortext-accent-contrast)' ),
			'accent-text' => array( 'var(--cortext-state-hover)', 'var(--cortext-accent-text)' ),
		);
		$dividers = array(
			'none'   => 'none',
			'line'   => "$line solid var(--cortext-chrome-border)",
			'double' => "calc($line * 4) double $strong",
		);
		// An option group, as the mode switch: in WordPress's own box; with
		// no frame and the option picked underlined in the strong ink, where
		// fields are underlined; or with the option picked filled in the
		// strong ink, as the interface fills a toggle that's on.
		$groups = array(
			'box'       => array(
				'var(--wp-components-color-background, var(--wpds-color-background-surface-neutral-strong, #fff))',
				'var(--wp-components-color-gray-100, var(--wpds-color-background-surface-neutral, #fcfcfc))',
				'1px solid var(--wp-components-color-gray-700, var(--wpds-color-foreground-content-neutral-weak, #707070))',
				'none',
				'var(--wp-components-color-foreground, var(--wpds-color-foreground-content-neutral, #1e1e1e))',
			),
			'underline' => array( 'transparent', 'transparent', '0 solid transparent', "inset 0 -2px 0 $strong", $strong ),
			'fill'      => array( 'transparent', $strong, "1px solid $strong", 'none', 'var(--cortext-on-strong)' ),
		);

		list( $row_surface, $row_text, $row_shadow, $row_decoration )                    = $selected[ $tokens['selected-style'] ];
		list( $button_surface, $button_text, $button_ring, $button_hover )               = $secondary[ $tokens['button-secondary'] ];
		list( $toggle_surface, $toggle_hover, $toggle_text, $toggle_ring, $toggle_icon ) = $toggles[ $tokens['button-toggle'] ];
		list( $label_size, $label_transform )                              = $labels[ $tokens['control-label'] ];
		list( $field_surface, $field_border, $field_sides, $field_radius ) = $fields[ $tokens['field-style'] ];
		list( $menu_surface, $menu_text )                                  = $menu[ $tokens['menu-highlight'] ];
		$group_style = 'underline' === $tokens['field-style'] ? 'underline' : ( 'fill' === $tokens['button-toggle'] ? 'fill' : 'box' );
		list( $group_surface, $pick_surface, $pick_border, $pick_ring, $pick_text ) = $groups[ $group_style ];

		// These go into one `box-shadow` list, where a `none` would void the
		// whole declaration, so no shadow is a transparent one.
		$no_shadow               = '0 0 #0000';
		$tokens['button-shadow'] = 'none' === $tokens['button-shadow'] ? $no_shadow : $tokens['button-shadow'];

		$choices = array(
			'topbar-style',
			'topbar-divider',
			'selected-style',
			'selected-icon',
			'section-title-color',
			'control-label',
			'panel-title',
			'button-secondary',
			'button-toggle',
			'field-style',
			'menu-highlight',
		);

		return array_diff_key( $tokens, array_flip( $choices ) ) + array(
			// The top bar: the document's surface, or the sidebar's ink.
			'topbar-surface'          => 'ink' === $tokens['topbar-style'] ? 'var(--cortext-sidebar-surface)' : 'var(--cortext-shell-surface)',
			'topbar-border'           => $dividers[ $tokens['topbar-divider'] ],
			// The current item in the sidebar.
			'row-selected-surface'    => $row_surface,
			'row-selected-text'       => $row_text,
			'row-selected-shadow'     => $row_shadow,
			'row-selected-decoration' => $row_decoration,
			'row-selected-icon'       => 'accent' === $tokens['selected-icon'] ? $accent : 'currentcolor',
			// Section titles in the sidebar.
			'section-title-ink'       => 'strong' === $tokens['section-title-color'] ? $strong : 'var(--cortext-text-muted)',
			// WordPress's secondary buttons, fields and menus.
			'secondary-surface'       => $button_surface,
			'secondary-text'          => $button_text,
			'secondary-ring'          => 'none' === $button_ring ? $no_shadow : $button_ring,
			'secondary-hover-surface' => $button_hover,
			// Destructive ones keep the shape and take the red.
			'secondary-danger-ring'   => $danger_rings[ $tokens['button-secondary'] ] ?? ( 'none' === $button_ring ? $no_shadow : $button_ring ),
			'toggle-surface'          => $toggle_surface,
			'toggle-hover-surface'    => $toggle_hover,
			'toggle-text'             => $toggle_text,
			'toggle-ring'             => $toggle_ring,
			'toggle-icon'             => $toggle_icon,
			// Panel titles in the inspector, always in the strong ink: as the
			// sidebar's section titles, or plain, WordPress's own.
			'panel-title-size'        => 'plain' === $tokens['panel-title'] ? 'var(--cortext-shell-font-size)' : 'var(--cortext-section-title-size)',
			'panel-title-weight'      => 'plain' === $tokens['panel-title'] ? '600' : 'var(--cortext-section-title-weight)',
			'panel-title-transform'   => 'plain' === $tokens['panel-title'] ? 'none' : 'var(--cortext-section-title-transform)',
			'panel-title-tracking'    => 'plain' === $tokens['panel-title'] ? '0' : 'var(--cortext-section-title-tracking)',
			// Labels of WordPress controls: below the panel titles.
			'control-label-size'      => $label_size,
			'control-label-transform' => $label_transform,
			'field-surface'           => $field_surface,
			'field-border-color'      => $field_border,
			'field-border-sides'      => $field_sides,
			'field-radius'            => $field_radius,
			'menu-highlight-surface'  => $menu_surface,
			'menu-highlight-text'     => $menu_text,
			'group-surface'           => $group_surface,
			'group-pick-surface'      => $pick_surface,
			'group-pick-border'       => $pick_border,
			'group-pick-ring'         => $pick_ring,
			'group-pick-text'         => $pick_text,
		);
	}

	/**
	 * Custom property declarations for a token map.
	 *
	 * @param array<string, string> $tokens Token values keyed by name.
	 */
	private static function declarations( array $tokens ): string {
		$css = '';
		foreach ( $tokens as $name => $value ) {
			$css .= '--cortext-' . $name . ':' . $value . ';';
		}
		return $css;
	}
}
