import { render } from '@testing-library/react';

import WelcomeCharacter from '../../../src/tour/WelcomeCharacter';

let mockLooks;

jest.mock( '../../../src/hooks/useLooks', () => ( {
	__esModule: true,
	default: () => mockLooks,
} ) );

const looks = [ 'cortext', 'wordpress', 'margin', 'doodle' ].map( ( id ) => ( {
	id,
	palette: { swatches: [ '', '', '', `var(--${ id })`, '' ] },
} ) );

it( 'shows the looks’ accents and follows the one in use', () => {
	mockLooks = { looks, look: looks[ 0 ] };
	const { container, rerender } = render( <WelcomeCharacter /> );
	const character = container.querySelector( '.cortext-character' );
	expect(
		[ ...container.querySelectorAll( '.cortext-character__swatch' ) ].map(
			( swatch ) => swatch.style.fill
		)
	).toEqual( looks.map( ( { id } ) => `var(--${ id })` ) );
	expect( character ).toHaveAttribute( 'data-choice', '0' );
	expect( character ).toHaveAttribute( 'data-intro' );

	mockLooks = { looks, look: looks[ 3 ] };
	rerender( <WelcomeCharacter /> );
	expect( character ).toHaveAttribute( 'data-choice', '3' );
	expect(
		character.style.getPropertyValue( '--cortext-character-column' )
	).toBe( '0' );
	expect(
		character.style.getPropertyValue( '--cortext-character-row' )
	).toBe( '1' );
	expect( character ).not.toHaveAttribute( 'data-intro' );

	// A look that isn't one of these.
	mockLooks = { looks, look: null };
	rerender( <WelcomeCharacter /> );
	expect( character ).not.toHaveAttribute( 'data-choice' );
} );
