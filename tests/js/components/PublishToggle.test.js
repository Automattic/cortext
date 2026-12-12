import { act, fireEvent, render, screen } from '@testing-library/react';

import PublishToggle from '../../../src/components/PublishToggle';

describe( 'PublishToggle', () => {
	beforeEach( () => {
		jest.useFakeTimers();
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'stays put through a quick autosave but ignores clicks during it', () => {
		const onToggle = jest.fn();
		const { rerender } = render(
			<PublishToggle isPublic={ false } isSaving onToggle={ onToggle } />
		);
		const button = screen.getByRole( 'button', { name: 'Publish' } );

		expect( button ).toBeEnabled();
		fireEvent.click( button );
		expect( onToggle ).not.toHaveBeenCalled();

		rerender(
			<PublishToggle
				isPublic={ false }
				isSaving={ false }
				onToggle={ onToggle }
			/>
		);
		act( () => jest.advanceTimersByTime( 1000 ) );
		expect( button ).toBeEnabled();
		fireEvent.click( button );
		expect( onToggle ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'looks disabled when a save runs long', () => {
		render(
			<PublishToggle isPublic={ false } isSaving onToggle={ jest.fn() } />
		);

		act( () => jest.advanceTimersByTime( 300 ) );

		expect(
			screen.getByRole( 'button', { name: 'Publish' } )
		).toBeDisabled();
	} );
} );
