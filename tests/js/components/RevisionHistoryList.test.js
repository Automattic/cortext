/**
 * Tests for `src/components/RevisionHistoryList.js`.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';

const mockExitRevisions = jest.fn();
const mockSelectRevision = jest.fn();
const mockUseEntityRecord = jest.fn();
const mockUseRevisionControls = jest.fn();
const mockUseRevisions = jest.fn();
let mockEditedInfo = null;

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( {
		'aria-current': ariaCurrent,
		'aria-expanded': ariaExpanded,
		children,
		label,
		onClick,
	} ) => (
		<button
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

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	useEntityRecord: ( ...args ) => mockUseEntityRecord( ...args ),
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
} ) );

import { RevisionHistoryList } from '../../../src/components/RevisionHistoryList';

// Version rows, leaving out the day groups that hold them.
function isVersion( item ) {
	return item.classList.contains( 'cortext-revision-history__item' );
}

function revision( id, date, author ) {
	return { id, date, author };
}

function setDefaults( overrides = {} ) {
	mockEditedInfo = {
		edited: { by: 'Ada', iso: '2026-07-14T11:55:00.000Z' },
		created: {
			by: 'Grace',
			iso: '2026-07-01T09:00:00.000Z',
			full: 'July 1, 2026 9:00 am',
		},
	};
	mockUseEntityRecord.mockReturnValue( {
		record: {
			author: 3,
			modified: '2026-07-14T11:55:00.000Z',
		},
	} );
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
		exitRevisions: mockExitRevisions,
		selectRevision: mockSelectRevision,
		...overrides,
	} );
}

// The list as the History tab renders it, with the revision controls it gets.
function HistoryList() {
	const controls = mockUseRevisionControls();
	return (
		<RevisionHistoryList
			currentRevisionId={ controls.currentRevisionId }
			exitRevisions={ controls.exitRevisions }
			postId={ 7 }
			postType="crtxt_document"
			selectRevision={ controls.selectRevision }
		/>
	);
}

describe( 'RevisionHistoryList', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		setDefaults();
	} );

	it( 'represents the live document separately from retained revisions', () => {
		render( <HistoryList /> );

		const list = screen.getByRole( 'list', {
			name: 'Versions for document 7',
		} );
		expect( within( list ).getAllByRole( 'button' ) ).toHaveLength( 3 );
		expect( screen.getByText( 'Current' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();

		fireEvent.click( screen.getByText( 'Current' ).closest( 'button' ) );
		expect( mockExitRevisions ).toHaveBeenCalled();

		fireEvent.click( within( list ).getAllByRole( 'button' )[ 1 ] );
		expect( mockSelectRevision ).toHaveBeenCalledWith( 11 );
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

	it( 'says who edited the current version, and leaves who created the document to its details', () => {
		render( <HistoryList /> );

		const list = screen.getByRole( 'list', {
			name: 'Versions for document 7',
		} );
		const rows = within( list )
			.getAllByRole( 'listitem' )
			.filter( isVersion );
		expect( rows ).toHaveLength( 3 );
		expect( within( rows[ 0 ] ).getByText( 'Ada' ) ).toBeInTheDocument();
		expect( screen.queryByText( /Grace/ ) ).toBeNull();
	} );

	it( 'says there are no earlier versions under the current one, and nothing about creation it repeats', () => {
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
		const note = screen.getByText( 'No earlier versions yet.' );
		expect(
			within( list ).getAllByRole( 'listitem' ).filter( isVersion )
		).toHaveLength( 1 );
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
			within( rows[ 2 ] ).getByText( 'Created' )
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
			within( rows[ 2 ] ).getByTestId( 'revision-changes' )
		).toHaveAttribute( 'data-oldest', 'true' );
	} );

	it( 'lists no changes under the current version', () => {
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

	it( 'marks the open version as the current item, and the live one while none is open', () => {
		const { rerender } = render( <HistoryList /> );
		const currentItems = () =>
			screen
				.getAllByRole( 'button' )
				.filter( ( button ) => button.getAttribute( 'aria-current' ) );

		expect( currentItems() ).toHaveLength( 1 );
		expect( currentItems()[ 0 ] ).toHaveTextContent( 'Current' );

		setDefaults( { currentRevisionId: 10 } );
		rerender( <HistoryList /> );

		expect( currentItems() ).toHaveLength( 1 );
		expect( currentItems()[ 0 ] ).not.toHaveTextContent( 'Current' );
	} );

	it( 'groups the versions under the day they were saved, each showing its time', () => {
		render( <HistoryList /> );

		const days = screen
			.getAllByRole( 'heading' )
			.map( ( heading ) => heading.textContent );
		expect( days ).toHaveLength( 2 );
		// The current version and the one saved the same day share a group.
		const [ today, earlier ] = screen
			.getByRole( 'list', { name: 'Versions for document 7' } )
			.querySelectorAll( '.cortext-revision-history__day' );
		expect(
			today.querySelectorAll( '.cortext-revision-history__item' )
		).toHaveLength( 2 );
		expect(
			earlier.querySelectorAll( '.cortext-revision-history__item' )
		).toHaveLength( 1 );
		expect( within( today ).getByText( 'Ada' ) ).toBeInTheDocument();
	} );
} );
