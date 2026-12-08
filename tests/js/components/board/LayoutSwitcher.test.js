/**
 * Tests for `src/components/board/LayoutSwitcher.js`.
 */
import { fireEvent, render, screen } from '@testing-library/react';

import LayoutSwitcher from '../../../../src/components/board/LayoutSwitcher';

function openMenu( props ) {
	const onChange = jest.fn();
	render(
		<LayoutSwitcher type="table" onChange={ onChange } { ...props } />
	);
	fireEvent.click( screen.getByRole( 'button', { name: 'Layout' } ) );
	return onChange;
}

describe( 'LayoutSwitcher', () => {
	it( 'switches to the board', () => {
		const onChange = openMenu( { canUseBoard: true } );

		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: /Board/ } )
		);

		expect( onChange ).toHaveBeenCalledWith( 'board' );
	} );

	it( 'lists the board as unavailable without a property to group by', () => {
		openMenu( { canUseBoard: false } );

		const board = screen.getByRole( 'menuitemradio', { name: /Board/ } );
		expect( board ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( board ).toHaveTextContent(
			'Needs a Status, Select or Multi-select property.'
		);
	} );
} );
