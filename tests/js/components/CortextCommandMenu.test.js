import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRegistry, RegistryProvider } from '@wordpress/data';
import { store as commandsStore } from '@wordpress/commands';
import { store as keyboardShortcutsStore } from '@wordpress/keyboard-shortcuts';
import { store as preferencesStore } from '@wordpress/preferences';
import { table } from '@wordpress/icons';

import {
	CommandDescriptionContext,
	CommandIcon,
	default as CortextCommandMenu,
	splitPaletteCommands,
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

describe( 'splitPaletteCommands', () => {
	it( 'puts document results before recents and commands', () => {
		const home = { name: 'cortext/home', label: 'Go to home' };
		const recentPage = { name: 'cortext/recent/page-7', label: 'Notes' };
		const recentRow = {
			name: 'cortext/recent/row-12',
			label: 'Ada Lovelace in People',
		};
		const docPage = {
			name: 'cortext/document/page-42',
			label: 'Roadmap',
		};
		const docRow = {
			name: 'cortext/document/row-77',
			label: 'Ship plan',
		};

		expect(
			splitPaletteCommands( [
				home,
				recentPage,
				recentRow,
				docPage,
				docRow,
			] )
		).toEqual( {
			documentCommands: [ docPage, docRow ],
			recentCommands: [ recentPage, recentRow ],
			commands: [ home ],
		} );
	} );
} );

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
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/test',
			label: 'Test command',
			context: 'root',
			callback: jest.fn(),
		} );

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu />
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

	it( 'renders the description from CommandDescriptionContext for matching commands', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/document/page-99',
			label: 'Quarterly review',
			context: 'root',
			keywords: [ 'roadmap' ],
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).open();

		const descriptions = new Map( [
			[ 'cortext/document/page-99', 'Plan for next quarter.' ],
		] );

		render(
			<RegistryProvider value={ registry }>
				<CommandDescriptionContext.Provider value={ descriptions }>
					<CortextCommandMenu
						search="roadmap"
						setSearch={ () => {} }
					/>
				</CommandDescriptionContext.Provider>
			</RegistryProvider>
		);

		expect(
			await screen.findByText( 'Plan for next quarter.' )
		).toBeInTheDocument();
	} );

	it( 'keeps document commands visible even when the search does not match their label', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();
		// Register a doc whose label does not contain the search term and a
		// non-doc that also does not match. Only the doc must survive cmdk's
		// filter: the custom palette filter pins documents to 0.5.
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/document/page-1',
			label: 'Unrelated title',
			context: 'root',
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/other',
			label: 'Also unrelated',
			context: 'root',
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).open();

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu search="zzzz" setSearch={ () => {} } />
			</RegistryProvider>
		);

		expect(
			await screen.findByText( 'Unrelated title' )
		).toBeInTheDocument();
		expect(
			screen.queryByText( 'Also unrelated' )
		).not.toBeInTheDocument();
	} );

	function renderSearch( search ) {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/home',
			label: 'Go to home',
			context: 'root',
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/document/page-1',
			label: 'Roadmap',
			context: 'root',
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).open();

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu search={ search } setSearch={ () => {} } />
			</RegistryProvider>
		);
	}

	function groupHeadings() {
		return Array.from(
			document.querySelectorAll( '[cmdk-group-heading]' )
		).map( ( heading ) => heading.textContent );
	}

	it( 'shows the Actions group while searching', async () => {
		renderSearch( 'home' );

		await screen.findAllByRole( 'option' );

		expect( groupHeadings() ).toContain( 'Actions' );
		expect(
			screen
				.getAllByRole( 'option' )
				.map( ( option ) => option.textContent )
		).toContain( 'Go to homeAction' );
	} );

	it( 'lists actions first when one matches the search above the documents', async () => {
		renderSearch( 'home' );

		await screen.findAllByRole( 'option' );

		expect( groupHeadings() ).toEqual( [ 'Actions', 'Search results' ] );
	} );

	it( 'lists documents first when no action matches above them', async () => {
		renderSearch( 'ome' );

		await screen.findAllByRole( 'option' );

		expect( groupHeadings() ).toEqual( [ 'Search results', 'Actions' ] );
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
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/document/page-1',
			label: 'Roadmap',
			context: 'root',
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).open();

		const { rerender } = render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu search="road" setSearch={ () => {} } />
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
					setSearch={ () => {} }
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
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/document/page-1',
			label: 'Roadmap',
			context: 'root',
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).open();

		render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu
					search="road"
					setSearch={ () => {} }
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

	it( 'hides the recent group while the search input is non-empty', async () => {
		global.ResizeObserver = ResizeObserverMock;
		window.Element.prototype.scrollIntoView = jest.fn();
		const registry = createCommandPaletteRegistry();
		registry.dispatch( commandsStore ).registerCommand( {
			name: 'cortext/recent/page-7',
			label: 'Welcome to Cortext',
			searchLabel: 'Open recent: Welcome to Cortext',
			context: 'root',
			keywords: [ 'recent', 'page' ],
			callback: jest.fn(),
		} );
		registry.dispatch( commandsStore ).open();

		const { rerender } = render(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu search="" setSearch={ () => {} } />
			</RegistryProvider>
		);

		// With no search, the recent group renders.
		expect(
			await screen.findByText( 'Welcome to Cortext' )
		).toBeInTheDocument();

		// As soon as the user types, the recent group is hidden so it
		// cannot steal the selection from the live search results.
		rerender(
			<RegistryProvider value={ registry }>
				<CortextCommandMenu search="welcome" setSearch={ () => {} } />
			</RegistryProvider>
		);

		expect(
			screen.queryByText( 'Welcome to Cortext' )
		).not.toBeInTheDocument();
	} );
} );
