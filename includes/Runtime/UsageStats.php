<?php
/**
 * Anonymous usage counters sent to WordPress.com's MC Stats.
 *
 * Every count Cortext sends goes through this class. Each one adds 1 to a
 * plain total, with no ID, so nothing tells one site from another. The
 * desktop app shares them unless someone turns it off; the plugin only once
 * an admin turns it on. Defining `CORTEXT_USAGE_SHARING` fixes the choice and
 * hides it, which the Playground demos use to share nothing.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Runtime;

defined( 'ABSPATH' ) || exit;

final class UsageStats {

	public const SHARING_OPTION = 'cortext_usage_sharing';
	public const STATE_OPTION   = 'cortext_usage_counted';
	public const CONSTANT       = 'CORTEXT_USAGE_SHARING';

	public const GROUP_FIRST   = 'cortext-first';
	public const GROUP_ACTIVE  = 'cortext-active';
	public const GROUP_WEEK2   = 'cortext-week2';
	public const GROUP_VERSION = 'cortext-version';
	public const GROUP_TOUR    = 'cortext-tour';
	public const GROUP_IMPORT  = 'cortext-import';

	private const GROUPS    = array(
		self::GROUP_FIRST,
		self::GROUP_ACTIVE,
		self::GROUP_WEEK2,
		self::GROUP_VERSION,
		self::GROUP_TOUR,
		self::GROUP_IMPORT,
	);
	private const PIXEL_URL = 'https://pixel.wp.com/g.gif';

	public function is_locked(): bool {
		return defined( self::CONSTANT );
	}

	public function is_enabled(): bool {
		if ( $this->is_locked() ) {
			return (bool) constant( self::CONSTANT );
		}
		$stored = get_option( self::SHARING_OPTION );
		return in_array( $stored, array( 'on', 'off' ), true ) ? 'on' === $stored : ( new Features() )->is_desktop();
	}

	/**
	 * Saves the choice as on/off: update_option() skips a `false` it can't
	 * tell from a missing option.
	 *
	 * @param bool $enabled Whether to share usage statistics.
	 */
	public function set_enabled( bool $enabled ): void {
		update_option( self::SHARING_OPTION, $enabled ? 'on' : 'off', false );
	}

	public function surface(): string {
		return ( new Features() )->is_desktop() ? 'desktop' : 'plugin';
	}

	/**
	 * Counts an open of the Cortext screen: the first one ever, one a day,
	 * the version in use that day, and a return in the second week.
	 *
	 * The browser loads the returned URL, so opening Cortext doesn't wait on
	 * it.
	 *
	 * @return string|null Pixel URL to load, or null when there's nothing to count.
	 */
	public function visit_url(): ?string {
		if ( ! $this->is_enabled() ) {
			return null;
		}
		$today = gmdate( 'Y-m-d' );
		$state = get_option( self::STATE_OPTION, array() );
		$state = is_array( $state ) ? $state : array();
		if ( ( $state['last'] ?? '' ) === $today ) {
			return null;
		}

		$surface = $this->surface();
		$counts  = array();
		if ( ! isset( $state['first'] ) ) {
			$state['first']                = $today;
			$counts[ self::GROUP_FIRST ][] = $surface;
		}
		$days = (int) ( ( strtotime( $today ) - strtotime( (string) $state['first'] ) ) / DAY_IN_SECONDS );
		if ( empty( $state['week2'] ) && $days >= 7 && $days < 14 ) {
			$state['week2']                = true;
			$counts[ self::GROUP_WEEK2 ][] = $surface;
		}
		$counts[ self::GROUP_ACTIVE ][]  = $surface;
		$counts[ self::GROUP_VERSION ][] = CORTEXT_VERSION;

		$state['last'] = $today;
		update_option( self::STATE_OPTION, $state, false );
		return $this->url( $counts );
	}

	/**
	 * Adds 1 to each counter given, from the server. Only for requests
	 * nobody waits on: with cURL, WordPress waits up to a second even for a
	 * non-blocking request.
	 *
	 * @param array<string,string[]> $counts Bins to count, by group.
	 * @return bool Whether anything was sent.
	 */
	public function send( array $counts ): bool {
		$url = $this->url( $counts );
		if ( null === $url ) {
			return false;
		}
		wp_remote_get(
			$url,
			array(
				'timeout'    => 1,
				'blocking'   => false,
				// Core's default names the site's address.
				'user-agent' => 'Cortext/' . CORTEXT_VERSION,
			)
		);
		return true;
	}

	/**
	 * Builds the pixel URL for the known counters among those given, with
	 * one entry per group and its bins comma-separated, as MC Stats reads
	 * them.
	 *
	 * @param array<string,string[]> $counts Bins to count, by group.
	 * @return string|null Pixel URL, or null when sharing is off or nothing is left.
	 */
	public function url( array $counts ): ?string {
		if ( ! $this->is_enabled() ) {
			return null;
		}
		$args = array();
		foreach ( $counts as $group => $bins ) {
			if ( ! in_array( $group, self::GROUPS, true ) ) {
				continue;
			}
			$bins = array_filter(
				(array) $bins,
				static fn ( $bin ) => is_string( $bin ) && 1 === preg_match( '/^[a-z0-9.-]{1,32}$/', $bin )
			);
			if ( array() !== $bins ) {
				$args[ 'x_' . $group ] = implode( ',', array_unique( $bins ) );
			}
		}
		if ( array() === $args ) {
			return null;
		}
		return add_query_arg( array( 'v' => 'wpcom-no-pv' ) + $args, self::PIXEL_URL );
	}

	/**
	 * Returns the settings consumed by the React shell.
	 *
	 * @return array{enabled:bool,locked:bool}
	 */
	public function to_client_settings(): array {
		return array(
			'enabled' => $this->is_enabled(),
			'locked'  => $this->is_locked(),
		);
	}
}
