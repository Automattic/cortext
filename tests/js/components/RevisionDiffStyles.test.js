import { act, render } from '@testing-library/react';

const mockStyleOverride = jest.fn();
let mockEditor = {};

jest.mock( '@wordpress/block-editor', () => ( {
	privateApis: {
		usePrivateStyleOverride: ( args ) => mockStyleOverride( args ),
	},
} ) );
jest.mock( '@wordpress/components', () => {
	const { forwardRef } = jest.requireActual( 'react' );
	return {
		VisuallyHidden: forwardRef( ( { children }, ref ) => (
			<div ref={ ref }>{ children }</div>
		) ),
	};
} );
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( callback ) => callback( () => mockEditor ),
} ) );
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );

import RevisionDiffStyles from '../../../src/components/RevisionDiffStyles';

// The latest call, since the styles turn on once the marks are painted.
function diffCss() {
	return mockStyleOverride.mock.calls
		.filter( ( [ args ] ) => 'css' in args )
		.at( -1 )[ 0 ].css;
}

// Paints the canvas's blocks with the diff marks the editor gives them, one
// status per block ('' for none).
function paint( ...statuses ) {
	let canvas = document.getElementById( 'canvas' );
	if ( ! canvas ) {
		canvas = document.createElement( 'div' );
		canvas.id = 'canvas';
		document.body.append( canvas );
	}
	canvas.innerHTML = statuses
		.map(
			( status, index ) =>
				`<div data-block="block-${ index }" class="${
					status ? `is-revision-${ status }` : ''
				}"></div>`
		)
		.join( '' );
}

function preview( revisionId, previous = { id: 10 } ) {
	mockEditor = {
		isShowingRevisionDiff: () => true,
		getPreviousRevision: () => previous,
		getCurrentRevisionId: () => revisionId,
	};
}

describe( 'RevisionDiffStyles', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		mockStyleOverride.mockClear();
		// The oldest version was on screen, every block marked added.
		paint( 'added', 'added' );
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'highlights changes once the picked version’s marks are painted', () => {
		preview( 20 );
		render( <RevisionDiffStyles /> );
		// The canvas still shows the last version's marks.
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toBe( '' );

		act( () => paint( '', 'modified' ) );
		act( () => jest.advanceTimersByTime( 50 ) );

		expect( diffCss() ).toContain( '.is-revision-added' );
		// Format changes use <mark>, which browsers paint yellow otherwise.
		expect( diffCss() ).toContain( 'mark.revision-diff-format-changed' );
		// The descriptions the diff marks point to, for screen readers.
		expect(
			document.getElementById( 'revision-diff-removed-desc' )
		).toHaveTextContent( 'Removed' );
	} );

	it( 'turns the highlights off when another version is picked, until its marks are painted', () => {
		preview( 20 );
		const { rerender } = render( <RevisionDiffStyles /> );
		act( () => paint( '', 'modified' ) );
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toContain( '.is-revision-added' );

		const { dataset } = document.documentElement;
		expect( dataset.cortextChanges ).toBe( '20' );

		preview( 30 );
		rerender( <RevisionDiffStyles /> );
		// The marks still are the last version's.
		expect( dataset.cortextChanges ).toBeUndefined();
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toBe( '' );

		act( () => paint( 'modified', '' ) );
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toContain( '.is-revision-added' );
		expect( dataset.cortextChanges ).toBe( '30' );
	} );

	it( 'shows the highlights after a moment when the marks don’t change', () => {
		preview( 20 );
		render( <RevisionDiffStyles /> );

		act( () => jest.advanceTimersByTime( 500 ) );

		expect( diffCss() ).toContain( '.is-revision-added' );
	} );

	it( 'highlights nothing when there is no revision before to compare', () => {
		preview( 20, null );
		render( <RevisionDiffStyles /> );
		act( () => paint( '', 'modified' ) );
		act( () => jest.advanceTimersByTime( 500 ) );

		expect( diffCss() ).toBe( '' );
		expect(
			document.getElementById( 'revision-diff-removed-desc' )
		).toBeNull();
	} );
} );
