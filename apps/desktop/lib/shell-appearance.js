// The loading and error pages show before WordPress starts, so they can't ask
// it for the person's look. Desktop remembers what the app last showed: the
// color scheme preference and the colors of each scheme it has seen.

// The Cortext look, for a launch with nothing remembered yet.
const DEFAULT_COLORS = {
	light: { background: '#ffffff', text: '#181e2a', muted: '#6a707d' },
	dark: {
		background: '#272a31',
		text: '#f6f8fd',
		muted: 'rgba(255, 255, 255, 0.5)',
	},
};
const PREFERENCES = [ 'auto', 'light', 'dark' ];
const COLOR =
	/^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?(\s*,\s*[\d.]+%?){2,3}\s*\))$/i;

// Reads, in the app's page, the scheme it shows, the preference it loaded
// with, and the colors the loading page borrows.
const READ_SHOWN = `( () => {
	const root = document.documentElement;
	const probe = ( name ) => {
		const element = document.createElement( 'span' );
		element.style.color = 'var(' + name + ')';
		document.body.append( element );
		const color = getComputedStyle( element ).color;
		element.remove();
		return color;
	};
	if ( ! root.dataset.cortextScheme || ! document.body ) {
		return null;
	}
	return {
		scheme: root.dataset.cortextScheme,
		preference: window.cortextBootstrap?.appearance?.colorScheme,
		background: getComputedStyle( document.body ).backgroundColor,
		text: probe( '--cortext-text-strong' ),
		muted: probe( '--cortext-text-muted' ),
	};
} )()`;

function systemScheme( systemDark ) {
	return systemDark ? 'dark' : 'light';
}

function validColors( colors ) {
	const valid = {};
	for ( const key of Object.keys( DEFAULT_COLORS.light ) ) {
		const value = colors?.[ key ];
		if ( typeof value === 'string' && COLOR.test( value.trim() ) ) {
			valid[ key ] = value.trim();
		}
	}
	return valid;
}

// The scheme to show now. `auto`, the default, follows the system.
function shellScheme( remembered, systemDark ) {
	const preference = remembered?.preference;
	return preference === 'light' || preference === 'dark'
		? preference
		: systemScheme( systemDark );
}

function shellColors( remembered, scheme ) {
	return {
		...DEFAULT_COLORS[ scheme ],
		...validColors( remembered?.colors?.[ scheme ] ),
	};
}

// Folds what the app showed into what desktop remembers: the scheme it is set
// to, and the colors of the scheme on screen. The page's preference stays
// current as the person picks; its scheme can be a preview of the other one,
// which only says which colors were read.
function rememberShown( remembered, shown ) {
	if ( shown?.scheme !== 'light' && shown?.scheme !== 'dark' ) {
		return remembered;
	}
	return {
		preference: PREFERENCES.includes( shown.preference )
			? shown.preference
			: 'auto',
		colors: {
			...remembered?.colors,
			[ shown.scheme ]: {
				...validColors( remembered?.colors?.[ shown.scheme ] ),
				...validColors( shown ),
			},
		},
	};
}

// What the loading page says, for the site work this launch does first (see
// pendingSiteWork). A plain launch only shows the logo.
function launchMessage( work ) {
	if ( work === 'setup' ) {
		return {
			status: 'Setting up your workspace…',
			note: 'The first launch takes a little longer while Cortext unpacks.',
		};
	}
	if ( work === 'update' ) {
		return {
			status: 'Updating Cortext…',
			note: 'This takes a little longer right after an update.',
		};
	}
	return { status: '', note: '' };
}

module.exports = {
	DEFAULT_COLORS,
	READ_SHOWN,
	launchMessage,
	rememberShown,
	shellColors,
	shellScheme,
};
