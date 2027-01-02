import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve( {} ) ),
} ) );
jest.mock( '@tanstack/react-router', () => ( { useParams: jest.fn() } ) );

import { useParams } from '@tanstack/react-router';
import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { dispatch } from '@wordpress/data';
import { POST_TYPE } from '../../../src/components/page-queries';
import Tour from '../../../src/tour/Tour';
import { TourProvider } from '../../../src/tour/TourContext';
import STEPS from '../../../src/tour/steps';

const CREATE = 'Your first document';
const ADD_TRAIT = 'Is this a Book? A Person? A Task?';
const TRAITS = 'Your traits, all lined up';

// What the tips of a document and of Traits point at.
const app = ( { traitsHeading = true } = {} ) => (
	<TourProvider>
		<button>Elsewhere</button>
		<button className="cortext-sidebar__split-action-primary" />
		<div className="cortext-document-inspector__tools">
			<button className="components-button" />
		</div>
		<div className="cortext-traits-pane">
			{ traitsHeading && <h2>Traits</h2> }
		</div>
		<Tour />
	</TourProvider>
);

async function visit( splat, { rerender = render, ...page } = {} ) {
	useParams.mockReturnValue( { _splat: splat } );
	const view = rerender( app( page ) );
	await act( async () => jest.advanceTimersByTime( 3000 ) );
	return view;
}

function leavePending( ...ids ) {
	window.cortextSettings = {
		tour: {
			off: false,
			done: STEPS.map( ( { id } ) => id ).filter(
				( id ) => ! ids.includes( id )
			),
		},
	};
}

const click = ( element ) => {
	fireEvent.pointerDown( element );
	fireEvent.click( element );
};
const clickAway = () => click( screen.getByText( 'Elsewhere' ) );

// The browser cancels a touch once it turns into a scroll, and sends no click.
const scrollFrom = ( element ) => {
	fireEvent.pointerDown( element );
	fireEvent.pointerCancel( element );
};

const saves = () =>
	apiFetch.mock.calls
		.map( ( [ request ] ) => request )
		.filter( ( { path } ) => path === '/cortext/v1/tour' );

beforeAll( () => {
	dispatch( coreStore ).addEntities( [
		{
			kind: 'postType',
			name: POST_TYPE,
			baseURL: `/wp/v2/${ POST_TYPE }`,
		},
	] );
	dispatch( coreStore ).receiveEntityRecords( 'postType', POST_TYPE, [
		{ id: 440, cortext_defines_trait: false },
		{ id: 441, cortext_defines_trait: false },
	] );
} );

beforeEach( () => {
	jest.useFakeTimers();
	apiFetch.mockClear();
	window.ResizeObserver = class {
		observe() {}
		disconnect() {}
	};
	jest.spyOn(
		window.Element.prototype,
		'getBoundingClientRect'
	).mockReturnValue( {
		left: 10,
		top: 10,
		right: 50,
		bottom: 30,
	} );
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.useRealTimers();
	delete window.cortextSettings;
} );

it( 'closes a tip for good when you click away, and shows the next one on another document', async () => {
	leavePending( 'create-document', 'add-trait' );
	const { rerender } = await visit( '440' );
	expect( screen.getByText( CREATE ) ).toBeInTheDocument();

	clickAway();
	await act( async () => jest.advanceTimersByTime( 3000 ) );
	expect( screen.queryByText( CREATE ) ).not.toBeInTheDocument();
	expect( screen.queryByText( ADD_TRAIT ) ).not.toBeInTheDocument();

	await visit( '441', { rerender } );
	expect( screen.queryByText( CREATE ) ).not.toBeInTheDocument();
	expect( screen.getByText( ADD_TRAIT ) ).toBeInTheDocument();
} );

it( 'holds the other tips when the address takes the document’s new title', async () => {
	leavePending( 'create-document', 'add-trait' );
	const { rerender } = await visit( '440' );
	clickAway();

	await visit( 'weekend-in-lisbon-440', { rerender } );
	expect( screen.queryByText( ADD_TRAIT ) ).not.toBeInTheDocument();
} );

it( 'keeps a tip closed after a reload once you click away', async () => {
	leavePending( 'create-document', 'traits' );
	const { unmount } = await visit( 'traits' );
	expect( screen.getByText( TRAITS ) ).toBeInTheDocument();

	clickAway();
	await act( async () => {} );
	expect( saves() ).toHaveLength( 1 );

	// A reload starts from what was saved.
	unmount();
	window.cortextSettings = { tour: saves()[ 0 ].data };
	const { rerender } = await visit( 'traits' );
	expect( screen.queryByText( TRAITS ) ).not.toBeInTheDocument();

	await visit( '440', { rerender } );
	expect( screen.getByText( CREATE ) ).toBeInTheDocument();
} );

it.each( [
	[ 'outside the tip', 'Elsewhere' ],
	[ 'on what the tip points at', 'Traits' ],
] )( 'only hides a tip when a scroll starts %s', async ( where, startsOn ) => {
	leavePending( 'traits' );
	const { rerender } = await visit( 'traits' );

	scrollFrom( screen.getByText( startsOn ) );
	await act( async () => jest.advanceTimersByTime( 3000 ) );
	expect( screen.queryByText( TRAITS ) ).not.toBeInTheDocument();

	// A later click isn't about the hidden tip.
	clickAway();
	await act( async () => {} );
	expect( saves() ).toHaveLength( 0 );

	await visit( '440', { rerender } );
	await visit( 'traits', { rerender } );
	expect( screen.getByText( TRAITS ) ).toBeInTheDocument();
} );

it( 'leaves a tip for later when what it points at isn’t on the page', async () => {
	leavePending( 'traits' );
	const { rerender } = await visit( 'traits', { traitsHeading: false } );
	expect( screen.queryByText( TRAITS ) ).not.toBeInTheDocument();

	clickAway();
	await act( async () => {} );
	expect( saves() ).toHaveLength( 0 );

	await visit( 'traits', { rerender } );
	expect( screen.getByText( TRAITS ) ).toBeInTheDocument();
} );
