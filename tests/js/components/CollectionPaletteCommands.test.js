/**
 * Tests for `src/components/CollectionPaletteCommands.js`.
 */

import { render } from '@testing-library/react';
import { select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import CollectionPaletteCommands from '../../../src/components/CollectionPaletteCommands';
import { canAddPropertyTo } from '../../../src/components/fields/AddPropertyForm';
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

jest.mock( '../../../src/hooks/useFieldMutations', () => ( {
	useCreateField: () => ( { run: mockCreate } ),
} ) );

const COLLECTION = { id: 7, cortext_defines_trait: true };

function registered( name ) {
	const calls = mockUseCommand.mock.calls.filter(
		( [ command ] ) => command.name === name
	);
	return calls.at( -1 )?.[ 0 ];
}

function renderCommands( { record = COLLECTION } = {} ) {
	useOpenDocument.mockReturnValue( { record } );
	return render(
		<CollectionPaletteCommands
			focusCanvas={ jest.fn() }
			openPrompt={ jest.fn() }
		/>
	);
}

beforeEach( () => {
	jest.clearAllMocks();
	canAddPropertyTo.mockReturnValue( true );
} );

describe( 'CollectionPaletteCommands', () => {
	it( 'registers nothing for a page, or a collection the user cannot change', () => {
		renderCommands( { record: { id: 3 } } );
		expect( mockUseCommand ).not.toHaveBeenCalled();

		canAddPropertyTo.mockReturnValue( false );
		renderCommands();
		expect( mockUseCommand ).not.toHaveBeenCalled();
	} );

	it( 'lists the types that need only a name and adds the chosen one', async () => {
		const openPrompt = jest.fn();
		useOpenDocument.mockReturnValue( { record: COLLECTION } );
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
