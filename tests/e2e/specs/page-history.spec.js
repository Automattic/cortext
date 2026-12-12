/**
 * E2E coverage for visual revision history in the Cortext shell.
 *
 * Requires the native editor revisions engine. On older editors the "History"
 * action is disabled and this flow does not apply.
 */

const fs = require( 'fs' );
const path = require( 'path' );
const { execFileSync } = require( 'child_process' );
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const SEED_TITLE = `E2E History Seed ${ SUFFIX }`;
const OLD_TITLE = `E2E History Old ${ SUFFIX }`;
const CURRENT_TITLE = `E2E History Current ${ SUFFIX }`;
const SEED_BODY = `Seed revision body ${ SUFFIX }`;
const OLD_BODY = `Old revision body ${ SUFFIX }`;
const CURRENT_BODY = `Current revision body ${ SUFFIX }`;
const OLD_ICON_VALUE = String.fromCodePoint( 0x1f535 );
const CURRENT_ICON_VALUE = String.fromCodePoint( 0x1f7e2 );
const OLD_ICON = JSON.stringify( { type: 'emoji', value: OLD_ICON_VALUE } );
const CURRENT_ICON = JSON.stringify( {
	type: 'emoji',
	value: CURRENT_ICON_VALUE,
} );
const COVER_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR42mP8z8BQz0AEYBxVSFUBAAAcZgP9vyv3NwAAAABJRU5ErkJggg==',
	'base64'
);
const PROJECT_ROOT = path.resolve( __dirname, '../../..' );

function readWpEnvPort( configPath ) {
	try {
		const config = JSON.parse(
			fs.readFileSync( path.join( PROJECT_ROOT, configPath ), 'utf8' )
		);
		return config.port ? Number( config.port ) : null;
	} catch {
		return null;
	}
}

function baseUrlPort() {
	try {
		const { port, protocol } = new URL( process.env.WP_BASE_URL );
		if ( port ) {
			return Number( port );
		}
		return protocol === 'https:' ? 443 : 80;
	} catch {
		return null;
	}
}

function resolveWpEnvConfig() {
	if ( process.env.WP_ENV_CONFIG ) {
		return process.env.WP_ENV_CONFIG;
	}
	const port = baseUrlPort();
	if ( port && port === readWpEnvPort( '.wp-env.test.json' ) ) {
		return '.wp-env.test.json';
	}
	return null;
}

function runWpCli( args ) {
	const wpEnvBin = path.join(
		PROJECT_ROOT,
		'node_modules',
		'.bin',
		process.platform === 'win32' ? 'wp-env.cmd' : 'wp-env'
	);
	const wpEnvConfig = resolveWpEnvConfig();
	const configArgs = wpEnvConfig ? [ '--config', wpEnvConfig ] : [];

	return execFileSync(
		wpEnvBin,
		[ ...configArgs, 'run', 'cli', 'wp', ...args ],
		{
			cwd: PROJECT_ROOT,
			encoding: 'utf8',
			stdio: [ 'ignore', 'pipe', 'pipe' ],
		}
	);
}

function paragraph( text ) {
	return `<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;
}

function documentContent( text ) {
	return [
		'<!-- wp:cortext/document-cover {"lock":{"move":true,"remove":true}} /-->',
		'<!-- wp:cortext/document-icon {"lock":{"move":true,"remove":true}} /-->',
		'<!-- wp:post-title {"level":1,"lock":{"move":true,"remove":true}} /-->',
		paragraph( text ),
	].join( '' );
}

async function uploadCoverMedia( requestUtils, name ) {
	return requestUtils.uploadMedia( {
		name,
		mimeType: 'image/png',
		buffer: COVER_PNG,
	} );
}

async function delay( ms ) {
	await new Promise( ( resolve ) => setTimeout( resolve, ms ) );
}

function updateDocumentWithRevisionBypass(
	id,
	title,
	body,
	icon = '',
	featuredMedia = 0,
	meta = {}
) {
	const encodedPayload = Buffer.from(
		JSON.stringify( {
			id,
			title,
			content: documentContent( body ),
			icon,
			featuredMedia,
			meta,
		} )
	).toString( 'base64' );
	const code = `
$payload = json_decode( base64_decode( '${ encodedPayload }' ), true );
$result = Cortext\\Editor\\RevisionThrottle::with_bypass(
	static function () use ( $payload ) {
		update_post_meta(
			(int) $payload['id'],
			'cortext_document_icon',
			wp_slash( (string) ( $payload['icon'] ?? '' ) )
		);
		$featured_media = (int) ( $payload['featuredMedia'] ?? 0 );
		if ( $featured_media > 0 ) {
			update_post_meta(
				(int) $payload['id'],
				'_thumbnail_id',
				(string) $featured_media
			);
		} else {
			delete_post_meta( (int) $payload['id'], '_thumbnail_id' );
		}
		foreach ( (array) ( $payload['meta'] ?? array() ) as $key => $value ) {
			update_post_meta(
				(int) $payload['id'],
				(string) $key,
				wp_slash( (string) $value )
			);
		}
		return wp_update_post(
			array(
				'ID'           => (int) $payload['id'],
				'post_status'  => 'private',
				'post_title'   => $payload['title'],
				'post_content' => $payload['content'],
			),
			true
		);
	}
);
if ( is_wp_error( $result ) ) {
	fwrite( STDERR, $result->get_error_message() );
	exit( 1 );
}
`;

	runWpCli( [ 'eval', code ] );
}

function sidebarRowForTitle( page, title ) {
	return page
		.locator( '#cortext-sidebar-section-pages .cortext-sidebar__row' )
		.filter( {
			has: page.locator( '.cortext-sidebar__title', {
				hasText: title,
			} ),
		} )
		.first();
}

// WordPress swaps emoji for images only when it thinks the browser can't
// draw them, so read the image's alt text or the emoji itself.
function readSidebarEmojiIcon( page, title ) {
	return sidebarRowForTitle( page, title )
		.locator( '.cortext-sidebar__icon .cortext-document-icon--emoji' )
		.first()
		.evaluate(
			( icon ) =>
				icon.querySelector( 'img.emoji' )?.alt ??
				icon.textContent.trim()
		);
}

// In a revision preview every block renders in async mode, and block-editor
// flushes those updates on requestIdleCallback. Headless Chromium can hold
// that callback for seconds; pointer input wakes it, so move the pointer
// after each selection.
async function selectRevision( page, button ) {
	await button.click();
	await page.mouse.move( 5, 5 );
	await page.mouse.move( 50, 50 );
}

async function deleteIfCreated( requestUtils, id ) {
	if ( ! id ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ id }`,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup; the test may have already removed the page.
	}
}

async function deleteRestPath( requestUtils, restPath ) {
	if ( ! restPath ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: restPath,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup; the record may have already been deleted.
	}
}

/**
 * Creates a row with two text properties and two revisions. The older revision
 * holds Status "Todo"; the newer one, like the row itself, holds "Done".
 *
 * @param {Object} requestUtils Playwright REST helper.
 */
async function createRowWithHistory( requestUtils ) {
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E History Collection ${ SUFFIX }`,
			status: 'private',
			cortext_collection: true,
		},
	} );
	const fields = [];
	for ( const title of [ 'Status', 'Owner' ] ) {
		fields.push(
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title, type: 'text' },
			} )
		);
	}
	const rowTitle = `E2E History Row ${ SUFFIX }`;
	const row = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: rowTitle,
			status: 'private',
			cortext_trait: collection.id,
			content: paragraph( SEED_BODY ),
		},
	} );
	const statusKey = `field-${ fields[ 0 ].id }`;
	const ownerKey = `field-${ fields[ 1 ].id }`;

	updateDocumentWithRevisionBypass( row.id, rowTitle, OLD_BODY, '', 0, {
		[ statusKey ]: 'Todo',
		[ ownerKey ]: 'Ana',
	} );
	await delay( 1100 );
	updateDocumentWithRevisionBypass( row.id, rowTitle, CURRENT_BODY, '', 0, {
		[ statusKey ]: 'Done',
	} );

	return { collection, fields, row, statusKey };
}

async function deleteRowWithHistory( requestUtils, fixture ) {
	if ( ! fixture ) {
		return;
	}
	await deleteIfCreated( requestUtils, fixture.row.id );
	await deleteIfCreated( requestUtils, fixture.collection.id );
	for ( const field of fixture.fields ) {
		await deleteRestPath(
			requestUtils,
			`/wp/v2/crtxt_fields/${ field.id }`
		);
	}
}

/**
 * Opens a document, selects its oldest revision and switches the sidebar to
 * the Revision tab.
 *
 * @param {Object} admin      Playwright admin helper.
 * @param {Object} page       Playwright page.
 * @param {number} documentId Document to open.
 */
async function openOldestRevisionProperties( admin, page, documentId ) {
	await admin.visitAdminPage(
		'admin.php',
		`page=cortext&p=/${ documentId }`
	);
	await page.waitForFunction(
		( postId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			postId,
		documentId,
		{ timeout: 15_000 }
	);
	await page
		.locator( '.cortext-document-actions' )
		.getByRole( 'button', { name: 'History' } )
		.click();
	const panel = page.locator( '.cortext-revision-history' );
	await expect( panel ).toBeVisible();
	await selectRevision(
		page,
		panel
			.locator( '.cortext-revision-history__button' )
			.filter( { hasNotText: 'Current' } )
			.last()
	);

	const header = page.locator( '.cortext-revisions-header' );
	await expect( header ).toBeVisible();
	await header.getByRole( 'button', { name: 'Revision properties' } ).click();

	const restoreChanges = page
		.locator( '.cortext-document-inspector .components-panel__body' )
		.filter( { hasText: 'Restoring will change' } );
	return { header, restoreChanges };
}

async function restoreSelectedRevision( page, header ) {
	await header.getByRole( 'button', { name: 'Restore revision' } ).click();
	await page
		.getByRole( 'dialog' )
		.getByRole( 'button', { name: 'Restore', exact: true } )
		.click();
}

test.describe( 'Visual revision history', () => {
	test( 'preview an older revision and restore it from the shell', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		let currentCoverMedia;
		let oldCoverMedia;

		try {
			oldCoverMedia = await uploadCoverMedia(
				requestUtils,
				`history-cover-old-${ SUFFIX }.png`
			);
			currentCoverMedia = await uploadCoverMedia(
				requestUtils,
				`history-cover-current-${ SUFFIX }.png`
			);
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: SEED_TITLE,
					content: paragraph( SEED_BODY ),
					status: 'private',
				},
			} );

			// The app throttles rapid autosave revisions. The fixture uses the
			// same scoped bypass as restore so the test can create two immediate
			// snapshots without waiting for the production throttle window.
			updateDocumentWithRevisionBypass(
				createdPage.id,
				OLD_TITLE,
				OLD_BODY,
				OLD_ICON,
				oldCoverMedia.id
			);
			await delay( 1100 );
			updateDocumentWithRevisionBypass(
				createdPage.id,
				CURRENT_TITLE,
				CURRENT_BODY,
				CURRENT_ICON,
				currentCoverMedia.id
			);

			const historyRequests = [];
			page.on( 'request', ( request ) => {
				const url = decodeURIComponent( request.url() );
				if (
					url.includes(
						`/crtxt_documents/${ createdPage.id }/revisions`
					)
				) {
					historyRequests.push( url );
				}
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				createdPage.id,
				{ timeout: 15_000 }
			);

			const currentSidebarRow = sidebarRowForTitle( page, CURRENT_TITLE );
			await expect( currentSidebarRow ).toBeVisible();
			await expect
				.poll( () => readSidebarEmojiIcon( page, CURRENT_TITLE ) )
				.toBe( CURRENT_ICON_VALUE );

			// History loads when its panel opens, not with the document.
			expect( historyRequests ).toHaveLength( 0 );

			// Open the history panel from the editor top bar.
			await page
				.locator( '.cortext-document-actions' )
				.getByRole( 'button', { name: 'History' } )
				.click();

			const panel = page.locator( '.cortext-revision-history' );
			await expect( panel ).toBeVisible();
			const canvas = page.frameLocator( '[name="editor-canvas"]' );

			const currentVersion = panel
				.locator( '.cortext-revision-history__button' )
				.filter( { hasText: 'Current' } )
				.first();
			await expect( currentVersion ).toBeVisible();

			const historicalRevisions = panel
				.locator( '.cortext-revision-history__button' )
				.filter( { hasNotText: 'Current' } );
			await selectRevision( page, historicalRevisions.first() );

			const header = page.locator( '.cortext-revisions-header' );
			await expect( header ).toBeVisible();
			await expect(
				canvas.locator( '.cortext-canvas__editor' )
			).toContainText( CURRENT_BODY );
			// A preview is read-only, so the cover offers nothing to edit.
			await expect(
				canvas.locator( '.cortext-document-cover-block__controls' )
			).toHaveCount( 0 );
			await expect(
				canvas.locator( '.cortext-document-cover-block__image' )
			).toHaveAttribute(
				'src',
				new RegExp( `history-cover-current-${ SUFFIX }` )
			);
			await expect(
				canvas.locator(
					'.cortext-document-cover-block.is-revision-modified'
				)
			).toBeVisible();
			await expect(
				canvas.locator(
					'.cortext-document-icon-block.is-revision-modified'
				)
			).toBeVisible();
			// Changed body blocks get their diff class from the editor package.
			await expect(
				canvas
					.locator(
						'[data-type="core/paragraph"][class*="is-revision-"]'
					)
					.first()
			).toBeVisible();

			// Selecting a revision drops the canvas into read-only revisions
			// mode and swaps the top bar for the revisions header.
			const previousRevision = historicalRevisions.nth( 1 );
			await expect( previousRevision ).toBeVisible();
			await selectRevision( page, previousRevision );

			await expect( header ).toBeVisible();
			await expect(
				canvas.locator( '.cortext-document-cover-block__image' )
			).toHaveAttribute(
				'src',
				new RegExp( `history-cover-old-${ SUFFIX }` )
			);

			// The revision inspector carries the identity the revision held, so
			// pages without property fields still get a populated tab.
			await header
				.getByRole( 'button', { name: 'Revision properties' } )
				.click();
			const revisionInspector = page.locator(
				'.cortext-document-inspector'
			);
			await expect( revisionInspector ).toContainText( 'Identity' );
			await expect(
				revisionInspector.locator(
					'.cortext-document-inspector__featured-image-preview img'
				)
			).toHaveAttribute(
				'src',
				new RegExp( `history-cover-old-${ SUFFIX }` )
			);

			await page
				.locator( '.cortext-revisions-header' )
				.getByRole( 'button', { name: 'Revision history' } )
				.click();

			await header
				.getByRole( 'button', { name: 'Restore revision' } )
				.click();

			await page
				.getByRole( 'dialog' )
				.getByRole( 'button', { name: 'Restore', exact: true } )
				.click();

			// The live document rolls back to the older revision.
			await expect
				.poll( async () => {
					const restored = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ createdPage.id }`,
						params: { context: 'edit' },
					} );
					return restored.title.raw;
				} )
				.toBe( OLD_TITLE );

			const restored = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ createdPage.id }`,
				params: { context: 'edit' },
			} );
			expect( restored.content.raw ).toContain( OLD_BODY );

			await expect( header ).toBeHidden();
			await expect(
				canvas.locator( '.cortext-canvas__editor' )
			).toContainText( OLD_BODY );
			await expect(
				canvas.locator( '.cortext-canvas__editor' )
			).not.toContainText( CURRENT_BODY );

			const restoredSidebarRow = sidebarRowForTitle( page, OLD_TITLE );
			await expect( restoredSidebarRow ).toBeVisible();
			await expect
				.poll( () => readSidebarEmojiIcon( page, OLD_TITLE ) )
				.toBe( OLD_ICON_VALUE );

			// The pre-restore (CURRENT) version stays available in history so
			// the restore is reversible.
			await expect
				.poll( async () => {
					const history = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ createdPage.id }/revisions`,
						params: { context: 'edit', per_page: 100 },
					} );
					return history.some(
						( revision ) => revision.title.raw === CURRENT_TITLE
					);
				} )
				.toBe( true );

			// The restored state also becomes the latest historical revision;
			// otherwise reopening history starts from the pre-restore snapshot.
			await expect
				.poll( async () => {
					const history = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ createdPage.id }/revisions`,
						params: { context: 'edit', per_page: 100 },
					} );
					return history[ 0 ]?.title.raw;
				} )
				.toBe( OLD_TITLE );

			// Re-selecting the newest revisions after restore should still load
			// real revision records. This catches stale core-data caches that
			// leave the current/previous previews blank after a restore.
			if ( ! ( await panel.isVisible() ) ) {
				await page
					.locator( '.cortext-document-actions' )
					.getByRole( 'button', { name: 'History' } )
					.click();
				await expect( panel ).toBeVisible();
			}

			const revisionButtons = panel
				.locator( '.cortext-revision-history__button' )
				.filter( { hasNotText: 'Current' } );
			await expect
				.poll( async () => revisionButtons.count() )
				.toBeGreaterThan( 1 );

			await selectRevision( page, revisionButtons.first() );
			await expect( header ).toBeVisible();
			await expect(
				canvas.locator( '.cortext-canvas__editor' )
			).toContainText( OLD_BODY );
			// The title block reads a different revisions list than the body,
			// and both revisions the restore created must be in it.
			await expect( canvas.locator( '.wp-block-post-title' ) ).toHaveText(
				OLD_TITLE
			);
			await expect(
				canvas.locator( '.cortext-document-cover-block__image' )
			).toHaveAttribute(
				'src',
				new RegExp( `history-cover-old-${ SUFFIX }` )
			);

			await selectRevision( page, revisionButtons.nth( 1 ) );
			await expect(
				canvas.locator( '.cortext-canvas__editor' )
			).toContainText( CURRENT_BODY );
			await expect( canvas.locator( '.wp-block-post-title' ) ).toHaveText(
				CURRENT_TITLE
			);
			await expect(
				canvas.locator( '.cortext-document-cover-block__image' )
			).toHaveAttribute(
				'src',
				new RegExp( `history-cover-current-${ SUFFIX }` )
			);
		} finally {
			await deleteIfCreated( requestUtils, createdPage?.id );
			await deleteRestPath(
				requestUtils,
				currentCoverMedia && `/wp/v2/media/${ currentCoverMedia.id }`
			);
			await deleteRestPath(
				requestUtils,
				oldCoverMedia && `/wp/v2/media/${ oldCoverMedia.id }`
			);
		}
	} );

	test( 'lists the property values a restore would change', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let fixture;

		try {
			fixture = await createRowWithHistory( requestUtils );
			const { header, restoreChanges } =
				await openOldestRevisionProperties(
					admin,
					page,
					fixture.row.id
				);

			// Only Status differs between the row and the selected revision.
			await expect(
				restoreChanges.getByRole( 'button', {
					name: 'Restoring will change (1)',
				} )
			).toBeVisible();
			const statusChange = restoreChanges
				.locator( '.cortext-revision-properties__field' )
				.filter( { hasText: 'Status' } );
			await expect( statusChange.locator( 'del' ) ).toHaveText( 'Done' );
			await expect( statusChange.locator( 'ins' ) ).toHaveText( 'Todo' );

			// The restore then does what the list announced.
			await restoreSelectedRevision( page, header );
			await expect
				.poll( async () => {
					const restored = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.row.id }`,
						params: { context: 'edit' },
					} );
					return restored.meta[ fixture.statusKey ];
				} )
				.toBe( 'Todo' );
		} finally {
			await deleteRowWithHistory( requestUtils, fixture );
		}
	} );

	test( 'announces no property changes for a revision without metadata', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let fixture;

		try {
			fixture = await createRowWithHistory( requestUtils );
			// Strip the marker so the oldest revision reads like one stored
			// before metadata was revisioned.
			const revisions = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.row.id }/revisions`,
				params: { context: 'edit', _fields: 'id' },
			} );
			const oldestId = Math.min(
				...revisions.map( ( revision ) => revision.id )
			);
			runWpCli( [
				'eval',
				`delete_metadata( 'post', ${ oldestId }, '_cortext_revision_meta' );`,
			] );

			const { header, restoreChanges } =
				await openOldestRevisionProperties(
					admin,
					page,
					fixture.row.id
				);

			await expect(
				restoreChanges.getByRole( 'button', {
					name: 'Restoring will change (0)',
				} )
			).toBeVisible();
			await expect( restoreChanges ).toContainText(
				'This version predates property history'
			);

			// Content comes back; the row keeps its current Status.
			await restoreSelectedRevision( page, header );
			await expect
				.poll( async () => {
					const restored = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.row.id }`,
						params: { context: 'edit' },
					} );
					return restored.content.raw.includes( OLD_BODY );
				} )
				.toBe( true );
			const restored = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.row.id }`,
				params: { context: 'edit' },
			} );
			expect( restored.meta[ fixture.statusKey ] ).toBe( 'Done' );
		} finally {
			await deleteRowWithHistory( requestUtils, fixture );
		}
	} );
} );
