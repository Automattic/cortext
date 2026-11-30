import { getSettings } from '@wordpress/date';

const HOUR_IN_MS = 60 * 60 * 1000;

// Resolves the WordPress site locale into a BCP 47 tag for Intl. WP
// stores locales as `en_US` / `de_DE`; Intl expects `en-US` / `de-DE`.
// Number and date formatting routes through this so a single site renders
// identically for every viewer (matching how WP formats dates server-side
// via `dateI18n`).
export function siteLocale() {
	const wpLocale = getSettings()?.l10n?.locale;
	if ( ! wpLocale ) {
		return undefined;
	}
	return wpLocale.replace( '_', '-' );
}

// Formats a moment on the site's clock, like WordPress post dates.
export function formatInSiteTimeZone( moment, options, locale = siteLocale() ) {
	// Sites set to a plain UTC offset have no zone name. Shift the moment
	// by the offset and format it as UTC, since not every browser accepts
	// an offset as an `Intl` time zone.
	const { timezone } = getSettings();
	const date = timezone.string
		? moment
		: new Date( moment.getTime() + ( timezone.offset * HOUR_IN_MS || 0 ) );
	return new Intl.DateTimeFormat( locale, {
		...options,
		timeZone: timezone.string || 'UTC',
	} ).format( date );
}
