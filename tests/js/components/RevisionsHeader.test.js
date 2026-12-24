/**
 * Tests for `src/components/RevisionsHeader.js`.
 *
 * The header drives the native revisions mode. On a phone it holds everything
 * about the open version; elsewhere, only the sidebar's button.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mockUseRevisionControls = jest.fn();
const mockEnableComplementaryArea = jest.fn();
const mockDisableComplementaryArea = jest.fn();
let mockActiveArea = 'cortext/revision-history';

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	__esModule: true,
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
} ) );

let mockIsPhone = false;
let mockIsOnItsSide = false;
jest.mock( '../../../src/hooks/usePhoneScreen', () => ( {
	__esModule: true,
	default: () => mockIsPhone,
	isPhoneScreen: () => mockIsPhone,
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

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: () => ( {
		enableComplementaryArea: mockEnableComplementaryArea,
		disableComplementaryArea: mockDisableComplementaryArea,
	} ),
	useSelect: ( callback ) =>
		callback( () => ( {
			getActiveComplementaryArea: () => mockActiveArea,
			isViewportMatch: () => false,
		} ) ),
} ) );

jest.mock( '@wordpress/interface', () => ( {
	__esModule: true,
	store: {},
} ) );

jest.mock( '@wordpress/date', () => ( {
	__esModule: true,
	dateI18n: ( format, value ) => String( value ),
	getDate: ( value ) => new Date( value ),
	getSettings: () => ( {
		formats: { datetimeAbbreviated: 'M j' },
		timezone: { string: 'UTC', offset: 0 },
	} ),
} ) );

jest.mock( '@wordpress/icons', () => ( {
	__esModule: true,
	backup: 'backup',
	cog: 'cog',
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
		mockActiveArea = 'cortext/revision-history';
		mockIsPhone = false;
		mockIsOnItsSide = false;
	} );

	it( 'has the bar of versions on a phone on its side', () => {
		mockIsPhone = true;
		renderHeader();
		expect( screen.queryByText( 'Bar' ) ).toBeNull();
		cleanup();

		mockIsOnItsSide = true;
		renderHeader();
		expect( screen.getByText( 'Bar' ) ).toBeInTheDocument();
	} );

	it( 'names the version next to the list only', () => {
		mockIsPhone = true;
		renderHeader();
		expect( screen.getByText( /^Jun 1/ ) ).toBeInTheDocument();
		cleanup();

		renderHeader( {}, { versionList: { isOpen: false } } );
		expect( screen.queryByText( /^Jun 1/ ) ).toBeNull();
	} );

	it( 'shows and hides the changes on a phone once the list is folded', () => {
		mockIsPhone = true;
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
		mockIsPhone = true;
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

	it( 'leaves the version to the bar over the document off a phone', () => {
		renderHeader();
		expect(
			screen
				.getAllByRole( 'button' )
				.map( ( button ) => button.getAttribute( 'aria-label' ) )
		).toEqual( [ 'History' ] );
	} );

	it( 'restores a version on the first click on a phone, unless it is the current one', () => {
		mockIsPhone = true;
		const value = renderHeader();
		fireEvent.click( screen.getByText( 'Restore' ) );
		expect( value.restoreRevision ).toHaveBeenCalled();
		cleanup();

		renderHeader( { canRestore: false, isCurrentVersion: true } );
		expect( screen.queryByText( 'Restore' ) ).toBeNull();
	} );

	it( 'says why Restore is unavailable on a phone', () => {
		mockIsPhone = true;
		renderHeader( { canRestore: false, restoreReason: 'Unlock it.' } );

		expect(
			screen.getByRole( 'button', {
				name: 'Restore',
				description: 'Unlock it.',
			} )
		).toBeDisabled();
	} );

	it( 'opens and closes History with the same button as the document', () => {
		mockActiveArea = null;
		renderHeader();
		const history = () => screen.getByRole( 'button', { name: 'History' } );
		expect( history() ).not.toHaveAttribute( 'aria-pressed' );
		fireEvent.click( history() );
		expect( mockEnableComplementaryArea ).toHaveBeenCalledWith(
			'cortext',
			'cortext/revision-history'
		);
		cleanup();

		mockActiveArea = 'cortext/revision-history';
		renderHeader();
		expect( history() ).toHaveAttribute( 'aria-pressed', 'true' );
		fireEvent.click( history() );
		expect( mockDisableComplementaryArea ).toHaveBeenCalledWith(
			'cortext'
		);
	} );
} );
