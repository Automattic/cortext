import { fireEvent, render, screen } from '@testing-library/react';

import TourCard from '../../../src/tour/TourCard';

const step = {
	id: 'look',
	title: () => 'Pick your look',
	body: () => 'Light or dark.',
};

function renderCard( props = {} ) {
	const handlers = {
		onNext: jest.fn(),
		onBack: jest.fn(),
		onClose: jest.fn(),
		onSkip: jest.fn(),
	};
	render( <TourCard step={ step } { ...handlers } { ...props } /> );
	return handlers;
}

it( 'shows the step with every way out of it', () => {
	const handlers = renderCard();

	expect(
		screen.getByRole( 'heading', { name: 'Pick your look' } )
	).toBeVisible();
	expect( screen.getByText( 'Light or dark.' ) ).toBeVisible();

	fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close this tip' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Skip the tour' } ) );

	expect( handlers.onNext ).toHaveBeenCalledTimes( 1 );
	expect( handlers.onBack ).toHaveBeenCalledTimes( 1 );
	expect( handlers.onClose ).toHaveBeenCalledTimes( 1 );
	expect( handlers.onSkip ).toHaveBeenCalledTimes( 1 );
} );

it( 'leaves Back out when there is no earlier step', () => {
	renderCard( { onBack: undefined } );

	expect( screen.queryByRole( 'button', { name: 'Back' } ) ).toBeNull();
} );

it( 'leaves the close button out of a step that covers the app', () => {
	renderCard( { onClose: undefined } );

	expect(
		screen.queryByRole( 'button', { name: 'Close this tip' } )
	).toBeNull();
} );

it( 'uses the step’s own label and link when it has them', () => {
	renderCard( {
		step: {
			...step,
			nextLabel: () => 'Show me around',
			link: () => ( { href: 'https://example.test', label: 'Feedback' } ),
		},
	} );

	expect(
		screen.getByRole( 'button', { name: 'Show me around' } )
	).toBeVisible();
	expect( screen.getByRole( 'link', { name: /Feedback/ } ) ).toHaveAttribute(
		'href',
		'https://example.test'
	);
} );

it( 'shows the settings a step asks for', () => {
	const Settings = () => <p>Pick a color scheme</p>;
	renderCard( { step: { ...step, settings: Settings } } );

	expect( screen.getByText( 'Pick a color scheme' ) ).toBeVisible();
} );
