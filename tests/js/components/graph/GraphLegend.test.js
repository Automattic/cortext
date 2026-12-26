import { fireEvent, render, screen } from '@testing-library/react';

import GraphLegend from '../../../../src/components/graph/GraphLegend';

const groups = ( count ) =>
	Array.from( { length: count }, ( _, index ) => ( {
		key: index + 1,
		label: `Collection ${ index + 1 }`,
		color: 4,
		count: index + 1,
	} ) );

function renderLegend( props ) {
	const handlers = { onPress: jest.fn(), onPoint: jest.fn() };
	render( <GraphLegend pressed={ null } { ...handlers } { ...props } /> );
	return handlers;
}

describe( 'GraphLegend', () => {
	it( 'lists the biggest collections first and the rest on demand', () => {
		renderLegend( { groups: groups( 9 ) } );

		const names = () =>
			screen
				.getAllByRole( 'button', { name: /^Collection/ } )
				.map( ( button ) => button.textContent );
		expect( names() ).toHaveLength( 6 );
		expect( names()[ 0 ] ).toBe( 'Collection 9' );

		fireEvent.click( screen.getByRole( 'button', { name: '3 more' } ) );
		expect( names() ).toHaveLength( 9 );
	} );

	it( 'shows a seventh collection instead of a button for one', () => {
		renderLegend( { groups: groups( 7 ) } );
		expect( screen.getAllByRole( 'button' ) ).toHaveLength( 7 );
	} );

	it( 'lights a collection while pointed at, and keeps it when pressed', () => {
		const { onPress, onPoint } = renderLegend( { groups: groups( 2 ) } );
		const button = screen.getByRole( 'button', { name: 'Collection 1' } );

		fireEvent.mouseEnter( button );
		expect( onPoint ).toHaveBeenLastCalledWith( 1 );
		fireEvent.mouseLeave( button );
		expect( onPoint ).toHaveBeenLastCalledWith( null );
		fireEvent.click( button );
		expect( onPress ).toHaveBeenCalledWith( 1 );
	} );

	it( 'lets go of a pressed collection', () => {
		const { onPress } = renderLegend( { groups: groups( 2 ), pressed: 1 } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Collection 1' } )
		);
		expect( onPress ).toHaveBeenCalledWith( null );
	} );
} );
