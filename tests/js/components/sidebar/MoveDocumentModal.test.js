/**
 * Tests for `src/components/sidebar/MoveDocumentModal.js`: the tree of places
 * a document can move to, gone through and searched with the keyboard.
 */
import apiFetch from '@wordpress/api-fetch';
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

const mockMove = jest.fn();

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '../../../../src/documents', () => ( {
	__esModule: true,
	documentTitle: ( record ) =>
		record?.title?.raw ?? record?.title ?? '(untitled)',
	listIconForRecord: () => null,
	useDocumentActions: () => ( { move: mockMove } ),
} ) );

jest.mock( '../../../../src/components/sidebar/useSidebarDnd', () => ( {
	__esModule: true,
	focusDocumentRow: jest.fn(),
} ) );

import MoveDocumentModal from '../../../../src/components/sidebar/MoveDocumentModal';

const place = ( id, parent, title, extra = {} ) => ( {
	id,
	parent,
	title,
	icon: '',
	cortext_defines_trait: false,
	has_children: false,
	can_hold: true,
	...extra,
} );

// Cooking
//   Bread        (moves)
//   Dinners
// Garden         (closed)
//   Tomatoes
// Recipes        (collection)
// Someone's      (can't edit)
const TREE = {
	path: [ 1 ],
	branches: [
		{
			parent: 0,
			total: 4,
			offset: 0,
			documents: [
				place( 1, 0, 'Cooking', { has_children: true } ),
				place( 4, 0, 'Garden', { has_children: true } ),
				place( 6, 0, 'Recipes', {
					cortext_defines_trait: true,
					can_hold: false,
				} ),
				place( 7, 0, 'Someone’s', { can_hold: false } ),
			],
		},
		{
			parent: 1,
			total: 2,
			offset: 0,
			documents: [
				place( 2, 1, 'Bread', { has_children: true } ),
				place( 3, 1, 'Dinners' ),
			],
		},
	],
};

const GARDEN = {
	branches: [
		{
			parent: 4,
			total: 1,
			offset: 0,
			documents: [ place( 5, 4, 'Tomatoes' ) ],
		},
	],
};

const FOUND = {
	matches: [ 5, 8 ],
	documents: [
		place( 4, 0, 'Garden' ),
		place( 5, 4, 'Tomatoes' ),
		place( 1, 0, 'Cooking' ),
		place( 2, 1, 'Bread' ),
		place( 8, 2, 'Tomato bread' ),
	],
	has_more: false,
};

const names = () =>
	screen
		.getAllByRole( 'treeitem' )
		.map(
			( item ) =>
				item.querySelector( '.cortext-move-document__title' )
					.textContent
		);
const item = ( name ) =>
	screen.getAllByRole( 'treeitem' )[ names().indexOf( name ) ];
const press = ( key ) =>
	fireEvent.keyDown( screen.getByRole( 'combobox' ), { key } );
const activeName = () =>
	names()[
		screen
			.getAllByRole( 'treeitem' )
			.findIndex(
				( row ) => row.getAttribute( 'aria-selected' ) === 'true'
			)
	];

async function open() {
	const onClose = jest.fn();
	render(
		<MoveDocumentModal
			record={ { id: 2, title: { raw: 'Bread' } } }
			onClose={ onClose }
		/>
	);
	await screen.findByText( 'Cooking' );
	return { onClose };
}

beforeEach( () => {
	mockMove.mockReset().mockResolvedValue( {} );
	apiFetch.mockReset().mockImplementation( async ( { path } ) => {
		if ( path.includes( 'search=' ) ) {
			return FOUND;
		}
		return path.includes( 'parent=4' ) ? GARDEN : TREE;
	} );
} );

describe( 'MoveDocumentModal', () => {
	it( 'opens the branch the document is in and marks its parent', async () => {
		await open();
		expect( names() ).toEqual( [
			'Top level',
			'Cooking',
			'Bread',
			'Dinners',
			'Garden',
			'Recipes',
			'Someone’s',
		] );
		expect( item( 'Cooking' ) ).toHaveTextContent( 'Now here' );
		expect( item( 'Cooking' ) ).toHaveAttribute(
			'aria-current',
			'location'
		);
		expect( item( 'Bread' ) ).not.toHaveAttribute( 'aria-expanded' );
		expect( screen.getByText( 'Now inside “Cooking”' ) ).toBeVisible();
	} );

	it( 'only lights up and takes places the document can go, and says why not', async () => {
		await open();
		fireEvent.mouseMove( item( 'Garden' ) );
		expect( activeName() ).toBe( 'Garden' );
		for ( const [ name, reason ] of [
			[ 'Bread', 'Moving this' ],
			[ 'Cooking', 'Now here' ],
			[ 'Recipes', "Can't hold documents" ],
			[ 'Someone’s', "You can't edit it" ],
		] ) {
			expect( item( name ) ).toHaveAttribute( 'aria-disabled', 'true' );
			expect( item( name ) ).toHaveTextContent( reason );
			fireEvent.mouseMove( item( name ) );
			expect( activeName() ).toBeUndefined();
			fireEvent.click( item( name ) );
		}
		press( 'Enter' );
		expect( mockMove ).not.toHaveBeenCalled();
	} );

	it( 'opens and closes branches with the keyboard, and picks with Enter', async () => {
		const { onClose } = await open();
		// Nothing is picked yet.
		press( 'Enter' );
		expect( mockMove ).not.toHaveBeenCalled();
		press( 'ArrowDown' );
		expect( activeName() ).toBe( 'Top level' );
		// The current parent is heard, not picked; the document is skipped.
		press( 'ArrowDown' );
		expect( activeName() ).toBeUndefined();
		expect( screen.getByRole( 'combobox' ) ).toHaveAttribute(
			'aria-activedescendant',
			item( 'Cooking' ).id
		);
		press( 'Enter' );
		expect( mockMove ).not.toHaveBeenCalled();
		press( 'ArrowDown' );
		expect( activeName() ).toBe( 'Dinners' );
		press( 'ArrowDown' );
		expect( activeName() ).toBe( 'Garden' );
		press( 'ArrowRight' );
		await screen.findByText( 'Tomatoes' );
		press( 'ArrowRight' );
		expect( activeName() ).toBe( 'Tomatoes' );
		press( 'ArrowLeft' );
		press( 'ArrowLeft' );
		expect( screen.queryByText( 'Tomatoes' ) ).toBeNull();

		press( 'Enter' );
		await waitFor( () => expect( onClose ).toHaveBeenCalled() );
		expect( mockMove ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 2 } ),
			4,
			expect.any( Function )
		);
	} );

	it( 'shows what it finds under its parents and waits for the results', async () => {
		await open();
		fireEvent.change( screen.getByRole( 'combobox' ), {
			target: { value: 'tom' },
		} );
		// The results of what's typed aren't here yet.
		press( 'Enter' );
		expect( mockMove ).not.toHaveBeenCalled();

		await waitFor( () =>
			expect( names() ).toEqual( [
				'Garden',
				'Tomatoes',
				'Cooking',
				'Bread',
				'Tomato bread',
			] )
		);
		expect( activeName() ).toBe( 'Tomatoes' );
		expect( item( 'Tomato bread' ) ).toHaveTextContent( 'Moves with it' );
		fireEvent.click( item( 'Tomato bread' ) );
		expect( mockMove ).not.toHaveBeenCalled();
		// The parents above what it finds are places too.
		press( 'ArrowUp' );
		expect( activeName() ).toBe( 'Garden' );
		await act( async () => press( 'Enter' ) );
		expect( mockMove.mock.calls[ 0 ][ 1 ] ).toBe( 4 );
	} );

	it( 'stays open and says so when the move fails', async () => {
		mockMove.mockRejectedValue( new Error( 'Nope.' ) );
		const { onClose } = await open();
		await act( async () => {
			fireEvent.click( item( 'Garden' ) );
		} );
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope.' );
		expect( onClose ).not.toHaveBeenCalled();
	} );
} );
