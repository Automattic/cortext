/**
 * Tests for `src/hooks/useSubItemsSwitch.js` and the two switches that use
 * it: they read the collection's record, so they always show the same.
 */

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '../../../src/components/fields/AddPropertyForm', () => ( {
	canAddPropertyTo: () => mockCanEdit.current,
} ) );
jest.mock( '../../../src/hooks/rowInvalidation', () => ( {
	notifyCollectionRowsChanged: jest.fn(),
} ) );
const mockCanEdit = { current: true };
let mockNotices;
let mockServer;
let mockRecord;
const mockListeners = new Set();
jest.mock( '@wordpress/components', () => ( {
	PanelBody: ( { children } ) => <section>{ children }</section>,
	ToggleControl: ( { label, help, checked, disabled, onChange } ) => (
		<div>
			<input
				type="checkbox"
				aria-label={ label }
				checked={ checked }
				disabled={ disabled }
				onChange={ ( event ) => onChange( event.target.checked ) }
			/>
			<span>{ help }</span>
		</div>
	),
} ) );
jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );
jest.mock( '@wordpress/data', () => {
	const { useSyncExternalStore } = jest.requireActual( 'react' );
	const select = () => ( { getEntityRecord: () => mockRecord } );
	return {
		useSelect: ( selector ) => {
			useSyncExternalStore(
				( listener ) => {
					mockListeners.add( listener );
					return () => mockListeners.delete( listener );
				},
				() => mockRecord
			);
			return selector( select );
		},
		useRegistry: () => ( {
			resolveSelect: () => ( {
				getEntityRecord: async () => {
					mockRecord = mockServer;
					mockListeners.forEach( ( listener ) => listener() );
				},
			} ),
		} ),
		useDispatch: () => mockNotices,
	};
} );

import apiFetch from '@wordpress/api-fetch';
import SubItemsPanel, {
	SubItemsViewOption,
} from '../../../src/components/SubItemsSwitch';
import { notifyCollectionRowsChanged } from '../../../src/hooks/rowInvalidation';

const SETTINGS = {
	enabled: true,
	parent_field: 'field-21',
	children_field: 'field-22',
};

function renderBoth() {
	render(
		<>
			<SubItemsViewOption collectionId={ 7 } />
			<SubItemsPanel collectionId={ 7 } />
		</>
	);
	return screen.getAllByRole( 'checkbox' );
}

beforeEach( () => {
	mockCanEdit.current = true;
	mockRecord = { id: 7, cortext_sub_items: null };
	mockServer = mockRecord;
	mockNotices = {
		invalidateResolution: jest.fn(),
		createErrorNotice: jest.fn(),
		createSuccessNotice: jest.fn(),
	};
	apiFetch.mockReset();
	notifyCollectionRowsChanged.mockReset();
} );

describe( 'the sub-items switches', () => {
	it( 'turn on together with one click', async () => {
		apiFetch.mockImplementation( async () => {
			mockServer = { id: 7, cortext_sub_items: SETTINGS };
		} );
		const [ inView, inDetails ] = renderBoth();

		fireEvent.click( inView );

		await waitFor( () => expect( inDetails ).toBeChecked() );
		expect( inView ).toBeChecked();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/collections/7/sub-items',
			method: 'PUT',
			data: { enabled: true },
		} );
		expect( notifyCollectionRowsChanged ).toHaveBeenCalledWith( 7 );
	} );

	it( 'stay enabled while they save, and ignore more clicks', async () => {
		let finishSaving;
		apiFetch.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishSaving = resolve;
				} )
		);
		const [ inView ] = renderBoth();

		fireEvent.click( inView );
		expect( inView ).toBeEnabled();
		fireEvent.click( inView );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		mockServer = { id: 7, cortext_sub_items: SETTINGS };
		await act( async () => finishSaving() );
		expect( inView ).toBeChecked();
	} );

	it( 'go back when the server refuses', async () => {
		apiFetch.mockRejectedValue( { message: 'Locked.' } );
		const [ inView, inDetails ] = renderBoth();

		await act( async () => inView.click() );

		expect( inView ).not.toBeChecked();
		expect( inDetails ).not.toBeChecked();
		expect( mockNotices.createErrorNotice ).toHaveBeenCalledWith(
			'Locked.',
			expect.anything()
		);
	} );

	it( 'say that they apply to the whole collection', () => {
		renderBoth();

		expect(
			screen.getAllByText( /Applies to the whole collection/ )
		).toHaveLength( 2 );
	} );

	it( 'leave View options, and lock in the details, without edit rights', () => {
		mockCanEdit.current = false;
		const switches = renderBoth();

		expect( switches ).toHaveLength( 1 );
		expect( switches[ 0 ] ).toBeDisabled();
	} );
} );
