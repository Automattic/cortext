import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve( {} ) ),
} ) );
jest.mock( '@tanstack/react-router', () => ( { useParams: jest.fn() } ) );

import { useParams } from '@tanstack/react-router';
import Tour from '../../../src/tour/Tour';
import { TourProvider } from '../../../src/tour/TourContext';
import STEPS from '../../../src/tour/steps';

// The last step points at nothing and belongs on every screen.
const TIP = 'You’re all set';

const app = () => (
	<TourProvider>
		<button>Elsewhere</button>
		<Tour />
	</TourProvider>
);

function visit( splat, rerender = null ) {
	useParams.mockReturnValue( { _splat: splat } );
	const view = rerender ? rerender( app() ) : render( app() );
	act( () => jest.advanceTimersByTime( 3000 ) );
	return view;
}

beforeEach( () => {
	jest.useFakeTimers();
	window.ResizeObserver = class {
		observe() {}
		disconnect() {}
	};
	window.cortextSettings = {
		tour: {
			off: false,
			done: STEPS.filter( ( step ) => ! step.last ).map(
				( { id } ) => id
			),
		},
	};
} );

afterEach( () => {
	jest.useRealTimers();
	delete window.cortextSettings;
} );

it( 'keeps a dismissed tip hidden when the address takes the document’s new title', () => {
	const { rerender } = visit( '440' );
	expect( screen.getByText( TIP ) ).toBeInTheDocument();

	fireEvent.pointerDown( screen.getByText( 'Elsewhere' ) );
	expect( screen.queryByText( TIP ) ).not.toBeInTheDocument();

	visit( 'weekend-in-lisbon-440', rerender );
	expect( screen.queryByText( TIP ) ).not.toBeInTheDocument();
} );

it( 'brings a dismissed tip back on another document', () => {
	const { rerender } = visit( '440' );
	fireEvent.pointerDown( screen.getByText( 'Elsewhere' ) );

	visit( '441', rerender );
	expect( screen.getByText( TIP ) ).toBeInTheDocument();
} );
