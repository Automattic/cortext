import { render, waitFor, within } from '@testing-library/react';

jest.mock( '@wordpress/components', () => ( {
	Button: ( { children, ...props } ) => (
		<button type="button" { ...props }>
			{ children }
		</button>
	),
	Dropdown: ( { renderToggle } ) => (
		<div>{ renderToggle( { isOpen: false, onToggle: jest.fn() } ) }</div>
	),
} ) );

import TableCalculationsFooter from '../../../src/components/TableCalculationsFooter';

const field = {
	id: 'field-1',
	label: 'Pages',
	type: 'integer',
	cortextType: 'number',
	getValue: ( { item } ) => item.pages,
};

function tableWrapper() {
	const wrapper = document.createElement( 'div' );
	wrapper.innerHTML =
		'<table class="dataviews-view-table"><tbody></tbody></table>';
	document.body.appendChild( wrapper );
	return wrapper;
}

function renderFooter( props = {} ) {
	const wrapper = tableWrapper();
	render(
		<TableCalculationsFooter
			wrapperRef={ { current: wrapper } }
			view={ {
				fields: [ 'field-1' ],
				calculations: { 'field-1': 'sum' },
			} }
			fields={ [ field ] }
			onChangeView={ jest.fn() }
			{ ...props }
		/>
	);
	return wrapper;
}

describe( 'TableCalculationsFooter', () => {
	afterEach( () => {
		document.body.innerHTML = '';
	} );

	it( 'shows the totals the server sends', async () => {
		const wrapper = renderFooter( {
			calculations: {
				'field-1': { calculation: 'sum', value: 30 },
			},
		} );

		await waitFor( () =>
			expect( within( wrapper ).getByText( '30' ) ).toBeInTheDocument()
		);
		expect( within( wrapper ).getByText( 'Sum' ) ).toBeInTheDocument();
	} );

	it( 'leaves the result blank until its total arrives', async () => {
		const wrapper = renderFooter( {
			calculations: {
				'field-1': { calculation: 'average', value: 30 },
			},
		} );

		await waitFor( () =>
			expect( within( wrapper ).getByText( 'Sum' ) ).toBeInTheDocument()
		);
		expect( within( wrapper ).queryByText( '30' ) ).not.toBeInTheDocument();
	} );
} );
