import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { useContext } from '@wordpress/element';
import { DataViews as mockDataViews } from '@wordpress/dataviews/wp';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

const mockSaveRowDocumentField = jest.fn();
jest.mock( '../../../src/components/rowDocumentMutations', () => ( {
	useSaveRowDocumentField: () => mockSaveRowDocumentField,
} ) );

const mockDataViewRowReorder = jest.fn( () => null );
const mockSubItemRowReorder = jest.fn( () => null );
const mockSetFavorites = jest.fn();
const mockOpenDocument = jest.fn();
const mockRegisterPeekSource = jest.fn( () => () => {} );
const mockCloseDocument = jest.fn();
// Mirrors the provider: flushing waits for every registered pending save.
const mockPendingSaveFlushers = new Set();
const flushRegisteredSaves = async () => {
	for ( const flush of [ ...mockPendingSaveFlushers ] ) {
		if ( ( await flush() ) === false ) {
			return false;
		}
	}
	return true;
};
const mockFlushActiveEditor = jest.fn( flushRegisteredSaves );
const mockUnlockEditors = jest.fn();
const mockLockEditors = jest.fn( () => mockUnlockEditors );
const mockWaitForOpenDocuments = jest.fn( async () => {} );
const mockRegisterPendingSaves = ( flush ) => {
	mockPendingSaveFlushers.add( flush );
	return () => mockPendingSaveFlushers.delete( flush );
};

jest.mock( '../../../src/components/ActiveEditorContext', () => ( {
	useActiveEditor: () => ( {
		flushActiveEditor: mockFlushActiveEditor,
		lockEditors: mockLockEditors,
		registerPendingSaves: mockRegisterPendingSaves,
		waitForOpenDocuments: mockWaitForOpenDocuments,
	} ),
} ) );

jest.mock( '@wordpress/dataviews/wp', () => {
	const actual = jest.requireActual( '@wordpress/dataviews/wp' );
	const MockDataViews = jest.fn( ( { children } ) => (
		<div className="dataviews-wrapper" data-testid="dataviews">
			{ children }
		</div>
	) );
	MockDataViews.Search = () => <input type="search" aria-label="Search" />;
	MockDataViews.FiltersToggle = () => null;
	MockDataViews.LayoutSwitcher = () => <button>Layout</button>;
	MockDataViews.ViewConfig = () => <button>View options</button>;
	MockDataViews.FiltersToggled = () => null;
	MockDataViews.Layout = () => (
		<div className="dataviews-layout__container" />
	);
	MockDataViews.Pagination = () => null;
	return { ...actual, DataViews: MockDataViews };
} );

jest.mock( '../../../src/components/CollectionFieldsContext', () => ( {
	useCollectionFieldsContext: jest.fn(),
} ) );

jest.mock( '../../../src/hooks/useCollectionRows', () => ( {
	...jest.requireActual( '../../../src/hooks/useCollectionRows' ),
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '../../../src/hooks/useSubItemsSwitch', () => ( {
	__esModule: true,
	default: jest.fn( () => ( { canEdit: false } ) ),
	selectSubItemsSettings: ( select ) =>
		select( 'test/sub-items' ).getDefinition(),
} ) );

const mockCreateRowDocument = jest.fn();
jest.mock( '../../../src/documents/actions', () => ( {
	...jest.requireActual( '../../../src/documents/actions' ),
	useCreateRowDocument: () => mockCreateRowDocument,
} ) );

const mockTouchRecent = jest.fn();
jest.mock( '../../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { touchRecent: mockTouchRecent } ),
} ) );

jest.mock( '../../../src/hooks/useFavorites', () => ( {
	useFavorites: jest.fn( () => ( {
		setFavorites: jest.fn().mockResolvedValue( undefined ),
	} ) ),
} ) );

jest.mock( '../../../src/documents', () => ( {
	filterFavoritesByDeletedIds: jest.fn( ( favorites ) => favorites ),
	useFavoriteToggle: jest.fn( () => ( {
		isFavorite: jest.fn( () => false ),
		toggle: jest.fn(),
		disabled: false,
	} ) ),
} ) );

jest.mock( '../../../src/components/DocumentPeekProvider', () => ( {
	useDocumentPeekActions: jest.fn( () => ( {
		openDocument: mockOpenDocument,
		closeDocument: mockCloseDocument,
		registerPeekSource: mockRegisterPeekSource,
	} ) ),
	useOpenDocumentId: jest.fn( () => null ),
} ) );

jest.mock( '../../../src/components/RowDetailView', () => ( {
	ROW_DETAIL_MODE_ICONS: { side: null, modal: null, full: null },
	ROW_DETAIL_MODE_LABELS: {
		side: 'Side peek',
		modal: 'Center peek',
		full: 'Full page',
	},
} ) );

jest.mock(
	'../../../src/components/DataViewColumnInteractions',
	() => () => null
);
jest.mock(
	'../../../src/components/DataViewRowReorder',
	() => ( props ) => mockDataViewRowReorder( props )
);
jest.mock(
	'../../../src/components/SubItemRowReorder',
	() => ( props ) => mockSubItemRowReorder( props )
);
jest.mock( '../../../src/components/GridNewRowPortal', () => () => null );
const mockMoveToModal = jest.fn( () => null );
jest.mock( '../../../src/components/MoveToModal', () => ( props ) => {
	mockMoveToModal( props );
	return null;
} );
jest.mock(
	'../../../src/components/TableCalculationsFooter',
	() => () => null
);
jest.mock(
	'../../../src/components/fields/ColumnHeaderActions',
	() => () => null
);
jest.mock( '../../../src/components/DataViewNewRowButton', () => () => (
	<button className="cortext-data-view__new-row">New</button>
) );
jest.mock( '../../../src/components/Skeleton', () => ( {
	CollectionRowsSkeleton: () => <div data-testid="rows-skeleton" />,
} ) );
jest.mock( '../../../src/hooks/afterNextPaint', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve() ),
} ) );
jest.mock( '../../../src/hooks/viewTransition', () => ( {
	whenViewTransitionsSettled: jest.fn( () => Promise.resolve() ),
} ) );
jest.mock( '../../../src/components/dataViewScroll', () => {
	const actual = jest.requireActual(
		'../../../src/components/dataViewScroll'
	);
	return {
		...actual,
		scrollToEndQuickly: jest.fn( actual.scrollToEndQuickly ),
	};
} );

import { createReduxStore, dispatch, register, select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';
import { useCollectionFieldsContext } from '../../../src/components/CollectionFieldsContext';
import CollectionDataViews from '../../../src/components/CollectionDataViews';
import { RowMutationContext } from '../../../src/components/EditableCell';
import { scrollToEndQuickly } from '../../../src/components/dataViewScroll';
import { whenViewTransitionsSettled } from '../../../src/hooks/viewTransition';
import useCollectionRows from '../../../src/hooks/useCollectionRows';
import { COLLECTION_ROWS_CHANGED_EVENT } from '../../../src/hooks/rowInvalidation';
import { useFavorites } from '../../../src/hooks/useFavorites';
import { filterFavoritesByDeletedIds } from '../../../src/documents';
import apiFetch from '@wordpress/api-fetch';
import { runAbility } from '../../../src/abilities/runAbility';
import {
	useDocumentPeekActions,
	useOpenDocumentId,
} from '../../../src/components/DocumentPeekProvider';

const tableView = {
	type: 'table',
	fields: [ 'title', 'field-11' ],
	page: 1,
	perPage: 10,
	layout: { density: 'compact' },
};

const collectionFieldState = {
	fields: [
		{
			id: 'field-11',
			label: 'Priority',
			header: 'Priority',
			editable: true,
			type: 'text',
		},
	],
	collection: { id: 7, meta: { slug: 'projects' } },
	slug: 'projects',
	isResolving: false,
	fieldsResolved: true,
};

function collectionRowsState( overrides = {} ) {
	return {
		data: [],
		paginationInfo: { totalItems: 0, totalPages: 1 },
		isLoading: false,
		hasResolved: true,
		error: null,
		refresh: jest.fn(),
		mutateRows: jest.fn(),
		patchRow: jest.fn(),
		queryMode: 'server',
		...overrides,
	};
}

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise( ( promiseResolve, promiseReject ) => {
		resolve = promiseResolve;
		reject = promiseReject;
	} );
	return { promise, resolve, reject };
}

function makeScroller( {
	direction = 'ltr',
	scrollLeft = 0,
	scrollWidth = 800,
	clientWidth = 200,
} = {} ) {
	const wrapper = document.createElement( 'div' );
	Object.defineProperty( wrapper, 'clientWidth', {
		value: clientWidth,
		configurable: true,
	} );
	Object.defineProperty( wrapper, 'scrollWidth', {
		value: scrollWidth,
		configurable: true,
	} );
	wrapper.scrollLeft = scrollLeft;
	wrapper.style.direction = direction;
	document.body.appendChild( wrapper );
	return wrapper;
}

register(
	createReduxStore( 'test/sub-items', {
		reducer: ( state = null, action ) =>
			action.type === 'SET' ? action.definition : state,
		actions: {
			setDefinition: ( definition ) => ( { type: 'SET', definition } ),
		},
		selectors: { getDefinition: ( state ) => state },
	} )
);

describe( 'CollectionDataViews loading state', () => {
	beforeEach( () => {
		mockDataViews.mockClear();
		mockDataViewRowReorder.mockClear();
		whenViewTransitionsSettled.mockImplementation( () =>
			Promise.resolve()
		);
		useCollectionFieldsContext.mockReturnValue( collectionFieldState );
	} );

	it( 'drops a saved sort before fetching once its field can no longer be sorted', () => {
		useCollectionRows.mockReturnValue( collectionRowsState() );
		const sortedView = {
			...tableView,
			sort: { field: 'field-11', direction: 'asc' },
		};
		const onChangeView = jest.fn();
		const withSorting = ( enableSorting ) => ( {
			...collectionFieldState,
			fields: collectionFieldState.fields.map( ( field ) => ( {
				...field,
				enableSorting,
			} ) ),
		} );

		useCollectionFieldsContext.mockReturnValue( withSorting( true ) );
		const { rerender } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ sortedView }
				onChangeView={ onChangeView }
			/>
		);
		expect( useCollectionRows.mock.calls.at( -1 )[ 1 ].sort ).toEqual(
			sortedView.sort
		);
		onChangeView.mockClear();

		useCollectionFieldsContext.mockReturnValue( withSorting( false ) );
		rerender(
			<CollectionDataViews
				collectionId={ 7 }
				view={ sortedView }
				onChangeView={ onChangeView }
			/>
		);

		expect( useCollectionRows.mock.calls.at( -1 )[ 1 ].sort ).toBeNull();
		expect( onChangeView ).toHaveBeenCalledWith(
			expect.objectContaining( { sort: null } )
		);
	} );

	it( 'keeps DataViews out of loading mode during row refreshes with visible rows', () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [
					{
						id: 1,
						title: { raw: 'Row detail editing' },
						meta: { 'field-11': 'Urgent' },
					},
				],
				paginationInfo: { totalItems: 1, totalPages: 1 },
				isLoading: true,
			} )
		);

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		expect( mockDataViews ).toHaveBeenCalled();
		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].isLoading ).toBe(
			false
		);
	} );

	it( 'passes loading through to DataViews before rows are available', () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				isLoading: true,
				hasResolved: false,
			} )
		);

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		expect( mockDataViews ).toHaveBeenCalled();
		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].isLoading ).toBe( true );
	} );

	it( 'starts a fresh DataViews when the named view changes', () => {
		useCollectionRows.mockReturnValue( collectionRowsState() );
		const props = {
			collectionId: 7,
			view: tableView,
			onChangeView: jest.fn(),
		};
		const { getByTestId, rerender } = render(
			<CollectionDataViews { ...props } viewKey="default" />
		);
		const first = getByTestId( 'dataviews' );

		rerender( <CollectionDataViews { ...props } viewKey="default" /> );
		expect( getByTestId( 'dataviews' ) ).toBe( first );

		rerender( <CollectionDataViews { ...props } viewKey="view-1" /> );
		expect( getByTestId( 'dataviews' ) ).not.toBe( first );
	} );
} );

describe( 'CollectionDataViews read failures and pages', () => {
	beforeEach( () => {
		mockDataViews.mockClear();
		useCollectionFieldsContext.mockReturnValue( collectionFieldState );
	} );

	it( 'offers a retry when the rows could not load', () => {
		const refresh = jest.fn();
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				error: new Error( 'Bad gateway' ),
				refresh,
			} )
		);

		const { getByRole, getByText } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		expect( getByText( "Couldn't load documents." ) ).toBeInTheDocument();
		fireEvent.click( getByRole( 'button', { name: 'Retry' } ) );
		expect( refresh ).toHaveBeenCalledTimes( 1 );
		expect( mockDataViews ).not.toHaveBeenCalled();
	} );

	it( 'keeps the table when a refresh fails', () => {
		const refresh = jest.fn();
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [
					{
						id: 1,
						title: { raw: 'Still here' },
						meta: { 'field-11': 'Urgent' },
					},
				],
				paginationInfo: { totalItems: 1, totalPages: 1 },
				error: new Error( 'Bad gateway' ),
				refresh,
			} )
		);

		const { getByRole, getByText } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		expect( mockDataViews ).toHaveBeenCalled();
		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].data ).toHaveLength( 1 );
		expect(
			getByText( "Couldn't refresh documents.", {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		fireEvent.click( getByRole( 'button', { name: 'Retry' } ) );
		expect( refresh ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'moves a view past the last page back to it', async () => {
		const onChangeView = jest.fn();
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				paginationInfo: { totalItems: 3, totalPages: 2 },
				lastValidPage: 2,
			} )
		);

		const onReady = jest.fn();
		const { container } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ { ...tableView, page: 3 } }
				onChangeView={ onChangeView }
				onReady={ onReady }
			/>
		);

		expect( onChangeView ).toHaveBeenCalledWith(
			expect.objectContaining( { page: 2 } )
		);
		// The empty page waits behind the skeleton until the view steps back.
		expect(
			container.querySelector( '.cortext-data-view__rows-skeleton' )
		).not.toBeNull();
		await act( async () => {} );
		expect( onReady ).not.toHaveBeenCalled();
	} );
} );

describe( 'CollectionDataViews surface focus', () => {
	beforeEach( () => {
		mockDataViews.mockClear();
		mockDataViewRowReorder.mockClear();
		useCollectionFieldsContext.mockReturnValue( collectionFieldState );
	} );

	function focusOrigin() {
		const originElement = document.createElement( 'button' );
		document.body.appendChild( originElement );
		originElement.focus();
		return originElement;
	}

	function createFulfillingCompletion() {
		return jest.fn( ( token, onConsume ) => {
			onConsume?.();
			return true;
		} );
	}

	it( 'focuses Search when the collection has rows', async () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ { id: 1, title: { raw: 'First row' } } ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		const originElement = focusOrigin();
		const completeSurfaceFocus = createFulfillingCompletion();
		const { container } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
				surfaceFocusRequest={ {
					token: 11,
					documentId: '7',
					originElement,
				} }
				isEditorSurfaceDisplayed
				completeSurfaceFocus={ completeSurfaceFocus }
			/>
		);

		await waitFor( () => {
			expect( completeSurfaceFocus ).toHaveBeenCalledWith(
				11,
				expect.any( Function )
			);
			expect(
				container.querySelector( 'input[type="search"]' )
			).toHaveFocus();
		} );
		originElement.remove();
	} );

	it( 'focuses New when the collection is empty and unfiltered', async () => {
		useCollectionRows.mockReturnValue( collectionRowsState() );
		const originElement = focusOrigin();
		const completeSurfaceFocus = createFulfillingCompletion();
		const { container } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
				surfaceFocusRequest={ {
					token: 12,
					documentId: 7,
					originElement,
				} }
				isEditorSurfaceDisplayed
				completeSurfaceFocus={ completeSurfaceFocus }
			/>
		);

		await waitFor( () => {
			expect( completeSurfaceFocus ).toHaveBeenCalledWith(
				12,
				expect.any( Function )
			);
			expect(
				container.querySelector( '.cortext-data-view__new-row' )
			).toHaveFocus();
		} );
		originElement.remove();
	} );

	it( 'waits until the requested collection is visible', async () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ { id: 1, title: { raw: 'First row' } } ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		const originElement = focusOrigin();
		const completeSurfaceFocus = createFulfillingCompletion();
		const request = { token: 13, documentId: 7, originElement };
		const props = {
			collectionId: 7,
			view: tableView,
			onChangeView: jest.fn(),
			surfaceFocusRequest: request,
			completeSurfaceFocus,
		};
		const { rerender } = render(
			<CollectionDataViews
				{ ...props }
				isEditorSurfaceDisplayed={ false }
			/>
		);

		expect( completeSurfaceFocus ).not.toHaveBeenCalled();
		expect( originElement ).toHaveFocus();

		rerender(
			<CollectionDataViews { ...props } isEditorSurfaceDisplayed />
		);
		await waitFor( () =>
			expect( completeSurfaceFocus ).toHaveBeenCalledWith(
				13,
				expect.any( Function )
			)
		);
		originElement.remove();
	} );

	it( 'consumes the request without moving focus when rows fail', () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( { error: new Error( 'Rows failed' ) } )
		);
		const originElement = focusOrigin();
		const completeSurfaceFocus = jest.fn( () => true );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
				surfaceFocusRequest={ {
					token: 14,
					documentId: 7,
					originElement,
				} }
				isEditorSurfaceDisplayed
				completeSurfaceFocus={ completeSurfaceFocus }
			/>
		);

		expect( completeSurfaceFocus ).toHaveBeenCalledWith( 14 );
		expect( originElement ).toHaveFocus();
		originElement.remove();
	} );

	it( 'waits for the editor lock, then consumes without moving focus if the surface is read-only', async () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ { id: 1, title: { raw: 'First row' } } ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		const originElement = focusOrigin();
		const completeSurfaceFocus = jest.fn( () => true );
		const request = { token: 17, documentId: 7, originElement };
		const props = {
			collectionId: 7,
			view: tableView,
			onChangeView: jest.fn(),
			surfaceFocusRequest: request,
			isEditorSurfaceDisplayed: true,
			completeSurfaceFocus,
		};
		const { rerender } = render(
			<CollectionDataViews { ...props } isSurfaceFocusPending />
		);

		expect( completeSurfaceFocus ).not.toHaveBeenCalled();
		expect( originElement ).toHaveFocus();

		rerender( <CollectionDataViews { ...props } isSurfaceFocusReadOnly /> );
		await waitFor( () =>
			expect( completeSurfaceFocus ).toHaveBeenCalledWith( 17 )
		);
		expect( originElement ).toHaveFocus();
		originElement.remove();
	} );

	it( "keeps the user's new focus while the view transition finishes", async () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ { id: 1, title: { raw: 'First row' } } ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		let settleTransition;
		whenViewTransitionsSettled.mockImplementationOnce(
			() =>
				new Promise( ( resolve ) => {
					settleTransition = resolve;
				} )
		);
		const originElement = focusOrigin();
		const newTarget = document.createElement( 'button' );
		document.body.appendChild( newTarget );
		const completeSurfaceFocus = jest.fn( () => true );
		const { container } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
				surfaceFocusRequest={ {
					token: 15,
					documentId: 7,
					originElement,
				} }
				isEditorSurfaceDisplayed
				completeSurfaceFocus={ completeSurfaceFocus }
			/>
		);

		newTarget.focus();
		settleTransition();
		await waitFor( () =>
			expect( completeSurfaceFocus ).toHaveBeenCalledWith( 15 )
		);
		expect( newTarget ).toHaveFocus();
		expect(
			container.querySelector( 'input[type="search"]' )
		).not.toHaveFocus();
		originElement.remove();
		newTarget.remove();
	} );

	it( 'leaves focus alone when another consumer has claimed the request', async () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ { id: 1, title: { raw: 'First row' } } ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		const originElement = focusOrigin();
		const completeSurfaceFocus = jest.fn( () => false );
		const { container } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
				surfaceFocusRequest={ {
					token: 16,
					documentId: 7,
					originElement,
				} }
				isEditorSurfaceDisplayed
				completeSurfaceFocus={ completeSurfaceFocus }
			/>
		);

		await waitFor( () =>
			expect( completeSurfaceFocus ).toHaveBeenCalledWith(
				16,
				expect.any( Function )
			)
		);
		expect( originElement ).toHaveFocus();
		expect(
			container.querySelector( 'input[type="search"]' )
		).not.toHaveFocus();
		originElement.remove();
	} );
} );

describe( 'CollectionDataViews archive actions', () => {
	beforeEach( () => {
		mockDataViews.mockClear();
		useCollectionFieldsContext.mockReturnValue( collectionFieldState );
		apiFetch.mockReset();
		apiFetch.mockResolvedValue( { archived: [] } );
		mockSaveRowDocumentField.mockReset();
		mockSaveRowDocumentField.mockResolvedValue( { id: 1 } );
		filterFavoritesByDeletedIds.mockClear();
		mockSetFavorites.mockReset();
		mockSetFavorites.mockImplementation( async ( update ) =>
			update( [ { id: 1 }, { id: 2 }, { id: 3 } ] )
		);
		useFavorites.mockReturnValue( { setFavorites: mockSetFavorites } );
		mockOpenDocument.mockReset();
		mockCloseDocument.mockReset();
		mockCloseDocument.mockResolvedValue( true );
		mockRegisterPeekSource.mockClear();
		useDocumentPeekActions.mockReturnValue( {
			openDocument: mockOpenDocument,
			closeDocument: mockCloseDocument,
			registerPeekSource: mockRegisterPeekSource,
		} );
		useOpenDocumentId.mockReturnValue( null );
		mockFlushActiveEditor.mockReset();
		mockFlushActiveEditor.mockImplementation( flushRegisteredSaves );
		mockLockEditors.mockClear();
		mockUnlockEditors.mockClear();
		mockWaitForOpenDocuments.mockReset();
		mockWaitForOpenDocuments.mockResolvedValue( undefined );
	} );

	it( 'offers bulk Archive before Trash and archives every selected row', async () => {
		const rows = [
			{ id: 1, title: { raw: 'One' } },
			{ id: 2, title: { raw: 'Two' } },
		];
		const rowsState = collectionRowsState( {
			data: rows,
			paginationInfo: { totalItems: 2, totalPages: 1 },
		} );
		useCollectionRows.mockReturnValue( rowsState );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( {
				archived: [ 1, 3 ],
				post: { id: 1, status: 'crtxt_archived' },
			} )
			.mockResolvedValueOnce( {
				archived: [ 2 ],
				post: { id: 2, status: 'crtxt_archived' },
			} );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		const actions = mockDataViews.mock.calls.at( -1 )[ 0 ].actions;
		const archiveAction = actions.find(
			( action ) => action.id === 'archive-row'
		);
		const trashAction = actions.find(
			( action ) => action.id === 'delete-row'
		);
		expect( archiveAction.supportsBulk ).toBe( true );
		expect( actions.indexOf( archiveAction ) ).toBeLessThan(
			actions.indexOf( trashAction )
		);

		await act( async () => {
			await archiveAction.callback( rows );
		} );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch ).toHaveBeenNthCalledWith( 1, {
			path: '/cortext/v1/documents/1/archive',
			method: 'POST',
		} );
		expect( apiFetch ).toHaveBeenNthCalledWith( 2, {
			path: '/cortext/v1/documents/2/archive',
			method: 'POST',
		} );
		expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );

		const notice = select( noticesStore )
			.getNotices()
			.find( ( { id } ) => id === 'cortext-document-archive-success' );
		expect( notice.content ).toBe( '2 documents archived.' );

		runAbility.mockResolvedValue( { restored: [], published: [] } );
		await act( async () => {
			await notice.actions
				.find( ( action ) => action.label === 'Undo' )
				.onClick();
		} );
		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-unarchive',
			{ id: 1 }
		);
		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-unarchive',
			{ id: 2 }
		);
	} );

	it( 'flushes and closes an open selected row before archiving it', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const close = deferred();
		const rowsState = collectionRowsState( {
			data: [ row ],
			paginationInfo: { totalItems: 1, totalPages: 1 },
		} );
		useCollectionRows.mockReturnValue( rowsState );
		useOpenDocumentId.mockReturnValue( 1 );
		mockCloseDocument.mockReturnValue( close.promise );
		runAbility.mockResolvedValue( { archived: [ 1 ] } );
		apiFetch.mockResolvedValue( { id: 1, status: 'crtxt_archived' } );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		const archiveAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		let archivePromise;
		act( () => {
			archivePromise = archiveAction.callback( [ row ] );
		} );
		await act( async () => Promise.resolve() );

		expect( runAbility ).not.toHaveBeenCalled();

		await act( async () => {
			close.resolve( true );
			await archivePromise;
		} );

		expect( mockCloseDocument ).toHaveBeenCalledTimes( 1 );
		expect( mockCloseDocument.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			runAbility.mock.invocationCallOrder[ 0 ]
		);
		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-archive', {
			id: 1,
		} );
	} );

	it( 'aborts archive when an open selected row cannot be saved', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ row ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		useOpenDocumentId.mockReturnValue( 1 );
		mockCloseDocument.mockResolvedValue( false );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		const archiveAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		await act( async () => {
			await archiveAction.callback( [ row ] );
		} );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect(
			select( noticesStore )
				.getNotices()
				.map( ( { content } ) => content )
		).toContain( "Couldn't save changes. Archive was canceled." );
	} );

	function renderWithMutationContext( row ) {
		const rowsState = collectionRowsState( {
			data: [ row ],
			paginationInfo: { totalItems: 1, totalPages: 1 },
		} );
		useCollectionRows.mockReturnValue( rowsState );
		const captured = {};
		function CaptureMutationContext() {
			captured.saveRowField =
				useContext( RowMutationContext ).saveRowField;
			return null;
		}
		const defaultImplementation = mockDataViews.getMockImplementation();
		mockDataViews.mockImplementation( () => <CaptureMutationContext /> );
		const view = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);
		mockDataViews.mockImplementation( defaultImplementation );
		const archiveAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		return { ...view, archiveAction, captured, rowsState };
	}

	it( 'waits for a pending field save before archiving the row', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		let resolveSave;
		mockSaveRowDocumentField.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					resolveSave = resolve;
				} )
		);
		runAbility.mockResolvedValue( { archived: [ 1 ] } );
		apiFetch.mockResolvedValue( { id: 1, status: 'crtxt_archived' } );
		const { archiveAction, captured } = renderWithMutationContext( row );

		let savePromise;
		let archivePromise;
		act( () => {
			savePromise = captured.saveRowField( 1, 'field-9', true );
			archivePromise = archiveAction.callback( [ row ] );
		} );
		await act( async () => {
			await Promise.resolve();
		} );
		expect( runAbility ).not.toHaveBeenCalled();

		await act( async () => {
			resolveSave( { id: 1 } );
			await savePromise;
			await archivePromise;
		} );
		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-archive', {
			id: 1,
		} );
	} );

	it( 'aborts archive when a pending field save fails', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		let rejectSave;
		mockSaveRowDocumentField.mockImplementation(
			() =>
				new Promise( ( resolve, reject ) => {
					rejectSave = reject;
				} )
		);
		const { archiveAction, captured } = renderWithMutationContext( row );

		let savePromise;
		let archivePromise;
		act( () => {
			savePromise = captured
				.saveRowField( 1, 'field-9', true )
				.catch( () => null );
			archivePromise = archiveAction.callback( [ row ] );
		} );
		await act( async () => {
			rejectSave( new Error( 'offline' ) );
			await savePromise;
			await archivePromise;
		} );

		expect( mockSaveRowDocumentField ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).not.toHaveBeenCalled();
		expect(
			select( noticesStore )
				.getNotices()
				.map( ( { content } ) => content )
		).toContain( "Couldn't save changes. Archive was canceled." );
	} );

	it( 'keeps the peek open when its pending property saves fail', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ row ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		useOpenDocumentId.mockReturnValue( 1 );
		mockFlushActiveEditor.mockResolvedValueOnce( false );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		const archiveAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		await act( async () => {
			await archiveAction.callback( [ row ] );
		} );

		expect( mockCloseDocument ).not.toHaveBeenCalled();
		expect( apiFetch ).not.toHaveBeenCalled();
		expect(
			select( noticesStore )
				.getNotices()
				.map( ( { content } ) => content )
		).toContain( "Couldn't save changes. Archive was canceled." );
	} );

	it( 'registers in-flight cell saves so a sidebar archive of the collection waits for them', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const save = deferred();
		mockSaveRowDocumentField.mockReturnValue( save.promise );
		const { captured } = renderWithMutationContext( row );

		let savePromise;
		act( () => {
			savePromise = captured
				.saveRowField( 1, 'field-9', true )
				.catch( () => null );
		} );
		// The sidebar archives through the shared flush, not through this view.
		let isFlushed = false;
		const flushPromise = mockFlushActiveEditor().then( ( result ) => {
			isFlushed = true;
			return result;
		} );
		await act( async () => Promise.resolve() );
		expect( isFlushed ).toBe( false );

		await act( async () => {
			save.reject( new Error( 'offline' ) );
			await savePromise;
		} );
		await expect( flushPromise ).resolves.toBe( false );
	} );

	describe( 'cell saves', () => {
		let rowsChangedEvents;
		const onRowsChanged = ( event ) =>
			rowsChangedEvents.push( event.detail.collectionId );

		beforeEach( () => {
			jest.useFakeTimers();
			rowsChangedEvents = [];
			window.addEventListener(
				COLLECTION_ROWS_CHANGED_EVENT,
				onRowsChanged
			);
		} );

		afterEach( () => {
			window.removeEventListener(
				COLLECTION_ROWS_CHANGED_EVENT,
				onRowsChanged
			);
			jest.useRealTimers();
		} );

		it( 'patches the row from the save response and refreshes once edits pause', async () => {
			const row = { id: 1, title: { raw: 'One' } };
			const record = { id: 1, meta: { 'field-9': true } };
			mockSaveRowDocumentField.mockResolvedValue( record );
			const { captured, rowsState } = renderWithMutationContext( row );

			await act( async () => {
				await captured.saveRowField( 1, 'field-9', true );
			} );
			expect( rowsState.patchRow ).toHaveBeenCalledWith( record );
			expect( rowsState.refresh ).not.toHaveBeenCalled();
			expect( rowsChangedEvents ).toEqual( [] );

			await act( async () => {
				await captured.saveRowField( 1, 'field-9', false );
			} );
			act( () => jest.advanceTimersByTime( 399 ) );
			expect( rowsState.refresh ).not.toHaveBeenCalled();

			act( () => jest.advanceTimersByTime( 1 ) );
			expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
			expect( rowsChangedEvents ).toEqual( [ 7 ] );
		} );

		it( 'holds the refresh while another save is in flight', async () => {
			const row = { id: 1, title: { raw: 'One' } };
			const slowSave = deferred();
			mockSaveRowDocumentField
				.mockResolvedValueOnce( { id: 1 } )
				.mockReturnValueOnce( slowSave.promise );
			const { captured, rowsState } = renderWithMutationContext( row );

			let slowSavePromise;
			await act( async () => {
				await captured.saveRowField( 1, 'field-9', true );
				slowSavePromise = captured.saveRowField( 1, 'field-9', false );
			} );
			act( () => jest.advanceTimersByTime( 1000 ) );
			expect( rowsState.refresh ).not.toHaveBeenCalled();

			await act( async () => {
				slowSave.resolve( { id: 1 } );
				await slowSavePromise;
			} );
			act( () => jest.advanceTimersByTime( 400 ) );
			expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
		} );

		it( 'still refreshes after a failed save', async () => {
			const row = { id: 1, title: { raw: 'One' } };
			mockSaveRowDocumentField.mockRejectedValue(
				new Error( 'offline' )
			);
			const { captured, rowsState } = renderWithMutationContext( row );

			await act( async () => {
				await captured
					.saveRowField( 1, 'field-9', true )
					.catch( () => null );
			} );
			expect( rowsState.patchRow ).not.toHaveBeenCalled();
			act( () => jest.advanceTimersByTime( 400 ) );
			expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
		} );

		it( 'tells other views about a pending refresh when it unmounts', async () => {
			const row = { id: 1, title: { raw: 'One' } };
			mockSaveRowDocumentField.mockResolvedValue( { id: 1 } );
			const { captured, unmount } = renderWithMutationContext( row );

			await act( async () => {
				await captured.saveRowField( 1, 'field-9', true );
			} );
			unmount();
			expect( rowsChangedEvents ).toEqual( [ 7 ] );
			act( () => jest.advanceTimersByTime( 400 ) );
			expect( rowsChangedEvents ).toEqual( [ 7 ] );
		} );
	} );

	it( 'locks the editors from the flush until the archive request settles', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const archive = deferred();
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ row ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		runAbility.mockReturnValue( archive.promise );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);
		const archiveAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		let archivePromise;
		act( () => {
			archivePromise = archiveAction.callback( [ row ] );
		} );
		await act( async () => Promise.resolve() );

		expect( mockLockEditors.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			mockFlushActiveEditor.mock.invocationCallOrder[ 0 ]
		);
		expect( runAbility ).toHaveBeenCalledTimes( 1 );
		expect( mockUnlockEditors ).not.toHaveBeenCalled();

		await act( async () => {
			archive.reject( new Error( 'offline' ) );
			await archivePromise;
		} );
		expect( mockUnlockEditors ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps the editors locked until open documents under trashed rows reload', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const reload = deferred();
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ row ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		mockWaitForOpenDocuments.mockReturnValue( reload.promise );
		runAbility.mockResolvedValue( { trashed: [ 1, 5 ] } );
		apiFetch.mockResolvedValue( { id: 1, status: 'trash' } );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);
		const trashAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'delete-row' );
		let trashPromise;
		act( () => {
			trashPromise = trashAction.callback( [ row ] );
		} );
		await act( async () => Promise.resolve() );

		expect( mockWaitForOpenDocuments ).toHaveBeenCalledWith( [ 5 ] );
		expect( mockUnlockEditors ).not.toHaveBeenCalled();

		await act( async () => {
			reload.resolve();
			await trashPromise;
		} );
		expect( mockUnlockEditors ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'saves the open editors before trashing rows', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const flush = deferred();
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ row ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		mockFlushActiveEditor.mockReturnValueOnce( flush.promise );
		runAbility.mockResolvedValue( { trashed: [ 1 ] } );
		apiFetch.mockResolvedValue( { id: 1, status: 'trash' } );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);
		const trashAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'delete-row' );
		let trashPromise;
		act( () => {
			trashPromise = trashAction.callback( [ row ] );
		} );
		await act( async () => Promise.resolve() );

		expect( mockLockEditors ).toHaveBeenCalledTimes( 1 );
		expect( runAbility ).not.toHaveBeenCalled();

		await act( async () => {
			flush.resolve( true );
			await trashPromise;
		} );
		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-trash', {
			id: 1,
		} );
		expect( mockUnlockEditors ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'cancels the trash when the open editors cannot be saved', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: [ row ],
				paginationInfo: { totalItems: 1, totalPages: 1 },
			} )
		);
		mockFlushActiveEditor.mockResolvedValueOnce( false );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);
		const trashAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'delete-row' );
		await act( async () => {
			await trashAction.callback( [ row ] );
		} );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( mockUnlockEditors ).toHaveBeenCalledTimes( 1 );
		expect(
			select( noticesStore )
				.getNotices()
				.map( ( { content } ) => content )
		).toContain( "Couldn't save changes. Move to Trash was canceled." );
	} );

	function renderRowActions( rows ) {
		const rowsState = collectionRowsState( {
			data: rows,
			paginationInfo: { totalItems: rows.length, totalPages: 1 },
		} );
		useCollectionRows.mockReturnValue( rowsState );
		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);
		const actions = mockDataViews.mock.calls.at( -1 )[ 0 ].actions;
		return {
			actions,
			action: ( id ) => actions.find( ( action ) => action.id === id ),
			rowsState,
		};
	}

	function latestNotice( id ) {
		return select( noticesStore )
			.getNotices()
			.find( ( notice ) => notice.id === id );
	}

	it( 'offers its rows to a peek opened from the address', () => {
		const rows = [ { id: 1 }, { id: 2 } ];
		renderRowActions( rows );

		const source = mockRegisterPeekSource.mock.calls.at( -1 )[ 0 ];
		expect( source.collectionId ).toBe( 7 );
		expect( source.getRowList() ).toEqual( rows );
	} );

	it( 'leaves rows the user can not open out of the peek Previous and Next', () => {
		const rows = [
			{ id: 1 },
			{ id: 2, cortext_can_edit: false },
			{ id: 3 },
		];
		renderRowActions( rows );

		const source = mockRegisterPeekSource.mock.calls.at( -1 )[ 0 ];
		expect( source.getRowList().map( ( row ) => row.id ) ).toEqual( [
			1, 3,
		] );
	} );

	it( 'lists the shared row actions in the same order as the sidebar', () => {
		const { actions } = renderRowActions( [ { id: 1 } ] );

		expect(
			actions
				.map( ( action ) => action.id )
				.filter( ( id ) => ! id.startsWith( 'open-in-' ) )
		).toEqual( [
			'add-row-to-favorites',
			'remove-row-from-favorites',
			'lock-row',
			'unlock-row',
			'duplicate-row',
			'move-row',
			'row-visibility',
			'archive-row',
			'delete-row',
		] );
	} );

	it( 'moves one row to Trash like the sidebar, with an Undo that restores it', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const { action, rowsState } = renderRowActions( [ row ] );
		runAbility.mockResolvedValueOnce( { trashed: [ 1, 4 ] } );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( { id: 1, status: 'trash' } );

		await act( async () => {
			await action( 'delete-row' ).callback( [ row ] );
		} );

		expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
		const notice = latestNotice( 'cortext-document-trash-success' );
		expect( notice.content ).toBe(
			'Document and 1 nested document moved to Trash.'
		);

		runAbility.mockResolvedValueOnce( {
			restored: [ 1, 4 ],
			published: [],
			status: 'private',
		} );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( { id: 1, status: 'private' } );
		await act( async () => {
			await notice.actions
				.find( ( { label } ) => label === 'Undo' )
				.onClick();
		} );

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-restore', {
			id: 1,
		} );
		const restored = latestNotice( 'cortext-document-restore-success' );
		expect( restored.content ).toBe( 'Document restored as private.' );
		expect( restored.actions.map( ( { label } ) => label ) ).toEqual( [
			'Undo',
		] );
	} );

	it( 'says once, in a snackbar, when one row fails to move to Trash', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const { action, rowsState } = renderRowActions( [ row ] );
		runAbility.mockRejectedValueOnce( new Error( 'Nope' ) );

		await act( async () => {
			await action( 'delete-row' ).callback( [ row ] );
		} );

		expect( latestNotice( 'cortext-document-trash-error' ).content ).toBe(
			'Nope'
		);
		expect( rowsState.refresh ).not.toHaveBeenCalled();
	} );

	it( 'opens the move picker with the place in the tree, not among sub-items', () => {
		const rows = [
			{ id: 1, parent: 2, cortext_tree_parent: 30 },
			{ id: 3, cortext_can_edit: false },
		];
		const { action } = renderRowActions( rows );

		act( () => action( 'move-row' ).callback( rows ) );

		const { records } = mockMoveToModal.mock.calls.at( -1 )[ 0 ];
		expect( records.map( ( { id, parent } ) => [ id, parent ] ) ).toEqual( [
			[ 1, 30 ],
		] );
	} );

	it( 'drops the selection when only some of the rows could move', async () => {
		const rows = [ { id: 1 }, { id: 2 } ];
		const { action } = renderRowActions( rows );
		const latestView = () => mockDataViews.mock.calls.at( -1 )[ 0 ];
		// The table takes a selection change only after a click on a checkbox.
		const checkbox = document.createElement( 'span' );
		checkbox.className = 'dataviews-selection-checkbox';
		document.querySelector( '.dataviews-wrapper' ).append( checkbox );
		fireEvent.click( checkbox );
		checkbox.remove();
		act( () => latestView().onChangeSelection( [ '1', '2' ] ) );
		expect( latestView().selection ).toEqual( [ '1', '2' ] );

		act( () => action( 'move-row' ).callback( rows ) );
		const { onMove } = mockMoveToModal.mock.calls.at( -1 )[ 0 ];
		runAbility
			.mockResolvedValueOnce( { id: 1 } )
			.mockRejectedValueOnce( new Error( 'Nope' ) );
		apiFetch.mockReset().mockResolvedValueOnce( { id: 1 } );
		await act( async () => {
			await expect( onMove( 0 ) ).rejects.toThrow( 'Nope' );
		} );

		expect( latestView().selection ).toEqual( [] );
	} );

	it( 'archives one row like the sidebar, with an Undo that unarchives it', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const { action } = renderRowActions( [ row ] );
		runAbility.mockResolvedValueOnce( { archived: [ 1 ] } );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( { id: 1, status: 'crtxt_archived' } );

		await act( async () => {
			await action( 'archive-row' ).callback( [ row ] );
		} );

		const notice = latestNotice( 'cortext-document-archive-success' );
		expect( notice.content ).toBe( 'Document archived.' );

		runAbility.mockResolvedValueOnce( {
			restored: [ 1 ],
			published: [],
			status: 'private',
		} );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( { id: 1, status: 'private' } );
		await act( async () => {
			await notice.actions
				.find( ( { label } ) => label === 'Undo' )
				.onClick();
		} );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-unarchive',
			{ id: 1 }
		);
		// The single-document Undo offers its own Undo, as in the sidebar.
		expect(
			latestNotice( 'cortext-document-unarchive-success' ).actions.map(
				( { label } ) => label
			)
		).toEqual( [ 'Undo' ] );
	} );

	it( 'closes the open row once the editors are saved, before archiving it', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		useOpenDocumentId.mockReturnValue( 1 );
		const { action } = renderRowActions( [ row ] );
		runAbility.mockResolvedValueOnce( { archived: [ 1 ] } );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( { id: 1, status: 'crtxt_archived' } );

		await act( async () => {
			await action( 'archive-row' ).callback( [ row ] );
		} );

		expect(
			mockFlushActiveEditor.mock.invocationCallOrder[ 0 ]
		).toBeLessThan( mockCloseDocument.mock.invocationCallOrder[ 0 ] );
		expect( mockCloseDocument.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			runAbility.mock.invocationCallOrder[ 0 ]
		);
		expect(
			latestNotice( 'cortext-document-archive-success' ).content
		).toBe( 'Document archived.' );
	} );

	it( 'takes a row out of the table again when the restore is undone', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const { action } = renderRowActions( [ row ] );
		const rowsChanged = jest.fn();
		window.addEventListener( COLLECTION_ROWS_CHANGED_EVENT, rowsChanged );
		try {
			runAbility.mockResolvedValueOnce( { trashed: [ 1 ] } );
			apiFetch
				.mockReset()
				.mockResolvedValueOnce( { id: 1, status: 'trash' } );
			await act( async () => {
				await action( 'delete-row' ).callback( [ row ] );
			} );
			runAbility.mockResolvedValueOnce( {
				restored: [ 1 ],
				published: [],
				status: 'private',
			} );
			apiFetch.mockResolvedValueOnce( { id: 1, status: 'private' } );
			await act( async () => {
				await latestNotice( 'cortext-document-trash-success' )
					.actions.find( ( { label } ) => label === 'Undo' )
					.onClick();
			} );
			rowsChanged.mockClear();
			runAbility.mockResolvedValueOnce( { trashed: [ 1 ] } );
			apiFetch.mockResolvedValueOnce( { id: 1, status: 'trash' } );
			await act( async () => {
				await latestNotice( 'cortext-document-restore-success' )
					.actions.find( ( { label } ) => label === 'Undo' )
					.onClick();
			} );
		} finally {
			window.removeEventListener(
				COLLECTION_ROWS_CHANGED_EVENT,
				rowsChanged
			);
		}

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-trash',
			{
				id: 1,
			}
		);
		expect( rowsChanged ).toHaveBeenCalled();
	} );

	it( 'duplicates a row in place and offers to open the copy', async () => {
		const row = { id: 1, title: { raw: 'One' } };
		const { action, rowsState } = renderRowActions( [ row ] );
		const copy = { id: 9, slug: 'copy-of-one', type: 'crtxt_document' };
		mockTouchRecent.mockClear();
		runAbility.mockResolvedValueOnce( { id: 9, skipped_fields: [] } );
		apiFetch.mockReset().mockResolvedValueOnce( copy );

		await act( async () => {
			await action( 'duplicate-row' ).callback( [ row ] );
		} );

		expect( mockTouchRecent ).toHaveBeenCalledTimes( 1 );
		expect( mockTouchRecent ).toHaveBeenCalledWith( { id: 9 } );
		expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
		expect( mockOpenDocument ).not.toHaveBeenCalled();
		const notice = latestNotice( 'cortext-document-duplicate-success' );
		expect( notice.content ).toBe( 'Document duplicated.' );

		act( () => {
			notice.actions.find( ( { label } ) => label === 'Open' ).onClick();
		} );
		expect( mockOpenDocument ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 9, slug: 'copy-of-one' } )
		);
	} );

	it( 'always includes trashed row roots with real cascade DELETE ids', async () => {
		const rows = [ { id: 1 }, { id: 2 } ];
		const rowsState = collectionRowsState( {
			data: rows,
			paginationInfo: { totalItems: 2, totalPages: 1 },
		} );
		useCollectionRows.mockReturnValue( rowsState );
		apiFetch
			.mockReset()
			.mockResolvedValueOnce( {
				id: 1,
				status: 'trash',
				cascade_deleted: [ 3 ],
			} )
			.mockResolvedValueOnce( {
				id: 2,
				status: 'trash',
				cascade_deleted: [],
			} );

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				onChangeView={ jest.fn() }
			/>
		);

		const trashAction = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'delete-row' );
		await act( async () => {
			await trashAction.callback( rows );
		} );

		expect( filterFavoritesByDeletedIds ).toHaveBeenCalledWith(
			[ { id: 1 }, { id: 2 }, { id: 3 } ],
			new Set( [ 1, 2, 3 ] )
		);
		expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'CollectionDataViews with DataViews 18', () => {
	const groupedRows = [
		{ id: 1, status: 'B' },
		{ id: 2, status: 'A' },
		{ id: 3, status: 'B' },
		{ id: 4, status: 'A' },
	];
	const groupedFieldState = {
		...collectionFieldState,
		fields: [
			{
				...collectionFieldState.fields[ 0 ],
				getValue: ( { item } ) => item.status,
				sort: ( left, right, direction ) =>
					direction === 'desc'
						? right.localeCompare( left )
						: left.localeCompare( right ),
			},
		],
	};
	const legacyGroupedGridView = {
		type: 'grid',
		fields: [ 'title', 'field-11' ],
		fieldsByType: { grid: [], list: [] },
		layout: { previewSize: 230 },
		layoutByType: {
			table: { density: 'compact' },
			grid: { previewSize: 230 },
			list: {},
		},
		groupByField: 'field-11',
		page: 1,
		perPage: 10,
	};

	beforeEach( () => {
		mockDataViews.mockClear();
		mockDataViewRowReorder.mockClear();
		scrollToEndQuickly.mockClear();
		useCollectionFieldsContext.mockReturnValue( groupedFieldState );
	} );

	it( 'does not rewrite legacy fixed max widths on mount', () => {
		useCollectionRows.mockReturnValue( collectionRowsState() );
		const onChangeView = jest.fn();

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ {
					...tableView,
					layout: {
						density: 'compact',
						styles: {
							'field-11': {
								width: 180,
								minWidth: 52,
								maxWidth: 180,
							},
						},
					},
				} }
				onChangeView={ onChangeView }
			/>
		);

		expect( onChangeView ).not.toHaveBeenCalled();
		expect(
			mockDataViews.mock.calls.at( -1 )[ 0 ].view.layout.styles[
				'field-11'
			].maxWidth
		).toBe( 180 );
	} );

	it( 'migrates legacy grouping without enabling row reordering', () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: groupedRows,
				paginationInfo: { totalItems: 4, totalPages: 1 },
			} )
		);

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ legacyGroupedGridView }
				onChangeView={ jest.fn() }
			/>
		);

		const dataViewsProps = mockDataViews.mock.calls.at( -1 )[ 0 ];
		expect( dataViewsProps.data.map( ( row ) => row.id ) ).toEqual( [
			1, 2, 3, 4,
		] );
		expect( dataViewsProps.view.groupBy ).toEqual( {
			field: 'field-11',
			direction: 'asc',
		} );
		expect( dataViewsProps.view.groupByField ).toBeUndefined();
		expect( mockDataViewRowReorder ).not.toHaveBeenCalled();
	} );

	it( 'applies migrated grouping before client-side pagination', () => {
		useCollectionRows.mockReturnValue(
			collectionRowsState( {
				data: groupedRows,
				paginationInfo: { totalItems: 4, totalPages: 2 },
				queryMode: 'client',
			} )
		);

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ { ...legacyGroupedGridView, perPage: 2 } }
				onChangeView={ jest.fn() }
			/>
		);

		expect(
			mockDataViews.mock.calls.at( -1 )[ 0 ].data.map( ( row ) => row.id )
		).toEqual( [ 2, 4 ] );
		expect( mockDataViewRowReorder ).not.toHaveBeenCalled();
	} );

	it( 'scrolls the DataViews layout to reveal system fields', () => {
		useCollectionFieldsContext.mockReturnValue( {
			...collectionFieldState,
			fields: [
				...collectionFieldState.fields,
				{
					id: 'created_at',
					label: 'Created',
					header: 'Created',
					getValue: ( { item } ) => item.created_at,
				},
			],
		} );
		useCollectionRows.mockReturnValue( collectionRowsState() );
		const onFieldRevealed = jest.fn();

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ {
					...tableView,
					fields: [ ...tableView.fields, 'created_at' ],
				} }
				revealFieldId="created_at"
				onFieldRevealed={ onFieldRevealed }
				onChangeView={ jest.fn() }
			/>
		);

		expect( scrollToEndQuickly ).toHaveBeenCalledWith(
			expect.objectContaining( {
				className: 'dataviews-layout__container',
			} )
		);
		expect( onFieldRevealed ).toHaveBeenCalledWith( 'created_at' );
	} );

	it( 'lets go of a new field outside the table without scrolling', () => {
		useCollectionRows.mockReturnValue( collectionRowsState() );
		const onFieldRevealed = jest.fn();

		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ { ...tableView, type: 'list' } }
				revealFieldId="field-11"
				onFieldRevealed={ onFieldRevealed }
				onChangeView={ jest.fn() }
			/>
		);

		expect( onFieldRevealed ).toHaveBeenCalledWith( 'field-11' );
		expect( scrollToEndQuickly ).not.toHaveBeenCalled();
	} );
} );

describe( 'CollectionDataViews switching saved views', () => {
	beforeEach( () => {
		mockDataViews.mockClear();
		useCollectionFieldsContext.mockReturnValue( collectionFieldState );
		useCollectionRows.mockReturnValue( collectionRowsState() );
	} );

	it( 'seeds columns for a saved view that has none', () => {
		const onChangeView = jest.fn();
		const { rerender } = render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ tableView }
				viewKey="default"
				onChangeView={ onChangeView }
			/>
		);
		onChangeView.mockClear();

		rerender(
			<CollectionDataViews
				collectionId={ 7 }
				view={ { ...tableView, fields: [] } }
				viewKey="view-1"
				onChangeView={ onChangeView }
			/>
		);

		expect( onChangeView ).toHaveBeenCalled();
		expect( onChangeView.mock.calls.at( -1 )[ 0 ].fields ).toEqual( [
			'title',
			'field-11',
		] );
	} );

	it( 'only treats extra columns as new within the same saved view', () => {
		const onFieldRevealed = jest.fn();
		const renderView = ( fields, viewKey ) => (
			<CollectionDataViews
				collectionId={ 7 }
				view={ { ...tableView, fields } }
				viewKey={ viewKey }
				onChangeView={ jest.fn() }
				onFieldRevealed={ onFieldRevealed }
			/>
		);

		const { rerender } = render( renderView( [ 'title' ], 'narrow' ) );
		rerender( renderView( [ 'title', 'cover' ], 'wide' ) );
		expect( onFieldRevealed ).not.toHaveBeenCalled();

		rerender( renderView( [ 'title' ], 'wide' ) );
		rerender( renderView( [ 'title', 'cover' ], 'wide' ) );
		expect( onFieldRevealed ).toHaveBeenCalledWith( 'cover' );
	} );
} );

describe( 'scrollToEndQuickly', () => {
	let matchMedia;
	let requestAnimationFrame;

	beforeEach( () => {
		matchMedia = window.matchMedia;
		window.matchMedia = jest.fn( () => ( { matches: true } ) );
		requestAnimationFrame = window.requestAnimationFrame;
	} );

	afterEach( () => {
		window.matchMedia = matchMedia;
		window.requestAnimationFrame = requestAnimationFrame;
		document.body.innerHTML = '';
	} );

	it( 'uses positive scrollLeft for LTR tables', () => {
		const wrapper = makeScroller();

		scrollToEndQuickly( wrapper );

		expect( wrapper.scrollLeft ).toBe( 600 );
	} );

	it( 'uses negative scrollLeft for RTL tables', () => {
		const wrapper = makeScroller( { direction: 'rtl' } );

		scrollToEndQuickly( wrapper );

		expect( wrapper.scrollLeft ).toBe( -600 );
	} );

	it( 'keeps chasing the end while the table grows', () => {
		window.matchMedia = jest.fn( () => ( { matches: false } ) );
		const now = jest
			.spyOn( window.performance, 'now' )
			.mockReturnValue( 0 );
		let frame;
		window.requestAnimationFrame = jest.fn( ( callback ) => {
			frame = callback;
			return 1;
		} );
		const wrapper = makeScroller( { scrollWidth: 200 } );

		scrollToEndQuickly( wrapper );
		Object.defineProperty( wrapper, 'scrollWidth', {
			value: 500,
			configurable: true,
		} );
		frame( 180 );

		expect( wrapper.scrollLeft ).toBe( 300 );
		now.mockRestore();
	} );

	it( 'tracks the table edge without animation for reduced motion', () => {
		const now = jest
			.spyOn( window.performance, 'now' )
			.mockReturnValue( 0 );
		let frame;
		window.requestAnimationFrame = jest.fn( ( callback ) => {
			frame = callback;
			return 1;
		} );
		const wrapper = makeScroller( { scrollWidth: 200 } );

		scrollToEndQuickly( wrapper );
		Object.defineProperty( wrapper, 'scrollWidth', {
			value: 500,
			configurable: true,
		} );
		frame();

		expect( wrapper.scrollLeft ).toBe( 300 );
		now.mockRestore();
	} );

	it( 'stops following the edge when the user scrolls away', () => {
		const frames = [];
		window.requestAnimationFrame = jest.fn( ( callback ) => {
			frames.push( callback );
			return frames.length;
		} );
		const wrapper = makeScroller();

		scrollToEndQuickly( wrapper );
		wrapper.scrollLeft = 200;
		frames.shift()();

		expect( wrapper.scrollLeft ).toBe( 200 );
		expect( frames ).toHaveLength( 0 );
	} );

	it( 'stops tracking the table edge once its width is stable', () => {
		window.matchMedia = jest.fn( () => ( { matches: false } ) );
		const now = jest
			.spyOn( window.performance, 'now' )
			.mockReturnValue( 0 );
		const frames = [];
		window.requestAnimationFrame = jest.fn( ( callback ) => {
			frames.push( callback );
			return frames.length;
		} );
		const wrapper = makeScroller( { scrollWidth: 200 } );

		scrollToEndQuickly( wrapper );
		Object.defineProperty( wrapper, 'scrollWidth', {
			value: 500,
			configurable: true,
		} );
		frames.shift()( 180 );
		expect( wrapper.scrollLeft ).toBe( 300 );
		frames.shift()();
		frames.shift()();
		frames.shift()();

		expect( frames ).toHaveLength( 0 );
		now.mockRestore();
	} );
} );

describe( 'CollectionDataViews sub-items', () => {
	const relation = ( id, label ) => ( {
		id,
		label,
		editable: true,
		type: 'array',
		cortextType: 'relation',
	} );
	const subItemFields = {
		parent_field: 'field-21',
		children_field: 'field-22',
	};
	const topLevel = [
		{ id: 1, title: { raw: 'Launch' }, child_count: 2 },
		{ id: 4, title: { raw: 'Hiring' }, child_count: 0 },
	];
	const subItemsOfLaunch = [
		{ id: 2, title: { raw: 'Press kit' }, child_count: 0, parent: 1 },
		{ id: 3, title: { raw: 'Landing page' }, child_count: 0, parent: 1 },
	];

	function nestedRowsState( overrides = {} ) {
		return collectionRowsState( {
			data: topLevel,
			collection: { id: 7, sub_items: subItemFields },
			paginationInfo: { totalItems: 2, totalPages: 1 },
			loadSeq: 1,
			queryArgs: {
				trait: 7,
				context: 'edit',
				parent: 0,
				page: 1,
				per_page: 10,
			},
			...overrides,
		} );
	}

	function renderTable( view = tableView ) {
		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ view }
				onChangeView={ jest.fn() }
			/>
		);
	}

	const shownIds = () =>
		mockDataViews.mock.calls.at( -1 )[ 0 ].data.map( ( row ) => row.id );
	const actionIds = () =>
		mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.map( ( action ) => action.id );

	beforeEach( () => {
		mockDataViews.mockClear();
		mockDataViewRowReorder.mockClear();
		mockCreateRowDocument.mockReset();
		apiFetch.mockReset();
		apiFetch.mockResolvedValue( {
			rows: subItemsOfLaunch,
			totalPages: 1,
		} );
		window.sessionStorage.clear();
		dispatch( 'test/sub-items' ).setDefinition( null );
		useCollectionFieldsContext.mockReturnValue( collectionFieldState );
	} );

	it( 'adds only the Parent column when sub-items turn on, without scrolling to it', () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );
		const onChangeView = jest.fn();
		const view = { ...tableView, fields: [ 'title' ] };
		const ui = ( currentView ) => (
			<CollectionDataViews
				collectionId={ 7 }
				view={ currentView }
				onChangeView={ onChangeView }
			/>
		);
		const { rerender } = render( ui( view ) );
		scrollToEndQuickly.mockClear();
		onChangeView.mockClear();

		act( () => {
			dispatch( 'test/sub-items' ).setDefinition( subItemFields );
		} );
		useCollectionFieldsContext.mockReturnValue( {
			...collectionFieldState,
			fields: [
				...collectionFieldState.fields,
				relation( 'field-21', 'Parent' ),
				relation( 'field-22', 'Sub-items' ),
			],
		} );
		rerender( ui( view ) );

		const next = onChangeView.mock.calls.at( -1 )[ 0 ];
		expect( next.fields ).toContain( 'field-21' );
		expect( next.fields ).not.toContain( 'field-22' );
		rerender( ui( next ) );
		expect( scrollToEndQuickly ).not.toHaveBeenCalled();
	} );

	it( 'starts with the Sub-items column hidden, even while sub-items are off', () => {
		dispatch( 'test/sub-items' ).setDefinition( {
			...subItemFields,
			enabled: false,
		} );
		useCollectionRows.mockReturnValue( nestedRowsState() );
		useCollectionFieldsContext.mockReturnValue( {
			...collectionFieldState,
			fields: [
				relation( 'field-21', 'Parent' ),
				relation( 'field-22', 'Sub-items' ),
			],
		} );
		const onChangeView = jest.fn();
		render(
			<CollectionDataViews
				collectionId={ 7 }
				view={ { ...tableView, fields: [] } }
				onChangeView={ onChangeView }
			/>
		);

		const { fields } = onChangeView.mock.calls.at( -1 )[ 0 ];
		expect( fields ).toContain( 'field-21' );
		expect( fields ).not.toContain( 'field-22' );
	} );

	it( 'reads the top level in a table, and every level under a search or a filter', () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );

		renderTable();
		expect( useCollectionRows.mock.calls.at( -1 )[ 3 ].topLevel ).toBe(
			true
		);

		renderTable( { ...tableView, search: 'press' } );
		expect( useCollectionRows.mock.calls.at( -1 )[ 3 ].topLevel ).toBe(
			false
		);
	} );

	it( 'shows the sub-items of an open row after it, and drags them by level', async () => {
		window.sessionStorage.setItem(
			'cortext.expandedSubItems.7',
			JSON.stringify( [ 1 ] )
		);
		useCollectionRows.mockReturnValue( nestedRowsState() );

		renderTable();

		await waitFor( () => expect( shownIds() ).toEqual( [ 1, 2, 3, 4 ] ) );
		expect(
			new URL(
				apiFetch.mock.calls[ 0 ][ 0 ].path,
				'http://test'
			).searchParams.get( 'parent' )
		).toBe( '1' );
		expect( mockDataViewRowReorder ).not.toHaveBeenCalled();
		const { depths, rows } = mockSubItemRowReorder.mock.calls.at( -1 )[ 0 ];
		expect( rows.map( ( { id } ) => [ id, depths.get( id ) ] ) ).toEqual( [
			[ 1, 0 ],
			[ 2, 1 ],
			[ 3, 1 ],
			[ 4, 0 ],
		] );
	} );

	it( 'drags as any table does when a search lists every level', () => {
		mockSubItemRowReorder.mockClear();
		useCollectionRows.mockReturnValue( nestedRowsState() );
		renderTable( { ...tableView, search: 'press' } );
		expect( mockSubItemRowReorder ).not.toHaveBeenCalled();
		expect( mockDataViewRowReorder ).toHaveBeenCalled();
	} );

	it( 'offers Add sub-item only where sub-items show under their parent', () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );
		renderTable();
		expect( actionIds() ).toContain( 'add-sub-item' );

		// A collection without sub-items.
		useCollectionRows.mockReturnValue(
			nestedRowsState( { collection: { id: 7, sub_items: null } } )
		);
		renderTable();
		expect( actionIds() ).not.toContain( 'add-sub-item' );

		// A view that lists one level.
		useCollectionRows.mockReturnValue( nestedRowsState() );
		renderTable( { ...tableView, type: 'list' } );
		expect( actionIds() ).not.toContain( 'add-sub-item' );
	} );

	it( 'leaves Add sub-item out of rows the user can not edit', () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );
		renderTable();
		const { isEligible } = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'add-sub-item' );

		expect( isEligible( { id: 1, cortext_can_edit: true } ) ).toBe( true );
		expect( isEligible( { id: 1, cortext_can_edit: false } ) ).toBe(
			false
		);
	} );

	it( 'archives a selected row once when its sub-item is selected too', async () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );
		apiFetch.mockResolvedValue( {
			archived: [ 1, 2 ],
			post: { id: 1, status: 'crtxt_archived' },
		} );
		renderTable();
		const archive = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		apiFetch.mockClear();

		await act( async () => {
			await archive.callback( [
				topLevel[ 0 ],
				subItemsOfLaunch[ 0 ],
				topLevel[ 1 ],
			] );
		} );

		expect(
			apiFetch.mock.calls.map( ( [ request ] ) => request.path )
		).toEqual( [
			'/cortext/v1/documents/1/archive',
			'/cortext/v1/documents/4/archive',
		] );
	} );

	it( 'moves a selected sub-item to Trash itself when its parent leaves it behind', async () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );
		renderTable();
		const trash = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'delete-row' );
		apiFetch.mockClear();
		apiFetch.mockImplementation( async ( { path } ) => ( {
			id: Number( path.split( '/' ).at( -1 ) ),
			status: 'trash',
			cascade_deleted: [],
		} ) );

		await act( async () => {
			await trash.callback( [ topLevel[ 0 ], subItemsOfLaunch[ 0 ] ] );
		} );

		expect(
			apiFetch.mock.calls
				.filter( ( [ request ] ) => request.method === 'DELETE' )
				.map( ( [ request ] ) => request.path )
		).toEqual( [ '/wp/v2/crtxt_documents/1', '/wp/v2/crtxt_documents/2' ] );
		const notices = select( noticesStore ).getNotices();
		expect( notices.map( ( notice ) => notice.content ) ).toContain(
			'2 documents moved to Trash.'
		);
	} );

	it( 'counts the sub-items that come back with their parent on Undo', async () => {
		useCollectionRows.mockReturnValue( nestedRowsState() );
		renderTable();
		const archive = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'archive-row' );
		apiFetch.mockResolvedValue( {
			archived: [ 1, 2 ],
			restored: [ 1, 2 ],
		} );
		await act( async () => {
			await archive.callback( [ topLevel[ 0 ], subItemsOfLaunch[ 0 ] ] );
		} );
		const moved = select( noticesStore )
			.getNotices()
			.find( ( { content } ) => content === '2 documents archived.' );

		await act( async () => moved.actions[ 0 ].onClick() );

		await waitFor( () =>
			expect(
				select( noticesStore )
					.getNotices()
					.map( ( { content } ) => content )
			).toContain( '2 documents unarchived.' )
		);
	} );

	it( 'creates a sub-item under its row, opens the row and reads the page again', async () => {
		const rowsState = nestedRowsState();
		useCollectionRows.mockReturnValue( rowsState );
		mockCreateRowDocument.mockResolvedValue( { id: 9 } );
		renderTable();
		const addSubItem = mockDataViews.mock.calls
			.at( -1 )[ 0 ]
			.actions.find( ( action ) => action.id === 'add-sub-item' );

		await act( async () => {
			await addSubItem.callback( [ topLevel[ 1 ] ] );
		} );

		expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
			collectionId: 7,
			meta: { 'field-21': [ 4 ] },
		} );
		expect( rowsState.refresh ).toHaveBeenCalledTimes( 1 );
		expect(
			JSON.parse(
				window.sessionStorage.getItem( 'cortext.expandedSubItems.7' )
			)
		).toEqual( [ 4 ] );
	} );
} );
