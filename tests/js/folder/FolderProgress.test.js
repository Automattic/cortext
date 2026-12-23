import { act, render, screen } from '@testing-library/react';

import FolderProgress, {
	FOLDER_PROGRESS_EVENT,
} from '../../../src/folder/FolderProgress';

function send( detail ) {
	act( () => {
		window.dispatchEvent(
			new window.CustomEvent( FOLDER_PROGRESS_EVENT, { detail } )
		);
	} );
}

const wait = ( ms ) => act( () => jest.advanceTimersByTime( ms ) );

describe( 'FolderProgress', () => {
	beforeEach( () => jest.useFakeTimers() );
	afterEach( () => jest.useRealTimers() );

	it( 'says what long work is on and how much is left, until it ends', () => {
		const { container } = render( <FolderProgress /> );
		send( { doing: 'writing', done: 0, left: 1200 } );
		expect( container ).toBeEmptyDOMElement();

		wait( 600 );
		send( { doing: 'writing', done: 0.25, left: 900 } );
		wait( 600 );
		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Writing your documents to your folder…'
		);
		expect( screen.getByText( /900 documents left/ ) ).toBeInTheDocument();
		expect( screen.getByRole( 'progressbar' ) ).toHaveAttribute(
			'value',
			'25'
		);

		send( { doing: 'reading', done: 0, left: 1 } );
		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Reading the files in your folder…'
		);
		expect( screen.getByText( /1 file left/ ) ).toBeInTheDocument();

		send( null );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'stays quiet for an edit, which takes no time', () => {
		const { container } = render( <FolderProgress /> );
		for ( let i = 0; i < 3; i++ ) {
			send( { doing: 'writing', done: 0, left: 1 } );
			wait( 500 );
			send( null );
		}
		wait( 2000 );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'leaves only the bar, with its name, in a collapsed sidebar', () => {
		render( <FolderProgress collapsed /> );
		send( { doing: 'reading', done: 0.5, left: 10 } );
		wait( 1000 );
		expect(
			screen.getByRole( 'progressbar', {
				name: 'Reading the files in your folder…',
			} )
		).toBeInTheDocument();
		expect( screen.queryByText( /left/ ) ).toBeNull();
	} );
} );
