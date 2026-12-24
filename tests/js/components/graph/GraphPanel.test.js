/**
 * Tests for `src/components/graph/GraphPanel.js`: the panel scrolls to its
 * content once it arrives, and a map that can't load doesn't take the app
 * down with it.
 */
import { fireEvent, render, screen } from '@testing-library/react';

const mockReact = jest.requireActual( 'react' );
let mockFailsToLoad;

jest.mock( '@wordpress/components', () => {
	const { forwardRef } = jest.requireActual( 'react' );
	return {
		PanelBody: forwardRef( ( { children, onToggle, title }, ref ) => (
			<section ref={ ref }>
				<button onClick={ onToggle }>{ title }</button>
				{ children }
			</section>
		) ),
		Spinner: () => <span>Loading</span>,
	};
} );
jest.mock( '../../../../src/components/graph/LocalGraph', () => {
	if ( mockFailsToLoad ) {
		throw new Error( 'Loading chunk graph failed.' );
	}
	return {
		__esModule: true,
		default: ( { onReady } ) => (
			<button onClick={ onReady }>The graph arrives</button>
		),
	};
} );

// The panel keeps the map it loaded, so each test gets a new one.
function openPanel() {
	let GraphPanel;
	jest.isolateModules( () => {
		jest.doMock( 'react', () => mockReact );
		GraphPanel =
			require( '../../../../src/components/graph/GraphPanel' ).default;
	} );
	render( <GraphPanel documentId={ 7 } /> );
	fireEvent.click( screen.getByRole( 'button', { name: 'Graph' } ) );
}

const scrollIntoView = jest.fn();

beforeEach( () => {
	mockFailsToLoad = false;
	scrollIntoView.mockClear();
	window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
} );

afterEach( () => {
	delete window.HTMLElement.prototype.scrollIntoView;
} );

it( 'says the graph could not load instead of failing', async () => {
	mockFailsToLoad = true;
	openPanel();

	expect(
		await screen.findByText( "Couldn't load the graph." )
	).toBeInTheDocument();
} );

it( 'scrolls to its content once it arrives, and only then', async () => {
	openPanel();

	expect( screen.getByText( 'Loading' ) ).toBeInTheDocument();
	const arrive = await screen.findByText( 'The graph arrives' );
	expect( scrollIntoView ).not.toHaveBeenCalled();

	fireEvent.click( arrive );
	expect( scrollIntoView ).toHaveBeenCalledWith( { block: 'nearest' } );

	// Another document's graph, with the panel left open, doesn't move it.
	fireEvent.click( arrive );
	expect( scrollIntoView ).toHaveBeenCalledTimes( 1 );
} );
