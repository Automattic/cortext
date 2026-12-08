/**
 * Tests for `src/components/MoveToModal.js`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( {
	useEntityRecords: jest.fn(),
} ) );

import { useEntityRecords } from '@wordpress/core-data';
import MoveToModal from '../../../src/components/MoveToModal';
import { OUTSIDE_TREE } from '../../../src/documents/actions';

const PROJECTS = { id: 4, title: { raw: 'Projects' }, cortext_in_tree: true };
const NOTES = { id: 5, title: { raw: 'Notes' }, cortext_in_tree: true };

function renderModal(
	records,
	onMove = jest.fn().mockResolvedValue(),
	props = {}
) {
	const onClose = jest.fn();
	render(
		<MoveToModal
			records={ records }
			onMove={ onMove }
			onClose={ onClose }
			{ ...props }
		/>
	);
	return { onMove, onClose };
}

beforeEach( () => {
	useEntityRecords.mockReturnValue( { records: [ PROJECTS, NOTES ] } );
} );

describe( 'MoveToModal', () => {
	it( 'offers the top level to a row', () => {
		renderModal( [ { id: 9, parent: 0, cortext_in_tree: false } ] );

		expect(
			screen.getByRole( 'menuitem', { name: 'Top level' } )
		).toBeInTheDocument();
	} );

	it( 'leaves out the page a document is already in', () => {
		renderModal( [ { id: 8, parent: 4, cortext_in_tree: true } ] );

		expect(
			screen.queryByRole( 'menuitem', { name: 'Projects' } )
		).toBeNull();
		expect(
			screen.getByRole( 'menuitem', { name: 'Notes' } )
		).toBeInTheDocument();
	} );

	it( 'hides the top level for a page already there', () => {
		renderModal( [ { id: 8, parent: 0, cortext_in_tree: true } ] );

		expect(
			screen.queryByRole( 'menuitem', { name: 'Top level' } )
		).toBeNull();
	} );

	it( 'keeps a page some of the selection is not in yet', () => {
		renderModal( [
			{ id: 8, parent: 4, cortext_in_tree: true },
			{ id: 9, parent: 0, cortext_in_tree: false },
		] );

		expect(
			screen.getByRole( 'menuitem', { name: 'Projects' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'menuitem', { name: 'Top level' } )
		).toBeInTheDocument();
		expect( useEntityRecords ).toHaveBeenLastCalledWith(
			'postType',
			'crtxt_document',
			expect.objectContaining( { exclude: [ 8, 9 ] } )
		);
	} );

	it( 'says when there is nowhere to move', () => {
		useEntityRecords.mockReturnValue( { records: [] } );
		renderModal( [ { id: 8, parent: 0, cortext_in_tree: true } ] );

		expect(
			screen.getByText( 'There are no other pages to move it into.' )
		).toBeInTheDocument();
	} );

	it( 'offers to take a page with traits out of the tree', async () => {
		const { onMove } = renderModal( [
			{ id: 8, parent: 4, cortext_in_tree: true, crtxt_trait: [ 2 ] },
		] );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'menuitem', {
					name: 'Only in its collections',
				} )
			);
		} );

		expect( onMove ).toHaveBeenCalledWith( OUTSIDE_TREE );
	} );

	it( 'keeps a page without traits in the tree, unless it comes from a table', () => {
		renderModal( [ { id: 8, parent: 4, cortext_in_tree: true } ] );
		expect(
			screen.queryByRole( 'menuitem', { name: /^Only in/ } )
		).toBeNull();
	} );

	it( 'offers rows of a table that are in the tree to leave it', () => {
		renderModal(
			[
				{ id: 8, parent: 4, cortext_in_tree: true },
				{ id: 9, parent: 0, cortext_in_tree: false },
			],
			undefined,
			{ inCollection: true }
		);
		expect(
			screen.getByRole( 'menuitem', {
				name: 'Only in their collections',
			} )
		).toBeInTheDocument();
	} );

	it( 'moves into the picked page and closes', async () => {
		const { onMove, onClose } = renderModal( [
			{ id: 9, parent: 0, cortext_in_tree: false },
		] );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Projects' } )
			);
		} );

		expect( onMove ).toHaveBeenCalledWith( 4 );
		expect( onClose ).toHaveBeenCalled();
	} );

	it( 'stays open with the error when the move fails', async () => {
		const { onClose } = renderModal(
			[ { id: 9, parent: 0, cortext_in_tree: false } ],
			jest.fn().mockRejectedValue( new Error( 'Nope.' ) )
		);

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Projects' } )
			);
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope.' );
		expect( onClose ).not.toHaveBeenCalled();
	} );
} );
