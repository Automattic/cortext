/**
 * Tests for `src/components/sidebar/MoveDocumentModal.js`: the places a
 * document can move to, found by name and picked with the keyboard.
 */
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock( '../../../../src/documents', () => {
	const ReactLib = require( 'react' );
	return {
		__esModule: true,
		documentTitle: ( record ) => record?.title?.raw ?? '(untitled)',
		useDocumentRecord: () => ( {
			listIcon: () => ReactLib.createElement( 'span' ),
		} ),
	};
} );

import MoveDocumentModal from '../../../../src/components/sidebar/MoveDocumentModal';

function makeRecord( id, parent, title ) {
	return {
		id,
		parent,
		menu_order: id,
		type: 'crtxt_document',
		title: { raw: title },
	};
}

// Projects
//   Garden
//     Notes
// Recipes
const records = [
	makeRecord( 1, 0, 'Projects' ),
	makeRecord( 2, 1, 'Garden' ),
	makeRecord( 3, 2, 'Notes' ),
	makeRecord( 4, 0, 'Recipes' ),
];

function renderModal( record = records[ 2 ] ) {
	const onMove = jest.fn();
	const onClose = jest.fn();
	render(
		<MoveDocumentModal
			record={ record }
			records={ records }
			onMove={ onMove }
			onClose={ onClose }
		/>
	);
	return { onMove, onClose };
}

const optionNames = () =>
	screen
		.getAllByRole( 'option' )
		.map(
			( option ) =>
				option.querySelector( '.cortext-move-document__title' )
					.textContent
		);

describe( 'MoveDocumentModal', () => {
	it( 'lists the places the document can go', () => {
		renderModal();

		expect(
			screen.getByRole( 'dialog', { name: 'Move “Notes” to…' } )
		).toBeInTheDocument();
		expect( optionNames() ).toEqual( [
			'Top level',
			'Projects',
			'Recipes',
		] );
	} );

	it( 'finds places by name', () => {
		renderModal( records[ 3 ] );

		expect( optionNames() ).toEqual( [ 'Projects', 'Garden', 'Notes' ] );
		fireEvent.change( screen.getByRole( 'combobox' ), {
			target: { value: 'gar' },
		} );

		expect( optionNames() ).toEqual( [ 'Garden' ] );
		expect(
			screen.getByRole( 'option', { name: /Garden/ } )
		).toHaveTextContent( 'Projects' );
	} );

	it( 'moves it to the place picked with the arrow keys and Enter', () => {
		const { onMove, onClose } = renderModal();
		const search = screen.getByRole( 'combobox' );

		expect( search ).toHaveFocus();
		expect( screen.getAllByRole( 'option' )[ 0 ] ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		fireEvent.keyDown( search, { key: 'ArrowDown' } );
		fireEvent.keyDown( search, { key: 'ArrowDown' } );
		expect( search ).toHaveAttribute(
			'aria-activedescendant',
			'cortext-move-document-place-4'
		);
		fireEvent.keyDown( search, { key: 'Enter' } );

		expect( onClose ).toHaveBeenCalled();
		expect( onMove ).toHaveBeenCalledWith( 4 );
	} );

	it( 'moves it to the top level when that place is clicked', () => {
		const { onMove } = renderModal();

		fireEvent.click( screen.getByRole( 'option', { name: /Top level/ } ) );

		expect( onMove ).toHaveBeenCalledWith( 0 );
	} );

	it( 'says so when nothing matches', () => {
		renderModal();

		fireEvent.change( screen.getByRole( 'combobox' ), {
			target: { value: 'zzz' },
		} );

		expect( screen.getByText( 'No documents match.' ) ).toBeInTheDocument();
		fireEvent.keyDown( screen.getByRole( 'combobox' ), { key: 'Enter' } );
	} );
} );
