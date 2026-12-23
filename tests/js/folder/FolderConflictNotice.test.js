import apiFetch from '@wordpress/api-fetch';
import { fireEvent, render, screen } from '@testing-library/react';

import FolderConflictNotice from '../../../src/folder/FolderConflictNotice';

const mockStore = {
	clearEntityRecordEdits: jest.fn(),
	receiveEntityRecords: jest.fn(),
	saveEditedEntityRecord: jest.fn(),
};
jest.mock( '@wordpress/data', () => ( { useDispatch: () => mockStore } ) );
jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '@wordpress/api-fetch', () => jest.fn() );
// The real Notice pulls in every store; a plain one shows the same text and
// actions.
jest.mock( '@wordpress/components', () => ( {
	Notice: ( { children, actions } ) => (
		<div>
			{ children }
			{ actions.map( ( action ) => (
				<button key={ action.label } onClick={ action.onClick }>
					{ action.label }
				</button>
			) ) }
		</div>
	),
} ) );

describe( 'FolderConflictNotice', () => {
	const keepThisVersion = () => {
		render(
			<FolderConflictNotice
				postId={ 12 }
				record={ {
					cortext_file: { path: 'Work/Plan.md', conflict: true },
				} }
			/>
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Keep this version' } )
		);
	};

	afterEach( () => jest.resetAllMocks() );

	it( 'keeps the edits, and the file, when they can’t be saved', async () => {
		// As core-data does: a failed save only throws when asked to.
		mockStore.saveEditedEntityRecord.mockImplementation(
			async ( kind, name, id, options ) => {
				if ( options?.throwOnError ) {
					throw new Error( 'Unlock this document first.' );
				}
			}
		);

		keepThisVersion();

		expect(
			await screen.findByText( 'Unlock this document first.' )
		).toBeInTheDocument();
		expect( apiFetch ).not.toHaveBeenCalled();
		expect( mockStore.clearEntityRecordEdits ).not.toHaveBeenCalled();
	} );

	it( 'keeps the edits when the file can’t be written', async () => {
		apiFetch.mockRejectedValue( new Error( 'Couldn’t keep it.' ) );

		keepThisVersion();

		expect(
			await screen.findByText( 'Couldn’t keep it.' )
		).toBeInTheDocument();
		expect( mockStore.clearEntityRecordEdits ).not.toHaveBeenCalled();
		expect( mockStore.receiveEntityRecords ).not.toHaveBeenCalled();
	} );

	it( 'offers both versions for a document changed in both places', () => {
		render(
			<FolderConflictNotice
				postId={ 12 }
				record={ {
					cortext_file: { path: 'Work/Plan.md', conflict: true },
				} }
			/>
		);

		expect(
			screen.getByRole( 'button', { name: 'Use the file' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Keep this version' } )
		).toBeInTheDocument();
	} );

	it( 'says why a file with a merge to finish is held', () => {
		render(
			<FolderConflictNotice
				postId={ 12 }
				record={ {
					cortext_file: {
						path: 'Work/Plan.md',
						conflict: true,
						reason: 'git',
					},
				} }
			/>
		);

		expect( screen.getByText( /Git merge to finish/ ) ).toBeInTheDocument();
		expect(
			screen.getByText( /Fix it in Work\/Plan\.md/ )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Use the file' } )
		).not.toBeInTheDocument();
	} );

	it( 'says the file has changes the person cannot make', () => {
		render(
			<FolderConflictNotice
				postId={ 12 }
				record={ {
					cortext_file: {
						path: 'Work/Plan.md',
						conflict: true,
						reason: 'refused',
					},
				} }
			/>
		);

		expect(
			screen.getByText( /changes you’re not allowed to make/ )
		).toBeInTheDocument();
		expect(
			screen.getByText( /safe in Work\/Plan\.md/ )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Keep this version' } )
		).toBeInTheDocument();
	} );
} );
