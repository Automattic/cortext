<?php
/**
 * Whether the site uses OpenStreetMap, an outside service.
 *
 * On unless an administrator turned it off, in the plugin and in the desktop
 * app. People's browsers send it what they look up, only when they press Enter.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Runtime;

defined( 'ABSPATH' ) || exit;

final class OpenStreetMap {

	public const OPTION = 'cortext_openstreetmap';

	public function is_enabled(): bool {
		return 'off' !== get_option( self::OPTION );
	}

	/**
	 * Saves the choice as on/off: update_option() skips a `false` it can't
	 * tell from a missing option.
	 *
	 * @param bool $enabled Whether the site uses OpenStreetMap.
	 */
	public function set_enabled( bool $enabled ): void {
		update_option( self::OPTION, $enabled ? 'on' : 'off' );
	}

	/**
	 * What the app needs to know.
	 *
	 * @return array{enabled: bool}
	 */
	public function to_client_settings(): array {
		return array( 'enabled' => $this->is_enabled() );
	}
}
