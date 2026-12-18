import { act, render, screen, waitFor } from '@testing-library/react';

// jsdom has no layout for dnd-kit to measure, so the tests drop straight
// through the context's handler.
let mockDnd;
jest.mock( '@dnd-kit/core', () => ( {
	...jest.requireActual( '@dnd-kit/core' ),
	DndContext: ( props ) => {
		mockDnd = props;
		return props.children;
	},
} ) );

const mockReorderTemplates = jest.fn();
jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	reorderTemplates: ( ...args ) => mockReorderTemplates( ...args ),
} ) );

import SortableTemplateItems from '../../../src/components/SortableTemplateItems';

const templates = [
	{ id: 1, title: 'One', menu_order: 0 },
	{ id: 2, title: 'Two', menu_order: 1 },
	{ id: 3, title: 'Three', menu_order: 2 },
];

function renderItems( onError = jest.fn() ) {
	render(
		<SortableTemplateItems
			templates={ templates }
			renderItem={ ( template ) => (
				<span key={ template.id } data-testid="item">
					{ template.title }
				</span>
			) }
			onError={ onError }
		/>
	);
	return onError;
}

function drop( activeId, overId ) {
	act( () => {
		mockDnd.onDragEnd( {
			active: { id: activeId },
			over: { id: overId },
		} );
	} );
}

beforeEach( () => {
	mockReorderTemplates.mockReset();
} );

describe( 'SortableTemplateItems', () => {
	it( 'renders each template with a handle to move it', () => {
		renderItems();

		expect(
			screen.getAllByTestId( 'item' ).map( ( item ) => item.textContent )
		).toEqual( [ 'One', 'Two', 'Three' ] );
		expect(
			screen.getByRole( 'button', { name: 'Move “Two”' } )
		).toBeInTheDocument();
	} );

	it( 'saves the new order when a template is dropped', async () => {
		mockReorderTemplates.mockResolvedValue( [] );
		renderItems();

		drop( 1, 2 );

		// The new order shows while it saves.
		expect(
			screen.getAllByTestId( 'item' ).map( ( item ) => item.textContent )
		).toEqual( [ 'Two', 'One', 'Three' ] );

		await waitFor( () =>
			expect( mockReorderTemplates ).toHaveBeenCalledWith( [
				expect.objectContaining( { id: 2 } ),
				expect.objectContaining( { id: 1 } ),
				expect.objectContaining( { id: 3 } ),
			] )
		);
	} );

	it( 'leaves the order alone when a template is dropped in place', () => {
		renderItems();

		drop( 2, 2 );

		expect( mockReorderTemplates ).not.toHaveBeenCalled();
	} );

	it( 'says so when the order can’t be saved', async () => {
		mockReorderTemplates.mockRejectedValue( new Error( 'nope' ) );
		const onError = renderItems();

		drop( 1, 2 );

		await waitFor( () =>
			expect( onError ).toHaveBeenCalledWith(
				"Couldn't save the templates' order."
			)
		);
	} );

	it( 'names the templates it announces while one is dragged', () => {
		renderItems();
		const { announcements } = mockDnd.accessibility;

		expect( announcements.onDragStart( { active: { id: 3 } } ) ).toBe(
			'Picked up Three.'
		);
		expect(
			announcements.onDragEnd( {
				active: { id: 3 },
				over: { id: 1 },
			} )
		).toBe( 'Three was dropped over One.' );
	} );

	it( 'leaves the order alone when a drag is cancelled', () => {
		renderItems();

		act( () => mockDnd.onDragStart( { active: { id: 1 } } ) );
		act( () => mockDnd.onDragCancel() );

		expect( mockReorderTemplates ).not.toHaveBeenCalled();
		expect(
			screen.getAllByTestId( 'item' ).map( ( item ) => item.textContent )
		).toEqual( [ 'One', 'Two', 'Three' ] );
	} );
} );
