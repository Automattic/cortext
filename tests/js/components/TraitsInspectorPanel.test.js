/**
 * Tests for `src/components/TraitsInspectorPanel.js`: the inspector panel that
 * lists a document's traits and offers "Add trait".
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

let mockRecord;
let mockReadOnlyState;
let mockTraits;
let mockTraitArgs;
let mockIsLastTrait;

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, disabled, label, onClick } ) => (
		<button
			type="button"
			aria-label={ label }
			disabled={ disabled }
			onClick={ onClick }
		>
			{ children }
		</button>
	),
	PanelBody: ( { title, children } ) => (
		<section aria-label={ title }>{ children }</section>
	),
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useSelect: ( callback ) =>
		callback( () => ( { getEntityRecord: () => mockRecord } ) ),
} ) );

jest.mock( '../../../src/documents/readOnlyStore', () => ( {
	__esModule: true,
	selectCurrentPostOrigin: () => null,
	selectCurrentPostReadOnlyState: () => mockReadOnlyState,
} ) );

jest.mock( '../../../src/documents', () => ( {
	__esModule: true,
	COLLECTION_ICON: 'collection-icon',
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/Infotip', () => ( {
	__esModule: true,
	default: ( { label, description } ) => (
		<div role="note" aria-label={ label }>
			{ description }
		</div>
	),
} ) );

jest.mock( '../../../src/hooks/useDocumentTraits', () => ( {
	__esModule: true,
	default: () => mockTraits,
} ) );

jest.mock( '../../../src/hooks/useTraitMemberships', () => ( {
	__esModule: true,
	default: ( args ) => {
		mockTraitArgs = args;
		return {
			canAdd: ! args.isReadOnly,
			canRemove: ! args.isReadOnly && ! mockIsLastTrait,
			isLastTrait: ! args.isReadOnly && mockIsLastTrait,
			addCollection: jest.fn(),
			removeCollection: mockRemoveCollection,
			isSaving: false,
			error: null,
		};
	},
} ) );

const mockRemoveCollection = jest.fn();
const mockRequestTraitRemoval = jest.fn();
jest.mock( '../../../src/hooks/traitRemovalRequests', () => ( {
	__esModule: true,
	requestTraitRemoval: ( ...args ) => mockRequestTraitRemoval( ...args ),
} ) );

jest.mock( '../../../src/components/AddTraitControl', () => ( {
	__esModule: true,
	default: ( { currentIds } ) => (
		<span data-testid="add-trait">{ [ ...currentIds ].join( ',' ) }</span>
	),
} ) );

jest.mock( '../../../src/components/AddFirstTraitAction', () => ( {
	__esModule: true,
	default: () => <span data-testid="add-first-trait" />,
} ) );

import TraitsInspectorPanel from '../../../src/components/TraitsInspectorPanel';

function renderPanel() {
	return render(
		<TraitsInspectorPanel postId={ 5 } postType="crtxt_document" />
	);
}

beforeEach( () => {
	mockRecord = { id: 5, cortext_in_tree: true, crtxt_trait: [ 11 ] };
	mockReadOnlyState = null;
	mockTraitArgs = null;
	mockIsLastTrait = false;
	mockRemoveCollection.mockReset();
	mockRequestTraitRemoval.mockReset();
	mockTraits = {
		hasResolved: true,
		collections: [
			{ id: 1, title: 'People', singular_name: 'Person', icon: '' },
			{ id: 2, title: 'Old', singular_name: '', active: false },
		],
	};
} );

describe( 'TraitsInspectorPanel', () => {
	it( 'lists the live traits by their singular name and offers to add more', () => {
		renderPanel();

		expect( screen.getByText( 'Person' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Old' ) ).toBeNull();
		expect( screen.getByTestId( 'add-trait' ) ).toHaveTextContent( '1,2' );
		expect( mockTraitArgs ).toMatchObject( {
			documentId: 5,
			isReadOnly: false,
			isInTree: true,
		} );
	} );

	it( 'says why the trait a source gave stays, and removes the others', () => {
		mockTraits.collections = [
			{
				id: 1,
				title: 'Automattic/cortext',
				source: { type: 'github-issues', name: 'GitHub', url: '' },
			},
			{ id: 3, title: 'Tasks', singular_name: 'Task' },
		];
		renderPanel();

		expect(
			screen.queryByRole( 'button', {
				name: 'Remove Automattic/cortext',
			} )
		).toBeNull();
		expect(
			screen.getByText(
				'This document comes from GitHub, so it keeps this trait.'
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Remove Task' } )
		).toBeInTheDocument();
	} );

	it( 'hands a removal to the property groups in the editor', async () => {
		mockRequestTraitRemoval.mockReturnValue( Promise.resolve() );
		renderPanel();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove Person' } )
		);

		await waitFor( () =>
			expect( mockRequestTraitRemoval ).toHaveBeenCalledWith(
				5,
				expect.objectContaining( { id: 1 } )
			)
		);
		expect( mockRemoveCollection ).not.toHaveBeenCalled();
	} );

	it( 'removes the trait itself when no editor takes the request', async () => {
		mockRequestTraitRemoval.mockReturnValue( null );
		mockRemoveCollection.mockResolvedValue();
		renderPanel();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove Person' } )
		);

		await waitFor( () =>
			expect( mockRemoveCollection ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 1 } )
			)
		);
	} );

	it( 'explains an inherited trait instead of offering to remove it', () => {
		mockTraits = {
			hasResolved: true,
			collections: [
				{
					id: 1,
					title: 'Authors',
					singular_name: 'Author',
					implied_by: [],
				},
				{
					id: 2,
					title: 'People',
					singular_name: 'Person',
					implied_by: [ 1 ],
				},
			],
		};

		renderPanel();

		expect(
			screen.getByRole( 'button', { name: 'Remove Author' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Remove Person' } )
		).toBeNull();
		expect(
			screen.getByText( 'inherited from Author' )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'note', { name: 'About Person' } )
		).toHaveTextContent( 'Inherited from Author. Remove Author first.' );
	} );

	it( 'says nothing about removing an inherited trait on a read-only document', () => {
		mockReadOnlyState = 'frozen';
		mockTraits = {
			hasResolved: true,
			collections: [
				{
					id: 1,
					title: 'Authors',
					singular_name: 'Author',
					implied_by: [],
				},
				{
					id: 2,
					title: 'People',
					singular_name: 'Person',
					implied_by: [ 1 ],
				},
			],
		};

		renderPanel();

		expect(
			screen.getByText( 'inherited from Author' )
		).toBeInTheDocument();
		expect( screen.queryByRole( 'note' ) ).toBeNull();
	} );

	it( 'says an inherited trait comes from one the user cannot read', () => {
		mockTraits = {
			hasResolved: true,
			collections: [
				{ id: 1, readable: false, implied_by: [] },
				{ id: 2, title: 'People', implied_by: [ 1 ] },
			],
		};

		renderPanel();

		expect( screen.getByText( 'inherited' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Remove People' } )
		).toBeNull();
		expect(
			screen.getByRole( 'note', { name: 'About People' } )
		).toHaveTextContent( 'Inherited from another trait on this document.' );
	} );

	it( 'offers to remove a trait that only archived traits bring', async () => {
		mockRequestTraitRemoval.mockReturnValue( null );
		mockRemoveCollection.mockResolvedValue();
		mockTraits = {
			hasResolved: true,
			collections: [
				{
					id: 1,
					title: 'Authors',
					singular_name: 'Author',
					active: false,
					implied_by: [],
				},
				{
					id: 2,
					title: 'People',
					singular_name: 'Person',
					implied_by: [ 1 ],
				},
			],
		};

		renderPanel();

		expect( screen.queryByText( /inherited/ ) ).toBeNull();
		expect( screen.queryByRole( 'note' ) ).toBeNull();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove Person' } )
		);
		await waitFor( () =>
			expect( mockRemoveCollection ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 2 } )
			)
		);
	} );

	it( 'tells a row apart from a page', () => {
		mockRecord = { ...mockRecord, cortext_in_tree: false };

		renderPanel();

		expect( mockTraitArgs.isInTree ).toBe( false );
	} );

	it( 'offers the first trait on a page without any', () => {
		mockRecord = { ...mockRecord, crtxt_trait: [] };
		mockTraits = { collections: [], hasResolved: true };

		renderPanel();

		expect( screen.getByTestId( 'add-first-trait' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'add-trait' ) ).toBeNull();
		expect(
			screen.getByText(
				'A trait gives this document properties. Documents with the same trait make up a collection.'
			)
		).toBeInTheDocument();
	} );

	it( 'lists the first trait of a page before its record has it', () => {
		mockRecord = { ...mockRecord, crtxt_trait: [] };

		renderPanel();

		expect( screen.getByText( 'Person' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'add-first-trait' ) ).toBeNull();
	} );

	it( 'offers no adding on a read-only document', () => {
		mockReadOnlyState = 'frozen';

		renderPanel();

		expect( screen.queryByTestId( 'add-trait' ) ).toBeNull();
		expect(
			screen.queryByRole( 'button', { name: 'Remove Person' } )
		).toBeNull();
		mockRecord = { ...mockRecord, crtxt_trait: [] };
		renderPanel();
		expect( screen.queryByTestId( 'add-first-trait' ) ).toBeNull();
	} );

	it( 'leaves collections out', () => {
		mockRecord = { id: 5, cortext_defines_trait: true };

		const { container } = renderPanel();

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'says why the last trait stays instead of offering to remove it', () => {
		mockIsLastTrait = true;
		renderPanel();

		expect(
			screen.queryByRole( 'button', { name: 'Remove Person' } )
		).toBeNull();
		expect( screen.getByLabelText( 'About Person' ) ).toHaveTextContent(
			'This document lives only in its collections, so it keeps at least one trait.'
		);
	} );
} );
