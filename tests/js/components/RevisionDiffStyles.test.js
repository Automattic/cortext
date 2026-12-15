import { act, render } from '@testing-library/react';

const mockStyleOverride = jest.fn();
let mockEditor = {};

jest.mock( '@wordpress/block-editor', () => ( {
	privateApis: {
		usePrivateStyleOverride: ( args ) => mockStyleOverride( args ),
	},
} ) );
jest.mock( '@wordpress/components', () => ( {
	VisuallyHidden: ( { children } ) => <div>{ children }</div>,
} ) );
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( callback ) => callback( () => mockEditor ),
} ) );
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );

import RevisionDiffStyles from '../../../src/components/RevisionDiffStyles';

// The latest call, since the styles turn on a couple of frames late.
function diffCss() {
	return mockStyleOverride.mock.calls
		.filter( ( [ args ] ) => 'css' in args )
		.at( -1 )[ 0 ].css;
}

describe( 'RevisionDiffStyles', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		mockStyleOverride.mockClear();
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'highlights changes against the revision before', () => {
		mockEditor = {
			isShowingRevisionDiff: () => true,
			getPreviousRevision: () => ( { id: 10 } ),
		};

		render( <RevisionDiffStyles /> );
		// Not on the first frame, while the editor still shows the old blocks.
		expect( diffCss() ).toBe( '' );

		act( () => jest.advanceTimersByTime( 50 ) );
		expect( diffCss() ).toContain( '.is-revision-added' );
		// Format changes use <mark>, which browsers paint yellow otherwise.
		expect( diffCss() ).toContain( 'mark.revision-diff-format-changed' );
		// The descriptions the diff marks point to, for screen readers.
		expect(
			document.getElementById( 'revision-diff-removed-desc' )
		).toHaveTextContent( 'Removed' );
	} );

	it( 'highlights nothing when there is no revision before to compare', () => {
		mockEditor = {
			isShowingRevisionDiff: () => true,
			getPreviousRevision: () => null,
		};

		render( <RevisionDiffStyles /> );
		act( () => jest.advanceTimersByTime( 50 ) );

		expect( diffCss() ).toBe( '' );
		expect(
			document.getElementById( 'revision-diff-removed-desc' )
		).toBeNull();
	} );
} );
