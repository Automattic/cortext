/**
 * The source cards on the Import screen: Secure Custom Fields shows only
 * while SCF is active.
 */

import { fireEvent, render, screen } from '@testing-library/react';

// The pane's other parts load the editor packages, which the cards don't need.
jest.mock( '@wordpress/core-data', () => ( {} ) );

import { ImportSources } from '../../../src/components/ImportPane';

describe( 'ImportSources', () => {
	it( 'leaves Secure Custom Fields out while SCF is inactive', () => {
		render(
			<ImportSources
				isConnected={ false }
				scfActive={ false }
				onPick={ jest.fn() }
			/>
		);

		expect(
			screen.queryByRole( 'heading', { name: 'Secure Custom Fields' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Pick post types' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the Secure Custom Fields card while SCF is active', () => {
		const onPick = jest.fn();
		render(
			<ImportSources isConnected={ false } scfActive onPick={ onPick } />
		);

		expect(
			screen.getByRole( 'heading', { name: 'Secure Custom Fields' } )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Pick post types' } )
		);
		expect( onPick ).toHaveBeenCalledWith( 'scf' );
	} );
} );
