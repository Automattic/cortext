import { act, render } from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '@wordpress/data', () => ( { useSelect: () => 1 } ) );
jest.mock( '@wordpress/date', () => ( { humanTimeDiff: () => 'now' } ) );
jest.mock( '@wordpress/components', () => ( {
	Icon: () => <i data-testid="still" />,
	Tooltip: ( { children } ) => children,
} ) );

import FrozenBadge from '../../../src/components/FrozenBadge';
import { ICON_MOTION_MS } from '../../../src/hooks/useIconMotion';
import { noteLockChange } from '../../../src/hooks/useLockMotion';

const FROZEN = { frozen_at: '2026-12-01T00:00:00', frozen_by: null };

const moving = ( container ) =>
	container.querySelector( '.cortext-moving-icon' )?.getAttribute( 'class' );

function setReducedMotion( matches ) {
	window.matchMedia = jest.fn( () => ( { matches } ) );
}

describe( 'FrozenBadge', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		setReducedMotion( false );
	} );

	afterEach( () => {
		jest.useRealTimers();
		delete window.matchMedia;
	} );

	it( 'closes its lock once when the document is locked', () => {
		const { container, rerender, queryByTestId } = render(
			<FrozenBadge documentId={ 7 } frozen={ null } />
		);
		noteLockChange( 7, true );
		expect( container ).toBeEmptyDOMElement();

		rerender( <FrozenBadge documentId={ 7 } frozen={ FROZEN } /> );
		expect( moving( container ) ).toContain( '--lock' );

		act( () => jest.advanceTimersByTime( ICON_MOTION_MS ) );
		expect( moving( container ) ).toBeUndefined();
		expect( queryByTestId( 'still' ) ).toBeInTheDocument();

		// The same document, loaded again.
		rerender( <FrozenBadge documentId={ 7 } frozen={ { ...FROZEN } } /> );
		expect( moving( container ) ).toBeUndefined();
	} );

	it( 'opens its lock and goes when the document is unlocked', () => {
		const { container, rerender } = render(
			<FrozenBadge documentId={ 7 } frozen={ FROZEN } />
		);
		noteLockChange( 7, false );
		rerender( <FrozenBadge documentId={ 7 } frozen={ null } /> );
		expect( moving( container ) ).toContain( '--unlock' );
		expect( container.querySelector( '[role="img"]' ) ).toBeNull();

		act( () => jest.advanceTimersByTime( ICON_MOTION_MS ) );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'stays still when a document that was already locked opens', () => {
		noteLockChange( 7, true );
		const { container, rerender } = render(
			<FrozenBadge documentId={ 7 } frozen={ FROZEN } />
		);
		expect( moving( container ) ).toBeUndefined();

		// Another document, already locked, in the same place.
		rerender( <FrozenBadge documentId={ 8 } frozen={ null } /> );
		rerender( <FrozenBadge documentId={ 8 } frozen={ FROZEN } /> );
		expect( moving( container ) ).toBeUndefined();

		rerender( <FrozenBadge documentId={ 9 } frozen={ null } /> );
		rerender( <FrozenBadge documentId={ 7 } frozen={ FROZEN } /> );
		expect( moving( container ) ).toBeUndefined();
	} );

	it( 'stays still with reduced motion', () => {
		setReducedMotion( true );
		const { container, rerender } = render(
			<FrozenBadge documentId={ 7 } frozen={ FROZEN } />
		);
		noteLockChange( 7, false );
		rerender( <FrozenBadge documentId={ 7 } frozen={ null } /> );
		expect( container ).toBeEmptyDOMElement();
	} );
} );
