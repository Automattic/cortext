import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRegistry, RegistryProvider } from '@wordpress/data';
import { store as commandsStore } from '@wordpress/commands';
import { store as keyboardShortcutsStore } from '@wordpress/keyboard-shortcuts';
import { store as preferencesStore } from '@wordpress/preferences';
import { table } from '@wordpress/icons';

import {
	CommandIcon,
	default as CortextCommandMenu,
} from '../../../src/components/CortextCommandMenu';

class ResizeObserverMock {
	observe() {}
	unobserve() {}
	disconnect() {}
}

function mockViewport( { isWide } ) {
	window.matchMedia = jest.fn( () => ( {
		matches: isWide,
		addEventListener: jest.fn(),
		removeEventListener: jest.fn(),
	} ) );
}

function createCommandPaletteRegistry() {
	const registry = createRegistry();
	registry.register( commandsStore );
	registry.register( keyboardShortcutsStore );
	registry.register( preferencesStore );
	return registry;
}

const sectionOf = ( ...entries ) => [
	{
		id: 'documents',
		heading: 'Documents',
		entries: entries.map( ( entry ) => ( { run: jest.fn(), ...entry } ) ),
	},
];

describe( 'CommandIcon', () => {
	it( 'sizes raw WordPress icon elements before rendering them', () => {
		const { container } = render( <CommandIcon icon={ table } /> );

		const icon = container.querySelector( 'svg' );
		expect( icon ).toHaveAttribute( 'width', '16' );
		expect( icon ).toHaveAttribute( 'height', '16' );
	} );
} );

describe( 'CortextCommandMenu', () => {
	it( 'opens from the primary+k keyboard shortcut', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu
					sections={ sectionOf( {
						value: 'test',
						label: 'Test command',
					} ) }
				/>
			</RegistryProvider>
		);

		await waitFor( () =>
			expect(
				registry
					.select( keyboardShortcutsStore )
					.getShortcutKeyCombination( 'core/commands' )
			).toEqual( { modifier: 'primary', character: 'k' } )
		);

		fireEvent.keyDown( document, {
			key: 'k',
			code: 'KeyK',
			ctrlKey: true,
		} );

		expect(
			await screen.findByPlaceholderText( 'Search or run a command' )
		).toBeInTheDocument();
		expect( screen.getByText( 'Test command' ) ).toBeInTheDocument();
	} );

	it( 'shows where an entry is and what it says at the end', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();
		registry.dispatch( commandsStore ).open();

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu
					search="roadmap"
					sections={ sectionOf( {
						value: 'document-9',
						label: 'Quarterly review',
						location: 'Team',
						description: 'Plan for next quarter.',
						hint: 'Private',
					} ) }
				/>
			</RegistryProvider>
		);

		const option = await screen.findByRole( 'option' );
		expect( option ).toHaveTextContent( 'Quarterly review' );
		expect( option ).toHaveTextContent( 'Team' );
		expect( option ).toHaveTextContent( 'Plan for next quarter.' );
		expect( option ).toHaveTextContent( 'Private' );
	} );

	function renderPrompt( onLeavePrompt ) {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();
		registry.dispatch( commandsStore ).open();
		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu
					prompt={ {
						placeholder: 'New title',
						renderItems: () => null,
					} }
					onLeavePrompt={ onLeavePrompt }
				/>
			</RegistryProvider>
		);
		return registry;
	}

	it( 'goes back from a prompt on Escape', async () => {
		const onLeavePrompt = jest.fn();
		const registry = renderPrompt( onLeavePrompt );

		fireEvent.keyDown( await screen.findByPlaceholderText( 'New title' ), {
			key: 'Escape',
		} );

		await waitFor( () => expect( onLeavePrompt ).toHaveBeenCalled() );
		expect( registry.select( commandsStore ).isOpen() ).toBe( true );
	} );

	it( 'closes the palette on a click outside a prompt', async () => {
		const onLeavePrompt = jest.fn();
		const registry = renderPrompt( onLeavePrompt );
		await screen.findByPlaceholderText( 'New title' );

		const overlay = document.querySelector(
			'.commands-command-menu__overlay'
		);
		// jsdom has no PointerEvent, so `button` would get lost.
		window.PointerEvent ??= window.MouseEvent;
		fireEvent.pointerDown( overlay, { button: 0 } );
		fireEvent.pointerUp( overlay, { button: 0 } );

		await waitFor( () =>
			expect( registry.select( commandsStore ).isOpen() ).toBe( false )
		);
		expect( onLeavePrompt ).not.toHaveBeenCalled();
	} );

	it( 'renders the preview beside the list and keeps it unfocusable', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		mockViewport( { isWide: true } );
		const registry = createCommandPaletteRegistry();
		const sections = sectionOf( { value: 'document-1', label: 'Roadmap' } );
		registry.dispatch( commandsStore ).open();

		const { rerender } = render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu search="road" sections={ sections } />
			</RegistryProvider>
		);

		await screen.findByRole( 'option' );
		expect(
			document.querySelector( '.components-modal__frame' )
		).toHaveClass( 'has-size-medium' );

		rerender(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu
					search="road"
					sections={ sections }
					previewPane={ <div>Preview body</div> }
				/>
			</RegistryProvider>
		);

		expect( screen.getByText( 'Preview body' ) ).toBeInTheDocument();

		const frame = document.querySelector( '.components-modal__frame' );
		expect( frame ).toHaveClass( 'is-previewing' );
		expect( frame ).toHaveClass( 'has-size-large' );

		// The preview shares the cmdk root with the list but stays outside the
		// listbox and focus order.
		const pane = document.querySelector(
			'.cortext-command-palette__preview'
		);
		expect( pane.parentElement ).toBe(
			document.querySelector( '[cmdk-root]' )
		);
		expect( pane ).toHaveAttribute( 'aria-hidden', 'true' );
		expect( pane ).toHaveAttribute( 'inert' );
		expect( screen.getAllByRole( 'option' ) ).toHaveLength( 1 );
	} );

	it( 'skips the preview on narrow viewports', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		mockViewport( { isWide: false } );
		const registry = createCommandPaletteRegistry();
		const sections = sectionOf( { value: 'document-1', label: 'Roadmap' } );
		registry.dispatch( commandsStore ).open();

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu
					search="road"
					sections={ sections }
					previewPane={ <div>Preview body</div> }
				/>
			</RegistryProvider>
		);

		await screen.findByRole( 'option' );

		expect( screen.queryByText( 'Preview body' ) ).not.toBeInTheDocument();
		const frame = document.querySelector( '.components-modal__frame' );
		expect( frame ).not.toHaveClass( 'is-previewing' );
		expect( frame ).toHaveClass( 'has-size-medium' );
	} );
} );
