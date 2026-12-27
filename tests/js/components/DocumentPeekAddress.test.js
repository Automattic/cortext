/**
 * The peek in the address: DocumentPeekProvider against a real router, so
 * writes land in history and Back, Forward and reloads drive the peek.
 */
import { act, render, waitFor } from '@testing-library/react';
import {
	Outlet,
	RouterProvider,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from '@tanstack/react-router';
import { useEffect, useState } from '@wordpress/element';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

import apiFetch from '@wordpress/api-fetch';
import {
	DocumentPeekProvider,
	useDocumentPeekActions,
	useDocumentPeekState,
	useDocumentPeekSurface,
} from '../../../src/components/DocumentPeekProvider';
import { ActiveEditorProvider } from '../../../src/components/ActiveEditorContext';
import {
	carryPinnedPeek,
	stringifySearch,
} from '../../../src/router/peekSearch';
import { notifyDocumentTrashChanged } from '../../../src/hooks/documentTrashInvalidation';

const DOCUMENTS = {
	838: { slug: 'launch-plan', traitIds: [ 7, 8 ] },
	839: { slug: 'budget', traitIds: [ 7 ] },
	840: { slug: 'old-notes', traitIds: [ 7 ], status: 'trash' },
};

let harness;
let router;
let setPageTables;

function Probe() {
	harness = {
		state: useDocumentPeekState(),
		actions: useDocumentPeekActions(),
		surface: useDocumentPeekSurface(),
	};
	return null;
}

// Stands in for a CollectionDataViews table on the page.
function Table( { source } ) {
	const { registerPeekSource } = useDocumentPeekActions();
	useEffect(
		() => registerPeekSource( source ),
		[ registerPeekSource, source ]
	);
	return null;
}

function renderApp( initialEntry, { tables = [] } = {} ) {
	const rootRoute = createRootRoute( {
		component: () => (
			<ActiveEditorProvider>
				<DocumentPeekProvider>
					<Probe />
					<Outlet />
				</DocumentPeekProvider>
			</ActiveEditorProvider>
		),
		search: { middlewares: [ carryPinnedPeek ] },
	} );
	const splatRoute = createRoute( {
		getParentRoute: () => rootRoute,
		path: '$',
		component: function Page() {
			const [ pageTables, setTables ] = useState( tables );
			setPageTables = setTables;
			return pageTables.map( ( source ) => (
				<Table key={ source.collectionId } source={ source } />
			) );
		},
	} );
	router = createRouter( {
		routeTree: rootRoute.addChildren( [ splatRoute ] ),
		history: createMemoryHistory( { initialEntries: [ initialEntry ] } ),
		stringifySearch,
	} );
	render( <RouterProvider router={ router } /> );
}

function address() {
	const { pathname, search } = router.history.location;
	return decodeURIComponent( pathname + search );
}

function makeSource( collectionId, rows = [] ) {
	return {
		collectionId,
		getRowList: () => rows,
		refresh: jest.fn(),
	};
}

async function settle() {
	await act( async () => {
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
	} );
}

async function openSide( id = 838, extra = {} ) {
	await act( async () => {
		harness.actions.openDocument( {
			id,
			slug: DOCUMENTS[ id ].slug,
			postType: 'crtxt_document',
			collectionId: 7,
			preferredMode: 'side',
			...extra,
		} );
	} );
	await settle();
}

beforeAll( () => {
	// The router resets the scroll on navigation, which jsdom doesn't do.
	window.scrollTo = jest.fn();
} );

beforeEach( () => {
	harness = null;
	apiFetch.mockReset();
	apiFetch.mockImplementation( ( { path } ) => {
		const locator = path.match( /^\/cortext\/v1\/documents\/(\d+)$/ );
		if ( locator ) {
			const doc = DOCUMENTS[ locator[ 1 ] ];
			return doc
				? Promise.resolve( {
						rest_base: 'crtxt_documents',
						trait_ids: doc.traitIds,
				  } )
				: Promise.reject( { code: 'cortext_document_not_found' } );
		}
		const template = path.match( /^\/wp\/v2\/crtxt_templates\/(\d+)/ );
		if ( template ) {
			return Number( template[ 1 ] ) === 318
				? Promise.resolve( {
						id: 318,
						meta: {
							cortext_template_kind: 'row',
							cortext_template_collection_id: 8,
						},
				  } )
				: Promise.reject( { code: 'rest_post_invalid_id' } );
		}
		const record = path.match( /^\/wp\/v2\/crtxt_documents\/(\d+)/ );
		const id = Number( record[ 1 ] );
		if ( ! DOCUMENTS[ id ] ) {
			return Promise.reject( { code: 'rest_post_invalid_id' } );
		}
		return Promise.resolve( {
			id,
			slug: DOCUMENTS[ id ].slug,
			status: DOCUMENTS[ id ].status ?? 'private',
			type: 'crtxt_document',
		} );
	} );
} );

describe( 'the peek in the address', () => {
	it( 'adds a step when opening and closing, and replaces it for modes', async () => {
		renderApp( '/projects-7' );
		await settle();
		const start = router.history.length;

		await openSide();
		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
		expect( router.history.length ).toBe( start + 1 );

		await act( async () => {
			harness.actions.requestMode( 'modal' );
		} );
		await settle();
		expect( address() ).toBe( '/projects-7?peek=center:launch-plan-838' );
		expect( router.history.length ).toBe( start + 1 );

		await act( async () => {
			await harness.actions.closeDocument();
		} );
		await settle();
		expect( address() ).toBe( '/projects-7' );
		expect( router.history.length ).toBe( start + 2 );
		expect( harness.state.peek ).toBeNull();
	} );

	it( 'replaces the step when moving to the next row', async () => {
		renderApp( '/projects-7' );
		await settle();
		const rows = [
			{ id: 838, slug: 'launch-plan' },
			{ id: 839, slug: 'budget' },
		];
		await openSide( 838, { source: makeSource( 7, rows ) } );
		const length = router.history.length;

		await act( async () => {
			harness.surface.goToAdjacentDocument( 1 );
		} );
		await settle();

		expect( address() ).toBe( '/projects-7?peek=side:budget-839' );
		expect( router.history.length ).toBe( length );
	} );

	it( 'closes on Back after saving, and opens again on Forward', async () => {
		renderApp( '/projects-7' );
		await settle();
		const source = makeSource( 7 );
		await openSide( 838, { source } );
		const flush = jest.fn().mockResolvedValue( true );
		act( () => {
			harness.surface.setDetailApi( {
				flush,
				discard: jest.fn(),
				hasPendingEdits: () => true,
			} );
		} );

		await act( async () => {
			router.history.back();
		} );
		await settle();
		expect( flush ).toHaveBeenCalled();
		expect( source.refresh ).toHaveBeenCalled();
		expect( harness.state.peek ).toBeNull();
		expect( address() ).toBe( '/projects-7' );

		act( () => harness.surface.setDetailApi( null ) );
		await act( async () => {
			router.history.forward();
		} );
		await settle();
		expect( harness.state.peek ).toMatchObject( {
			docId: 838,
			mode: 'side',
			collectionId: 7,
		} );
		// Reopened from memory, without fetching the document.
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'keeps the peek when Back cannot save, and closes it on Retry', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		const flush = jest
			.fn()
			.mockResolvedValueOnce( false )
			.mockResolvedValue( true );
		act( () => {
			harness.surface.setDetailApi( {
				flush,
				discard: jest.fn(),
				hasPendingEdits: () => true,
			} );
		} );

		await act( async () => {
			router.history.back();
		} );
		await settle();
		expect( harness.state.peek?.docId ).toBe( 838 );
		expect( harness.surface.saveError ).toBeTruthy();
		const length = router.history.length;

		await act( async () => {
			harness.surface.retryPendingTransition();
		} );
		await settle();
		expect( harness.state.peek ).toBeNull();
		expect( address() ).toBe( '/projects-7' );
		expect( router.history.length ).toBe( length );
	} );

	it( "rebuilds a peek with the page's table on reload", async () => {
		const table = makeSource( 8 );
		renderApp( '/tasks-8?peek=side:launch-plan-838', {
			tables: [ table ],
		} );

		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );
		expect( harness.state.peek ).toMatchObject( {
			docId: 838,
			slug: 'launch-plan',
			postType: 'crtxt_document',
			collectionId: 8,
			mode: 'side',
		} );
		expect( harness.state.peek.source ).toBe( table );
		expect( address() ).toBe( '/tasks-8?peek=side:launch-plan-838' );
	} );

	it( "rebuilds a template peek over its collection, without the page's table", async () => {
		const table = makeSource( 8 );
		renderApp( '/tasks-8?peek=side:templates/318', {
			tables: [ table ],
		} );

		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );
		expect( harness.state.peek ).toMatchObject( {
			docId: 318,
			postType: 'crtxt_template',
			collectionId: 8,
			mode: 'side',
		} );
		// A template isn't one of the table's rows: no previous and next, no
		// refreshes, and its mode isn't the view's.
		expect( harness.state.peek.source ).toBeNull();
		expect( address() ).toBe( '/tasks-8?peek=side:templates/318' );
	} );

	it( 'opens a template centered, and a row on the side, unless asked otherwise', async () => {
		renderApp( '/tasks-8' );
		await waitFor( () => expect( harness ).toBeTruthy() );

		await act( async () => {
			harness.actions.openDocument( {
				id: 318,
				postType: 'crtxt_template',
				collectionId: 8,
			} );
		} );
		await settle();
		expect( harness.state.peek ).toMatchObject( {
			docId: 318,
			mode: 'modal',
		} );
		expect( address() ).toBe( '/tasks-8?peek=center:templates/318' );

		await act( async () => harness.actions.closeDocument() );
		await settle();
		await act( async () => {
			harness.actions.openDocument( {
				id: 839,
				slug: 'budget',
				postType: 'crtxt_document',
				collectionId: 7,
			} );
		} );
		await settle();
		expect( harness.state.peek ).toMatchObject( {
			docId: 839,
			mode: 'side',
		} );
	} );

	it( 'drops a template peek whose template is gone', async () => {
		renderApp( '/tasks-8?peek=side:templates/999' );

		await waitFor( () => expect( address() ).toBe( '/tasks-8' ) );
		expect( harness.state.peek ).toBeNull();
	} );

	it( 'opens a centered peek from a link', async () => {
		renderApp( '/somewhere-1?peek=center:launch-plan-838' );

		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );
		expect( harness.state.peek ).toMatchObject( {
			docId: 838,
			mode: 'modal',
		} );
	} );

	it( "uses the page's collection, then its table once it mounts", async () => {
		renderApp( '/tasks-8?peek=side:launch-plan-838' );

		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );
		expect( harness.state.peek ).toMatchObject( {
			collectionId: 8,
			source: null,
		} );

		const table = makeSource( 8 );
		await act( async () => setPageTables( [ table ] ) );
		expect( harness.state.peek ).toMatchObject( {
			collectionId: 8,
			source: table,
		} );
	} );

	it( "falls back to the document's first collection without a source", async () => {
		renderApp( '/somewhere-1?peek=side:launch-plan-838' );

		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );
		expect( harness.state.peek ).toMatchObject( {
			collectionId: 7,
			source: null,
		} );
	} );

	it( 'moves a stale slug to the current one', async () => {
		renderApp( '/somewhere-1?peek=side:old-name-838' );

		await waitFor( () =>
			expect( address() ).toBe( '/somewhere-1?peek=side:launch-plan-838' )
		);
		expect( harness.state.peek?.docId ).toBe( 838 );
	} );

	it( 'drops a peek whose document is gone', async () => {
		renderApp( '/somewhere-1?peek=side:missing-999' );

		await waitFor( () => expect( address() ).toBe( '/somewhere-1' ) );
		expect( harness.state.peek ).toBeNull();
	} );

	it( 'drops a peek that is not one document', async () => {
		renderApp( '/somewhere-1?peek=side:trash' );

		await waitFor( () => expect( address() ).toBe( '/somewhere-1' ) );
		expect( harness.state.peek ).toBeNull();
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'opens the last of several peeks', async () => {
		renderApp(
			'/somewhere-1?peek=side:launch-plan-838&peek=center:budget-839'
		);

		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );
		expect( harness.state.peek ).toMatchObject( {
			docId: 839,
			mode: 'modal',
		} );
	} );

	it( 'closes the peek when moving to another page', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();

		await act( async () => {
			router.navigate( { to: '/$', params: { _splat: 'other-9' } } );
		} );
		await settle();

		expect( address() ).toBe( '/other-9' );
		expect( harness.state.peek ).toBeNull();
	} );

	it( 'carries a pinned side peek to another page', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		act( () => harness.surface.togglePin() );

		await act( async () => {
			router.navigate( { to: '/$', params: { _splat: 'other-9' } } );
		} );
		await settle();

		expect( address() ).toBe( '/other-9?peek=side:launch-plan-838' );
		expect( harness.state.peek?.docId ).toBe( 838 );
		expect( harness.state.isPinned ).toBe( true );
	} );

	it( 'keeps the peek open when Forward follows Back before the save ends', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		let finishSave;
		const flush = jest.fn(
			() => new Promise( ( resolve ) => ( finishSave = resolve ) )
		);
		act( () => {
			harness.surface.setDetailApi( {
				flush,
				discard: jest.fn(),
				hasPendingEdits: () => true,
			} );
		} );

		await act( async () => {
			router.history.back();
		} );
		await settle();
		await act( async () => {
			router.history.forward();
		} );
		await settle();
		await act( async () => finishSave( true ) );
		await settle();

		expect( flush ).toHaveBeenCalledTimes( 1 );
		expect( harness.state.peek?.docId ).toBe( 838 );
		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
	} );

	it( 'reopens a peek that was leaving for full screen when Back comes first', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();

		// No route swap runs in jsdom, so the peek stays on its way out.
		await act( async () => {
			harness.actions.requestMode( 'full' );
		} );
		await settle();
		expect( harness.state.peek?.isExiting ).toBe( true );

		await act( async () => {
			router.history.back();
		} );
		await settle();
		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
		expect( harness.state.peek ).toMatchObject( { docId: 838 } );
		expect( harness.state.peek.isExiting ).toBeUndefined();

		await act( async () => {
			router.history.back();
		} );
		await settle();
		expect( harness.state.peek ).toBeNull();
	} );

	it( 'checks a removed document again when Back returns to its peek', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide( 840 );
		await act( async () => {
			await harness.actions.closeDocument();
		} );
		await settle();

		// The row goes to the Trash (the fixture already answers that way).
		act( () => notifyDocumentTrashChanged() );
		await act( async () => {
			router.history.back();
		} );

		await waitFor( () => expect( address() ).toBe( '/projects-7' ) );
		expect( harness.state.peek ).toBeNull();
		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/cortext/v1/documents/840',
			} )
		);
	} );

	it( 'moves the peek into the page address when going full screen', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		act( () => harness.surface.togglePin() );

		await act( async () => {
			harness.actions.requestMode( 'full' );
		} );
		await settle();

		expect( address() ).toBe(
			'/launch-plan-838?collection=7&collectionRow=838'
		);
	} );
} );

describe( 'a peek opened over another', () => {
	async function openTemplateOver( extra = {} ) {
		await act( async () => {
			harness.actions.openDocument( {
				id: 318,
				postType: 'crtxt_template',
				collectionId: 8,
				preferredMode: 'modal',
				over: true,
				...extra,
			} );
		} );
		await settle();
	}

	it( 'opens in its own mode and goes back to the peek under it on close', async () => {
		const table = makeSource( 7 );
		renderApp( '/projects-7', { tables: [ table ] } );
		await settle();
		await openSide( 838, { source: table } );

		await openTemplateOver();
		expect( harness.state.peek ).toMatchObject( {
			docId: 318,
			mode: 'modal',
		} );
		expect( address() ).toBe(
			'/projects-7?peek=side:launch-plan-838&peek=center:templates/318'
		);

		await act( async () => {
			await harness.actions.closeDocument();
		} );
		await settle();
		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
		expect( harness.state.peek ).toMatchObject( {
			docId: 838,
			mode: 'side',
			source: table,
		} );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'goes back to the peek under it on Back', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		await openTemplateOver();

		await act( async () => {
			router.history.back();
		} );
		await settle();

		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
		expect( harness.state.peek ).toMatchObject( {
			docId: 838,
			mode: 'side',
		} );
	} );

	it( 'takes the place of a peek of its own kind, keeping the way back', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		const back = { label: 'Templates', onBack: jest.fn() };
		await openTemplateOver( { back } );

		await act( async () => {
			harness.actions.openDocument( {
				id: 319,
				postType: 'crtxt_template',
				collectionId: 8,
				preferredMode: 'modal',
				over: true,
			} );
		} );
		await settle();

		expect( address() ).toBe(
			'/projects-7?peek=side:launch-plan-838&peek=center:templates/319'
		);
		expect( harness.state.peek.back ).toBe( back );
	} );

	it( 'opens the peek under one that is gone', async () => {
		renderApp(
			'/projects-7?peek=side:launch-plan-838&peek=center:templates/999'
		);

		await waitFor( () =>
			expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' )
		);
		await waitFor( () =>
			expect( harness.state.peek ).toMatchObject( { docId: 838 } )
		);
	} );

	it( 'keeps the mode of a peek of its own kind it replaces', async () => {
		renderApp( '/tasks-8?peek=side:templates/318' );
		await waitFor( () => expect( harness?.state.peek ).toBeTruthy() );

		await act( async () => {
			harness.actions.openDocument( {
				id: 319,
				postType: 'crtxt_template',
				collectionId: 8,
				over: true,
			} );
		} );
		await settle();

		expect( harness.state.peek ).toMatchObject( {
			docId: 319,
			mode: 'side',
		} );
		expect( address() ).toBe( '/tasks-8?peek=side:templates/319' );
	} );

	it( 'opens the peek under it from the address after a reload', async () => {
		renderApp(
			'/projects-7?peek=side:launch-plan-838&peek=center:templates/318'
		);
		await waitFor( () =>
			expect( harness?.state.peek ).toMatchObject( { docId: 318 } )
		);

		await act( async () => {
			await harness.actions.closeDocument();
		} );
		await waitFor( () =>
			expect( harness.state.peek ).toMatchObject( {
				docId: 838,
				mode: 'side',
			} )
		);
		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
	} );

	it( 'keeps the way back when it opens after a request, as a new template does', async () => {
		renderApp( '/projects-7' );
		await settle();
		const back = { label: 'Templates', onBack: jest.fn() };

		// Outside a click (and outside act, which would batch it), the
		// address can land before the state.
		global.IS_REACT_ACT_ENVIRONMENT = false;
		try {
			harness.actions.openDocument( {
				id: 318,
				postType: 'crtxt_template',
				collectionId: 8,
				preferredMode: 'modal',
				over: true,
				back,
			} );
			await waitFor( () =>
				expect( address() ).toBe(
					'/projects-7?peek=center:templates/318'
				)
			);
			await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
		} finally {
			global.IS_REACT_ACT_ENVIRONMENT = true;
		}

		expect( address() ).toBe( '/projects-7?peek=center:templates/318' );
		expect( harness.state.peek.back ).toBe( back );
	} );

	it( 'saves, closes and goes back to the list it came from', async () => {
		renderApp( '/projects-7' );
		await settle();
		await openSide();
		const onBack = jest.fn();
		await openTemplateOver( {
			back: { label: 'Templates', onBack },
		} );
		const flush = jest
			.fn()
			.mockResolvedValueOnce( false )
			.mockResolvedValue( true );
		act( () => {
			harness.surface.setDetailApi( {
				flush,
				discard: jest.fn(),
				hasPendingEdits: () => true,
			} );
		} );

		await act( async () => {
			await harness.surface.goBack();
		} );
		expect( onBack ).not.toHaveBeenCalled();
		expect( harness.state.peek ).toMatchObject( { docId: 318 } );

		await act( async () => {
			await harness.surface.retryPendingTransition();
		} );
		await settle();
		expect( onBack ).toHaveBeenCalledTimes( 1 );
		expect( harness.state.peek ).toMatchObject( { docId: 838 } );
		expect( address() ).toBe( '/projects-7?peek=side:launch-plan-838' );
	} );
} );
