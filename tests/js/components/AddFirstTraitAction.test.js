/**
 * Tests for `src/components/AddFirstTraitAction.js`: the "Add trait" offered
 * next to the title of a page in the tree that has no traits yet, or only
 * archived and trashed ones.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

let mockRecord;
const mockInvalidate = jest.fn();
const mockCreateErrorNotice = jest.fn();
const mockCreateSuccessNotice = jest.fn();

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useSelect: ( callback ) =>
		callback( () => ( { getEntityRecord: () => mockRecord } ) ),
	useDispatch: () => ( {
		invalidateResolution: mockInvalidate,
		createErrorNotice: mockCreateErrorNotice,
		createSuccessNotice: mockCreateSuccessNotice,
	} ),
} ) );

jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: 'core/notices',
} ) );

const mockWriteDocumentTraits = jest.fn();
jest.mock( '../../../src/documents/writeTraits', () => ( {
	__esModule: true,
	addDocumentTrait: ( ...args ) => mockWriteDocumentTraits( ...args ),
} ) );

let mockTraits;
const mockUseDocumentTraits = jest.fn();
jest.mock( '../../../src/hooks/useDocumentTraits', () => ( {
	__esModule: true,
	default: ( documentId ) => {
		mockUseDocumentTraits( documentId );
		return documentId ? mockTraits : { collections: [], hasResolved: true };
	},
} ) );

jest.mock( '../../../src/components/AddTraitControl', () => ( {
	__esModule: true,
	default: ( { currentIds, help, isSaving, onAdd, renderToggle } ) => (
		<div>
			<p>{ help }</p>
			{ renderToggle( {
				ref: null,
				isOpen: false,
				onToggle: () => {},
				disabled: isSaving,
			} ) }
			<button
				type="button"
				onClick={ () =>
					onAdd( { id: 9, meta: { cortext_fields: [ 4, 5 ] } } )
				}
			>
				Pick Books
			</button>
			<span data-testid="current">{ currentIds.size }</span>
		</div>
	),
} ) );

import AddFirstTraitAction from '../../../src/components/AddFirstTraitAction';

function action( postId = 5 ) {
	return (
		<AddFirstTraitAction
			postId={ postId }
			postType="crtxt_document"
			renderToggle={ ( { disabled } ) => (
				<button type="button" disabled={ disabled }>
					Add trait
				</button>
			) }
		/>
	);
}

function renderAction() {
	return render( action() );
}

beforeEach( () => {
	mockRecord = { id: 5, cortext_in_tree: true, crtxt_trait: [] };
	mockTraits = { collections: [], hasResolved: true };
	mockUseDocumentTraits.mockReset();
	mockWriteDocumentTraits.mockReset().mockResolvedValue( {
		collections: [ { id: 9, title: 'Books', singular_name: 'Book' } ],
		added: [ 9 ],
		removed: [],
	} );
	mockCreateErrorNotice.mockReset();
	mockCreateSuccessNotice.mockReset();
} );

describe( 'AddFirstTraitAction', () => {
	it( 'gives a page in the tree its first trait', async () => {
		renderAction();

		expect( screen.getByText( 'Add trait' ) ).toBeInTheDocument();
		expect( screen.getByTestId( 'current' ) ).toHaveTextContent( '0' );
		expect(
			screen.getByText( /It stays where it is in the sidebar\./ )
		).toBeInTheDocument();
		fireEvent.click( screen.getByText( 'Pick Books' ) );

		await waitFor( () =>
			expect( mockWriteDocumentTraits ).toHaveBeenCalledWith(
				5,
				9,
				mockInvalidate,
				[ 4, 5 ]
			)
		);
		await waitFor( () =>
			expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
				'Added “Book”.',
				expect.objectContaining( { type: 'snackbar' } )
			)
		);
	} );

	it.each( [
		[ 'a page that already has a trait', { crtxt_trait: [ 3 ] } ],
		[ 'a row', { cortext_in_tree: false, crtxt_trait: [ 3 ] } ],
		[ 'a collection', { cortext_defines_trait: true } ],
	] )( 'is not offered on %s', ( _label, overrides ) => {
		mockRecord = { ...mockRecord, ...overrides };
		mockTraits = {
			collections: [ { id: 3, title: 'Books', active: true } ],
			hasResolved: true,
		};

		const { container } = renderAction();

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'shows on a page without traits while it listens for them', () => {
		mockTraits = { collections: [], hasResolved: false };

		renderAction();

		expect( mockUseDocumentTraits ).toHaveBeenCalledWith( 5 );
		expect( screen.getByText( 'Add trait' ) ).toBeInTheDocument();
	} );

	it( 'goes away once the page has a trait, before its record says so', () => {
		const { container, rerender } = renderAction();

		mockTraits = {
			collections: [ { id: 9, title: 'Books', active: true } ],
			hasResolved: true,
		};
		rerender( action() );

		expect( container ).toBeEmptyDOMElement();
	} );

	it.each( [
		[ 'archived', { active: false } ],
		[ 'in the trash', { active: false } ],
		[ 'unreadable', { readable: false } ],
	] )(
		'is offered on a page whose only trait is %s',
		( _label, overrides ) => {
			mockRecord = { ...mockRecord, crtxt_trait: [ 3 ] };
			mockTraits = {
				collections: [ { id: 3, title: 'Books', ...overrides } ],
				hasResolved: true,
			};

			renderAction();

			expect( mockUseDocumentTraits ).toHaveBeenCalledWith( 5 );
			expect( screen.getByText( 'Add trait' ) ).toBeInTheDocument();
		}
	);

	it( 'waits for the traits of a page that has some', () => {
		mockRecord = { ...mockRecord, crtxt_trait: [ 3 ] };
		mockTraits = { collections: [], hasResolved: false };

		const { container } = renderAction();

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'stays busy after a write until the page shows its trait, then starts fresh', async () => {
		const { rerender } = renderAction();

		fireEvent.click( screen.getByText( 'Pick Books' ) );
		await waitFor( () =>
			expect( mockWriteDocumentTraits ).toHaveBeenCalled()
		);
		await waitFor( () =>
			expect( screen.getByText( 'Add trait' ) ).toBeDisabled()
		);

		mockTraits = {
			collections: [ { id: 9, title: 'Books', active: true } ],
			hasResolved: true,
		};
		rerender( action() );
		expect( screen.queryByText( 'Add trait' ) ).not.toBeInTheDocument();

		mockTraits = { collections: [], hasResolved: true };
		rerender( action() );
		expect( screen.getByText( 'Add trait' ) ).toBeEnabled();
	} );

	it( 'starts fresh on another page while the last one is still saving', async () => {
		mockWriteDocumentTraits.mockReturnValue( new Promise( () => {} ) );
		const { rerender } = renderAction();

		fireEvent.click( screen.getByText( 'Pick Books' ) );
		await waitFor( () =>
			expect( screen.getByText( 'Add trait' ) ).toBeDisabled()
		);

		mockRecord = { id: 6, cortext_in_tree: true, crtxt_trait: [] };
		rerender( action( 6 ) );

		expect( screen.getByText( 'Add trait' ) ).toBeEnabled();
	} );

	it( 'says so when the trait could not be added', async () => {
		mockWriteDocumentTraits.mockRejectedValue( new Error( 'Nope' ) );
		renderAction();

		fireEvent.click( screen.getByText( 'Pick Books' ) );

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith( 'Nope', {
				type: 'snackbar',
			} )
		);
		expect( screen.getByText( 'Add trait' ) ).toBeEnabled();
	} );
} );
