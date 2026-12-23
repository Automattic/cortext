import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import EmptyState from '../../../src/router/EmptyState';

const mockNavigate = jest.fn();
const mockSeed = jest.fn();
const mockCreate = jest.fn();
let mockCanManageSettings = true;

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '../../../src/hooks/useSeedSampleContent', () => ( {
	__esModule: true,
	default: () => ( { seed: mockSeed, isSeeding: false, error: null } ),
} ) );

jest.mock( '../../../src/settings', () => ( {
	canManageCortextSettings: () => mockCanManageSettings,
} ) );

jest.mock( '../../../src/documents/actions', () => ( {
	useCreateDocument: () => mockCreate,
} ) );

describe( 'EmptyState', () => {
	beforeEach( () => {
		mockCanManageSettings = true;
	} );

	it( 'stays blank while it finds where to go', () => {
		render( <EmptyState isWorkspaceEmpty isFindingHome /> );
		expect(
			screen.queryByText( 'How would you like to start?' )
		).toBeNull();
		expect( screen.queryByText( 'Choose something to edit.' ) ).toBeNull();
	} );

	it( 'offers three ways to start in an empty workspace', () => {
		render( <EmptyState isWorkspaceEmpty /> );
		expect(
			screen.getByRole( 'heading', {
				name: 'How would you like to start?',
			} )
		).toBeVisible();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Explore a demo' } )
		);
		expect( mockSeed ).toHaveBeenCalledTimes( 1 );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Bring your Notion' } )
		);
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'settings/import' },
		} );
	} );

	it( 'opens a new blank document', async () => {
		mockCreate.mockResolvedValue( { id: 12, slug: 'untitled' } );
		render( <EmptyState isWorkspaceEmpty /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Start blank' } )
		);

		await waitFor( () =>
			expect( mockNavigate ).toHaveBeenLastCalledWith( {
				to: '/$',
				params: { _splat: expect.stringMatching( /12$/ ) },
			} )
		);
	} );

	it( 'says so when the blank document fails', async () => {
		mockCreate.mockRejectedValue( new Error( 'Nope' ) );
		render( <EmptyState isWorkspaceEmpty /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Start blank' } )
		);

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			'Nope'
		);
		expect(
			screen.getByRole( 'button', { name: 'Start blank' } )
		).toBeEnabled();
	} );

	it( 'offers the demo only to people who manage settings', () => {
		mockCanManageSettings = false;
		render( <EmptyState isWorkspaceEmpty /> );
		expect(
			screen.queryByRole( 'button', { name: 'Explore a demo' } )
		).toBeNull();
		expect(
			screen.getByRole( 'button', { name: 'Bring your Notion' } )
		).toBeVisible();
		expect(
			screen.getByRole( 'button', { name: 'Start blank' } )
		).toBeVisible();
	} );

	it( 'asks to pick a document when there is nowhere to go', () => {
		render( <EmptyState /> );
		expect( screen.getByText( 'Choose something to edit.' ) ).toBeVisible();
	} );
} );
