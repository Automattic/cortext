/**
 * Tests for `src/components/CollectionPaletteCommands.js`.
 */

import { render } from '@testing-library/react';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { dispatch, select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import CollectionPaletteCommands from '../../../src/components/CollectionPaletteCommands';
import { canAddPropertyTo } from '../../../src/components/fields/AddPropertyForm';
import { findCanvasOwnerBlock } from '../../../src/components/CanvasOwnerInspector';
import useCollectionFields from '../../../src/hooks/useCollectionFields';
import { useOpenDocument } from '../../../src/components/paletteCommandUtils';

const mockUseCommand = jest.fn();
const mockCreate = jest.fn();

jest.mock( '@wordpress/commands', () => ( {
	useCommand: ( command ) => mockUseCommand( command ),
} ) );

jest.mock( '../../../src/components/paletteCommandUtils', () => ( {
	useOpenDocument: jest.fn(),
	useRunFromPalette: () => async ( close, action ) => {
		close();
		await action();
	},
	PromptItem: ( { value, label } ) => (
		<span data-value={ value }>{ label }</span>
	),
} ) );

jest.mock( '../../../src/components/fields/AddPropertyForm', () => ( {
	canAddPropertyTo: jest.fn(),
} ) );

jest.mock( '../../../src/components/CanvasOwnerInspector', () => ( {
	findCanvasOwnerBlock: jest.fn(),
} ) );

jest.mock( '../../../src/hooks/useCollectionFields', () => jest.fn() );

jest.mock( '../../../src/hooks/useFieldMutations', () => ( {
	useCreateField: () => ( { run: mockCreate } ),
} ) );

const COLLECTION = { id: 7, cortext_defines_trait: true };
const OWNER = {
	clientId: 'owner',
	attributes: { collectionId: 7, view: { type: 'table', fields: [] } },
};

function registered( name ) {
	const calls = mockUseCommand.mock.calls.filter(
		( [ command ] ) => command.name === name
	);
	return calls.at( -1 )?.[ 0 ];
}

function renderCommands( { record = COLLECTION, fields = [] } = {} ) {
	useOpenDocument.mockReturnValue( { record } );
	useCollectionFields.mockReturnValue( { fields } );
	return render(
		<CollectionPaletteCommands
			focusCanvas={ jest.fn() }
			openPrompt={ jest.fn() }
		/>
	);
}

let updateBlockAttributes;

beforeEach( () => {
	jest.clearAllMocks();
	updateBlockAttributes = jest
		.spyOn( dispatch( blockEditorStore ), 'updateBlockAttributes' )
		.mockImplementation( () => {} );
	canAddPropertyTo.mockReturnValue( true );
	findCanvasOwnerBlock.mockReturnValue( OWNER );
} );

afterEach( () => {
	updateBlockAttributes.mockRestore();
} );

describe( 'CollectionPaletteCommands', () => {
	it( 'registers nothing for a page, or a collection the user cannot change', () => {
		renderCommands( { record: { id: 3 } } );
		expect( mockUseCommand ).not.toHaveBeenCalled();

		canAddPropertyTo.mockReturnValue( false );
		renderCommands();
		expect( mockUseCommand ).not.toHaveBeenCalled();
	} );

	it( 'offers the other layouts, and the board only with a property to group by', () => {
		const { rerender } = renderCommands();

		expect( registered( 'cortext/action/add-property' ) ).toBeDefined();
		expect( registered( 'cortext/action/switch-to-table' ).disabled ).toBe(
			true
		);
		expect( registered( 'cortext/action/switch-to-grid' ) ).toMatchObject( {
			label: 'Switch to grid',
			disabled: false,
		} );
		expect( registered( 'cortext/action/switch-to-list' ).disabled ).toBe(
			false
		);
		expect( registered( 'cortext/action/switch-to-board' ).disabled ).toBe(
			true
		);

		useCollectionFields.mockReturnValue( {
			fields: [ { id: 'field-5', cortextFieldType: 'select' } ],
		} );
		rerender(
			<CollectionPaletteCommands
				focusCanvas={ jest.fn() }
				openPrompt={ jest.fn() }
			/>
		);
		expect( registered( 'cortext/action/switch-to-board' ).disabled ).toBe(
			false
		);
	} );

	it( 'leaves out the layouts when the collection view is not in the canvas', () => {
		findCanvasOwnerBlock.mockReturnValue( null );
		renderCommands();

		expect( registered( 'cortext/action/add-property' ) ).toBeDefined();
		expect( registered( 'cortext/action/switch-to-grid' ).disabled ).toBe(
			true
		);
	} );

	it( 'switches the layout on the collection view block', async () => {
		renderCommands();
		const close = jest.fn();

		await registered( 'cortext/action/switch-to-grid' ).callback( {
			close,
		} );

		expect( close ).toHaveBeenCalled();
		expect( updateBlockAttributes ).toHaveBeenCalledWith( 'owner', {
			view: expect.objectContaining( { type: 'grid' } ),
		} );
	} );

	it( 'lists the types that need only a name and adds the chosen one', async () => {
		const openPrompt = jest.fn();
		useOpenDocument.mockReturnValue( { record: COLLECTION } );
		useCollectionFields.mockReturnValue( { fields: [] } );
		render(
			<CollectionPaletteCommands
				focusCanvas={ jest.fn() }
				openPrompt={ openPrompt }
			/>
		);
		registered( 'cortext/action/add-property' ).callback();
		const { renderItems } = openPrompt.mock.calls[ 0 ][ 0 ];

		const items = renderItems( { search: ' Budget ', close: jest.fn() } );
		const types = items.map( ( item ) => item.key );
		expect( types ).toContain( 'number' );
		expect( types ).toContain( 'status' );
		[ 'relation', 'rollup', 'formula', 'unique_id' ].forEach( ( type ) =>
			expect( types ).not.toContain( type )
		);
		const number = items.find( ( item ) => item.key === 'number' );
		expect( number.props.label ).toBe( 'Number' );

		mockCreate.mockResolvedValueOnce( { id: 9, name: 'Budget' } );
		await number.props.onSelect();
		expect( mockCreate ).toHaveBeenCalledWith( {
			title: 'Budget',
			type: 'number',
		} );
		expect( select( noticesStore ).getNotices() ).toContainEqual(
			expect.objectContaining( {
				id: 'cortext-property-added',
				content: 'Added “Budget”.',
				type: 'snackbar',
			} )
		);

		const unnamed = renderItems( { search: '', close: jest.fn() } );
		const status = unnamed.find( ( item ) => item.key === 'status' );
		expect( status.props.label ).toBe( 'Status' );
		mockCreate.mockResolvedValueOnce( { id: 10, name: 'Status' } );
		await status.props.onSelect();
		expect( mockCreate ).toHaveBeenLastCalledWith(
			expect.objectContaining( {
				title: 'Status',
				type: 'select',
				status_groups: true,
			} )
		);
	} );
} );
