/**
 * Tests for `src/components/RevisionHistoryList.js`.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';

const mockSelectRevision = jest.fn();
const mockUseRevisionControls = jest.fn();
const mockUseRevisions = jest.fn();
let mockEditedInfo = null;
let mockHasSettled = true;
let mockIsDirty = false;

jest.mock( '@wordpress/data', () => ( {
	useSelect: ( callback ) =>
		callback( () => ( { isEditedPostDirty: () => mockIsDirty } ) ),
} ) );

jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( {
		'aria-current': ariaCurrent,
		'aria-expanded': ariaExpanded,
		children,
		className,
		label,
		onClick,
	} ) => (
		<button
			className={ className }
			aria-current={ ariaCurrent }
			aria-expanded={ ariaExpanded }
			aria-label={ label }
			onClick={ onClick }
			type="button"
		>
			{ children }
		</button>
	),
	Spinner: () => <span>Loading</span>,
} ) );

jest.mock( '@wordpress/icons', () => ( {
	__esModule: true,
	chevronDown: 'chevron-down',
	chevronUp: 'chevron-up',
} ) );

jest.mock( '@wordpress/date', () => ( {
	__esModule: true,
	getDate: ( value ) => new Date( value ?? '2026-07-14T12:00:00.000Z' ),
	getSettings: () => ( {
		formats: { datetime: 'full', datetimeAbbreviated: 'short' },
		timezone: { string: 'UTC', offset: 0 },
	} ),
} ) );

jest.mock( '@wordpress/i18n', () => ( {
	__esModule: true,
	__: ( text ) => text,
	sprintf: ( text, value ) => text.replace( /%[ds]/, value ),
} ) );

jest.mock(
	'../../../src/components/RevisionChanges',
	() =>
		( { isOldest } ) => (
			<div
				data-testid="revision-changes"
				data-oldest={ String( isOldest ) }
			/>
		)
);

jest.mock( '../../../src/components/DocumentEditedInfo', () => ( {
	useDocumentEditedInfo: () => mockEditedInfo,
} ) );

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	__esModule: true,
	useRevisionAuthor: ( authorId ) => ( {
		user: { name: `Author ${ authorId }` },
	} ),
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
	useRevisions: ( ...args ) => mockUseRevisions( ...args ),
	useSettledRevisions: () => mockHasSettled,
} ) );

import { RevisionHistoryList } from '../../../src/components/RevisionHistoryList';

// Version rows, leaving out the day groups that hold them.
function isVersion( item ) {
	return item.classList.contains( 'cortext-revision-history__item' );
}

function revision( id, date, author, modified = date ) {
	return { id, date, modified, author };
}

function setDefaults( overrides = {} ) {
	mockHasSettled = true;
	mockIsDirty = false;
	mockEditedInfo = {
		edited: { by: 'Ada', iso: '2026-07-14T11:55:00.000Z' },
		created: {
			by: 'Grace',
			iso: '2026-07-01T09:00:00.000Z',
			full: 'July 1, 2026 9:00 am',
		},
	};
	mockUseRevisions.mockReturnValue( {
		data: [
			revision( 11, '2026-07-14T11:00:00.000Z', 3 ),
			revision( 10, '2026-07-13T11:00:00.000Z', 2 ),
		],
		error: null,
		hasResolved: true,
		isLoading: false,
		revisionKey: 'id',
	} );
	mockUseRevisionControls.mockReturnValue( {
		currentRevisionId: null,
		selectRevision: mockSelectRevision,
		...overrides,
	} );
}

function setCurrentRevision( currentRevisionId ) {
	mockUseRevisionControls.mockReturnValue( {
		currentRevisionId,
		selectRevision: mockSelectRevision,
	} );
}

// The list as the History tab renders it, with the revision controls it gets.
function HistoryList( props ) {
	const controls = mockUseRevisionControls();
	return (
		<RevisionHistoryList
			currentRevisionId={ controls.currentRevisionId }
			postId={ 7 }
			postType="crtxt_document"
			selectRevision={ controls.selectRevision }
			{ ...props }
		/>
	);
}

describe( 'RevisionHistoryList', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		setDefaults();
	} );

	it( 'marks the latest version as the current one, which opens like any other', () => {
		render( <HistoryList /> );

		const list = screen.getByRole( 'list', {
			name: 'Versions for document 7',
		} );
		const buttons = within( list ).getAllByRole( 'button' );
		expect( buttons ).toHaveLength( 2 );
		expect(
			within( buttons[ 0 ] ).getByText( 'Current' )
		).toBeInTheDocument();
		expect( screen.getAllByText( 'Current' ) ).toHaveLength( 1 );

		fireEvent.click( buttons[ 0 ] );
		expect( mockSelectRevision ).toHaveBeenCalledWith( 11 );
	} );

	it( 'opens the current version on a phone, and a newer one until the reader picks', () => {
		const open = ( currentRevisionId ) => {
			setCurrentRevision( currentRevisionId );
			rerender( <HistoryList opensLatest /> );
		};
		mockIsDirty = true;
		const { rerender } = render( <HistoryList opensLatest /> );
		expect( mockSelectRevision ).not.toHaveBeenCalled();

		mockIsDirty = false;
		open( null );
		expect( mockSelectRevision ).toHaveBeenLastCalledWith( 11 );

		const saved = mockUseRevisions();
		mockUseRevisions.mockReturnValue( {
			...saved,
			data: [
				revision( 12, '2026-07-14T12:00:00.000Z', 3 ),
				...saved.data,
			],
		} );
		open( 11 );
		expect( mockSelectRevision ).toHaveBeenLastCalledWith( 12 );

		mockSelectRevision.mockClear();
		open( 10 );
		expect( mockSelectRevision ).not.toHaveBeenCalled();

		// A save replaced the version picked.
		open( 9 );
		expect( mockSelectRevision ).toHaveBeenLastCalledWith( 12 );
	} );

	it( 'opens no other version after leaving one picked before the current one opened', () => {
		mockIsDirty = true;
		setCurrentRevision( 10 );
		const { rerender } = render( <HistoryList opensLatest /> );

		mockIsDirty = false;
		setCurrentRevision( null );
		rerender( <HistoryList opensLatest /> );
		expect( mockSelectRevision ).not.toHaveBeenCalled();
	} );

	it( 'gives focus back to the version it was folded on', () => {
		setCurrentRevision( 10 );
		const { rerender } = render( <HistoryList opensLatest isFolded /> );

		rerender( <HistoryList opensLatest /> );
		expect( document.activeElement ).toHaveAttribute(
			'aria-current',
			'true'
		);
	} );

	it( 'has nothing but the versions to tap on a phone', () => {
		setCurrentRevision( 11 );
		render( <HistoryList opensLatest /> );
		expect( screen.getAllByRole( 'button' ) ).toHaveLength( 2 );
		expect( screen.getByTestId( 'revision-changes' ) ).toBeInTheDocument();
	} );

	it( 'goes into a version with a double tap, which picks it once', () => {
		const onDoubleTap = jest.fn();
		render( <HistoryList opensLatest onDoubleTap={ onDoubleTap } /> );
		mockSelectRevision.mockClear();
		const [ latest, earlier ] = screen.getAllByRole( 'button' );
		const tap = ( button, clientY, detail = 1 ) =>
			fireEvent.click( button, { clientY, detail } );

		// Two versions, one after the other.
		tap( latest, 10 );
		tap( earlier, 60 );
		expect( mockSelectRevision ).toHaveBeenCalledTimes( 2 );
		expect( onDoubleTap ).not.toHaveBeenCalled();

		// Another row may have moved under the finger.
		tap( latest, 62 );
		expect( onDoubleTap ).toHaveBeenCalledTimes( 1 );
		expect( mockSelectRevision ).toHaveBeenCalledTimes( 2 );

		// The keyboard picks each time.
		tap( latest, 0, 0 );
		tap( latest, 0, 0 );
		expect( mockSelectRevision ).toHaveBeenCalledTimes( 4 );
		expect( onDoubleTap ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'waits folded for the current version, and leaves when there is none', () => {
		const onNoVersion = jest.fn();
		const list = () => (
			<HistoryList opensLatest isFolded onNoVersion={ onNoVersion } />
		);
		const saved = mockUseRevisions();
		mockHasSettled = false;
		const { rerender } = render( list() );
		mockHasSettled = true;
		rerender( list() );
		expect( mockSelectRevision ).toHaveBeenLastCalledWith( 11 );
		expect( onNoVersion ).not.toHaveBeenCalled();

		mockUseRevisions.mockReturnValue( { ...saved, data: [] } );
		rerender( list() );
		expect( onNoVersion ).toHaveBeenCalled();
	} );

	it( 'leaves the document open on larger screens', () => {
		render( <HistoryList /> );
		expect( mockSelectRevision ).not.toHaveBeenCalled();
	} );

	it( 'keeps the versions in place while a save reloads them', () => {
		const { rerender } = render( <HistoryList /> );
		mockUseRevisions.mockReturnValue( {
			data: [],
			error: null,
			hasResolved: false,
			isLoading: true,
			revisionKey: 'id',
		} );

		rerender( <HistoryList /> );

		expect( screen.queryByText( 'Loading' ) ).not.toBeInTheDocument();
	} );

	it( 'waits for the latest version to match the document before listing any', () => {
		mockHasSettled = false;

		render( <HistoryList /> );

		expect( screen.getByText( 'Loading' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Current' ) ).toBeNull();
	} );

	it( 'shows a spinner while the first list loads', () => {
		mockUseRevisions.mockReturnValue( {
			data: [],
			error: null,
			hasResolved: false,
			isLoading: true,
			revisionKey: 'id',
		} );

		render( <HistoryList /> );

		expect( screen.getByText( 'Loading' ) ).toBeInTheDocument();
	} );

	it( 'says who saved each version, and leaves who created the document to its details', () => {
		render( <HistoryList /> );

		const list = screen.getByRole( 'list', {
			name: 'Versions for document 7',
		} );
		const rows = within( list )
			.getAllByRole( 'listitem' )
			.filter( isVersion );
		expect( rows ).toHaveLength( 2 );
		expect(
			within( rows[ 0 ] ).getByText( 'Author 3' )
		).toBeInTheDocument();
		expect(
			within( rows[ 1 ] ).getByText( 'Author 2' )
		).toBeInTheDocument();
		expect( screen.queryByText( /Grace/ ) ).toBeNull();
	} );

	it( 'shows when a version was last saved, and still knows it as the one saved at creation', () => {
		mockUseRevisions.mockReturnValue( {
			...mockUseRevisions(),
			data: [
				revision(
					10,
					'2026-07-01T09:00:20.000Z',
					2,
					'2026-07-01T09:08:00.000Z'
				),
			],
		} );

		const { container } = render( <HistoryList /> );

		expect( container.querySelector( 'time' ) ).toHaveAttribute(
			'datetime',
			'2026-07-01T09:08:00.000Z'
		);
		expect( screen.getByText( 'Current' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Created' ) ).toBeInTheDocument();
	} );

	it( 'says when no version has been saved yet', () => {
		mockUseRevisions.mockReturnValue( {
			...mockUseRevisions(),
			data: [],
		} );
		mockEditedInfo = {
			edited: null,
			created: {
				by: 'Grace',
				iso: '2026-07-01T09:00:00.000Z',
				full: 'July 1, 2026 9:00 am',
			},
		};

		render( <HistoryList /> );

		const list = screen.getByRole( 'list', {
			name: 'Versions for document 7',
		} );
		const note = screen.getByText( 'No versions saved yet.' );
		expect(
			within( list ).queryAllByRole( 'listitem' ).filter( isVersion )
		).toHaveLength( 0 );
		expect( list.compareDocumentPosition( note ) ).toBe(
			window.Node.DOCUMENT_POSITION_FOLLOWING
		);
		expect( screen.queryByText( /^Created/ ) ).toBeNull();
	} );

	it( 'marks the revision saved at creation', () => {
		mockUseRevisions.mockReturnValue( {
			...mockUseRevisions(),
			data: [
				revision( 11, '2026-07-14T11:00:00.000Z', 3 ),
				revision( 10, '2026-07-01T09:00:20.000Z', 2 ),
			],
		} );

		render( <HistoryList /> );

		const rows = within(
			screen.getByRole( 'list', { name: 'Versions for document 7' } )
		).getAllByRole( 'button' );
		expect(
			within( rows[ 1 ] ).getByText( 'Created' )
		).toBeInTheDocument();
	} );

	it( 'lists no changes under the version saved at creation, which the chip already names', () => {
		setDefaults( { currentRevisionId: 10 } );
		mockUseRevisions.mockReturnValue( {
			...mockUseRevisions(),
			data: [
				revision( 11, '2026-07-14T11:00:00.000Z', 3 ),
				revision( 10, '2026-07-01T09:00:20.000Z', 2 ),
			],
		} );

		render( <HistoryList /> );

		expect( screen.getByText( 'Created' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'revision-changes' ) ).toBeNull();
		expect(
			screen.queryByRole( 'button', {
				name: /what this version changed/,
			} )
		).toBeNull();
	} );

	it( 'lists what the open version changed under it, and only there', () => {
		setDefaults( { currentRevisionId: 10 } );

		render( <HistoryList /> );

		const rows = within(
			screen.getByRole( 'list', { name: 'Versions for document 7' } )
		)
			.getAllByRole( 'listitem' )
			.filter( isVersion );
		expect( screen.getAllByTestId( 'revision-changes' ) ).toHaveLength( 1 );
		expect(
			within( rows[ 1 ] ).getByTestId( 'revision-changes' )
		).toHaveAttribute( 'data-oldest', 'true' );
	} );

	it( 'lists no changes while no version is open', () => {
		render( <HistoryList /> );

		expect( screen.queryByTestId( 'revision-changes' ) ).toBeNull();
	} );

	it( 'closes and opens what the open version changed, and keeps it closed on the next one', () => {
		setDefaults( { currentRevisionId: 11 } );
		const { rerender } = render( <HistoryList /> );

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Hide what this version changed',
			} )
		);
		expect( screen.queryByTestId( 'revision-changes' ) ).toBeNull();

		setDefaults( { currentRevisionId: 10 } );
		rerender( <HistoryList /> );
		expect( screen.queryByTestId( 'revision-changes' ) ).toBeNull();
		const toggle = screen.getByRole( 'button', {
			name: 'Show what this version changed',
		} );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );

		fireEvent.click( toggle );
		expect( screen.getByTestId( 'revision-changes' ) ).toBeInTheDocument();
	} );

	it( 'marks only the open version as the current item', () => {
		const { rerender } = render( <HistoryList /> );
		const currentItems = () =>
			screen
				.getAllByRole( 'button' )
				.filter( ( button ) => button.getAttribute( 'aria-current' ) );

		expect( currentItems() ).toHaveLength( 0 );

		setDefaults( { currentRevisionId: 11 } );
		rerender( <HistoryList /> );

		expect( currentItems() ).toHaveLength( 1 );
		expect( currentItems()[ 0 ] ).toHaveTextContent( 'Current' );
	} );

	it( 'groups the versions under the day they were saved, each showing its time', () => {
		render( <HistoryList /> );

		const days = screen
			.getAllByRole( 'heading' )
			.map( ( heading ) => heading.textContent );
		expect( days ).toHaveLength( 2 );
		const [ latest, earlier ] = screen
			.getByRole( 'list', { name: 'Versions for document 7' } )
			.querySelectorAll( '.cortext-revision-history__day' );
		expect(
			latest.querySelectorAll( '.cortext-revision-history__item' )
		).toHaveLength( 1 );
		expect(
			earlier.querySelectorAll( '.cortext-revision-history__item' )
		).toHaveLength( 1 );
		expect( within( latest ).getByText( 'Author 3' ) ).toBeInTheDocument();
	} );

	it( 'says which versions a restore made, and where it came from', () => {
		mockUseRevisions.mockReturnValue( {
			...mockUseRevisions(),
			data: [
				{
					...revision( 12, '2026-07-14T11:30:00.000Z', 3 ),
					cortext_restored_from: 10,
				},
				{
					...revision( 11, '2026-07-14T11:29:00.000Z', 3 ),
					cortext_before_restore: true,
				},
				revision( 10, '2026-07-13T11:00:00.000Z', 2 ),
				{
					...revision( 9, '2026-07-12T11:00:00.000Z', 2 ),
					cortext_restored_from: 4,
				},
			],
		} );

		render( <HistoryList /> );

		expect(
			screen.getByText( /^Restored from Jul 13/ )
		).toBeInTheDocument();
		expect( screen.getByText( 'Before the restore' ) ).toBeInTheDocument();
		// The version it came from has been pruned since.
		expect(
			screen.getByText( 'Restored from an earlier version' )
		).toBeInTheDocument();
	} );
} );
