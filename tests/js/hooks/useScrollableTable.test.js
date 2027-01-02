import { act, render, screen } from '@testing-library/react';
import { useRef } from '@wordpress/element';

import useScrollableTable from '../../../src/hooks/useScrollableTable';

let resize;

function Table( { title } ) {
	const ref = useRef();
	useScrollableTable( ref, title, [] );
	return (
		<div ref={ ref }>
			<div className="dataviews-layout__container" data-testid="scroller">
				<table className="dataviews-view-table">
					<thead>
						<tr>
							<th>Title</th>
						</tr>
					</thead>
				</table>
			</div>
		</div>
	);
}

function setWidths( scrollWidth, clientWidth ) {
	const scroller = screen.getByTestId( 'scroller' );
	Object.defineProperties( scroller, {
		scrollWidth: { value: scrollWidth, configurable: true },
		clientWidth: { value: clientWidth, configurable: true },
	} );
	act( () => resize() );
	return scroller;
}

describe( 'useScrollableTable', () => {
	const original = window.ResizeObserver;

	beforeEach( () => {
		window.ResizeObserver = class {
			constructor( callback ) {
				resize = callback;
			}
			observe() {}
			disconnect() {}
		};
	} );

	afterEach( () => {
		window.ResizeObserver = original;
	} );

	it( 'names a table that scrolls and lets the keyboard reach it', () => {
		render( <Table title="Recipes" /> );
		setWidths( 900, 390 );

		expect(
			screen.getByRole( 'region', { name: 'Scrollable table: Recipes' } )
		).toHaveAttribute( 'tabindex', '0' );
	} );

	it( 'names a table without a title too', () => {
		render( <Table title="" /> );
		setWidths( 900, 390 );

		expect(
			screen.getByRole( 'region', { name: 'Scrollable table' } )
		).toBeInTheDocument();
	} );

	it( 'is no stop for the keyboard once the table fits', () => {
		render( <Table title="Recipes" /> );
		setWidths( 900, 390 );
		const scroller = setWidths( 900, 900 );

		expect( screen.queryByRole( 'region' ) ).not.toBeInTheDocument();
		expect( scroller ).not.toHaveAttribute( 'tabindex' );
	} );
} );
