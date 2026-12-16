import { act, render } from '@testing-library/react';

const mockStyleOverride = jest.fn();
let mockEditor = {};
let mockBlocks = [];

jest.mock( '@wordpress/block-editor', () => ( {
	privateApis: {
		usePrivateStyleOverride: ( args ) => mockStyleOverride( args ),
	},
	store: 'core/block-editor',
} ) );
jest.mock( '@wordpress/components', () => ( {
	VisuallyHidden: ( { children } ) => <div>{ children }</div>,
} ) );
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( callback ) =>
		callback( ( store ) =>
			store === 'core/block-editor'
				? { getBlocks: () => mockBlocks }
				: mockEditor
		),
} ) );
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );

import RevisionDiffStyles from '../../../src/components/RevisionDiffStyles';

// The latest call, since the styles turn on once the blocks are on screen.
function diffCss() {
	return mockStyleOverride.mock.calls
		.filter( ( [ args ] ) => 'css' in args )
		.at( -1 )[ 0 ].css;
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
		mockBlocks = [ { clientId: 'editing' } ];
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'highlights changes once the picked version’s blocks are on screen', () => {
		preview( 20 );
		const { rerender } = render( <RevisionDiffStyles /> );
		// The canvas still shows the blocks it had.
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toBe( '' );

		mockBlocks = [ { clientId: 'version-20' } ];
		rerender( <RevisionDiffStyles /> );
		act( () => jest.advanceTimersByTime( 50 ) );

		expect( diffCss() ).toContain( '.is-revision-added' );
		// Format changes use <mark>, which browsers paint yellow otherwise.
		expect( diffCss() ).toContain( 'mark.revision-diff-format-changed' );
		// The descriptions the diff marks point to, for screen readers.
		expect(
			document.getElementById( 'revision-diff-removed-desc' )
		).toHaveTextContent( 'Removed' );
	} );

	it( 'turns the highlights off when another version is picked, until its blocks arrive', () => {
		preview( 20 );
		mockBlocks = [ { clientId: 'version-20' } ];
		const { rerender } = render( <RevisionDiffStyles /> );
		act( () => jest.advanceTimersByTime( 500 ) );
		expect( diffCss() ).toContain( '.is-revision-added' );

		preview( 30 );
		rerender( <RevisionDiffStyles /> );
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toBe( '' );

		mockBlocks = [ { clientId: 'version-30' } ];
		rerender( <RevisionDiffStyles /> );
		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toContain( '.is-revision-added' );
	} );

	it( 'shows the highlights after a moment when the blocks never change', () => {
		preview( 20 );
		render( <RevisionDiffStyles /> );

		act( () => jest.advanceTimersByTime( 500 ) );

		expect( diffCss() ).toContain( '.is-revision-added' );
	} );

	it( 'highlights nothing when there is no revision before to compare', () => {
		preview( 20, null );
		const { rerender } = render( <RevisionDiffStyles /> );
		mockBlocks = [ { clientId: 'version-20' } ];
		rerender( <RevisionDiffStyles /> );
		act( () => jest.advanceTimersByTime( 500 ) );

		expect( diffCss() ).toBe( '' );
		expect(
			document.getElementById( 'revision-diff-removed-desc' )
		).toBeNull();
	} );
} );
