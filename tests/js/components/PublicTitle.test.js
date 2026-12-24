import { fireEvent, render, screen } from '@testing-library/react';

import PublicTitle, {
	PublicSubItemsContext,
} from '../../../src/components/PublicTitle';

const ITEM = {
	id: 1,
	title: { raw: 'Launch', rendered: 'Launch' },
	link: 'https://example.com/launch',
	child_count: 1,
};

function renderTitle( item, subItems ) {
	return render(
		<PublicSubItemsContext.Provider value={ subItems }>
			<PublicTitle item={ item } />
		</PublicSubItemsContext.Provider>
	);
}

const nesting = ( overrides ) => ( {
	depths: new Map(),
	expandedIds: new Set(),
	loadingIds: new Set(),
	failedIds: new Set(),
	toggleRow: jest.fn(),
	...overrides,
} );

describe( 'PublicTitle', () => {
	it( 'shows only the title in a view on one level', () => {
		renderTitle( ITEM, null );

		expect( screen.getByRole( 'link' ) ).toHaveTextContent( 'Launch' );
		expect( screen.queryByRole( 'button' ) ).toBeNull();
	} );

	it( 'names a row without a title, so its link can be pressed', () => {
		renderTitle( { ...ITEM, title: { raw: '', rendered: '' } }, null );

		expect( screen.getByRole( 'link' ) ).toHaveTextContent( '(untitled)' );
	} );

	it( 'opens a row that has sub-items', () => {
		const subItems = nesting();
		renderTitle( ITEM, subItems );

		const toggle = screen.getByRole( 'button', { name: 'Expand Launch' } );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		fireEvent.click( toggle );
		expect( subItems.toggleRow ).toHaveBeenCalledWith( 1 );
	} );

	it( 'shows no arrow without sub-items, and says how deep the row sits', () => {
		renderTitle(
			{ ...ITEM, child_count: 0 },
			nesting( { depths: new Map( [ [ 1, 1 ] ] ) } )
		);

		expect( screen.queryByRole( 'button' ) ).toBeNull();
		expect( screen.getByRole( 'link' ) ).toHaveAccessibleDescription(
			'Hierarchy level 2'
		);
	} );

	it( 'says when the sub-items could not load', () => {
		renderTitle( ITEM, nesting( { failedIds: new Set( [ 1 ] ) } ) );

		expect( screen.getByText( "Couldn't load sub-items." ) ).toBeVisible();
	} );
} );
