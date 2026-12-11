import { fireEvent, render, screen } from '@testing-library/react';

import useTabBetweenValues from '../../../src/hooks/useTabBetweenValues';

function Value( { children } ) {
	return (
		<div
			role="button"
			tabIndex={ 0 }
			className="cortext-editable-cell__shell"
		>
			{ children }
		</div>
	);
}

function LockedValue( { children } ) {
	return (
		<div className="cortext-editable-cell__shell cortext-editable-cell__shell--readonly">
			{ children }
		</div>
	);
}

function Open( { children } ) {
	return (
		<button type="button" className="cortext-title-cell__open">
			{ children }
		</button>
	);
}

function Collection() {
	return (
		<div className="cortext-data-view" ref={ useTabBetweenValues() }>
			<Value>Title 1</Value>
			<Open>Open 1</Open>
			<div className="cortext-cell-checkbox">
				<input type="checkbox" aria-label="Done 1" />
			</div>
			<LockedValue>Title 2</LockedValue>
			<Open>Open 2</Open>
			<LockedValue>Status 2</LockedValue>
			<div className="cortext-cell-checkbox">
				<input type="checkbox" aria-label="Done 2" disabled />
			</div>
			<Value>Title 3</Value>
		</div>
	);
}

// Returns whether Tab was left to the browser.
function pressTab( options = {} ) {
	return fireEvent.keyDown( document.activeElement, {
		key: 'Tab',
		...options,
	} );
}

const ORDER = [
	[ 'button', 'Title 1' ],
	[ 'button', 'Open 1' ],
	[ 'checkbox', 'Done 1' ],
	// The locked row can be opened, but its values are not stops.
	[ 'button', 'Open 2' ],
	[ 'button', 'Title 3' ],
];
const stop = ( [ role, name ] ) => screen.getByRole( role, { name } );

describe( 'useTabBetweenValues', () => {
	it( 'moves through values and Open buttons, then leaves', () => {
		render( <Collection /> );
		stop( ORDER[ 0 ] ).focus();
		for ( const next of ORDER.slice( 1 ) ) {
			expect( pressTab() ).toBe( false );
			expect( stop( next ) ).toHaveFocus();
		}
		expect( pressTab() ).toBe( true );
	} );

	it( 'goes back the same way with Shift+Tab, then leaves', () => {
		render( <Collection /> );
		stop( ORDER.at( -1 ) ).focus();
		for ( const previous of ORDER.slice( 0, -1 ).reverse() ) {
			expect( pressTab( { shiftKey: true } ) ).toBe( false );
			expect( stop( previous ) ).toHaveFocus();
		}
		expect( pressTab( { shiftKey: true } ) ).toBe( true );
	} );

	it( 'leaves browser shortcuts and cards alone', () => {
		function Cards( { layout } ) {
			return (
				<div
					className="cortext-data-view"
					ref={ useTabBetweenValues() }
				>
					<div className={ layout }>
						<Value>One</Value>
						<Value>Two</Value>
					</div>
				</div>
			);
		}
		const { unmount } = render( <Collection /> );
		stop( ORDER[ 0 ] ).focus();
		expect( pressTab( { ctrlKey: true } ) ).toBe( true );
		unmount();

		for ( const layout of [
			'cortext-board',
			'cortext-calendar',
			'cortext-timeline',
		] ) {
			const cards = render( <Cards layout={ layout } /> );
			const one = screen.getByRole( 'button', { name: 'One' } );
			one.focus();
			expect( pressTab() ).toBe( true );
			expect( one ).toHaveFocus();
			cards.unmount();
		}
	} );
} );
