/**
 * Tests for `src/components/RevisionsHeader.js`.
 *
 * The header drives the native revisions mode. The key behavior beyond toggling
 * the diff and exiting is the restore guard: restoring writes server-side and
 * resets the editor, so it must be blocked (with a reason) while the document is
 * trashed, dirty, or saving.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';

const mockUseRevisionControls = jest.fn();
const mockEnableComplementaryArea = jest.fn();
const mockDisableComplementaryArea = jest.fn();
let mockRestoreChanges = [];
let mockActiveArea = 'cortext/revision-history';

jest.mock( '../../../src/components/RevisionRestoreChanges', () => ( {
	useRestoreChanges: () => ( { changes: mockRestoreChanges } ),
} ) );
jest.mock( '../../../src/hooks/useRevisions', () => ( {
	__esModule: true,
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, disabled, isBusy, isPressed, label, onClick } ) => (
		<button
			aria-label={ label }
			aria-pressed={ isPressed ? 'true' : undefined }
			disabled={ disabled || isBusy }
			onClick={ onClick }
			type="button"
		>
			{ children ?? label }
		</button>
	),
	__experimentalConfirmDialog: ( {
		children,
		confirmButtonText,
		onCancel,
		onConfirm,
	} ) => (
		<div role="dialog">
			<p>{ children }</p>
			<button type="button" onClick={ onConfirm }>
				{ confirmButtonText }
			</button>
			<button type="button" onClick={ onCancel }>
				cancel
			</button>
		</div>
	),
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
		<RevisionsHeader postId={ 7 } postType="crtxt_document" { ...props } />
	);
	return value;
}

describe( 'RevisionsHeader', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		mockActiveArea = 'cortext/revision-history';
	} );

	it( 'says which revision is open, whichever panel is showing', () => {
		renderHeader();
		expect( screen.getByText( /^Jun 1/ ) ).toBeInTheDocument();
	} );

	it( 'enables Restore on a clean document', () => {
		renderHeader();
		expect( screen.getByText( 'Restore' ) ).toBeEnabled();
	} );

	it( 'blocks Restore with unsaved edits and explains why', () => {
		renderHeader( { canRestore: false, isDirty: true } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByLabelText(
				'Save your changes first, then restore the revision.'
			)
		).toBeInTheDocument();
	} );

	it( 'blocks Restore on a trashed document and explains why', () => {
		renderHeader( { canRestore: false, readOnlyState: 'trashed' } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByLabelText(
				'Take this document out of Trash before restoring a revision.'
			)
		).toBeInTheDocument();
	} );

	it.each( [
		[ 'archived', 'Unarchive this document before restoring a revision.' ],
		[ 'frozen', 'Unlock this document before restoring a revision.' ],
	] )(
		'blocks Restore on a %s document and explains why',
		( state, reason ) => {
			renderHeader( { canRestore: false, readOnlyState: state } );

			expect( screen.getByText( 'Restore' ) ).toBeDisabled();
			expect( screen.getByLabelText( reason ) ).toBeInTheDocument();
		}
	);

	it( 'blocks Restore while the document is read-only', () => {
		renderHeader( { canRestore: false }, { isReadOnly: true } );

		expect( screen.getByText( 'Restore' ) ).toBeDisabled();
		expect(
			screen.getByLabelText(
				'This document is read-only. Resolve the editing lock before restoring a revision.'
			)
		).toBeInTheDocument();
		expect( mockUseRevisionControls ).toHaveBeenCalledWith( {
			isReadOnly: true,
			postId: 7,
			postType: 'crtxt_document',
		} );
	} );

	it( 'restores after confirmation', () => {
		const value = renderHeader();

		fireEvent.click( screen.getByText( 'Restore' ) );
		const dialog = screen.getByRole( 'dialog' );
		fireEvent.click( within( dialog ).getByText( 'Restore' ) );

		expect( value.restoreRevision ).toHaveBeenCalled();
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

	it( 'says what a restore will change before it happens', () => {
		const field = ( id ) => ( { id, label: `Field ${ id }` } );
		mockRestoreChanges = [
			{ field: field( 'a' ), before: 'now', after: 'then' },
			{ field: field( 'b' ), note: 'Changed' },
			{ field: field( 'c' ), before: '', after: 'then' },
			{ field: field( 'd' ), before: 'now', after: 'then' },
		];
		renderHeader();

		fireEvent.click( screen.getByText( 'Restore' ) );

		const lines = Array.from(
			document.querySelectorAll(
				'.cortext-revisions-header__restore-change'
			),
			( line ) => line.textContent
		);
		expect( lines ).toEqual( [
			'Field a: now → then',
			'Field b: Changed',
			'Field c: Empty → then',
		] );
		expect(
			screen.getByText( 'And 1 more property.' )
		).toBeInTheDocument();
		mockRestoreChanges = [];
	} );
} );
