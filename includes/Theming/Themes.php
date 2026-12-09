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
 * and headings. The site picks one, since it changes the documents
 * everyone sees.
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

defined( 'ABSPATH' ) || exit;

final class Themes {

	public const DEFAULT_LIGHT = 'cortext-light';

	public const DEFAULT_DARK = 'cortext-dark';

	public const DEFAULT_STYLE = 'cortext';

	public const DEFAULT_INTERFACE = 'cortext';

	public const COLOR_SCHEMES = array( 'auto', 'light', 'dark' );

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

	private const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen-Sans, Ubuntu, Cantarell, "Helvetica Neue", sans-serif';

	private const INTER_TIGHT = '"Inter Tight", ' . self::SYSTEM_FONT;

	private const NEWSREADER = 'Newsreader, Charter, Georgia, serif';

	private const UI_ROUNDED = 'ui-rounded, ' . self::INTER_TIGHT;

	private const UI_SANS = 'ui-sans-serif, ' . self::SYSTEM_FONT;

	private const VIRGIL = 'Virgil, "Comic Sans MS", "Segoe Print", ' . self::SYSTEM_FONT;

	private const MONONOKI = 'mononoki, ui-monospace, "SF Mono", Menlo, Consolas, monospace';

	/**
	 * Every built-in palette, keyed by id, with its tokens.
	 *
	 * @return array<string, array{label: string, family: string, scheme: string, pair: string, tokens: array<string, string>, sidebar?: array<string, string>}>
	 */
	public static function palettes(): array {
		$palettes = array();
		foreach ( self::families() as $family ) {
			$schemes = array_column( $family['palettes'], 'scheme' );
			foreach ( $family['palettes'] as $palette ) {
				// A family with one palette for each scheme pairs them.
				$other = 'light' === $palette['scheme'] ? 'dark' : 'light';
				$pair  = 2 === count( $schemes ) && in_array( $other, $schemes, true )
					? $family['palettes'][ array_search( $other, $schemes, true ) ]['slug']
					: '';

				$palettes[ $palette['slug'] ] = self::derive( $palette, $family['name'], $pair ) + array_filter(
					array(
						'group'    => $family['group'],
						'official' => $palette['official'] ?? '',
					)
				);
			}
		}
		return $palettes;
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
		 * `primary`, `on-primary` and `danger`, and optional `sidebarColors`.
		 * Whether a palette is light or dark follows from its surface.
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
			_doing_it_wrong( __METHOD__, esc_html__( 'A palette family needs a name and a list of palettes.', 'cortext' ), '0.7.0' );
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
					'0.7.0'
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
			'scheme' => Color::is_light( $colors['surface'] ) ? 'light' : 'dark',
			'colors' => $colors,
		);
		// A classic theme's own name for this side, like "Latte".
		if ( is_string( $palette['official'] ?? null ) ) {
			$clean['official'] = sanitize_text_field( $palette['official'] );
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
		return array(
			self::DEFAULT_STYLE => array(
				'label'       => __( 'Cortext', 'cortext' ),
				'description' => __( 'Inter Tight throughout, firm titles', 'cortext' ),
				'tokens'      => array(
					'font-body'      => self::INTER_TIGHT,
					'font-display'   => self::INTER_TIGHT,
					'heading-weight' => '650',
				),
			),
			'editorial'         => array(
				'label'       => __( 'Editorial', 'cortext' ),
				'description' => __( 'Newsreader titles, Inter Tight text', 'cortext' ),
				'tokens'      => array(
					'font-body'      => self::INTER_TIGHT,
					'font-display'   => self::NEWSREADER,
					'heading-weight' => '500',
				),
			),
			'margin'            => array(
				'label'       => __( 'Margin', 'cortext' ),
				'description' => __( 'Plain sans, semibold titles', 'cortext' ),
				'tokens'      => array(
					'font-body'      => self::UI_SANS,
					'font-display'   => self::UI_SANS,
					'heading-weight' => '600',
				),
			),
			'doodle'            => array(
				'label'       => __( 'Doodle', 'cortext' ),
				'description' => __( 'Virgil headings, Inter Tight text', 'cortext' ),
				'tokens'      => array(
					'font-body'      => self::INTER_TIGHT,
					'font-display'   => self::VIRGIL,
					'heading-weight' => '400',
				),
			),
			'console'           => array(
				'label'       => __( 'Console', 'cortext' ),
				'description' => __( 'mononoki throughout', 'cortext' ),
				'tokens'      => array(
					'font-body'      => self::MONONOKI,
					'font-display'   => self::MONONOKI,
					'heading-weight' => '700',
				),
			),
			'gazette'           => array(
				'label'       => __( 'Gazette', 'cortext' ),
				'description' => __( 'Newsreader throughout, heavy headlines', 'cortext' ),
				'tokens'      => array(
					'font-body'      => self::NEWSREADER,
					'font-display'   => self::NEWSREADER,
					'heading-weight' => '800',
				),
			),
		);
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
			'cortext'   => $look( __( 'Cortext', 'cortext' ), __( 'The default: quiet, with cyan for the main action', 'cortext' ), 'cortext', 'cortext' ),
			'wordpress' => $look( __( 'WordPress', 'cortext' ), __( 'Feels like the rest of wp-admin', 'cortext' ), 'wordpress', 'cortext' ),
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
		return array(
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
					'section-title-font'      => 'shell',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'tint',
					'button-weight'           => '500',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'outline',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-chrome-border), 0 4px 12px rgba(0, 0, 0, 0.06), 0 12px 32px rgba(0, 0, 0, 0.08)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-chrome-border), 0 16px 48px rgba(0, 0, 0, 0.16)',
					'scrim'                   => 'rgba(0, 0, 0, 0.3)',
				),
			),
			'wordpress'             => array(
				'label'       => __( 'WordPress', 'cortext' ),
				'description' => __( 'Dark bar across the top, solid accent on the current item', 'cortext' ),
				'corners'     => 'none',
				'tokens'      => array(
					'shell-font-family'       => self::SYSTEM_FONT,
					'shell-font-size'         => '13px',
					'title-font-family'       => self::SYSTEM_FONT,
					'title-weight'            => '500',
					'shell-radius'            => '2px',
					'surface-radius'          => '4px',
					'row-radius'              => '0',
					'button-radius'           => '2px',
					'topbar-height'           => '46px',
					'row-height'              => '36px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'ink',
					'topbar-divider'          => 'none',
					'selected-style'          => 'accent',
					'selected-weight'         => '400',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'uppercase',
					'section-title-size'      => '11px',
					'section-title-weight'    => '500',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'muted',
					'section-title-font'      => 'shell',
					'control-label'           => 'caps',
					'panel-title'             => 'plain',
					'button-secondary'        => 'outline-accent',
					'button-weight'           => '500',
					'button-toggle'           => 'fill',
					'button-shadow'           => 'none',
					'field-style'             => 'outline',
					'menu-highlight'          => 'accent-text',
					'popover-shadow'          => '0 0 0 1px var(--cortext-chrome-border), 0 3px 8px rgba(0, 0, 0, 0.1)',
					'modal-shadow'            => '0 5px 15px rgba(0, 0, 0, 0.08), 0 15px 27px rgba(0, 0, 0, 0.07), 0 30px 36px rgba(0, 0, 0, 0.04), 0 50px 43px rgba(0, 0, 0, 0.02)',
					'scrim'                   => 'rgba(0, 0, 0, 0.35)',
				),
			),
			'margin'                => array(
				'label'       => __( 'Margin', 'cortext' ),
				'description' => __( 'Soft and borderless: filled fields, quiet headings', 'cortext' ),
				'corners'     => 'moderate',
				'tokens'      => array(
					'shell-font-family'       => self::UI_SANS,
					'shell-font-size'         => '14px',
					'title-font-family'       => self::UI_SANS,
					'title-weight'            => '600',
					'shell-radius'            => '6px',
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
					'section-title-font'      => 'shell',
					'control-label'           => 'sentence',
					'panel-title'             => 'plain',
					'button-secondary'        => 'ghost',
					'button-weight'           => '500',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'fill',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-chrome-border), 0 3px 6px rgba(15, 15, 15, 0.1), 0 9px 24px rgba(15, 15, 15, 0.2)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-chrome-border), 0 5px 10px rgba(15, 15, 15, 0.1), 0 15px 40px rgba(15, 15, 15, 0.2)',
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
					'surface-radius'          => '12px',
					'row-radius'              => '8px',
					'button-radius'           => '8px',
					'topbar-height'           => '56px',
					'row-height'              => '36px',
					'shell-border-width'      => '2px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'line',
					'selected-style'          => 'outline',
					'selected-weight'         => '400',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'none',
					'section-title-size'      => '17px',
					'section-title-weight'    => '400',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'strong',
					'section-title-font'      => 'shell',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'outline',
					'button-weight'           => '600',
					'button-toggle'           => 'fill',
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
				'description' => __( 'Monospace, square corners, solid accent on the current item', 'cortext' ),
				'corners'     => 'none',
				'tokens'      => array(
					'shell-font-family'       => self::MONONOKI,
					'shell-font-size'         => '13px',
					'title-font-family'       => self::MONONOKI,
					'title-weight'            => '700',
					'shell-radius'            => '0',
					'surface-radius'          => '0',
					'row-radius'              => '0',
					'button-radius'           => '0',
					'topbar-height'           => '40px',
					'row-height'              => '26px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'line',
					'selected-style'          => 'accent',
					'selected-weight'         => '700',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'none',
					'section-title-size'      => '13px',
					'section-title-weight'    => '700',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'muted',
					'section-title-font'      => 'shell',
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
					'section-title-font'      => 'shell',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'outline',
					'button-weight'           => '600',
					'button-toggle'           => 'fill',
					'button-shadow'           => 'none',
					'field-style'             => 'underline',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-text-strong), 4px 4px 0 var(--cortext-chrome-border)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-text-strong), 0 0 0 5px var(--cortext-shell-surface), 0 0 0 6px var(--cortext-text-strong)',
					'scrim'                   => 'rgba(20, 18, 15, 0.45)',
				),
			),
			'compact'               => array(
				'label'       => __( 'Compact', 'cortext' ),
				'description' => __( 'Dense rows, an accent bar on the current item', 'cortext' ),
				'corners'     => 'subtle',
				'tokens'      => array(
					'shell-font-family'       => self::SYSTEM_FONT,
					'shell-font-size'         => '12px',
					'title-font-family'       => self::SYSTEM_FONT,
					'title-weight'            => '600',
					'shell-radius'            => '3px',
					'surface-radius'          => '4px',
					'row-radius'              => '0',
					'button-radius'           => '3px',
					'topbar-height'           => '36px',
					'row-height'              => '24px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'line',
					'selected-style'          => 'bar',
					'selected-weight'         => '600',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'uppercase',
					'section-title-size'      => '10px',
					'section-title-weight'    => '700',
					'section-title-tracking'  => '0.08em',
					'section-title-color'     => 'muted',
					'section-title-font'      => 'shell',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'tint',
					'button-weight'           => '500',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'outline',
					'menu-highlight'          => 'accent',
					'popover-shadow'          => '0 0 0 1px var(--cortext-chrome-border), 0 2px 6px rgba(0, 0, 0, 0.08)',
					'modal-shadow'            => '0 0 0 1px var(--cortext-chrome-border), 0 8px 20px rgba(0, 0, 0, 0.12)',
					'scrim'                   => 'rgba(0, 0, 0, 0.2)',
				),
			),
			'rounded'               => array(
				'label'       => __( 'Rounded', 'cortext' ),
				'description' => __( 'Rounded type, pill buttons and current item, roomy', 'cortext' ),
				'corners'     => 'pronounced',
				'tokens'      => array(
					'shell-font-family'       => self::UI_ROUNDED,
					'shell-font-size'         => '14px',
					'title-font-family'       => self::UI_ROUNDED,
					'title-weight'            => '650',
					'shell-radius'            => '10px',
					'surface-radius'          => '18px',
					'row-radius'              => '999px',
					'button-radius'           => '999px',
					'topbar-height'           => '60px',
					'row-height'              => '36px',
					'shell-border-width'      => '1px',
					'topbar-style'            => 'surface',
					'topbar-divider'          => 'none',
					'selected-style'          => 'pill',
					'selected-weight'         => '600',
					'selected-icon'           => 'inherit',
					'section-title-transform' => 'none',
					'section-title-size'      => '13px',
					'section-title-weight'    => '650',
					'section-title-tracking'  => '0',
					'section-title-color'     => 'strong',
					'section-title-font'      => 'shell',
					'control-label'           => 'sentence',
					'panel-title'             => 'section',
					'button-secondary'        => 'tint',
					'button-weight'           => '600',
					'button-toggle'           => 'tint',
					'button-shadow'           => 'none',
					'field-style'             => 'fill',
					'menu-highlight'          => 'tint',
					'popover-shadow'          => '0 0 0 1px var(--cortext-chrome-border), 0 12px 32px rgba(0, 0, 0, 0.12)',
					'modal-shadow'            => '0 24px 64px rgba(0, 0, 0, 0.18)',
					'scrim'                   => 'rgba(0, 0, 0, 0.3)',
				),
			),

		);
	}

	/**
	 * Option chip colors, shared by every theme. Names mirror
	 * OptionPalette::names() and the JS `OPTION_COLOR_NAMES`; `default` has
	 * no color and renders as the neutral chip.
	 *
	 * @param bool $dark Dark scheme.
	 * @return array<string, string>
	 */
	private static function option_tokens( bool $dark ): array {
		if ( $dark ) {
			return array(
				'option-gray-bg'   => '#3a3a3a',
				'option-gray-fg'   => '#b4b4b4',
				'option-brown-bg'  => '#4a3a30',
				'option-brown-fg'  => '#d0a58a',
				'option-orange-bg' => '#54402c',
				'option-orange-fg' => '#e5a366',
				'option-yellow-bg' => '#544a2a',
				'option-yellow-fg' => '#e0c068',
				'option-green-bg'  => '#2b4a40',
				'option-green-fg'  => '#7cc4a8',
				'option-blue-bg'   => '#2a4256',
				'option-blue-fg'   => '#82b6e0',
				'option-purple-bg' => '#3f3456',
				'option-purple-fg' => '#b59ae0',
				'option-pink-bg'   => '#4f3443',
				'option-pink-fg'   => '#e092b8',
				'option-red-bg'    => '#553433',
				'option-red-fg'    => '#ec8f8a',
			);
		}
		return array(
			'option-gray-bg'   => '#ebeced',
			'option-gray-fg'   => '#5a5a5a',
			'option-brown-bg'  => '#f4eee5',
			'option-brown-fg'  => '#774f3a',
			'option-orange-bg' => '#fbecdd',
			'option-orange-fg' => '#a8642a',
			'option-yellow-bg' => '#fbf3db',
			'option-yellow-fg' => '#8a6018',
			'option-green-bg'  => '#ddedea',
			'option-green-fg'  => '#2a6b5b',
			'option-blue-bg'   => '#ddebf1',
			'option-blue-fg'   => '#2a5a82',
			'option-purple-bg' => '#eae4f2',
			'option-purple-fg' => '#5e4691',
			'option-pink-bg'   => '#f4dfeb',
			'option-pink-fg'   => '#94476c',
			'option-red-bg'    => '#fbe4e4',
			'option-red-fg'    => '#98403d',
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
		$derived = array(
			'label'  => $palette['name'],
			'family' => $family,
			'scheme' => $palette['scheme'],
			'pair'   => $pair,
			'tokens' => self::tokens( $palette['colors'], 'dark' === $palette['scheme'] ),
		);

		if ( isset( $palette['sidebarColors'] ) ) {
			$ink = $palette['sidebarColors'];

			$derived['sidebar'] = array(
				'sidebar-surface'      => $ink['surface'],
				'text-strong'          => $ink['strong'],
				'on-strong'            => $ink['surface'],
				'text'                 => $ink['text'],
				'text-muted'           => $ink['muted'],
				'button-text'          => $ink['muted'],
				'chrome-border'        => $ink['line'],
				'state-hover'          => $ink['hover'],
				'state-hover-strong'   => Color::scale_alpha( $ink['hover'], 1.4 ),
				'state-selected'       => $ink['selected'],
				'state-selected-hover' => Color::scale_alpha( $ink['selected'], 1.5 ),
				'scrollbar-thumb'      => 'rgba(255, 255, 255, 0.16)',
				'control-surface'      => Color::mix( $ink['strong'], $ink['surface'], 8 ),
				'keycap-surface'       => Color::mix( $ink['strong'], $ink['surface'], 12 ),
			);
			// A red of its own where the palette's doesn't read on this
			// surface.
			if ( isset( $ink['danger'] ) ) {
				$derived['sidebar'] += self::danger_tokens( $ink['danger'], $ink['strong'] );
			}
		}

		return $derived;
	}

	/**
	 * Tokens for a derived palette.
	 *
	 * @param array<string, string> $colors Named colors, as in derive().
	 * @param bool                  $dark   Dark scheme.
	 * @return array<string, string>
	 */
	private static function tokens( array $colors, bool $dark ): array {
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

		return array(
			'accent'                       => $colors['accent'],
			'accent-contrast'              => $colors['on-accent'],
			// WordPress components take the palette's accent too.
			'components-accent'            => $colors['accent'],
			'button-primary-surface'       => $primary,
			'button-primary-hover-surface' => Color::mix( $on, $primary, 12 ),
			'button-primary-text'          => $on,
			'shell-surface'                => $surface,
			'sidebar-surface'              => $colors['sidebar'],
			'canvas-surface'               => $surface,
			'canvas-border'                => $line,
			'canvas-frame-surface'         => $surface,
			'chrome-border'                => $line,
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
			'gray-600'                     => $mix( 48 ),
			'gray-700'                     => $mix( 61 ),
			'gray-800'                     => $mix( 92 ),
			'surface-hover'                => $mix( 3 ),
			'surface-open'                 => $mix( 5 ),
			'scrollbar-thumb'              => $dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
			'scrollbar-thumb-hover'        => $dark ? 'rgba(255, 255, 255, 0.32)' : 'rgba(0, 0, 0, 0.28)',
			'row-detail-text'              => $text,
			'row-detail-muted'             => $muted,
			'row-detail-border'            => $line,
			'row-detail-hover-surface'     => $mix( 3 ),
			'row-detail-pressed-surface'   => $mix( 7 ),
		) + self::danger_tokens( $danger, $strong ) + self::option_tokens( $dark );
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
	 * `#rrggbb` hex, or null.
	 *
	 * @param mixed $palette Raw palette.
	 * @return array{id: string, name: string, surface: string, sidebar: string, text: string, accent: string}|null
	 */
	public static function sanitize_palette( $palette ): ?array {
		if ( ! is_array( $palette ) || ! is_string( $palette['id'] ?? null ) || ! preg_match( '/' . self::CUSTOM_ID_PATTERN . '/', $palette['id'] ) ) {
			return null;
		}
		$clean = array(
			'id'   => $palette['id'],
			'name' => sanitize_text_field( (string) ( $palette['name'] ?? '' ) ),
		);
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
	 * on the accent is whichever of near-white and near-black reads better.
	 *
	 * @param array{id: string, name: string, surface: string, sidebar: string, text: string, accent: string} $palette Sanitized palette.
	 * @return array{label: string, scheme: string, pair: string, tokens: array<string, string>, colors: array<string, string>}
	 */
	public static function custom_palette( array $palette ): array {
		$surface = $palette['surface'];
		$ink     = $palette['text'];
		$scheme  = Color::is_light( $surface ) ? 'light' : 'dark';
		$derived = self::derive(
			array(
				'name'   => '' === $palette['name'] ? __( 'Your palette', 'cortext' ) : $palette['name'],
				'scheme' => $scheme,
				'colors' => array(
					'surface'   => $surface,
					'sidebar'   => $palette['sidebar'],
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
	 * The CSS every document starts from: the fonts, the default palette,
	 * every document style and every interface style. Other palettes come
	 * on their own (palettes_css()), only where they're shown, so the CSS
	 * stays the same size however many palettes there are.
	 */
	public static function css(): string {
		$css = self::font_faces() . self::palette_css( self::DEFAULT_LIGHT, self::palettes()[ self::DEFAULT_LIGHT ] );
		foreach ( self::styles() as $id => $style ) {
			$selector = ':root[data-cortext-style="' . $id . '"]';
			$css     .= ( self::DEFAULT_STYLE === $id ? ':root,' . $selector : $selector ) . '{' . self::declarations( $style['tokens'] ) . '}';
		}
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
	 * CSS for some palettes, keyed by id: built-in ones and the user's own.
	 * Ids that don't exist, and the default palette css() already has, are
	 * left out.
	 *
	 * @param array<string> $ids     Palette ids.
	 * @param int           $user_id User whose own palettes may be asked for.
	 * @return array<string, string>
	 */
	public static function palettes_css( array $ids, int $user_id ): array {
		$known = self::palettes() + self::user_palettes( $user_id );
		$css   = array();
		foreach ( array_unique( $ids ) as $id ) {
			if ( self::DEFAULT_LIGHT !== $id && isset( $known[ $id ] ) ) {
				$css[ $id ] = self::palette_css( $id, $known[ $id ] );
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
			$css .= $selector . ' :is(.cortext-sidebar,.cortext-topbar){color-scheme:dark;'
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
		$palettes = self::palettes();
		return ':root{color-scheme:light;' . self::declarations( $palettes[ $light ]['tokens'] ) . self::declarations( self::styles()[ $style ]['tokens'] ) . '}'
			. '@media (prefers-color-scheme: dark){:root{color-scheme:dark;' . self::declarations( $palettes[ $dark ]['tokens'] ) . self::design_token_declarations() . '}}';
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
			$tokens = $palette['tokens'];
			$entry  = array(
				'id'       => $id,
				'label'    => $palette['label'],
				'family'   => $palette['family'],
				'scheme'   => $palette['scheme'],
				'pair'     => $palette['pair'],
				'group'    => $palette['group'] ?? '',
				'official' => $palette['official'] ?? '',
				// Written out in full: they seed new palettes, which store
				// `#rrggbb`.
				'swatches' => array_map( array( Color::class, 'long_hex' ), array( $tokens['canvas-surface'], $palette['sidebar']['sidebar-surface'] ?? $tokens['sidebar-surface'], $tokens['text-strong'], $tokens['accent'], $palette['sidebar']['text-strong'] ?? $tokens['text-strong'] ) ),
			);
			if ( isset( $palette['colors'] ) ) {
				$entry['colors'] = $palette['colors'];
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
		$css   = '';
		$fonts = array(
			'Inter Tight' => array( 'inter-tight', '100 900' ),
			'Newsreader'  => array( 'newsreader', '200 800' ),
		);
		foreach ( $fonts as $family => list( $file, $weights ) ) {
			foreach ( array( 'normal', 'italic' ) as $style ) {
				$css .= '@font-face{font-family:"' . $family . '";font-style:' . $style . ';font-weight:' . $weights . ';font-display:swap;src:url(' . CORTEXT_URL . 'assets/fonts/' . $file . '-latin-wght-' . $style . '.woff2) format("woff2")}';
			}
		}
		// Fonts with fixed weights, one file each.
		$faces = array(
			array( 'Virgil', 'normal', 400, 'virgil-latin-400-normal' ),
			array( 'mononoki', 'normal', 400, 'mononoki-latin-400-normal' ),
			array( 'mononoki', 'normal', 700, 'mononoki-latin-700-normal' ),
			array( 'mononoki', 'italic', 400, 'mononoki-latin-400-italic' ),
		);
		foreach ( $faces as list( $family, $style, $weight, $file ) ) {
			$css .= '@font-face{font-family:"' . $family . '";font-style:' . $style . ';font-weight:' . $weight . ';font-display:swap;src:url(' . CORTEXT_URL . 'assets/fonts/' . $file . '.woff2) format("woff2")}';
		}
		return $css;
	}

	/**
	 * The WordPress design tokens published collection views read, pointed
	 * at the theme. The app gets them from ThemeProvider; a public page has
	 * no React root to host one, and the defaults are light.
	 */
	private static function design_token_declarations(): string {
		$map = array(
			'background-surface-neutral'        => 'canvas-surface',
			'background-surface-neutral-strong' => 'canvas-surface',
			'foreground-content-neutral'        => 'text',
			'foreground-content-neutral-weak'   => 'text-muted',
			'foreground-interactive-neutral'    => 'text',
			'stroke-surface-neutral'            => 'canvas-border',
			'stroke-surface-neutral-weak'       => 'canvas-border',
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
		$known     = self::palettes() + self::user_palettes( $user_id );
		$pick      = static function ( string $key, string $scheme, string $fallback ) use ( $stored, $known ): string {
			$id = $stored[ $key ] ?? '';
			return is_string( $id ) && isset( $known[ $id ] ) && $scheme === $known[ $id ]['scheme'] ? $id : $fallback;
		};
		$scheme    = $stored['colorScheme'] ?? '';
		$interface = $stored['interface'] ?? '';
		$style     = $stored['style'] ?? '';

		return array(
			'lightPalette' => $pick( 'lightPalette', 'light', self::DEFAULT_LIGHT ),
			'darkPalette'  => $pick( 'darkPalette', 'dark', self::DEFAULT_DARK ),
			'interface'    => is_string( $interface ) && isset( self::interfaces()[ $interface ] ) ? $interface : self::DEFAULT_INTERFACE,
			// The document style to write in. Until someone picks one, the
			// one published documents use.
			'style'        => is_string( $style ) && isset( self::styles()[ $style ] ) ? $style : SiteAppearance::style(),
			'colorScheme'  => in_array( $scheme, self::COLOR_SCHEMES, true ) ? $scheme : 'auto',
			'stored'       => array() !== $stored,
		);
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
		$tint   = 'color-mix(in srgb, var(--cortext-text-strong) 8%, transparent)';

		$selected = array(
			'fill'      => array( 'var(--cortext-state-selected)', $strong, 'inset 0 1px 0 var(--cortext-state-selected-highlight)', 'none' ),
			'accent'    => array( $accent, 'var(--cortext-accent-contrast)', 'none', 'none' ),
			'bar'       => array( 'var(--cortext-state-hover)', $strong, 'inset 3px 0 0 ' . $accent, 'none' ),
			'pill'      => array( 'color-mix(in srgb, var(--cortext-accent) 18%, transparent)', $strong, 'none', 'none' ),
			'underline' => array( 'transparent', $strong, 'none', 'underline 2px ' . $accent ),
			'outline'   => array( 'transparent', $strong, "inset 0 0 0 $line $strong", 'none' ),
		);
		// Secondary buttons: their surface, text, outline and hover. A tint
		// alone barely shows against the surface, so it carries a fine line;
		// its hover deepens the tint, and bare ones take a light one.
		$mix       = static fn ( int $percent ): string => "color-mix(in srgb, var(--cortext-text-strong) $percent%, transparent)";
		$secondary = array(
			'tint'           => array( $mix( 6 ), $strong, 'inset 0 0 0 1px var(--cortext-chrome-border)', $mix( 10 ) ),
			'outline'        => array( 'transparent', $strong, "inset 0 0 0 $line $strong", $mix( 8 ) ),
			'outline-accent' => array( 'transparent', $accent, "inset 0 0 0 $line $accent", $mix( 8 ) ),
			'ghost'          => array( 'transparent', $strong, 'none', $mix( 8 ) ),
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
			'tint'        => array( $tint, $strong ),
			'accent'      => array( $accent, 'var(--cortext-accent-contrast)' ),
			'accent-text' => array( 'var(--cortext-state-hover)', $accent ),
		);
		$dividers = array(
			'none'   => 'none',
			'line'   => "$line solid var(--cortext-chrome-border)",
			'double' => "calc($line * 4) double $strong",
		);

		list( $row_surface, $row_text, $row_shadow, $row_decoration )                    = $selected[ $tokens['selected-style'] ];
		list( $button_surface, $button_text, $button_ring, $button_hover )               = $secondary[ $tokens['button-secondary'] ];
		list( $toggle_surface, $toggle_hover, $toggle_text, $toggle_ring, $toggle_icon ) = $toggles[ $tokens['button-toggle'] ];
		list( $label_size, $label_transform )                              = $labels[ $tokens['control-label'] ];
		list( $field_surface, $field_border, $field_sides, $field_radius ) = $fields[ $tokens['field-style'] ];
		list( $menu_surface, $menu_text )                                  = $menu[ $tokens['menu-highlight'] ];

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
			'section-title-font',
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
			'row-selected-icon'       => 'accent' === $tokens['selected-icon'] && 'accent' !== $tokens['selected-style'] ? $accent : 'currentcolor',
			// Section titles in the sidebar.
			'section-title-ink'       => 'strong' === $tokens['section-title-color'] ? $strong : 'var(--cortext-text-muted)',
			'section-title-family'    => 'title' === $tokens['section-title-font'] ? 'var(--cortext-title-font-family)' : 'var(--cortext-shell-font-family)',
			// WordPress's secondary buttons, fields and menus.
			'secondary-surface'       => $button_surface,
			'secondary-text'          => $button_text,
			'secondary-ring'          => 'none' === $button_ring ? $no_shadow : $button_ring,
			'secondary-hover-surface' => $button_hover,
			// Destructive ones keep the shape and take the red.
			'secondary-danger-ring'   => 'none' === $button_ring ? $no_shadow : "inset 0 0 0 $line var(--cortext-danger)",
			'toggle-surface'          => $toggle_surface,
			'toggle-hover-surface'    => $toggle_hover,
			'toggle-text'             => $toggle_text,
			'toggle-ring'             => $toggle_ring,
			'toggle-icon'             => $toggle_icon,
			// Panel titles in the inspector, always in the strong ink: as the
			// sidebar's section titles, or plain, WordPress's own.
			'panel-title-family'      => 'plain' === $tokens['panel-title'] ? 'var(--cortext-shell-font-family)' : 'var(--cortext-section-title-family)',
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
