const { expect } = require( '@wordpress/e2e-test-utils-playwright' );

// Expect and suppress specific console errors
//
// See: @wordpress/e2e-test-utils-playwright: observeConsoleLogging
async function withExpectedConsoleError( expectedPattern, testFn ) {
	// eslint-disable-next-line no-console
	const originalConsoleError = console.error;
	const messages = [];

	// eslint-disable-next-line no-console
	console.error = ( ...args ) => {
		if ( expectedPattern.test( args.join( ' ' ) ) ) {
			messages.push( args );
			return;
		}
		originalConsoleError.call( console, ...args );
	};

	try {
		await testFn();
		expect( messages ).toHaveLength( 1 );
	} finally {
		// eslint-disable-next-line no-console
		console.error = originalConsoleError;
	}
}

async function clearWordPressAuthCookies( context ) {
	const cookies = await context.cookies();
	const preserved = cookies.filter(
		( cookie ) => ! cookie.name.startsWith( 'wordpress_' )
	);

	await context.clearCookies();
	if ( preserved.length > 0 ) {
		await context.addCookies( preserved );
	}
}

/**
 * Signs a user in to a browser context by posting the login form. Filling it in
 * on the page is a race: wp-login.php moves the focus to the username 200 ms
 * after it loads, and the password can end up in that field.
 *
 * @param {Object} context       Browser context.
 * @param {Object} user          User to sign in.
 * @param {string} user.username Username.
 * @param {string} user.password Password.
 */
async function logIn( context, { username, password } ) {
	const response = await context.request.post( '/wp-login.php', {
		form: { log: username, pwd: password },
		maxRedirects: 0,
	} );
	// A rejected login answers 200, with the form again.
	expect( response.status() ).toBe( 302 );
}

/**
 * Waits until a keyboard drag listens for keys. dnd-kit adds its listener in a
 * timer that starts before the pickup is read out, so a key sent right after
 * the announcement can get there first and be lost.
 *
 * @param {Object} page Playwright page.
 */
async function waitForDragKeys( page ) {
	await page.evaluate(
		() => new Promise( ( resolve ) => window.setTimeout( resolve ) )
	);
}

/**
 * Saves the admin's color scheme to their account, with the default
 * palettes, where the app reads it on load. Reset it to 'auto' after the
 * test so later specs start light.
 *
 * @param {Object} requestUtils Playwright request utils.
 * @param {string} colorScheme  'auto', 'light' or 'dark'.
 */
async function setColorScheme( requestUtils, colorScheme ) {
	await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/users/me',
		data: {
			meta: {
				cortext_appearance: {
					lightPalette: 'cortext-light',
					darkPalette: 'cortext-dark',
					colorScheme,
				},
			},
		},
	} );
}

/**
 * A short suffix that keeps fixture titles apart between runs. Letters only:
 * WordPress shows "6x64" in a title as "6×64", so a suffix with digits can
 * stop matching the title it was put in.
 *
 * @return {string} Four lowercase letters.
 */
function uniqueSuffix() {
	return Date.now()
		.toString( 36 )
		.slice( -4 )
		.replace( /\d/g, ( digit ) => 'abcdefghij'[ digit ] );
}

module.exports = {
	clearWordPressAuthCookies,
	logIn,
	setColorScheme,
	uniqueSuffix,
	waitForDragKeys,
	withExpectedConsoleError,
};
