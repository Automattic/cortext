import { fireEvent, render, screen } from '@testing-library/react';

import TourCard from '../../../src/tour/TourCard';

const step = {
	id: 'traits',
	title: () => 'Your traits, all lined up',
	body: () => 'Mix and match them.',
};

function renderCard( props = {} ) {
	const handlers = {
		onNext: jest.fn(),
		onClose: jest.fn(),
		onSkip: jest.fn(),
	};
	render( <TourCard step={ step } { ...handlers } { ...props } /> );
	return handlers;
}

it( 'shows the step with every way out of it', () => {
	const handlers = renderCard();

	expect(
		screen.getByRole( 'heading', { name: 'Your traits, all lined up' } )
	).toBeVisible();
	expect( screen.getByText( 'Mix and match them.' ) ).toBeVisible();

	fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close this tip' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Skip the tour' } ) );

	expect( handlers.onNext ).toHaveBeenCalledTimes( 1 );
	expect( handlers.onClose ).toHaveBeenCalledTimes( 1 );
	expect( handlers.onSkip ).toHaveBeenCalledTimes( 1 );
} );

it( 'uses the step’s own label and link when it has them', () => {
	renderCard( {
		step: {
			...step,
			nextLabel: () => 'Done',
			link: () => ( { href: 'https://example.test', label: 'Feedback' } ),
		},
	} );

	expect( screen.getByRole( 'button', { name: 'Done' } ) ).toBeVisible();
	expect( screen.getByRole( 'link', { name: /Feedback/ } ) ).toHaveAttribute(
		'href',
		'https://example.test'
	);
} );
