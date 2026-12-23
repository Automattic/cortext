<?php
/**
 * Feature defaults for each Cortext runtime.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Runtime;

defined( 'ABSPATH' ) || exit;

final class Features {

	public const PERSON_MENTIONS_AVATAR = 'avatar';
	public const PERSON_MENTIONS_NAME   = 'name';
	public const PERSON_MENTIONS_TEXT   = 'text';

	public function is_desktop(): bool {
		return defined( 'CORTEXT_DESKTOP' ) && (bool) CORTEXT_DESKTOP;
	}

	public function public_web_affordances_enabled(): bool {
		$enabled = ! $this->is_desktop();

		/**
		 * Filters whether Cortext should show public-web controls.
		 *
		 * This covers the publish toggles, their copy-link buttons, and the
		 * Published documents surface. Desktop leaves them off by default.
		 *
		 * @param bool $enabled Whether public-web controls are enabled.
		 */
		return (bool) apply_filters( 'cortext_public_web_affordances_enabled', $enabled );
	}

	public function wordpress_affordances_enabled(): bool {
		$enabled = ! $this->is_desktop();

		/**
		 * Filters whether Cortext should show links back to WordPress.
		 *
		 * Desktop hides these because the app should feel like Cortext, not
		 * wp-admin with a shortcut out.
		 *
		 * @param bool $enabled Whether WordPress links are enabled.
		 */
		return (bool) apply_filters( 'cortext_wordpress_affordances_enabled', $enabled );
	}

	/**
	 * Whether the workspace can have more than one person. The desktop app
	 * has one.
	 */
	public function people_enabled(): bool {
		return ! $this->is_desktop();
	}

	public function public_person_mentions(): string {
		/**
		 * Filters how person mentions render on published pages.
		 *
		 * - `avatar`: the person's current name and avatar.
		 * - `name`: the person's current name, no avatar.
		 * - `text`: the name saved when they were mentioned, untouched.
		 *
		 * Avatars also follow the site's "Show Avatars" setting.
		 *
		 * @param string $mode One of `avatar`, `name` or `text`.
		 */
		$mode = apply_filters( 'cortext_public_person_mentions', self::PERSON_MENTIONS_AVATAR );

		return in_array( $mode, array( self::PERSON_MENTIONS_NAME, self::PERSON_MENTIONS_TEXT ), true )
			? $mode
			: self::PERSON_MENTIONS_AVATAR;
	}

	/**
	 * Returns the flags consumed by the React shell.
	 *
	 * @return array{publicWebAffordances: bool, wordpressAffordances: bool, people: bool}
	 */
	public function to_client_settings(): array {
		return array(
			'publicWebAffordances' => $this->public_web_affordances_enabled(),
			'wordpressAffordances' => $this->wordpress_affordances_enabled(),
			'people'               => $this->people_enabled(),
		);
	}
}
