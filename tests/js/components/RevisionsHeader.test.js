/**
 * Tests for `src/components/RevisionsHeader.js`.
 *
 * The header drives the native revisions mode on a phone.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mockUseRevisionControls = jest.fn();

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	__esModule: true,
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
} ) );

let mockIsOnItsSide = false;
jest.mock( '../../../src/hooks/usePhoneScreen', () => ( {
	__esModule: true,
	usePhoneOnItsSide: () => mockIsOnItsSide,
} ) );
jest.mock( '../../../src/components/RevisionBar', () => ( {
	RevisionBarSlot: () => <div>Bar</div>,
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: jest.requireActual( 'react' ).forwardRef( function Button(
		{
			'aria-label': ariaLabel,
			children,
			description,
			disabled,
			isBusy,
			isPressed,
			label,
			onClick,
		},
		ref
	) {
		return (
			<>
				<button
					ref={ ref }
					aria-label={ ariaLabel ?? label }
					aria-describedby={ description ? 'description' : undefined }
					aria-pressed={ isPressed ? 'true' : undefined }
					disabled={ disabled || isBusy }
					onClick={ onClick }
					type="button"
				>
					{ children ?? label }
				</button>
				{ description ? (
					<span id="description">{ description }</span>
				) : null }
			</>
		);
	} ),
} ) );

jest.mock( '@wordpress/date', () => ( {
	__esModule: true,
	dateI18n: ( format, value ) => String( value ),
	// Like the real one, reads a date without a time zone on the site's clock.
	getDate: ( value ) => new Date( `${ value }Z` ),
	getSettings: () => ( {
		formats: { datetimeAbbreviated: 'M j' },
		timezone: { string: 'UTC', offset: 0 },
	} ),
} ) );

jest.mock( '@wordpress/icons', () => ( {
	__esModule: true,
	seen: 'seen',
	unseen: 'unseen',
} ) );

jest.mock( '@wordpress/i18n', () => ( {
	__esModule: true,
	__: ( text ) => text,
	isRTL: () => false,
	_n: ( single, plural, count ) => ( count === 1 ? single : plural ),
	sprintf: ( text, ...values ) =>
		values.reduce(
			( out, value, index ) =>
				out
					.replace( `%${ index + 1 }$s`, value )
					.replace( /%[sd]/, value ),
			text
		),
} ) );

import RevisionsHeader from '../../../src/components/RevisionsHeader';

function controls( overrides = {} ) {
	return {
		canRestore: true,
		currentRevision: { date: '2026-06-01T00:00:00' },
		exitRevisions: jest.fn(),
		isRestoring: false,
		isShowingRevisionDiff: false,
		restoreRevision: jest.fn().mockResolvedValue( {} ),
		toggleDiff: jest.fn(),
		...overrides,
	};
}

function renderHeader( overrides, props = {} ) {
	const value = controls( overrides );
	mockUseRevisionControls.mockReturnValue( value );
	render(
		<RevisionsHeader
			postId={ 7 }
			postType="crtxt_document"
			versionList={ { isOpen: true } }
			{ ...props }
		/>
	);
	return value;
}

describe( 'RevisionsHeader', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		mockIsOnItsSide = false;
	} );

	it( 'has the bar of versions on a phone on its side', () => {
		renderHeader();
		expect( screen.queryByText( 'Bar' ) ).toBeNull();
		cleanup();

		mockIsOnItsSide = true;
		renderHeader();
		expect( screen.getByText( 'Bar' ) ).toBeInTheDocument();
	} );

	it( 'names the version next to the list only', () => {
		renderHeader();
		expect( screen.getByText( /^Jun 1/ ) ).toBeInTheDocument();
		cleanup();

		renderHeader( {}, { versionList: { isOpen: false } } );
		expect( screen.queryByText( /^Jun 1/ ) ).toBeNull();
	} );

	it( 'shows and hides the changes on a phone once the list is folded', () => {
		const versionList = { isOpen: false };
		const toggle = () => screen.queryByLabelText( 'Show changes' );
		renderHeader( { previousRevision: {} } );
		expect( toggle() ).toBeNull();
		cleanup();

		// The first version has nothing to compare with.
		renderHeader( {}, { versionList } );
		expect( toggle() ).toBeNull();
		cleanup();

		const value = renderHeader( { previousRevision: {} }, { versionList } );
		fireEvent.click( toggle() );
		expect( value.toggleDiff ).toHaveBeenCalled();
	} );

	it( 'goes back one step at a time on a phone', () => {
		const value = controls();
		mockUseRevisionControls.mockReturnValue( value );
		const open = jest.fn();
		const header = ( isOpen ) => (
			<RevisionsHeader
				postId={ 7 }
				postType="crtxt_document"
				versionList={ { isOpen, open } }
			/>
		);
		const { rerender } = render( header( true ) );
		expect( screen.queryByText( 'History' ) ).toBeNull();
		fireEvent.click( screen.getByRole( 'button', { name: 'Exit' } ) );
		expect( value.exitRevisions ).toHaveBeenCalledTimes( 1 );

		rerender( header( false ) );
		const back = screen.getByRole( 'button', { name: 'Back to History' } );
		expect( back ).toHaveFocus();
		expect( screen.queryByRole( 'button', { name: 'Exit' } ) ).toBeNull();
		fireEvent.click( back );
		expect( open ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'restores a version on the first click on a phone, unless it is the current one', () => {
		const value = renderHeader();
		fireEvent.click( screen.getByText( 'Restore' ) );
		expect( value.restoreRevision ).toHaveBeenCalled();
		cleanup();

		renderHeader( { canRestore: false, isCurrentVersion: true } );
		expect( screen.queryByText( 'Restore' ) ).toBeNull();
	} );

	it( 'says why Restore is unavailable on a phone', () => {
		renderHeader( { canRestore: false, restoreReason: 'Unlock it.' } );

		expect(
			screen.getByRole( 'button', {
				name: 'Restore',
				description: 'Unlock it.',
			} )
		).toBeDisabled();
	} );
} );
