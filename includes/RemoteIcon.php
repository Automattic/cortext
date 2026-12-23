<?php
/**
 * Icons that load from the site a link leads to.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

final class RemoteIcon {

	/**
	 * Markup of a linked site's icon, or '' without a web address. With no
	 * referrer, hotlink-protected hosts are more likely to serve it. One that
	 * fails to load removes itself, so it leaves no gap. The handler goes on
	 * the image because a page in the peek runs no script tags. The editor
	 * draws the same image in `src/components/RemoteIcon.js`.
	 *
	 * @param string $url        Icon address, as the site gives it.
	 * @param string $class_name Class of the image.
	 */
	public static function markup( string $url, string $class_name ): string {
		if ( ! self::is_web_address( $url ) ) {
			return '';
		}
		return sprintf(
			'<img class="%1$s" src="%2$s" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />',
			esc_attr( $class_name ),
			esc_url( $url, array( 'http', 'https' ) )
		);
	}

	/**
	 * Whether an icon's address is one a page may load.
	 *
	 * @param string $url Icon address.
	 */
	public static function is_web_address( string $url ): bool {
		return 1 === preg_match( '#^https?://#i', $url );
	}
}
