<?php
/**
 * Brings in Notion's own icons, the ones picked from its icon set.
 *
 * The API names them (`{ "type": "icon", "icon": { "name", "color" } }`)
 * without an address, but Notion serves each one as a one-path SVG. Its
 * drawing is kept as an `svg` document icon (see `SvgIcon`) with
 * Notion's color as a palette name, so it follows the theme like library
 * glyphs do, and nothing goes to the media library.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\SvgIcon;

final class NativeIcons {

	/**
	 * Where Notion serves its icons, by name. Every color of an icon is the
	 * same drawing, and the fill isn't kept, so the gray one serves for all.
	 */
	private const URL = 'https://www.notion.so/icons/%s_gray.svg';

	/**
	 * Notion's icon colors in the palette Cortext paints icons with. Its
	 * `gray`, the default, is the color of text, so it's left out and the
	 * icon follows the text color in any theme.
	 */
	private const COLORS = array(
		'lightgray' => 'gray',
		'brown'     => 'brown',
		'orange'    => 'orange',
		'yellow'    => 'yellow',
		'green'     => 'green',
		'blue'      => 'blue',
		'purple'    => 'purple',
		'pink'      => 'pink',
		'red'       => 'red',
	);

	/**
	 * Largest icon file read. Notion's are under a kilobyte.
	 */
	private const MAX_BYTES = 65536;

	/**
	 * Drawings fetched in this request by icon name, null for those that
	 * failed, so the same icon isn't downloaded twice whatever its color.
	 * A color Cortext doesn't know leaves the icon in the text color.
	 *
	 * @var array<string,array|null>
	 */
	private static array $fetched = array();

	/**
	 * Whether a Notion icon object is one of Notion's own icons.
	 *
	 * @param mixed $icon Notion icon object.
	 */
	public static function is_native( $icon ): bool {
		return is_array( $icon ) && 'icon' === ( $icon['type'] ?? '' );
	}

	/**
	 * The `svg` document icon for one of Notion's own icons, or null when
	 * it couldn't be downloaded or isn't a drawing Cortext keeps.
	 *
	 * @param array $icon Notion icon object of type `icon`.
	 * @return array|null Icon in its stored shape.
	 */
	public static function fetch( array $icon ): ?array {
		$name  = (string) ( $icon['icon']['name'] ?? '' );
		$color = (string) ( $icon['icon']['color'] ?? '' );
		if ( ! preg_match( '/^[a-z0-9][a-z0-9_-]*$/iD', $name ) ) {
			return null;
		}

		if ( ! array_key_exists( $name, self::$fetched ) ) {
			self::$fetched[ $name ] = self::download( sprintf( self::URL, $name ) );
		}
		$svg = self::$fetched[ $name ];
		if ( null !== $svg && isset( self::COLORS[ $color ] ) ) {
			$svg['color'] = self::COLORS[ $color ];
		}
		return $svg;
	}

	/**
	 * Downloads an icon and keeps what `SvgIcon` lets through.
	 *
	 * @param string $url Icon address.
	 */
	private static function download( string $url ): ?array {
		$response = wp_safe_remote_get(
			$url,
			array(
				'timeout'             => MediaLibrary::timeout(),
				'limit_response_size' => self::MAX_BYTES,
			)
		);
		if ( is_wp_error( $response ) || 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
			return null;
		}
		return SvgIcon::from_markup( wp_remote_retrieve_body( $response ) );
	}
}
