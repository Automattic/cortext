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

const signedOut = { cookies: [], origins: [] };

async function signIn( browser, baseURL, user ) {
	const context = await browser.newContext( {
		baseURL,
		storageState: signedOut,
	} );
	const page = await context.newPage();
	await page.goto( '/wp-login.php' );
	// wp-login.php focuses the username field a moment after load; wait for
	// it so it doesn't land in the middle of filling the form.
	await expect( page.locator( '#user_login' ) ).toBeFocused();
	await page.locator( '#user_login' ).fill( user.username );
	await page.locator( '#user_pass' ).fill( user.password );
	await expect( page.locator( '#user_login' ) ).toHaveValue( user.username );
	await expect( page.locator( '#user_pass' ) ).toHaveValue( user.password );
	await page.locator( '#wp-submit' ).click();
	await page.waitForURL( /wp-admin/ );
	// Roles without Cortext can't save tour progress, and don't need to.
	await page.evaluate( () =>
		window.wp
			?.apiFetch?.( {
				path: '/cortext/v1/tour',
				method: 'PUT',
				data: { off: true, done: [] },
			} )
			?.catch( () => null )
	);
	return { context, page };
}

async function createUser( requestUtils, role ) {
	const suffix = `${ Date.now().toString( 36 ) }${ Math.floor(
		Math.random() * 1000
	) }`;
	const account = {
		username: `${ role }-${ suffix }`,
		email: `${ role }-${ suffix }@example.test`,
		password: `${ role }-password-${ suffix }`,
		roles: [ role ],
	};
	const created = await requestUtils.createUser( account );
	return { ...account, id: created.id };
}

async function deleteUser( requestUtils, user ) {
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/users/${ user?.id }`,
			params: { force: true, reassign: 1 },
		} );
	} catch {
		// Cleanup is best effort.
	}
}

module.exports = {
	clearWordPressAuthCookies,
	createUser,
	deleteUser,
	setColorScheme,
	signIn,
	uniqueSuffix,
	withExpectedConsoleError,
};
