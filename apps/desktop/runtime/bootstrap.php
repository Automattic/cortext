<?php
/**
 * Defines the per-profile desktop runtime origin before WordPress loads.
 *
 * Existing desktop sites keep their generated wp-config.php across app
 * upgrades. Defining these guarded constants here lets those sites move away
 * from the legacy fixed port without replacing salts or other user config.
 */

$cortext_desktop_runtime_origin = getenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN' );

if (
	! is_string( $cortext_desktop_runtime_origin ) ||
	! preg_match(
		'/\Ahttp:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\z/D',
		$cortext_desktop_runtime_origin,
		$cortext_desktop_runtime_origin_match
	) ||
	(int) $cortext_desktop_runtime_origin_match[1] > 65535
) {
	throw new RuntimeException( 'Invalid Cortext desktop runtime origin.' );
}

if ( ! defined( 'WP_HOME' ) ) {
	define( 'WP_HOME', $cortext_desktop_runtime_origin );
}
if ( ! defined( 'WP_SITEURL' ) ) {
	define( 'WP_SITEURL', $cortext_desktop_runtime_origin );
}

unset(
	$cortext_desktop_runtime_origin,
	$cortext_desktop_runtime_origin_match
);

// The key for saved secrets, which the app unlocks with the keychain. Missing
// when the keychain can't be used.
if ( is_string( getenv( 'CORTEXT_DESKTOP_SECRET_KEY' ) ) && ! defined( 'CORTEXT_SECRET_KEY' ) ) {
	define( 'CORTEXT_SECRET_KEY', getenv( 'CORTEXT_DESKTOP_SECRET_KEY' ) );
}

// The computer's time zone, which the site takes the first time.
if ( is_string( getenv( 'CORTEXT_DESKTOP_TIME_ZONE' ) ) && ! defined( 'CORTEXT_DESKTOP_TIME_ZONE' ) ) {
	define( 'CORTEXT_DESKTOP_TIME_ZONE', getenv( 'CORTEXT_DESKTOP_TIME_ZONE' ) );
}

// Set by the app for dev runs, branch builds and tests, which aren't installs.
if ( '1' === getenv( 'CORTEXT_DESKTOP_NO_USAGE_STATS' ) && ! defined( 'CORTEXT_USAGE_SHARING' ) ) {
	define( 'CORTEXT_USAGE_SHARING', false );
}
