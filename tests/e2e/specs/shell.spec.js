/**
 * Smoke test for the Cortext wp-admin shell page.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { setColorScheme } = require( '../utils' );

test.describe( 'Cortext shell', () => {
	test( 'admin reaches the shell via the admin menu', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );

		await expect( page ).toHaveURL(
			/\/wp-admin\/admin\.php\?page=cortext(?:&p=.*)?$/
		);

		const root = page.locator( '#cortext-root' );
		await expect( root ).toBeVisible();
		// Assert React actually mounted content, not just the empty container.
		await expect( root.locator( ':scope > *' ).first() ).toBeVisible( {
			timeout: 15_000,
		} );
	} );

	test( 'goes back from Appearance to where it was opened', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );
		const sidebar = page.locator( '.cortext-sidebar' );
		const settings = sidebar.getByRole( 'navigation', {
			name: 'Settings',
		} );
		const appearance = page.locator( '.cortext-appearance' );

		// From Settings, Back and Escape return to Settings.
		await sidebar.getByRole( 'button', { name: 'Settings' } ).click();
		await settings.getByRole( 'button', { name: 'Appearance' } ).click();
		await expect( appearance ).toBeVisible();
		await appearance.getByRole( 'button', { name: 'Back' } ).click();
		await expect( appearance ).toBeHidden();
		await expect( settings ).toBeVisible();

		await settings.getByRole( 'button', { name: 'Appearance' } ).click();
		await appearance.getByRole( 'heading', { level: 2 } ).click();
		await page.keyboard.press( 'Escape' );
		await expect( appearance ).toBeHidden();
		await expect( settings ).toBeVisible();

		// And Settings still goes back to the start.
		await settings.getByRole( 'button', { name: 'Back' } ).click();
		await expect( settings ).toBeHidden();
		await expect(
			sidebar.getByRole( 'button', { name: 'Color scheme' } )
		).toBeVisible();

		// From the color scheme menu, Back leaves Appearance.
		await sidebar.getByRole( 'button', { name: 'Color scheme' } ).click();
		await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
		await appearance.getByRole( 'button', { name: 'Back' } ).click();
		await expect( appearance ).toBeHidden();
		await expect( settings ).toBeHidden();
	} );

	test( 'keeps the color scheme in another browser', async ( {
		admin,
		browser,
		baseURL,
		page,
		requestUtils,
	} ) => {
		try {
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) && response.ok()
			);
			await page.getByRole( 'menuitemradio', { name: 'Dark' } ).click();
			await saved;
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-scheme',
				'dark'
			);

			// Same account, nothing from this browser's storage.
			const { cookies } = await page.context().storageState();
			const other = await browser.newContext( {
				baseURL,
				storageState: { cookies, origins: [] },
			} );
			try {
				const otherPage = await other.newPage();
				await otherPage.goto( '/wp-admin/admin.php?page=cortext' );
				await expect( otherPage.locator( 'html' ) ).toHaveAttribute(
					'data-cortext-scheme',
					'dark'
				);
			} finally {
				await other.close();
			}
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'moves a scheme picked in this browser to the account', async ( {
		browser,
		baseURL,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 );
		const account = {
			username: `scheme-${ suffix }`,
			email: `scheme-${ suffix }@example.test`,
			password: `scheme-password-${ suffix }`,
			roles: [ 'editor' ],
		};
		const user = await requestUtils.createUser( account );
		const context = await browser.newContext( {
			baseURL,
			storageState: { cookies: [], origins: [] },
		} );
		try {
			const page = await context.newPage();
			await page.goto( '/wp-login.php' );
			await page.locator( '#user_login' ).fill( account.username );
			await page.locator( '#user_pass' ).fill( account.password );
			await page.locator( '#wp-submit' ).click();
			await page.waitForURL( /wp-admin/ );

			// Before the account had one, the scheme lived in the browser.
			await page.evaluate( () =>
				window.localStorage.setItem( 'cortext.colorScheme', 'dark' )
			);
			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) &&
					response.request().method() === 'POST' &&
					response.ok()
			);
			await page.goto( '/wp-admin/admin.php?page=cortext' );
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-scheme',
				'dark'
			);
			await saved;

			expect(
				await page.evaluate( () =>
					window.localStorage.getItem( 'cortext.colorScheme' )
				)
			).toBeNull();
			const me = await page.evaluate( () =>
				window.wp.apiFetch( { path: '/wp/v2/users/me?context=edit' } )
			);
			expect( me.meta.cortext_appearance.colorScheme ).toBe( 'dark' );
		} finally {
			await context.close();
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/users/${ user.id }`,
				params: { force: true, reassign: 1 },
			} );
		}
	} );

	test( 'picks a dark palette with a live preview and keeps it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		try {
			// Following the system, which is light here, both sides show.
			await setColorScheme( requestUtils, 'auto' );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();

			// The page prints only the palettes it shows; others come when
			// they're picked.
			const pageCss = () =>
				page.evaluate( () =>
					[ ...document.querySelectorAll( 'style' ) ]
						.map( ( style ) => style.textContent )
						.join( '' )
				);
			expect( await pageCss() ).not.toContain(
				'data-cortext-palette="dracula-dark"'
			);

			const appearance = page.locator( '.cortext-appearance' );
			await appearance.getByRole( 'button', { name: /^Colors/ } ).click();
			// Mixing gives each palette a sun and a moon; the moon sets only
			// the dark side.
			await appearance
				.getByRole( 'checkbox', { name: 'Mix light and dark' } )
				.click();
			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) &&
					response.request().method() === 'POST' &&
					response.ok()
			);
			await appearance
				.getByRole( 'button', { name: 'Use Dracula for dark' } )
				.click();
			await saved;

			// Cortext is light, but the dark palette shows while you pick it.
			const html = page.locator( 'html' );
			await expect( html ).toHaveAttribute(
				'data-cortext-palette',
				'dracula-dark'
			);
			// Its colors arrived with it.
			expect(
				await page.evaluate( () =>
					window
						.getComputedStyle( document.documentElement )
						.getPropertyValue( '--cortext-canvas-surface' )
						.trim()
				)
			).toBe( '#282a36' );
			// The preview bar says which side shows.
			await expect(
				page
					.locator( '.cortext-appearance-preview' )
					.getByRole( 'radio', { name: 'Dark' } )
			).toBeChecked();

			await expect(
				appearance.locator( '.cortext-appearance__description' ).first()
			).toHaveText( /Cortext in light, Dracula in dark\./ );

			// Back on the overview, the preview is Cortext as it is.
			await appearance.getByRole( 'button', { name: 'Back' } ).click();
			await expect( html ).toHaveAttribute(
				'data-cortext-palette',
				'cortext-light'
			);

			// Leaving shows what's saved for the scheme Cortext is in.
			await appearance.getByRole( 'heading', { level: 2 } ).click();
			await page.keyboard.press( 'Escape' );
			await expect( html ).toHaveAttribute(
				'data-cortext-palette',
				'cortext-light'
			);

			await setColorScheme( requestUtils, 'dark' );
			await page.reload();
			await expect( html ).toHaveAttribute(
				'data-cortext-palette',
				'cortext-dark'
			);
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'picks an accent and a darker version for a family and keeps them', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		try {
			await setColorScheme( requestUtils, 'dark' );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
			const appearance = page.locator( '.cortext-appearance' );
			await appearance.getByRole( 'button', { name: /^Colors/ } ).click();

			const saving = () =>
				page.waitForResponse(
					( response ) =>
						response.url().includes( 'users/me' ) &&
						response.request().method() === 'POST' &&
						response.ok()
				);
			let saved = saving();
			// The palette in use shows its accents under it.
			await appearance.getByRole( 'option', { name: 'Teal' } ).click();
			await saved;
			saved = saving();
			// The palette in use shows its versions under it.
			await appearance
				.getByRole( 'radiogroup', { name: 'Dark background' } )
				.getByRole( 'radio', { name: 'Deep' } )
				.click();
			await saved;

			const html = page.locator( 'html' );
			await expect( html ).toHaveAttribute(
				'data-cortext-palette',
				'cortext-dark--teal--deep'
			);
			const token = ( name ) =>
				page.evaluate(
					( property ) =>
						window
							.getComputedStyle( document.documentElement )
							.getPropertyValue( property )
							.trim(),
					name
				);
			expect( await token( '--cortext-accent' ) ).toBe( '#04a3a3' );
			expect( await token( '--cortext-canvas-surface' ) ).toBe(
				'#131416'
			);
			// The family stays picked.
			await expect(
				appearance.getByRole( 'radio', {
					name: 'Cortext',
					exact: true,
				} )
			).toBeChecked();

			await page.reload();
			await expect( html ).toHaveAttribute(
				'data-cortext-palette',
				'cortext-dark--teal--deep'
			);
			expect( await token( '--cortext-accent' ) ).toBe( '#04a3a3' );
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'writes in a document style of your own, apart from the site’s', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		try {
			await setColorScheme( requestUtils, 'light' );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
			const appearance = page.locator( '.cortext-appearance' );
			await appearance
				.getByRole( 'button', { name: /Document style/ } )
				.click();

			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) &&
					response.request().method() === 'POST' &&
					response.ok()
			);
			await appearance.getByText( 'Gazette', { exact: true } ).click();
			await saved;
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-style',
				'gazette'
			);
			// The site's style for readers doesn't move.
			await expect(
				appearance.getByText( /^Readers see/ )
			).toBeVisible();
			const settings = await requestUtils.rest( {
				path: '/wp/v2/settings',
			} );
			expect( settings.cortext_document_style ).toBe( 'cortext' );

			await page.reload();
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-style',
				'gazette'
			);
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'picks how readers see published documents on the Readers tab', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		// Published documents start in the Cortext look, whatever an
		// earlier spec left.
		const cortextLook = () =>
			requestUtils.rest( {
				path: '/wp/v2/settings',
				method: 'POST',
				data: {
					cortext_document_style: 'cortext',
					cortext_public_appearance: {
						mode: 'cortext',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
		try {
			await cortextLook();
			await setColorScheme( requestUtils, 'light' );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
			const appearance = page.locator( '.cortext-appearance' );
			const who = page.locator( '.cortext-appearance-preview__who' );
			await expect( who ).toHaveText( /^You/ );

			// The Readers tab turns the preview into readers' view.
			await appearance.getByRole( 'radio', { name: 'Readers' } ).click();
			await expect( who ).toHaveText( 'Readers·Cortext' );

			// A look sets their palettes and document style in one save.
			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'settings' ) &&
					response.request().method() === 'POST' &&
					response.ok()
			);
			await appearance
				.getByRole( 'group', { name: 'Look for readers' } )
				.getByText( 'Gazette', { exact: true } )
				.click();
			await saved;
			await expect( who ).toHaveText( 'Readers·Gazette' );
			const settings = await requestUtils.rest( {
				path: '/wp/v2/settings',
			} );
			expect( settings.cortext_document_style ).toBe( 'gazette' );
			expect( settings.cortext_public_appearance ).toMatchObject( {
				mode: 'cortext',
				light: 'gazette-light',
				dark: 'gazette-dark',
			} );

			// Back on You, the preview is yours again.
			await appearance.getByRole( 'radio', { name: 'You' } ).click();
			await expect( who ).toHaveText( 'You·Cortext' );
		} finally {
			await cortextLook();
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'previews a document in the site’s theme before it’s published', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const doc = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { title: 'Theme preview', status: 'private' },
		} );
		const siteLook = ( mode ) =>
			requestUtils.rest( {
				path: '/wp/v2/settings',
				method: 'POST',
				data: {
					cortext_public_appearance: {
						mode,
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
		try {
			await siteLook( 'site' );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ doc.id }`
			);
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
			await page
				.locator( '.cortext-appearance' )
				.getByRole( 'radio', { name: 'Readers' } )
				.click();

			// The page itself, as WordPress shows it to you, once it loaded.
			const frame = page.locator( '.cortext-appearance-preview__site' );
			await expect( frame ).toHaveClass( /is-ready/ );
			await expect(
				page
					.frameLocator( '.cortext-appearance-preview__site' )
					.locator( 'body' )
			).toContainText( 'Theme preview' );
			// Not published, so nothing for readers to open yet.
			await expect(
				page.getByRole( 'link', { name: /View published/ } )
			).toHaveCount( 0 );
		} finally {
			await siteLook( 'cortext' );
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
				params: { force: true },
			} );
		}
	} );

	test( 'shows only the side a fixed mode shows', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		try {
			await setColorScheme( requestUtils, 'light' );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
			const appearance = page.locator( '.cortext-appearance' );
			await appearance.getByRole( 'button', { name: /^Colors/ } ).click();

			await expect(
				appearance.getByText(
					/^Cortext in light and dark\. Only light/
				)
			).toBeVisible();
			await expect(
				appearance.getByRole( 'checkbox', {
					name: 'Mix light and dark',
				} )
			).toHaveCount( 0 );
			await expect(
				appearance.getByRole( 'radiogroup', {
					name: 'Light background',
				} )
			).toBeVisible();
			await expect(
				appearance.getByRole( 'radiogroup', {
					name: 'Dark background',
				} )
			).toHaveCount( 0 );
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'makes a palette of your own and keeps it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		try {
			// Following the system, which is light here, both sides show.
			await setColorScheme( requestUtils, 'auto' );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Appearance…' } ).click();
			const appearance = page.locator( '.cortext-appearance' );
			await appearance.getByRole( 'button', { name: /^Colors/ } ).click();
			await appearance
				.getByRole( 'button', { name: 'New palette' } )
				.click();
			await appearance.getByLabel( 'Name' ).fill( 'Paper' );
			await appearance.getByRole( 'button', { name: /^Accent/ } ).click();
			const hex = page.getByRole( 'textbox', { name: /hex/i } );
			await hex.fill( 'e0115f' );
			await hex.press( 'Enter' );
			await page.keyboard.press( 'Escape' );

			// The preview shows before anything is saved.
			await expect
				.poll( () =>
					page.evaluate( () =>
						window
							.getComputedStyle( document.documentElement )
							.getPropertyValue( '--cortext-accent' )
					)
				)
				.toBe( '#e0115f' );

			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) &&
					response.request().method() === 'POST' &&
					response.ok() &&
					response
						.request()
						.postData()
						.includes( 'cortext_appearance' )
			);
			await appearance
				.getByRole( 'button', { name: 'Save palette' } )
				.click();
			await saved;
			// Saving goes back to Colors, where it's in use for its side,
			// mixed with the other, with its actions on its row.
			await expect(
				appearance.getByRole( 'button', { name: 'Actions for Paper' } )
			).toBeVisible();
			await expect(
				appearance.getByRole( 'checkbox', {
					name: 'Mix light and dark',
				} )
			).toBeChecked();
			await expect(
				appearance.getByRole( 'button', {
					name: 'Use Paper for light',
				} )
			).toHaveAttribute( 'aria-pressed', 'true' );

			await page.reload();
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-palette',
				/^custom-/
			);
		} finally {
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/users/me',
				data: { meta: { cortext_palettes: [] } },
			} );
			await setColorScheme( requestUtils, 'auto' );
		}
	} );
} );
