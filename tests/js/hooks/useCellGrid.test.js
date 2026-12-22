import { fireEvent, render, screen } from '@testing-library/react';

import { isRTL } from '@wordpress/i18n';

import useCellGrid from '../../../src/hooks/useCellGrid';

jest.mock( '@wordpress/i18n', () => ( {
	...jest.requireActual( '@wordpress/i18n' ),
	isRTL: jest.fn( () => false ),
} ) );

function Table( { isEnabled = true } ) {
	const ref = useCellGrid( isEnabled );
	return (
		<div ref={ ref }>
			<table className="dataviews-view-table">
				<thead>
					<tr>
						<th>Title</th>
						<th>Status</th>
						<th>Formula</th>
					</tr>
				</thead>
				<tbody>
					<tr className="dataviews-view-table__group-header-row">
						<td colSpan={ 3 }>Group</td>
					</tr>
					{ [ 'One', 'Two' ].map( ( row ) => (
						<tr key={ row }>
							<td>
								<div
									role="button"
									tabIndex={ 0 }
									className="cortext-editable-cell__shell"
								>
									{ row }
								</div>
							</td>
							<td>
								<div
									role="button"
									tabIndex={ 0 }
									className="cortext-editable-cell__shell"
								>
									{ `${ row } status` }
								</div>
							</td>
							<td>{ `${ row } formula` }</td>
							<td>
								<input aria-label={ `${ row } editor` } />
								<span
									role="button"
									tabIndex={ 0 }
									className="cortext-row-drag-handle"
								>
									{ `${ row } handle` }
								</span>
							</td>
						</tr>
					) ) }
				</tbody>
				<tfoot>
					<tr>
						<td>
							<button type="button">Count</button>
						</td>
						<td>
							<button type="button">Sum</button>
						</td>
					</tr>
				</tfoot>
			</table>
			<input aria-label="Outside" />
		</div>
	);
}

function press( key, options = {} ) {
	fireEvent.keyDown( document.activeElement, { key, ...options } );
}

describe( 'useCellGrid', () => {
	it( 'marks the table as a grid', () => {
		render( <Table /> );
		expect( screen.getByRole( 'grid' ) ).toBeInTheDocument();
	} );

	it( 'moves along rows and columns, skipping group headers', () => {
		render( <Table /> );
		screen.getByRole( 'button', { name: 'One' } ).focus();

		press( 'ArrowRight' );
		expect(
			screen.getByRole( 'button', { name: 'One status' } )
		).toHaveFocus();

		press( 'ArrowDown' );
		expect(
			screen.getByRole( 'button', { name: 'Two status' } )
		).toHaveFocus();

		press( 'ArrowUp' );
		press( 'ArrowUp' );
		// The first data row is the top: the group header is skipped.
		expect(
			screen.getByRole( 'button', { name: 'One status' } )
		).toHaveFocus();

		press( 'ArrowLeft' );
		expect( screen.getByRole( 'button', { name: 'One' } ) ).toHaveFocus();
	} );

	it( 'focuses a cell with nothing focusable in it, so it can be read', () => {
		render( <Table /> );
		screen.getByRole( 'button', { name: 'One status' } ).focus();
		press( 'ArrowRight' );
		expect( screen.getByText( 'One formula' ) ).toHaveFocus();
		press( 'ArrowLeft' );
		expect(
			screen.getByRole( 'button', { name: 'One status' } )
		).toHaveFocus();
	} );

	it( 'jumps to the ends of the row and of the table', () => {
		render( <Table /> );
		screen.getByRole( 'button', { name: 'One' } ).focus();

		// The last cell's first focusable element is its drag handle.
		press( 'End' );
		expect(
			screen.getByRole( 'button', { name: 'One handle' } )
		).toHaveFocus();

		screen.getByRole( 'button', { name: 'Two status' } ).focus();
		press( 'Home' );
		expect( screen.getByRole( 'button', { name: 'Two' } ) ).toHaveFocus();
		press( 'Home', { ctrlKey: true } );
		expect( screen.getByRole( 'button', { name: 'One' } ) ).toHaveFocus();
		press( 'End', { ctrlKey: true } );
		expect(
			screen.getByRole( 'button', { name: 'Two handle' } )
		).toHaveFocus();
	} );

	it( 'leaves arrow keys to a text field in a cell and to the drag handle', () => {
		render( <Table /> );
		const editor = screen.getByRole( 'textbox', { name: 'One editor' } );
		editor.focus();
		expect( fireEvent.keyDown( editor, { key: 'ArrowLeft' } ) ).toBe(
			true
		);
		expect( editor ).toHaveFocus();

		const handle = screen.getByRole( 'button', { name: 'One handle' } );
		handle.focus();
		expect( fireEvent.keyDown( handle, { key: 'ArrowDown' } ) ).toBe(
			true
		);
		expect( handle ).toHaveFocus();
	} );

	it( 'leaves the calculations footer alone', () => {
		render( <Table /> );
		const count = screen.getByRole( 'button', { name: 'Count' } );
		count.focus();
		expect( fireEvent.keyDown( count, { key: 'ArrowRight' } ) ).toBe(
			true
		);
		expect( count ).toHaveFocus();
	} );

	it( 'swaps Left and Right in a right-to-left table', () => {
		isRTL.mockReturnValue( true );
		render( <Table /> );
		screen.getByRole( 'button', { name: 'One' } ).focus();
		press( 'ArrowLeft' );
		expect(
			screen.getByRole( 'button', { name: 'One status' } )
		).toHaveFocus();
		isRTL.mockReturnValue( false );
		press( 'Home', { ctrlKey: true } );
		expect( screen.getByRole( 'button', { name: 'One' } ) ).toHaveFocus();
	} );

	it( 'keeps an arrow at the table edge from leaving the table', () => {
		render( <Table /> );
		screen.getByRole( 'button', { name: 'One' } ).focus();
		expect(
			fireEvent.keyDown( document.activeElement, { key: 'ArrowLeft' } )
		).toBe( false );
		expect( screen.getByRole( 'button', { name: 'One' } ) ).toHaveFocus();
	} );

	it( 'leaves keys alone in text fields and when turned off', () => {
		const { unmount } = render( <Table /> );
		const outside = screen.getByRole( 'textbox', { name: 'Outside' } );
		outside.focus();
		expect( fireEvent.keyDown( outside, { key: 'ArrowDown' } ) ).toBe(
			true
		);
		unmount();

		render( <Table isEnabled={ false } /> );
		screen.getByRole( 'button', { name: 'One' } ).focus();
		press( 'ArrowRight' );
		expect( screen.getByRole( 'button', { name: 'One' } ) ).toHaveFocus();
		expect( screen.queryByRole( 'grid' ) ).not.toBeInTheDocument();
	} );
} );
