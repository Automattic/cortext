import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from '@wordpress/element';

// jsdom has no layout for dnd-kit to measure, so the drag tests call the
// context's handlers.
let mockDnd;
jest.mock( '@dnd-kit/core', () => {
	const actual = jest.requireActual( '@dnd-kit/core' );
	return {
		...actual,
		DndContext: ( props ) => {
			mockDnd = props;
			return <actual.DndContext { ...props } />;
		},
	};
} );

import CollectionViewTabs, {
	fitTabs,
} from '../../../src/components/CollectionViewTabs';
import { createDefaultView } from '../../../src/components/collectionViewConfig';

const viewList = [
	{ slug: 'default', title: 'Peek', view: createDefaultView() },
	{
		slug: 'view-1',
		title: 'Focus',
		view: createDefaultView( { type: 'grid' } ),
	},
	{
		slug: 'view-2',
		title: 'Later',
		view: createDefaultView( { type: 'list' } ),
	},
];

function renderTabs( props = {} ) {
	const handlers = {
		onSelect: jest.fn(),
		onCreate: jest.fn(),
		onDuplicate: jest.fn(),
		onRename: jest.fn(),
		onMove: jest.fn(),
		onDelete: jest.fn(),
		onCopyLink: jest.fn(),
	};
	// The collection starts its tabs again for each view, so this does too.
	function Harness() {
		const [ activeSlug, setActiveSlug ] = useState( 'default' );
		const nextTabRef = useRef( null );
		return (
			<CollectionViewTabs
				key={ activeSlug }
				viewList={ viewList }
				activeSlug={ activeSlug }
				nextTabRef={ nextTabRef }
				isReadOnly={ false }
				canCopyLink
				canUseBoard={ false }
				{ ...handlers }
				onSelect={ ( slug ) => {
					handlers.onSelect( slug );
					setActiveSlug( slug );
				} }
				{ ...props }
			/>
		);
	}
	render( <Harness /> );
	return handlers;
}

function tab( name ) {
	return screen.getByRole( 'tab', { name, exact: true } );
}

async function settle( callback ) {
	await act( async () => callback() );
}

describe( 'fitTabs', () => {
	const slugs = [ 'a', 'b', 'c', 'd' ];

	it( 'shows every tab that fits', () => {
		expect( fitTabs( slugs, [ 50, 50, 50, 50 ], 220, 'a', 72 ) ).toEqual(
			slugs
		);
	} );

	it( 'keeps room for the more button and the tabs in order', () => {
		expect( fitTabs( slugs, [ 50, 50, 50, 50 ], 200, 'a', 72 ) ).toEqual( [
			'a',
			'b',
		] );
	} );

	it( 'always keeps the active tab', () => {
		expect( fitTabs( slugs, [ 50, 50, 50, 50 ], 200, 'd', 72 ) ).toEqual( [
			'a',
			'd',
		] );
	} );
} );

describe( 'CollectionViewTabs', () => {
	it( 'shows the views as tabs with the open one selected', () => {
		renderTabs();

		expect(
			screen.getByRole( 'tablist', { name: 'Views' } )
		).toBeVisible();
		expect( tab( 'Peek' ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( tab( 'Peek' ) ).toHaveAttribute( 'tabindex', '0' );
		expect( tab( 'Focus' ) ).toHaveAttribute( 'tabindex', '-1' );
	} );

	it( 'moves between views with the arrow keys, Home and End', () => {
		const { onSelect } = renderTabs();

		tab( 'Peek' ).focus();
		fireEvent.keyDown( tab( 'Peek' ), { key: 'ArrowRight' } );
		expect( tab( 'Focus' ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( tab( 'Focus' ) ).toHaveFocus();

		fireEvent.keyDown( tab( 'Focus' ), { key: 'End' } );
		expect( tab( 'Later' ) ).toHaveFocus();

		fireEvent.keyDown( tab( 'Later' ), { key: 'ArrowRight' } );
		expect( tab( 'Peek' ) ).toHaveFocus();
		expect( onSelect ).toHaveBeenLastCalledWith( 'default' );
	} );

	it( 'keeps the focus on the tab that was clicked', async () => {
		renderTabs();

		await settle( () => fireEvent.click( tab( 'Focus' ) ) );

		expect( tab( 'Focus' ) ).toHaveFocus();
	} );

	it( 'leaves the focus alone when the tabs first show', () => {
		renderTabs();

		expect( document.body ).toHaveFocus();
	} );

	it( 'renames the open view in place of its tab', async () => {
		const { onRename } = renderTabs();

		await settle( () => fireEvent.click( tab( 'Peek' ) ) );
		await settle( () =>
			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Rename' } )
			)
		);
		const name = screen.getByLabelText( 'View name' );
		expect( name ).toHaveValue( 'Peek' );
		expect( name ).toHaveFocus();

		fireEvent.change( name, { target: { value: 'Overview' } } );
		fireEvent.keyDown( name, { key: 'Enter' } );

		expect( onRename ).toHaveBeenCalledWith( 'Overview' );
		expect(
			screen.queryByLabelText( 'View name' )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the old name on Escape', async () => {
		const { onRename } = renderTabs();

		await settle( () => fireEvent.click( tab( 'Peek' ) ) );
		await settle( () =>
			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Rename' } )
			)
		);
		const name = screen.getByLabelText( 'View name' );
		fireEvent.change( name, { target: { value: 'Overview' } } );
		fireEvent.keyDown( name, { key: 'Escape' } );

		expect( onRename ).not.toHaveBeenCalled();
		expect( tab( 'Peek' ) ).toHaveFocus();
	} );

	it( 'selects a view and opens its menu on right click', async () => {
		const { onSelect, onMove } = renderTabs();

		await settle( () => fireEvent.contextMenu( tab( 'Focus' ) ) );

		expect( onSelect ).toHaveBeenCalledWith( 'view-1' );
		expect(
			screen.getByRole( 'menuitem', { name: 'Rename' } )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Move left' } )
		);
		expect( onMove ).toHaveBeenCalledWith( 'view-1', 0 );
	} );

	it( 'opens the menu from the keyboard', async () => {
		renderTabs();

		await settle( () =>
			fireEvent.keyDown( tab( 'Peek' ), { key: 'F10', shiftKey: true } )
		);

		expect(
			screen.getByRole( 'menuitem', { name: 'Rename' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'menuitem', { name: 'Move left' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByRole( 'menuitem', { name: 'Copy link' } )
		).toBeInTheDocument();
	} );

	it( "moves through a view's menu with the arrow keys", async () => {
		// The menu skips items without a size, and jsdom gives them none.
		const offsetWidth = jest
			.spyOn( HTMLElement.prototype, 'offsetWidth', 'get' )
			.mockReturnValue( 100 );
		renderTabs();
		await settle( () => fireEvent.click( tab( 'Peek' ) ) );
		const item = ( name ) => screen.getByRole( 'menuitem', { name } );
		const press = ( code ) =>
			fireEvent.keyDown( document.activeElement, { code } );

		item( 'Rename' ).focus();
		press( 'ArrowDown' );
		expect( item( 'Duplicate' ) ).toHaveFocus();
		press( 'ArrowUp' );
		press( 'ArrowUp' );
		expect( item( 'Delete' ) ).toHaveFocus();
		offsetWidth.mockRestore();
	} );

	it( 'adds a view with the name and layout picked', async () => {
		const { onCreate } = renderTabs();

		await settle( () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New view' } )
			)
		);
		fireEvent.change( screen.getByLabelText( 'Name' ), {
			target: { value: 'Shelf' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Grid' } ) );

		expect( onCreate ).toHaveBeenCalledWith( {
			type: 'grid',
			title: 'Shelf',
		} );
	} );

	it( "doesn't offer a board without a property to group by", async () => {
		const { onCreate } = renderTabs();

		await settle( () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New view' } )
			)
		);
		const board = screen.getByRole( 'button', { name: 'Board' } );
		expect( board ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( board );

		expect( onCreate ).not.toHaveBeenCalled();
	} );

	it( "puts the views that don't fit in a more menu", async () => {
		const MORE_CLASS = 'cortext-collection-view-bar__more';
		const offsetWidth = jest
			.spyOn( HTMLElement.prototype, 'offsetWidth', 'get' )
			.mockImplementation( function () {
				return this.classList.contains( MORE_CLASS ) ? 60 : 100;
			} );
		const clientWidth = jest
			.spyOn( HTMLElement.prototype, 'clientWidth', 'get' )
			.mockReturnValue( 300 );
		const { onSelect } = renderTabs();

		expect( screen.getAllByRole( 'tab' ) ).toHaveLength( 1 );
		await settle( () =>
			fireEvent.click( screen.getByRole( 'button', { name: '2 more' } ) )
		);
		screen.getByRole( 'menuitem', { name: 'Focus' } ).focus();
		fireEvent.keyDown( document.activeElement, { code: 'ArrowDown' } );
		const later = screen.getByRole( 'menuitem', { name: 'Later' } );
		expect( later ).toHaveFocus();
		fireEvent.click( later );

		expect( onSelect ).toHaveBeenCalledWith( 'view-2' );
		expect( tab( 'Later' ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( tab( 'Later' ) ).toHaveFocus();
		offsetWidth.mockRestore();
		clientWidth.mockRestore();
	} );

	it( 'only switches views when read only', async () => {
		renderTabs( { isReadOnly: true } );

		expect(
			screen.queryByRole( 'button', { name: 'New view' } )
		).not.toBeInTheDocument();
		await settle( () => fireEvent.contextMenu( tab( 'Focus' ) ) );
		fireEvent.click( tab( 'Peek' ) );

		expect(
			screen.queryByRole( 'menuitem', { name: 'Rename' } )
		).not.toBeInTheDocument();
	} );

	it( 'names the views it announces while one is dragged', () => {
		renderTabs();
		const { announcements } = mockDnd.accessibility;

		expect(
			announcements.onDragStart( { active: { id: 'view-1' } } )
		).toBe( 'Picked up Focus.' );
		expect(
			announcements.onDragOver( {
				active: { id: 'view-1' },
				over: { id: 'view-2' },
			} )
		).toBe( 'Focus is over Later.' );
	} );

	it( 'moves a dropped view without opening the menu', async () => {
		jest.useFakeTimers();
		const { onMove } = renderTabs();

		await settle( () =>
			mockDnd.onDragStart( { active: { id: 'default' } } )
		);
		await settle( () =>
			mockDnd.onDragEnd( {
				active: { id: 'default' },
				over: { id: 'view-2' },
			} )
		);
		// The click that ends the drag lands on the tab.
		await settle( () => fireEvent.click( tab( 'Peek' ) ) );

		expect( onMove ).toHaveBeenCalledWith( 'default', 2 );
		expect(
			screen.queryByRole( 'menuitem', { name: 'Rename' } )
		).not.toBeInTheDocument();

		await settle( () => jest.runOnlyPendingTimers() );
		await settle( () => fireEvent.click( tab( 'Peek' ) ) );
		expect(
			screen.getByRole( 'menuitem', { name: 'Rename' } )
		).toBeInTheDocument();
		jest.useRealTimers();
	} );

	it( 'leaves the order alone when a drag is cancelled', async () => {
		const { onMove } = renderTabs();

		await settle( () =>
			mockDnd.onDragStart( { active: { id: 'view-1' } } )
		);
		await settle( () => mockDnd.onDragCancel() );

		expect( onMove ).not.toHaveBeenCalled();
	} );
} );
