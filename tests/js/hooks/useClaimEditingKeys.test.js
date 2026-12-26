import { fireEvent, render, screen } from '@testing-library/react';

import useClaimEditingKeys, {
	HANDLES_TAB_ATTRIBUTE,
} from '../../../src/hooks/useClaimEditingKeys';

function Container( { escapeWithin } ) {
	const ref = useClaimEditingKeys( { escapeWithin } );
	return (
		<div ref={ ref }>
			<div className="cell">
				<button type="button">In a cell</button>
			</div>
			<button type="button">Outside a cell</button>
			<input
				aria-label="Editor"
				{ ...{ [ HANDLES_TAB_ATTRIBUTE ]: '' } }
			/>
		</div>
	);
}

// `fireEvent` returns false when a listener prevented the default.
describe( 'useClaimEditingKeys', () => {
	it( 'claims every Escape in the container without a selector', () => {
		render( <Container /> );
		expect(
			fireEvent.keyDown(
				screen.getByRole( 'button', { name: 'Outside a cell' } ),
				{ key: 'Escape' }
			)
		).toBe( false );
	} );

	it( 'claims Escape only from inside the selector when given one', () => {
		render( <Container escapeWithin=".cell" /> );
		expect(
			fireEvent.keyDown(
				screen.getByRole( 'button', { name: 'In a cell' } ),
				{ key: 'Escape' }
			)
		).toBe( false );
		expect(
			fireEvent.keyDown(
				screen.getByRole( 'button', { name: 'Outside a cell' } ),
				{ key: 'Escape' }
			)
		).toBe( true );
	} );

	it( 'claims Tab only from an element that handles it', () => {
		render( <Container /> );
		expect(
			fireEvent.keyDown( screen.getByRole( 'textbox' ), {
				key: 'Tab',
			} )
		).toBe( false );
		expect(
			fireEvent.keyDown(
				screen.getByRole( 'button', { name: 'Outside a cell' } ),
				{ key: 'Tab' }
			)
		).toBe( true );
	} );

	it( 'leaves keys with modifiers alone', () => {
		render( <Container /> );
		expect(
			fireEvent.keyDown( screen.getByRole( 'textbox' ), {
				key: 'Escape',
				metaKey: true,
			} )
		).toBe( true );
	} );
} );
