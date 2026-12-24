/**
 * Tests for `src/components/RevisionsHeader.js`.
 *
 * The header drives the native revisions mode. The key behavior beyond toggling
 * the diff and exiting is the restore guard: restoring writes server-side and
 * resets the editor, so it must be blocked (with a reason) while the document is
 * trashed, dirty, or saving.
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
		isDirty: false,
		isPostLocked: false,
		isRestoring: false,
		isSaving: false,
		isShowingRevisionDiff: false,
		readOnlyState: null,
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

	it( 'says which revision is open, whichever panel is showing', () => {
		renderHeader();
		expect( screen.getByText( /^Jun 1/ ) ).toBeInTheDocument();
	} );

	it( 'enables Restore on a clean document', () => {
		renderHeader();
		expect( screen.getByText( 'Restore' ) ).toBeEnabled();
	} );

	it( 'blocks Restore on the current version, which matches the document', () => {
		renderHeader( { canRestore: false, isCurrentVersion: true } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByRole( 'button', {
				name: 'Restore',
				description: 'This is the current version.',
			} )
		).toBeInTheDocument();
	} );

	it( 'blocks Restore with unsaved edits and explains why', () => {
		renderHeader( { canRestore: false, isDirty: true } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByRole( 'button', {
				name: 'Restore',
				description:
					'Save your changes first, then restore the version.',
			} )
		).toBeInTheDocument();
	} );

	it( 'blocks Restore on a trashed document and explains why', () => {
		renderHeader( { canRestore: false, readOnlyState: 'trashed' } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByRole( 'button', {
				name: 'Restore',
				description:
					'Take this document out of Trash before restoring a version.',
			} )
		).toBeInTheDocument();
	} );

	it.each( [
		[ 'archived', 'Unarchive this document before restoring a version.' ],
		[ 'frozen', 'Unlock this document before restoring a version.' ],
	] )(
		'blocks Restore on a %s document and explains why',
		( state, reason ) => {
			renderHeader( { canRestore: false, readOnlyState: state } );

			expect( screen.getByText( 'Restore' ) ).toBeDisabled();
			expect(
				screen.getByRole( 'button', {
					name: 'Restore',
					description: reason,
				} )
			).toBeInTheDocument();
		}
	);

	it( 'blocks Restore while the document is read-only', () => {
		renderHeader( { canRestore: false }, { isReadOnly: true } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByRole( 'button', {
				name: 'Restore',
				description:
					'This document is read-only. Resolve the editing lock before restoring a version.',
			} )
		).toBeInTheDocument();
		expect( mockUseRevisionControls ).toHaveBeenCalledWith( {
			isReadOnly: true,
			postId: 7,
			postType: 'crtxt_document',
		} );
	} );

	it( 'restores on the first click, with Undo in the notice instead of a confirmation', () => {
		const value = renderHeader();

		fireEvent.click( screen.getByText( 'Restore' ) );

		expect( value.restoreRevision ).toHaveBeenCalled();
		expect( screen.queryByRole( 'dialog' ) ).toBeNull();
	} );

	it( 'toggles the diff highlight', () => {
		const value = renderHeader();

		fireEvent.click( screen.getByLabelText( 'Show changes' ) );

		expect( value.toggleDiff ).toHaveBeenCalled();
	} );

	it( 'opens the sidebar on the versions and closes it again', () => {
		mockActiveArea = null;
		renderHeader();
		fireEvent.click( screen.getByLabelText( 'Show sidebar' ) );
		expect( mockEnableComplementaryArea ).toHaveBeenCalledWith(
			'cortext',
			'cortext/revision-history'
		);
	} );

	it( 'closes the sidebar while the document details show', () => {
		mockActiveArea = 'cortext/document-inspector';
		renderHeader();
		fireEvent.click( screen.getByLabelText( 'Hide sidebar' ) );
		expect( mockDisableComplementaryArea ).toHaveBeenCalledWith(
			'cortext'
		);
	} );
} );
