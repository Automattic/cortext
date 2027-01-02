import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

import EmptyState from '../../../src/router/EmptyState';
import { updateAppearanceState } from '../../../src/theming/appearanceStore';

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

jest.mock( '../../../src/components/appearance/SamplePage', () => ( {
	__esModule: true,
	default: () => <p>Field notes</p>,
} ) );

describe( 'EmptyState', () => {
	beforeEach( () => {
		mockCanManageSettings = true;
		mockNavigate.mockClear();
	} );

	it( 'stays blank while it finds where to go', () => {
		render( <EmptyState isWorkspaceEmpty isFindingHome /> );
		expect(
			screen.queryByText( 'How would you like to start?' )
		).toBeNull();
		expect( screen.queryByText( 'Choose something to edit.' ) ).toBeNull();
	} );

	it( 'shows the sample page while the first visit’s setup is open', async () => {
		updateAppearanceState( { isWelcoming: true } );
		render( <EmptyState isWorkspaceEmpty /> );
		expect( await screen.findByText( 'Field notes' ) ).toBeVisible();
		expect( screen.queryByRole( 'button' ) ).toBeNull();

		act( () => updateAppearanceState( { isWelcoming: false } ) );
		expect( screen.queryByText( 'Field notes' ) ).toBeNull();
		expect(
			screen.getByRole( 'button', { name: 'Start blank' } )
		).toBeVisible();
	} );

	it( 'looks at the choice under the pointer or with the focus', () => {
		const { container } = render( <EmptyState isWorkspaceEmpty /> );
		const character = container.querySelector( '.cortext-character' );
		const demo = screen.getByRole( 'button', { name: 'Explore a demo' } );
		const blank = screen.getByRole( 'button', { name: 'Start blank' } );
		const group = demo.parentElement;
		const point = ( target, pointerType ) => {
			const event = new window.MouseEvent( 'pointerover', {
				bubbles: true,
			} );
			Object.defineProperty( event, 'pointerType', {
				value: pointerType,
			} );
			fireEvent( target, event );
		};
		expect( character ).toHaveAttribute( 'data-intro' );
		expect( character ).not.toHaveAttribute( 'data-choice' );

		point( demo, 'touch' );
		expect( character ).not.toHaveAttribute( 'data-choice' );

		fireEvent.focus( blank );
		expect( character ).toHaveAttribute( 'data-choice', 'blank' );
		point( demo, 'mouse' );
		expect( character ).toHaveAttribute( 'data-choice', 'demo' );
		fireEvent.pointerLeave( group );
		expect( character ).toHaveAttribute( 'data-choice', 'blank' );
		fireEvent.blur( blank );
		expect( character ).not.toHaveAttribute( 'data-choice' );
		// It looked the choices over already.
		expect( character ).not.toHaveAttribute( 'data-intro' );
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

	it( 'works again when you come back after starting blank', async () => {
		mockCreate.mockResolvedValue( { id: 12, slug: 'untitled' } );
		const { rerender } = render( <EmptyState isActive isWorkspaceEmpty /> );
		const buttons = () => screen.getAllByRole( 'button' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Start blank' } )
		);
		await waitFor( () => expect( mockNavigate ).toHaveBeenCalled() );
		// Still on screen while the document opens.
		buttons().forEach( ( button ) => expect( button ).toBeDisabled() );

		rerender(
			<EmptyState isActive={ false } isWorkspaceEmpty={ false } />
		);
		rerender( <EmptyState isActive isWorkspaceEmpty /> );

		buttons().forEach( ( button ) => expect( button ).toBeEnabled() );
		expect(
			screen.getByRole( 'button', { name: 'Start blank' } )
		).not.toHaveAttribute( 'aria-busy' );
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
