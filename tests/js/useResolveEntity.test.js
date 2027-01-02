/**
 * Tests for `src/router/useResolveEntity.js`: the document URI resolver,
 * URI builders, and `parseIdFromUri` extractor. `@wordpress/api-fetch` is
 * mocked so each case controls the REST responses. The locator and the record
 * have a mock each, because the hook asks for both at once.
 */

import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { notifyDocumentLocatorChanged } from '../../src/hooks/documentLocatorInvalidation';
import {
	computeDocumentUri,
	isSettingsUri,
	parseIdFromUri,
	useResolveDocument,
} from '../../src/router/useResolveEntity';

const locatorFetch = jest.fn();
const recordFetch = jest.fn();

beforeEach( () => {
	const notFound = { data: { status: 404 } };
	locatorFetch.mockReset().mockRejectedValue( notFound );
	recordFetch.mockReset().mockRejectedValue( notFound );
	apiFetch
		.mockReset()
		.mockImplementation( ( options ) =>
			options.path.startsWith( '/cortext/v1/documents/' )
				? locatorFetch( options )
				: recordFetch( options )
		);
} );

describe( 'parseIdFromUri', () => {
	it( 'extracts a bare numeric id', () => {
		expect( parseIdFromUri( '42' ) ).toBe( 42 );
	} );

	it( 'extracts the trailing id from a slug-prefixed uri', () => {
		expect( parseIdFromUri( 'about-us-42' ) ).toBe( 42 );
	} );

	it( 'takes the last numeric chunk when the slug itself ends in digits', () => {
		expect( parseIdFromUri( 'v2-42' ) ).toBe( 42 );
	} );

	it( 'returns null for an empty uri', () => {
		expect( parseIdFromUri( '' ) ).toBeNull();
	} );

	it( 'returns null for a uri without a trailing id', () => {
		expect( parseIdFromUri( 'about-us' ) ).toBeNull();
	} );

	it( 'returns null for a nullish uri', () => {
		expect( parseIdFromUri( undefined ) ).toBeNull();
		expect( parseIdFromUri( null ) ).toBeNull();
	} );
} );

describe( 'isSettingsUri', () => {
	it( 'recognizes the Settings landing route', () => {
		expect( isSettingsUri( 'settings' ) ).toBe( true );
	} );

	it( 'recognizes Settings child routes', () => {
		expect( isSettingsUri( 'settings/import' ) ).toBe( true );
	} );

	it( 'ignores lookalike document uris', () => {
		expect( isSettingsUri( 'settings-42' ) ).toBe( false );
		expect( isSettingsUri( 'about-us-42' ) ).toBe( false );
		expect( isSettingsUri( '' ) ).toBe( false );
	} );
} );

describe( 'useResolveDocument', () => {
	// Drops what earlier tests opened: a changed locator isn't kept.
	beforeEach( () =>
		[ 42, 43, 96 ].forEach( ( id ) => notifyDocumentLocatorChanged( id ) )
	);

	describe( 'going back to a document', () => {
		const locator = ( id, traitIds = [] ) => ( {
			id,
			rest_base: 'crtxt_documents',
			trait_ids: traitIds,
		} );

		// Opens document 42 and then 43.
		async function openTwo() {
			locatorFetch
				.mockResolvedValueOnce( locator( 42, [ 7 ] ) )
				.mockResolvedValueOnce( locator( 43 ) );
			recordFetch
				.mockResolvedValueOnce( { id: 42, slug: 'recipes' } )
				.mockResolvedValueOnce( { id: 43, slug: 'trips' } );
			const hook = renderHook( ( { uri } ) => useResolveDocument( uri ), {
				initialProps: { uri: 'recipes-42' },
			} );
			const { result, rerender } = hook;
			await waitFor( () =>
				expect( result.current.isResolving ).toBe( false )
			);
			rerender( { uri: 'trips-43' } );
			await waitFor( () =>
				expect( result.current.entity?.id ).toBe( 43 )
			);
			return hook;
		}

		it( 'shows what it was at once, then what it is now', async () => {
			const { result, rerender } = await openTwo();
			locatorFetch.mockResolvedValueOnce( locator( 42, [ 8 ] ) );
			recordFetch.mockResolvedValueOnce( { id: 42, slug: 'dinners' } );
			rerender( { uri: 'recipes-42' } );

			expect( result.current ).toMatchObject( {
				id: 42,
				entity: { id: 42, slug: 'recipes' },
				traitIds: [ 7 ],
				isResolving: true,
				notFound: false,
			} );

			await waitFor( () =>
				expect( result.current.isResolving ).toBe( false )
			);
			expect( result.current.entity.slug ).toBe( 'dinners' );
			expect( result.current.traitIds ).toEqual( [ 8 ] );
			expect( locatorFetch ).toHaveBeenCalledTimes( 3 );
			expect( recordFetch ).toHaveBeenCalledTimes( 3 );
		} );

		it.each( [
			[ 404, false ],
			[ 403, true ],
		] )(
			'stops showing it when the server answers %i',
			async ( status, forbidden ) => {
				const { result, rerender } = await openTwo();
				locatorFetch.mockRejectedValueOnce( { data: { status } } );
				rerender( { uri: 'recipes-42' } );
				await waitFor( () =>
					expect( result.current.isResolving ).toBe( false )
				);

				expect( result.current ).toMatchObject( {
					entity: null,
					notFound: true,
					forbidden,
				} );
			}
		);

		it( 'keeps showing it when the check has no answer', async () => {
			const { result, rerender } = await openTwo();
			locatorFetch.mockRejectedValueOnce( new Error( 'offline' ) );
			rerender( { uri: 'recipes-42' } );
			await waitFor( () =>
				expect( result.current.isResolving ).toBe( false )
			);

			expect( result.current.entity.slug ).toBe( 'recipes' );
			expect( result.current.notFound ).toBe( false );
		} );

		it( 'waits for the server when its collections changed meanwhile', async () => {
			const { result, rerender } = await openTwo();
			act( () => notifyDocumentLocatorChanged( 42, [ 8 ] ) );
			rerender( { uri: 'recipes-42' } );

			expect( result.current.entity ).toBeNull();
			expect( result.current.isResolving ).toBe( true );
			await waitFor( () =>
				expect( result.current.isResolving ).toBe( false )
			);
		} );
	} );

	it( 'returns not-resolving immediately when uri is empty', () => {
		const { result } = renderHook( () => useResolveDocument( '' ) );

		expect( result.current ).toEqual( {
			entity: null,
			traitIds: [],
			inTree: true,
			isResolving: false,
			notFound: false,
			id: null,
		} );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'reports notFound for a non-empty uri with no extractable id', async () => {
		const { result } = renderHook( () => useResolveDocument( 'about-us' ) );

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current ).toEqual( {
			entity: null,
			traitIds: [],
			inTree: true,
			isResolving: false,
			notFound: true,
			id: null,
		} );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'reports a row as outside the page tree', async () => {
		locatorFetch.mockResolvedValueOnce( {
			id: 43,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			slug: 'dune',
			trait_ids: [ 12 ],
			in_tree: false,
		} );
		recordFetch.mockResolvedValueOnce( {
			id: 43,
			slug: 'dune',
			parent: 0,
			type: 'crtxt_document',
		} );

		const { result } = renderHook( () => useResolveDocument( 'dune-43' ) );

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current.traitIds ).toEqual( [ 12 ] );
		expect( result.current.inTree ).toBe( false );
	} );

	it( 'discovers rest_base via locator and fetches the record', async () => {
		locatorFetch.mockResolvedValueOnce( {
			id: 42,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			slug: 'about-us',
			trait_ids: [],
		} );
		recordFetch.mockResolvedValueOnce( {
			id: 42,
			slug: 'about-us',
			parent: 0,
			type: 'crtxt_document',
		} );

		const { result } = renderHook( () =>
			useResolveDocument( 'about-us-42' )
		);

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch.mock.calls[ 0 ][ 0 ].path ).toBe(
			'/cortext/v1/documents/42'
		);
		expect( apiFetch.mock.calls[ 1 ][ 0 ].path ).toMatch(
			/\/wp\/v2\/crtxt_documents\/42(?:\?|$)/
		);
		expect( result.current ).toEqual( {
			entity: {
				id: 42,
				slug: 'about-us',
				parent: 0,
				type: 'crtxt_document',
			},
			traitIds: [],
			inTree: true,
			isResolving: false,
			notFound: false,
			id: 42,
		} );
	} );

	it( 'reports a document the user cannot open as forbidden', async () => {
		locatorFetch.mockResolvedValueOnce( {
			id: 42,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [],
		} );
		recordFetch.mockRejectedValueOnce( {
			code: 'rest_forbidden_context',
			data: { status: 403 },
		} );

		const { result } = renderHook( () => useResolveDocument( '42' ) );

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		expect( result.current.notFound ).toBe( true );
		expect( result.current.forbidden ).toBe( true );
	} );

	it( 'keeps a missing document as not found', async () => {
		locatorFetch.mockRejectedValueOnce( {
			code: 'cortext_document_not_found',
			data: { status: 404 },
		} );

		const { result } = renderHook( () => useResolveDocument( '42' ) );

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		expect( result.current.notFound ).toBe( true );
		expect( result.current.forbidden ).toBe( false );
	} );

	it( 'exposes the parent trait ids for rows', async () => {
		locatorFetch.mockResolvedValueOnce( {
			id: 96,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			slug: 'demo-workspace',
			trait_ids: [ 7 ],
		} );
		recordFetch.mockResolvedValueOnce( {
			id: 96,
			slug: 'demo-workspace',
			parent: 0,
			type: 'crtxt_document',
		} );

		const { result } = renderHook( () =>
			useResolveDocument( 'demo-workspace-96' )
		);

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( apiFetch.mock.calls[ 1 ][ 0 ].path ).toMatch(
			/\/wp\/v2\/crtxt_documents\/96(?:\?|$)/
		);
		expect( result.current.traitIds ).toEqual( [ 7 ] );
	} );

	it( 'revalidates changed memberships without clearing the mounted document', async () => {
		let resolveRefreshedLocator;
		const refreshedLocator = new Promise( ( resolve ) => {
			resolveRefreshedLocator = resolve;
		} );
		const entity = {
			id: 96,
			slug: 'demo-workspace',
			parent: 0,
			type: 'crtxt_document',
		};
		locatorFetch.mockResolvedValueOnce( {
			id: 96,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [ 7, 8 ],
		} );
		recordFetch.mockResolvedValueOnce( entity );
		locatorFetch.mockReturnValueOnce( refreshedLocator );
		recordFetch.mockResolvedValueOnce( entity );

		const { result } = renderHook( () =>
			useResolveDocument( 'demo-workspace-96' )
		);
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		act( () => notifyDocumentLocatorChanged( 96, [ 8 ] ) );

		// The successful mutation response updates source context immediately,
		// while the same entity remains mounted during background validation.
		expect( result.current.entity ).toEqual( entity );
		expect( result.current.traitIds ).toEqual( [ 8 ] );
		expect( result.current.isResolving ).toBe( true );
		expect( locatorFetch ).toHaveBeenCalledTimes( 2 );
		expect( recordFetch ).toHaveBeenCalledTimes( 2 );

		act( () =>
			resolveRefreshedLocator( {
				id: 96,
				type: 'crtxt_document',
				rest_base: 'crtxt_documents',
				trait_ids: [ 8 ],
			} )
		);
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current.entity ).toEqual( entity );
		expect( result.current.traitIds ).toEqual( [ 8 ] );
		expect( locatorFetch ).toHaveBeenCalledTimes( 2 );
		expect( recordFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'keeps the mounted document when background locator validation fails', async () => {
		const entity = {
			id: 96,
			slug: 'demo-workspace',
			parent: 0,
			type: 'crtxt_document',
		};
		locatorFetch.mockResolvedValueOnce( {
			id: 96,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [ 7, 8 ],
		} );
		recordFetch.mockResolvedValueOnce( entity );
		locatorFetch.mockRejectedValueOnce(
			new Error( 'locator unavailable' )
		);

		const { result } = renderHook( () =>
			useResolveDocument( 'demo-workspace-96' )
		);
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		act( () => notifyDocumentLocatorChanged( 96, [ 8 ] ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current.entity ).toEqual( entity );
		expect( result.current.traitIds ).toEqual( [ 8 ] );
		expect( result.current.notFound ).toBe( false );
		expect( locatorFetch ).toHaveBeenCalledTimes( 2 );
		expect( recordFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'keeps the mounted document when its background entity fetch fails', async () => {
		const entity = {
			id: 96,
			slug: 'demo-workspace',
			parent: 0,
			type: 'crtxt_document',
		};
		locatorFetch.mockResolvedValueOnce( {
			id: 96,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [ 7, 8 ],
		} );
		recordFetch.mockResolvedValueOnce( entity );
		locatorFetch.mockResolvedValueOnce( {
			id: 96,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [ 8 ],
		} );
		recordFetch.mockRejectedValueOnce( new Error( 'entity unavailable' ) );

		const { result } = renderHook( () =>
			useResolveDocument( 'demo-workspace-96' )
		);
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		act( () => notifyDocumentLocatorChanged( 96, [ 8 ] ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current.entity ).toEqual( entity );
		expect( result.current.traitIds ).toEqual( [ 8 ] );
		expect( result.current.notFound ).toBe( false );
		expect( locatorFetch ).toHaveBeenCalledTimes( 2 );
		expect( recordFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'ignores a locator response that predates the membership change', async () => {
		let resolveStaleLocator;
		const staleLocator = new Promise( ( resolve ) => {
			resolveStaleLocator = resolve;
		} );
		const entity = {
			id: 96,
			slug: 'demo-workspace',
			parent: 0,
			type: 'crtxt_document',
		};
		locatorFetch.mockReturnValueOnce( staleLocator );
		locatorFetch.mockResolvedValueOnce( {
			id: 96,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [ 8 ],
		} );
		recordFetch
			.mockResolvedValueOnce( { ...entity, slug: 'old-name' } )
			.mockResolvedValueOnce( entity );

		const { result } = renderHook( () =>
			useResolveDocument( 'demo-workspace-96' )
		);
		expect( locatorFetch ).toHaveBeenCalledTimes( 1 );
		expect( recordFetch ).toHaveBeenCalledTimes( 1 );

		act( () => notifyDocumentLocatorChanged( 96, [ 8 ] ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		expect( result.current.traitIds ).toEqual( [ 8 ] );
		expect( locatorFetch ).toHaveBeenCalledTimes( 2 );
		expect( recordFetch ).toHaveBeenCalledTimes( 2 );

		await act( async () => {
			resolveStaleLocator( {
				id: 96,
				type: 'crtxt_document',
				rest_base: 'crtxt_documents',
				trait_ids: [ 7 ],
			} );
		} );

		expect( result.current.traitIds ).toEqual( [ 8 ] );
		// Neither the stale locator nor the record asked for with it is used.
		expect( result.current.entity ).toEqual( entity );
		expect( locatorFetch ).toHaveBeenCalledTimes( 2 );
		expect( recordFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'asks for the record without waiting for the locator', async () => {
		locatorFetch.mockReturnValueOnce( new Promise( () => {} ) );
		recordFetch.mockResolvedValueOnce( { id: 42, slug: 'about-us' } );

		const { result } = renderHook( () => useResolveDocument( '42' ) );
		await act( async () => {} );

		expect( recordFetch ).toHaveBeenCalledTimes( 1 );
		// The locator still decides whether there is a document to show.
		expect( result.current.isResolving ).toBe( true );
		expect( result.current.entity ).toBeNull();
	} );

	it( 'reads the record again when the locator names another rest_base', async () => {
		const record = { id: 42, slug: 'about-us', type: 'other' };
		locatorFetch.mockResolvedValueOnce( {
			id: 42,
			type: 'other',
			rest_base: 'others',
			trait_ids: [],
		} );
		recordFetch
			.mockRejectedValueOnce( { data: { status: 404 } } )
			.mockResolvedValueOnce( record );

		const { result } = renderHook( () => useResolveDocument( '42' ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( recordFetch.mock.calls[ 1 ][ 0 ].path ).toMatch(
			/^\/wp\/v2\/others\/42\?/
		);
		expect( result.current.entity ).toEqual( record );
		expect( result.current.notFound ).toBe( false );
	} );

	it( 'ignores the first document when another one is opened before it answers', async () => {
		let resolveFirstLocator;
		let resolveFirstRecord;
		const locator = ( id ) => ( {
			id,
			rest_base: 'crtxt_documents',
			trait_ids: [],
		} );
		locatorFetch
			.mockReturnValueOnce(
				new Promise( ( resolve ) => {
					resolveFirstLocator = resolve;
				} )
			)
			.mockResolvedValueOnce( locator( 43 ) );
		recordFetch
			.mockReturnValueOnce(
				new Promise( ( resolve ) => {
					resolveFirstRecord = resolve;
				} )
			)
			.mockResolvedValueOnce( { id: 43, slug: 'second' } );

		const { result, rerender } = renderHook(
			( { uri } ) => useResolveDocument( uri ),
			{ initialProps: { uri: 'first-42' } }
		);
		rerender( { uri: 'second-43' } );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		await act( async () => {
			resolveFirstRecord( { id: 42, slug: 'first' } );
			resolveFirstLocator( locator( 42 ) );
		} );

		expect( result.current.id ).toBe( 43 );
		expect( result.current.entity.slug ).toBe( 'second' );
	} );

	it( 'sets notFound when the locator rejects (id unknown or not a document)', async () => {
		locatorFetch.mockRejectedValueOnce( new Error( 'boom' ) );

		const { result } = renderHook( () =>
			useResolveDocument( 'broken-99' )
		);

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current.notFound ).toBe( true );
		expect( result.current.entity ).toBeNull();
		expect( locatorFetch ).toHaveBeenCalledTimes( 1 );
		expect( recordFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'sets notFound when the record fetch rejects after a successful locate', async () => {
		locatorFetch.mockResolvedValueOnce( {
			id: 42,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [],
			slug: 'about-us',
		} );
		recordFetch.mockRejectedValueOnce( new Error( 'no record' ) );

		const { result } = renderHook( () =>
			useResolveDocument( 'about-us-42' )
		);

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		expect( result.current.notFound ).toBe( true );
		expect( result.current.entity ).toBeNull();
	} );

	it( 'does not refetch when the uri rewrites to a canonical form for the same id', async () => {
		locatorFetch.mockResolvedValueOnce( {
			id: 42,
			type: 'crtxt_document',
			rest_base: 'crtxt_documents',
			trait_ids: [],
			slug: '',
		} );
		recordFetch.mockResolvedValueOnce( {
			id: 42,
			slug: '',
			parent: 0,
			type: 'crtxt_document',
		} );

		const { result, rerender } = renderHook(
			( { uri } ) => useResolveDocument( uri ),
			{ initialProps: { uri: '42' } }
		);

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );

		rerender( { uri: 'about-us-42' } );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( result.current.isResolving ).toBe( false );
		expect( result.current.entity?.id ).toBe( 42 );
	} );
} );

describe( 'computeDocumentUri', () => {
	it( 'joins slug and id with a dash (no prefix)', () => {
		expect( computeDocumentUri( { id: 42, slug: 'about-us' } ) ).toBe(
			'about-us-42'
		);
	} );

	it( 'returns the bare id when slug is empty', () => {
		expect( computeDocumentUri( { id: 7, slug: '' } ) ).toBe( '7' );
	} );

	it( 'returns the bare id when slug is missing', () => {
		expect( computeDocumentUri( { id: 7 } ) ).toBe( '7' );
	} );

	it( 'treats whitespace-only slugs as empty', () => {
		expect( computeDocumentUri( { id: 7, slug: '   ' } ) ).toBe( '7' );
	} );
} );
