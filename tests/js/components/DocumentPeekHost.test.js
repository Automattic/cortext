import { act, render, screen } from '@testing-library/react';

const mockNavigate = jest.fn();
jest.mock( '@wordpress/route', () => ( {
	useNavigate: () => mockNavigate,
	useSearch: () => ( {} ),
	useParams: () => ( { _splat: '' } ),
} ) );

jest.mock( '@tanstack/react-router', () => ( {
	useParams: () => ( { _splat: '' } ),
} ) );

jest.mock( '../../../src/hooks/useCollectionFields', () => () => ( {
	detailFields: [
		{
			id: 'field-7',
			label: 'Status',
			cortextFieldType: 'text',
			editable: true,
		},
	],
	allDetailFields: [
		{
			id: 'field-7',
			label: 'Status',
			cortextFieldType: 'text',
			editable: true,
		},
	],
	detailLayoutEntries: [],
} ) );

jest.mock( '../../../src/components/DocumentPeekLayer', () => ( {
	DocumentPeekSlot: {
		Fill: ( { children } ) => (
			<div data-testid="row-detail-sidebar">{ children }</div>
		),
	},
} ) );

const mockRowDetailView = jest.fn( ( props ) => (
	<div data-testid="row-detail-view">
		{ props.row?.meta?.[ 'field-7' ] ?? '' }
	</div>
) );
jest.mock( '../../../src/components/RowDetailView', () => ( {
	__esModule: true,
	default: ( props ) => mockRowDetailView( props ),
} ) );

import DocumentPeekHost from '../../../src/components/DocumentPeekHost';
import {
	DocumentPeekProvider,
	useDocumentPeekActions,
} from '../../../src/components/DocumentPeekProvider';

let capturedActions;
function CaptureActions() {
	capturedActions = useDocumentPeekActions();
	return null;
}

function renderHost() {
	return render(
		<DocumentPeekProvider>
			<CaptureActions />
			<DocumentPeekHost />
		</DocumentPeekProvider>
	);
}

describe( 'DocumentPeekHost', () => {
	beforeEach( () => {
		capturedActions = null;
		mockNavigate.mockReset();
		mockRowDetailView.mockClear();
	} );

	it( 'rerenders the open side peek when its source row list changes', async () => {
		let rows = [ { id: 99, meta: { 'field-7': 'Open' } } ];
		let notifyRowsChanged;
		const source = {
			kind: 'collection',
			collectionId: 44,
			getRowList: () => rows,
			subscribeToRowList: ( listener ) => {
				notifyRowsChanged = listener;
				return jest.fn();
			},
		};

		renderHost();

		await act( async () => {
			capturedActions.openDocument( {
				id: 99,
				postType: 'crtxt_document',
				collectionId: 44,
				preferredMode: 'side',
				source,
			} );
		} );

		expect( screen.getByTestId( 'row-detail-view' ) ).toHaveTextContent(
			'Open'
		);

		rows = [ { id: 99, meta: { 'field-7': 'Closed' } } ];
		act( () => {
			notifyRowsChanged();
		} );

		expect( screen.getByTestId( 'row-detail-view' ) ).toHaveTextContent(
			'Closed'
		);
		expect( mockRowDetailView ).toHaveBeenLastCalledWith(
			expect.objectContaining( {
				row: expect.objectContaining( {
					meta: { 'field-7': 'Closed' },
				} ),
			} )
		);
	} );
	it( 'offers the way back to the list a peek was opened from', async () => {
		const onBack = jest.fn();
		renderHost();

		await act( async () => {
			capturedActions.openDocument( {
				id: 99,
				postType: 'crtxt_document',
				collectionId: 44,
				preferredMode: 'modal',
				back: { label: 'Templates', onBack },
			} );
		} );

		const props = mockRowDetailView.mock.lastCall[ 0 ];
		expect( props.back ).toEqual( { label: 'Templates', onBack } );

		await act( async () => {
			await props.onBack();
		} );

		expect( onBack ).toHaveBeenCalledTimes( 1 );
		expect( screen.queryByTestId( 'row-detail-view' ) ).toBeNull();
	} );
} );
