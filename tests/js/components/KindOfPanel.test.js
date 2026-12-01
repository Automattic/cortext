/**
 * Tests for `src/components/KindOfPanel.js`: the collection inspector panel
 * that sets what a collection is a kind of. The hook and the trait picker are
 * mocked, so each case controls the state the panel renders.
 */

import { fireEvent, render, screen } from '@testing-library/react';

jest.mock( '../../../src/hooks/useCollectionKindOf', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '../../../src/components/AddTraitControl', () => ( {
	__esModule: true,
	default: ( { currentIds, help, isSaving, onAdd, renderToggle } ) => (
		<>
			{ renderToggle( {
				ref: null,
				isOpen: false,
				onToggle: () => {},
				disabled: isSaving,
			} ) }
			<button onClick={ () => onAdd( { id: 2 } ) }>
				{ `${ help } Pick, without ${ [ ...currentIds ].join( ',' ) }` }
			</button>
		</>
	),
} ) );

import KindOfPanel from '../../../src/components/KindOfPanel';
import useCollectionKindOf from '../../../src/hooks/useCollectionKindOf';

const PEOPLE = { id: 2, title: 'People' };

function mockKindOf( state = {} ) {
	const setKindOf = jest.fn();
	useCollectionKindOf.mockReturnValue( {
		collections: [],
		remaining: 0,
		isResolving: false,
		isSaving: false,
		error: null,
		setKindOf,
		...state,
	} );
	return setKindOf;
}

function renderPanel() {
	render( <KindOfPanel collectionId={ 7 } /> );
	fireEvent.click( screen.getByRole( 'button', { name: 'Kind of' } ) );
}

// The notice also announces its message through a live region, so the text
// shows twice in the document.
function errorNotice() {
	return document.querySelector( '.components-notice__content' );
}

describe( 'KindOfPanel', () => {
	it( 'says clearing the link leaves the trait on documents', () => {
		mockKindOf();
		renderPanel();

		expect(
			screen.getByText(
				/Clearing this later doesn't remove that trait from documents that already have it\./
			)
		).toBeInTheDocument();
	} );

	it( 'lets you pick a trait, leaving this one out', () => {
		const setKindOf = mockKindOf();
		renderPanel();

		expect(
			screen.getByRole( 'button', { name: 'Choose a trait' } )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Pick what this trait is a kind of. Pick, without 7',
			} )
		);

		expect( setKindOf ).toHaveBeenCalledWith( [ 2 ] );
		expect( screen.queryByRole( 'button', { name: 'Clear' } ) ).toBeNull();
	} );

	it( 'shows the collection it is a kind of and clears it', () => {
		const setKindOf = mockKindOf( { collections: [ PEOPLE ] } );
		renderPanel();

		expect(
			screen.getByRole( 'button', { name: 'People' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', {
				name: 'Pick what this trait is a kind of. Pick, without 7,2',
			} )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Clear' } ) );

		expect( setKindOf ).toHaveBeenCalledWith( [] );
	} );

	it( 'names the trait it is a kind of by its singular name', () => {
		mockKindOf( {
			collections: [ { ...PEOPLE, singular_name: 'Person' } ],
			remaining: 12,
			isSaving: true,
		} );
		renderPanel();

		expect(
			screen.getByRole( 'button', { name: 'Person' } )
		).toBeInTheDocument();
		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Adding documents to “People”… 12 left'
		);
	} );

	it( 'shows the icon of the trait it is a kind of', () => {
		mockKindOf( {
			collections: [
				{
					...PEOPLE,
					icon: JSON.stringify( { type: 'emoji', value: '🧑' } ),
				},
			],
		} );
		renderPanel();

		const icon = screen
			.getByRole( 'button', { name: 'People' } )
			.querySelector( '.cortext-document-icon--emoji' );
		expect( icon ).toHaveTextContent( '🧑' );
		// The same size as in the picker, not the button's default.
		expect( icon ).toHaveStyle( { width: '18px' } );
	} );

	it( 'leaves the icon out for a collection you cannot open', () => {
		mockKindOf( { collections: [ { id: 2 } ] } );
		renderPanel();

		expect(
			screen
				.getByRole( 'button', {
					name: "A collection you can't open",
				} )
				.querySelector( '.cortext-document-icon' )
		).toBeNull();
	} );

	it( 'says how many documents are left while it brings them along', () => {
		mockKindOf( {
			collections: [ PEOPLE ],
			remaining: 6400,
			isSaving: true,
		} );
		renderPanel();

		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Adding documents to “People”… 6400 left'
		);
		expect(
			screen.getByRole( 'button', { name: 'People' } )
		).toBeDisabled();
		expect(
			screen.getByRole( 'button', { name: 'Clear' } )
		).toBeDisabled();
	} );

	it( 'offers to try again when documents were left behind', () => {
		const setKindOf = mockKindOf( {
			collections: [ PEOPLE ],
			remaining: 120,
			error: new Error( 'The site is not responding.' ),
		} );
		renderPanel();

		expect( errorNotice() ).toHaveTextContent(
			'The site is not responding.'
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );

		expect( setKindOf ).toHaveBeenCalledWith( [ 2 ] );
	} );

	it( 'shows why a link was refused without offering to repeat it', () => {
		mockKindOf( {
			error: new Error( "A collection can't be a kind of itself." ),
		} );
		renderPanel();

		expect( errorNotice() ).toHaveTextContent(
			"A collection can't be a kind of itself."
		);
		expect(
			screen.queryByRole( 'button', { name: 'Try again' } )
		).toBeNull();
	} );
} );
