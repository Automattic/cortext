/**
 * Tests for `src/sources/SyncedCollectionModal.js`: picking a source and its
 * settings step from the registry.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SyncedCollectionModal from '../../../src/sources/SyncedCollectionModal';
import { registerSourceConfig } from '../../../src/sources/registry';

function renderModal( props ) {
	const onCreate = jest.fn().mockResolvedValue( undefined );
	const onClose = jest.fn();
	render(
		<SyncedCollectionModal
			sources={ [ { type: 'unregistered', name: 'Somewhere' } ] }
			onCreate={ onCreate }
			onClose={ onClose }
			{ ...props }
		/>
	);
	return { onCreate, onClose };
}

describe( 'SyncedCollectionModal', () => {
	it( 'says a source with no settings step can’t be set up yet, and keeps Create off', () => {
		renderModal();

		expect(
			screen.getByText( /Somewhere can’t be set up from here yet/ )
		).toBeInTheDocument();
		// Disabled buttons stay focusable, so they say so with aria-disabled.
		expect(
			screen.getByRole( 'button', { name: 'Create' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'shows the registered step and creates once it is ready', async () => {
		registerSourceConfig( 'fake', {
			Config: ( { config, onChange } ) => (
				<input
					aria-label="Name"
					value={ config.name ?? '' }
					onChange={ ( event ) =>
						onChange( { name: event.target.value } )
					}
				/>
			),
			isReady: ( config ) => Boolean( config.name ),
		} );
		const { onCreate, onClose } = renderModal( {
			sources: [ { type: 'fake', name: 'Fake' } ],
		} );

		const create = screen.getByRole( 'button', { name: 'Create' } );
		expect( create ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.change( screen.getByLabelText( 'Name' ), {
			target: { value: 'issues' },
		} );
		expect( create ).not.toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( create );

		await waitFor( () => expect( onClose ).toHaveBeenCalled() );
		expect( onCreate ).toHaveBeenCalledWith( {
			type: 'fake',
			config: { name: 'issues' },
		} );
	} );

	it( 'lets people pick between several sources and go back', () => {
		renderModal( {
			sources: [
				{ type: 'unregistered', name: 'Somewhere' },
				{ type: 'other', name: 'Elsewhere' },
			],
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'Elsewhere' } ) );
		expect(
			screen.getByText( /Elsewhere can’t be set up from here yet/ )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect(
			screen.getByRole( 'button', { name: 'Somewhere' } )
		).toBeInTheDocument();
	} );

	it( 'shows why creating failed', async () => {
		registerSourceConfig( 'ready', { Config: () => null } );
		const onCreate = jest.fn().mockRejectedValue( new Error( 'Name it.' ) );
		renderModal( {
			sources: [ { type: 'ready', name: 'Ready' } ],
			onCreate,
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'Create' } ) );

		expect(
			await screen.findByText( 'Name it.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );
} );
