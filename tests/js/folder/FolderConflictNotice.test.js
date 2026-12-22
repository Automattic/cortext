import { render, screen } from '@testing-library/react';

import FolderConflictNotice from '../../../src/folder/FolderConflictNotice';

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( {
		clearEntityRecordEdits: jest.fn(),
		receiveEntityRecords: jest.fn(),
		saveEditedEntityRecord: jest.fn(),
	} ),
} ) );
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
	it( 'offers both versions for a document changed in both places', () => {
		render(
			<FolderConflictNotice
				postId={ 12 }
				record={ {
					cortext_file: { path: 'Notes/Plan.md', conflict: true },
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
						path: 'Notes/Plan.md',
						conflict: true,
						reason: 'git',
					},
				} }
			/>
		);

		expect( screen.getByText( /Git merge to finish/ ) ).toBeInTheDocument();
		expect(
			screen.getByText( /Fix it in Notes\/Plan\.md/ )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Use the file' } )
		).not.toBeInTheDocument();
	} );
} );
