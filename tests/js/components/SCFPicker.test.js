/**
 * The Secure Custom Fields picker: post types with their post counts, and
 * an import of the ones picked together.
 */

import { fireEvent, render, screen } from '@testing-library/react';

import SCFPicker from '../../../src/components/SCFPicker';

const postTypes = [
	{ post_type: 'book', label: 'Books', count: 2, document_id: 0 },
	{ post_type: 'author', label: 'Authors', count: 1, document_id: 0 },
];

describe( 'SCFPicker', () => {
	it( 'lists each post type with how many posts it brings', () => {
		render( <SCFPicker postTypes={ postTypes } onImport={ jest.fn() } /> );

		expect( screen.getByLabelText( 'Books' ) ).toBeInTheDocument();
		expect( screen.getByText( '2 posts' ) ).toBeInTheDocument();
		expect( screen.getByText( '1 post' ) ).toBeInTheDocument();
	} );

	it( 'imports the picked post types together, then clears the picks', () => {
		const onImport = jest.fn();
		render( <SCFPicker postTypes={ postTypes } onImport={ onImport } /> );
		const button = screen.getByRole( 'button', { name: 'Import' } );
		expect( button ).toBeDisabled();

		fireEvent.click( screen.getByLabelText( 'Authors' ) );
		fireEvent.click( screen.getByLabelText( 'Books' ) );
		fireEvent.click( button );

		expect( onImport ).toHaveBeenCalledWith(
			[ 'author', 'book' ],
			'Books, Authors'
		);
		expect( screen.getByLabelText( 'Books' ) ).not.toBeChecked();
		expect( button ).toBeDisabled();
	} );

	it( 'says so when no post type has fields', () => {
		render( <SCFPicker postTypes={ [] } onImport={ jest.fn() } /> );

		expect(
			screen.getByText( 'No post type has fields to import.' )
		).toBeInTheDocument();
	} );
} );
