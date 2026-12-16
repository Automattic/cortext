import { render, screen } from '@testing-library/react';

import EmptyState from '../../../src/router/EmptyState';

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
} ) );

jest.mock( '../../../src/hooks/useSeedSampleContent', () => ( {
	__esModule: true,
	default: () => ( { seed: jest.fn(), isSeeding: false, error: null } ),
} ) );

describe( 'EmptyState', () => {
	it( 'stays blank while it finds where to go', () => {
		render( <EmptyState isWorkspaceEmpty isFindingHome /> );
		expect( screen.queryByText( 'Your workspace is empty' ) ).toBeNull();
		expect( screen.queryByText( 'Choose something to edit.' ) ).toBeNull();
	} );

	it( 'offers demo content in an empty workspace', () => {
		render( <EmptyState isWorkspaceEmpty /> );
		expect( screen.getByText( 'Your workspace is empty' ) ).toBeVisible();
	} );

	it( 'asks to pick a document when there is nowhere to go', () => {
		render( <EmptyState /> );
		expect( screen.getByText( 'Choose something to edit.' ) ).toBeVisible();
	} );
} );
