/**
 * Tests for `src/components/VersionBar.js`.
 */
import { fireEvent, render, screen } from '@testing-library/react';

const mockUseRevisionControls = jest.fn();
jest.mock( '../../../src/hooks/useRevisions', () => ( {
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
} ) );

let mockIsPhone = false;
jest.mock( '../../../src/hooks/usePhoneScreen', () => ( {
	__esModule: true,
	default: () => mockIsPhone,
} ) );
jest.mock( '../../../src/utils/revisionDate', () => ( {
	fullRevisionDate: () => 'December 24, 2026 at 3:01 AM',
	shortRevisionDate: () => 'Dec 24, 3:01 AM',
} ) );

const mockUseVersionChanges = jest.fn();
jest.mock( '../../../src/components/RevisionBar', () => ( {
	useVersionChanges: ( args ) => mockUseVersionChanges( args ),
} ) );

import VersionBar from '../../../src/components/VersionBar';

function renderBar( overrides = {} ) {
	const controls = {
		canRestore: true,
		currentRevision: { date: '2026-12-24T03:01:00' },
		exitRevisions: jest.fn(),
		isCurrentVersion: false,
		isRestoring: false,
		isRevisionsMode: true,
		isShowingRevisionDiff: true,
		previousRevision: {},
		restoreReason: undefined,
		restoreRevision: jest.fn().mockResolvedValue( {} ),
		toggleDiff: jest.fn(),
		...overrides,
	};
	mockUseRevisionControls.mockReturnValue( controls );
	const { container } = render(
		<VersionBar isReadOnly postId={ 7 } postType="crtxt_document" />
	);
	return { ...controls, container };
}

const button = ( name ) => screen.queryByRole( 'button', { name } );

describe( 'VersionBar', () => {
	beforeEach( () => {
		mockIsPhone = false;
		mockUseVersionChanges.mockReturnValue( { stops: null, index: 0 } );
	} );

	it( 'shows only over an open version, and not on a phone', () => {
		expect(
			renderBar( { isRevisionsMode: false } ).container
		).toBeEmptyDOMElement();
		mockIsPhone = true;
		expect( renderBar().container ).toBeEmptyDOMElement();
	} );

	it( 'names an earlier version, and restores it on the first click', () => {
		const { restoreRevision } = renderBar();

		expect(
			screen.getByText( 'Version from Dec 24, 3:01 AM' )
		).toBeVisible();
		fireEvent.click( button( 'Restore this version' ) );
		expect( restoreRevision ).toHaveBeenCalledTimes( 1 );
		expect( mockUseRevisionControls ).toHaveBeenCalledWith( {
			isReadOnly: true,
			postId: 7,
			postType: 'crtxt_document',
		} );
	} );

	it( 'has nothing to restore on the current version', () => {
		const { exitRevisions } = renderBar( {
			canRestore: false,
			isCurrentVersion: true,
			restoreReason: 'Unlock it.',
		} );

		expect( screen.getByText( 'Current version' ) ).toBeVisible();
		expect( button( 'Restore this version' ) ).toBeNull();
		expect( screen.queryByText( 'Unlock it.' ) ).toBeNull();
		fireEvent.click( button( 'Exit' ) );
		expect( exitRevisions ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'says why a version cannot be restored, next to its button', () => {
		const { restoreRevision } = renderBar( {
			canRestore: false,
			restoreReason: 'Unlock it.',
		} );

		expect( screen.getByText( 'Unlock it.' ) ).toBeVisible();
		const restore = screen.getByRole( 'button', {
			name: 'Restore this version',
			description: 'Unlock it.',
		} );
		expect( restore ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( restore );
		expect( restoreRevision ).not.toHaveBeenCalled();
	} );

	it( 'shows and hides the changes, if there is a version to compare with', () => {
		const { toggleDiff } = renderBar();
		fireEvent.click( button( 'Hide changes' ) );
		expect( toggleDiff ).toHaveBeenCalledWith();
	} );

	it( 'offers no changes on the first version', () => {
		renderBar( { previousRevision: null } );
		expect( button( 'Hide changes' ) ).toBeNull();
	} );

	it( 'goes from one change to the next, and says which one it is at', () => {
		const goTo = jest.fn();
		mockUseVersionChanges.mockReturnValue( {
			stops: [ {}, {}, {} ],
			index: 1,
			goTo,
		} );
		renderBar();

		expect( screen.getByText( '2 of 3 changes' ) ).toBeVisible();
		fireEvent.click( button( 'Previous change' ) );
		fireEvent.click( button( 'Next change' ) );
		expect( goTo.mock.calls ).toEqual( [ [ 0 ], [ 2 ] ] );
	} );

	it( 'keeps the arrows, disabled, with a single change', () => {
		mockUseVersionChanges.mockReturnValue( { stops: [ {} ], index: 0 } );
		renderBar();

		expect( screen.getByText( '1 of 1 change' ) ).toBeVisible();
		for ( const name of [ 'Previous change', 'Next change' ] ) {
			expect( button( name ) ).toHaveAttribute( 'aria-disabled', 'true' );
		}
	} );

	it.each( [
		[ 'while they load', { stops: null }, {} ],
		[ 'without any', { stops: [] }, {} ],
		[
			'with the changes hidden',
			{ stops: [ {}, {} ] },
			{ isShowingRevisionDiff: false },
		],
		[
			'on the first version',
			{ stops: [ {}, {} ] },
			{ previousRevision: null },
		],
	] )( 'has no way between changes %s', ( _, changes, overrides ) => {
		mockUseVersionChanges.mockReturnValue( { index: 0, ...changes } );
		renderBar( overrides );
		expect( button( 'Next change' ) ).toBeNull();
	} );
} );
