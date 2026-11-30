import { render, screen } from '@testing-library/react';

jest.mock( '../../../src/hooks/useSeedSampleContent', () => () => ( {
	seed: jest.fn(),
	isSeeding: false,
	error: null,
} ) );

import EmptyState from '../../../src/router/EmptyState';

describe( 'EmptyState', () => {
	afterEach( () => {
		delete window.cortextSettings;
	} );

	it( 'offers demo content to administrators', () => {
		window.cortextSettings = { capabilities: { manageOptions: true } };
		render( <EmptyState isWorkspaceEmpty /> );

		expect(
			screen.getByRole( 'button', { name: 'Add demo content' } )
		).toBeInTheDocument();
	} );

	it( 'leaves demo content out for everyone else', () => {
		window.cortextSettings = { capabilities: { manageOptions: false } };
		render( <EmptyState isWorkspaceEmpty /> );

		expect(
			screen.queryByRole( 'button', { name: 'Add demo content' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByText(
				'Create your first document or collection from the sidebar.'
			)
		).toBeInTheDocument();
	} );
} );
