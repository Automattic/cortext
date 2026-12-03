/**
 * Tests for `src/hooks/useTraitMemberships.js`: every add or remove sends the
 * change to the traits endpoint and says what happened with an Undo, and the
 * last live trait the user can see cannot be removed.
 */

import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

const mockInvalidate = jest.fn();
const mockCreateSuccessNotice = jest.fn();
const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: () => ( {
		invalidateResolution: mockInvalidate,
		createSuccessNotice: mockCreateSuccessNotice,
		createErrorNotice: mockCreateErrorNotice,
	} ),
} ) );

jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: 'core/notices',
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: {},
} ) );

jest.mock( '../../../src/documents/preloadTraitFields', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve() ),
} ) );

const mockNotify = jest.fn();
jest.mock( '../../../src/hooks/rowInvalidation', () => ( {
	__esModule: true,
	notifyCollectionRowsChanged: ( ...args ) => mockNotify( ...args ),
} ) );

const mockNotifyLocatorChanged = jest.fn();
jest.mock( '../../../src/hooks/documentLocatorInvalidation', () => ( {
	__esModule: true,
	notifyDocumentLocatorChanged: ( ...args ) =>
		mockNotifyLocatorChanged( ...args ),
} ) );

import apiFetch from '@wordpress/api-fetch';
import preloadTraitFields from '../../../src/documents/preloadTraitFields';
import useTraitMemberships from '../../../src/hooks/useTraitMemberships';

function membership( id, title, extra = {} ) {
	return { id, title, icon: '', ...extra };
}

function renderTraits( props ) {
	return renderHook( () =>
		useTraitMemberships( { documentId: 5, ...props } )
	);
}

beforeEach( () => {
	apiFetch.mockReset();
	apiFetch.mockResolvedValue( { collections: [] } );
	preloadTraitFields.mockClear();
	mockNotify.mockReset();
	mockNotifyLocatorChanged.mockReset();
	mockInvalidate.mockReset();
	mockCreateSuccessNotice.mockReset();
	mockCreateErrorNotice.mockReset();
} );

// Runs the Undo of the last snackbar.
async function undoLastNotice() {
	const [ , options ] = mockCreateSuccessNotice.mock.calls.at( -1 );
	await act( async () => options.actions[ 0 ].onClick() );
}

describe( 'useTraitMemberships', () => {
	it( 'does not offer to remove the last trait', () => {
		const { result } = renderTraits( {
			collections: [ membership( 1, 'Projects' ) ],
		} );

		expect( result.current.canRemove ).toBe( false );
		expect( result.current.isLastTrait ).toBe( true );
		expect( result.current.canAdd ).toBe( true );
	} );

	it( 'lets a page in the tree remove its last trait', async () => {
		apiFetch.mockResolvedValueOnce( {
			collections: [],
			added: [],
			removed: [ 1 ],
		} );
		const { result } = renderTraits( {
			collections: [ membership( 1, 'Projects', { active: true } ) ],
			isInTree: true,
		} );

		expect( result.current.canRemove ).toBe( true );
		expect( result.current.isLastTrait ).toBe( false );

		await act( async () =>
			result.current.removeCollection( membership( 1, 'Projects' ) )
		);

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/5/traits',
			method: 'PATCH',
			data: { add: [], remove: [ 1 ] },
		} );
		expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
			'Removed “Projects”. Its values are saved and come back if you add it again. It’s a regular page again.',
			expect.objectContaining( { type: 'snackbar' } )
		);
	} );

	it( 'never offers to remove the last live trait', () => {
		const { result } = renderTraits( {
			collections: [
				membership( 1, 'Projects', { active: true } ),
				membership( 2, 'Archived', { active: false } ),
			],
		} );

		expect( result.current.canRemove ).toBe( false );
	} );

	it( 'counts a trait the user cannot read as hidden', () => {
		const { result } = renderTraits( {
			collections: [
				membership( 1, 'Projects', { active: true } ),
				{ id: 2, active: true, readable: false },
			],
		} );

		expect( result.current.canRemove ).toBe( false );
	} );

	it( 'offers neither add nor remove when read-only', () => {
		const { result } = renderTraits( {
			collections: [
				membership( 1, 'Projects' ),
				membership( 2, 'People' ),
			],
			isReadOnly: true,
		} );

		expect( result.current.canAdd ).toBe( false );
		expect( result.current.canRemove ).toBe( false );
		expect( result.current.isLastTrait ).toBe( false );
	} );

	it( 'removes a trait, says its values stay, and undoes it', async () => {
		apiFetch.mockResolvedValueOnce( {
			collections: [
				{ id: 1, active: true },
				{ id: 3, active: false },
			],
			added: [],
			removed: [ 2 ],
		} );
		const { result } = renderTraits( {
			collections: [
				membership( 1, 'Projects', { active: true } ),
				membership( 2, 'People', { active: true } ),
				membership( 3, 'Archived', { active: false } ),
			],
		} );

		await act( async () =>
			result.current.removeCollection( membership( 2, 'People' ) )
		);

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/5/traits',
			method: 'PATCH',
			data: { add: [], remove: [ 2 ] },
		} );
		expect( mockNotify ).toHaveBeenCalledWith();
		expect( mockNotifyLocatorChanged ).toHaveBeenCalledWith( 5, [ 1 ] );
		expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
			'Removed “People”. Its values are saved and come back if you add it again.',
			expect.objectContaining( { type: 'snackbar' } )
		);

		await undoLastNotice();

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/documents/5/traits',
			method: 'PATCH',
			data: { add: [ 2 ], remove: [] },
		} );
	} );

	it.each( [
		[ 'a page', { isInTree: true }, [] ],
		[ 'a row', {}, [ 1 ] ],
	] )(
		'takes an inherited trait off %s with the archived traits that bring it',
		async ( _label, props, kept ) => {
			// Editors is a kind of Authors, a kind of People; both archived.
			apiFetch.mockResolvedValueOnce( {
				collections: kept.map( ( id ) => ( { id, active: true } ) ),
				added: [],
				removed: [ 2, 3, 4 ],
			} );
			const { result } = renderTraits( {
				...props,
				collections: [
					...kept.map( ( id ) =>
						membership( id, 'Books', { active: true } )
					),
					membership( 2, 'People', {
						active: true,
						implied_by: [ 3 ],
					} ),
					membership( 3, 'Authors', {
						active: false,
						implied_by: [ 4 ],
					} ),
					membership( 4, 'Editors', {
						active: false,
						implied_by: [],
					} ),
				],
			} );

			expect( result.current.canRemove ).toBe( true );
			await act( async () =>
				result.current.removeCollection( membership( 2, 'People' ) )
			);

			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/cortext/v1/documents/5/traits',
				method: 'PATCH',
				data: { add: [], remove: [ 2, 3, 4 ] },
			} );

			// The archived traits can't be joined again, so the Undo brings
			// back only People.
			await undoLastNotice();

			expect( apiFetch ).toHaveBeenLastCalledWith( {
				path: '/cortext/v1/documents/5/traits',
				method: 'PATCH',
				data: { add: [ 2 ], remove: [] },
			} );
		}
	);

	it( 'adds a trait, names the one it comes with, and undoes both', async () => {
		apiFetch.mockResolvedValueOnce( {
			collections: [
				{ id: 1, title: 'Books', active: true },
				{
					id: 3,
					title: 'Authors',
					singular_name: 'Author',
					active: true,
				},
				{
					id: 4,
					title: 'People',
					singular_name: 'Person',
					active: true,
				},
			],
			added: [ 3, 4 ],
			removed: [],
		} );
		const { result } = renderTraits( {
			collections: [ membership( 1, 'Books' ) ],
		} );

		await act( async () => result.current.addCollection( { id: 3 } ) );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/5/traits',
			method: 'PATCH',
			data: { add: [ 3 ], remove: [] },
		} );
		expect( mockNotifyLocatorChanged ).toHaveBeenCalledWith(
			5,
			[ 1, 3, 4 ]
		);
		// The breadcrumb reads memberships off the core-data record, so the
		// write must invalidate it, not only the local traits hook.
		expect( mockInvalidate ).toHaveBeenCalledWith( 'getEntityRecord', [
			'postType',
			'crtxt_document',
			5,
		] );
		expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
			'Added “Author”. It comes with “Person”, since Authors are a kind of People.',
			expect.objectContaining( { type: 'snackbar' } )
		);

		await undoLastNotice();

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/documents/5/traits',
			method: 'PATCH',
			data: { add: [], remove: [ 3, 4 ] },
		} );
	} );

	it( 'loads the picked trait fields with the write and settles after it', async () => {
		let finishWrite;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => ( finishWrite = resolve ) )
		);
		const { result } = renderTraits( {
			collections: [ membership( 1, 'Books' ) ],
		} );

		let settled = false;
		let adding;
		act( () => {
			adding = result.current
				.addCollection( { id: 3, meta: { cortext_fields: [ 11 ] } } )
				.then( () => ( settled = true ) );
		} );

		await act( async () => {} );
		expect( preloadTraitFields ).toHaveBeenCalledWith( 3, [ 11 ] );
		expect( settled ).toBe( false );

		await act( async () => {
			finishWrite( { collections: [], added: [ 3 ], removed: [] } );
			await adding;
		} );
		expect( settled ).toBe( true );
	} );

	it( 'does not write when the current memberships have not loaded', async () => {
		const { result } = renderTraits( { collections: [] } );

		await act( async () => result.current.addCollection( { id: 3 } ) );

		expect( result.current.canAdd ).toBe( false );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'holds the collection lock from flush through the membership write', async () => {
		let finishFlush;
		let finishPut;
		const release = jest.fn();
		const beforeRemoveCollection = jest.fn(
			() =>
				new Promise( ( resolve ) => {
					finishFlush = resolve;
				} )
		);
		apiFetch.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishPut = resolve;
				} )
		);
		const { result } = renderTraits( {
			beforeRemoveCollection,
			collections: [
				membership( 1, 'Projects' ),
				membership( 2, 'People' ),
			],
		} );

		act( () => {
			result.current.removeCollection( membership( 2, 'People' ) );
		} );

		expect( beforeRemoveCollection ).toHaveBeenCalledWith( 2 );
		expect( apiFetch ).not.toHaveBeenCalled();
		expect( result.current.isSaving ).toBe( true );

		await act( async () => finishFlush( release ) );
		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( release ).not.toHaveBeenCalled();

		await act( async () =>
			finishPut( {
				collections: [ { id: 1, active: true } ],
				added: [],
				removed: [ 2 ],
			} )
		);
		expect( release ).toHaveBeenCalledTimes( 1 );
		expect( result.current.isSaving ).toBe( false );
	} );

	it( 'releases the collection lock when the membership write fails', async () => {
		const release = jest.fn();
		apiFetch.mockRejectedValueOnce( new Error( 'Membership failed.' ) );
		const { result } = renderTraits( {
			beforeRemoveCollection: jest.fn().mockResolvedValue( release ),
			collections: [
				membership( 1, 'Projects' ),
				membership( 2, 'People' ),
			],
		} );

		await act( async () =>
			result.current.removeCollection( membership( 2, 'People' ) )
		);

		expect( result.current.error ).toBe( 'Membership failed.' );
		expect( release ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps the membership when pending properties fail to save', async () => {
		const { result } = renderTraits( {
			beforeRemoveCollection: jest
				.fn()
				.mockRejectedValue( new Error( 'Could not save Status.' ) ),
			collections: [
				membership( 1, 'Projects' ),
				membership( 2, 'People' ),
			],
		} );

		await act( async () =>
			result.current.removeCollection( membership( 2, 'People' ) )
		);

		expect( result.current.error ).toBe( 'Could not save Status.' );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );
} );
