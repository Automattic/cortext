import { normalizeTour } from './tour/tourState';

const DEFAULT_FEATURES = {
	publicWebAffordances: true,
	wordpressAffordances: true,
};

function getSettings() {
	return typeof window === 'undefined' ? undefined : window.cortextSettings;
}

function rawFeatureValue( key ) {
	const settings = getSettings();
	return settings?.features?.[ key ];
}

export function getCortextFeatures() {
	return {
		publicWebAffordances:
			rawFeatureValue( 'publicWebAffordances' ) ??
			DEFAULT_FEATURES.publicWebAffordances,
		wordpressAffordances:
			rawFeatureValue( 'wordpressAffordances' ) ??
			DEFAULT_FEATURES.wordpressAffordances,
	};
}

export function isPublicWebAffordancesEnabled() {
	return getCortextFeatures().publicWebAffordances !== false;
}

export function isWordPressAffordancesEnabled() {
	return getCortextFeatures().wordpressAffordances !== false;
}

export function getCortextExperiments() {
	const experiments = getSettings()?.experiments;
	return experiments && typeof experiments === 'object' ? experiments : {};
}

export function isExperimentEnabled( id ) {
	return getCortextExperiments()?.[ id ] === true;
}

export function canManageCortextSettings() {
	return getSettings()?.capabilities?.manageOptions === true;
}

export function canChangeAiTools() {
	return canManageCortextSettings() && getSettings()?.aiTools === true;
}

// The desktop app knows what the AI tools on this computer are doing.
export function hasAiActivity() {
	return canChangeAiTools() && getSettings()?.aiActivity === true;
}

export function getTourProgress() {
	return normalizeTour( getSettings()?.tour );
}

// The workspace still holds pages the sample content added.
export function hasSampleContent() {
	return getSettings()?.sampleContent === true;
}

// What the Published screen lists had something in it when the page loaded.
export function hadPublishedDocuments() {
	return getSettings()?.hasPublished === true;
}

export function getUsageStats() {
	const usageStats = getSettings()?.usageStats;
	return {
		enabled: usageStats?.enabled === true,
		locked: usageStats?.locked === true,
		decided: usageStats?.decided === true,
	};
}

// The server decides what a visit counts and hands over the pixel URL; the
// browser loads it so opening Cortext doesn't wait on it.
export function sendVisitCount() {
	const url = getSettings()?.usageStats?.visitUrl;
	if ( typeof url === 'string' && url ) {
		const image = new window.Image();
		// wp-admin would otherwise send the site's address along.
		image.referrerPolicy = 'no-referrer';
		image.src = `${ url }&rand=${ Math.random() }`;
	}
}

// Admins choose for the whole site, unless the site's configuration already
// did.
export function canChangeUsageStats() {
	return canManageCortextSettings() && ! getUsageStats().locked;
}
