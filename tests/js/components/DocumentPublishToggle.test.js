import { fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( value ) => value,
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	__experimentalConfirmDialog: ( { children, onConfirm } ) => (
		<div role="dialog">
			{ children }
			<button type="button" onClick={ onConfirm }>
				Confirm
			</button>
		</div>
	),
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: jest.fn(),
	useSelect: jest.fn(),
} ) );

jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: { name: 'core/editor' },
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: { name: 'core' },
} ) );

jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: { name: 'core/notices' },
} ) );

jest.mock( '../../../src/settings', () => ( {
	__esModule: true,
	isPublicWebAffordancesEnabled: () => true,
} ) );

const mockActions = {
	publish: jest.fn(),
	unpublish: jest.fn(),
};

jest.mock( '../../../src/documents', () => ( {
	__esModule: true,
	DocumentsProvider: ( { children } ) => children,
	useDocumentActions: () => mockActions,
} ) );

jest.mock( '../../../src/hooks/useCollectionDependentPages', () => ( {
	__esModule: true,
	default: () => ( {
		isLoading: false,
		dependentPages: [],
		error: null,
	} ),
} ) );

jest.mock( '../../../src/components/PublishToggle', () => ( {
	__esModule: true,
	default: ( { disabled, isPublic, onToggle, onRequestUnpublish } ) => (
		<button
			type="button"
			disabled={ disabled }
			onClick={
				isPublic && onRequestUnpublish ? onRequestUnpublish : onToggle
			}
		>
			{ isPublic ? 'Unpublish' : 'Publish' }
		</button>
	),
} ) );

import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { store as coreStore } from '@wordpress/core-data';
import { store as noticesStore } from '@wordpress/notices';

import DocumentPublishToggle from '../../../src/components/DocumentPublishToggle';

const noticesDispatch = {
	createErrorNotice: jest.fn(),
};

let editorState;
let record;

beforeEach( () => {
	jest.clearAllMocks();

	editorState = {
		status: 'private',
		link: 'https://example.test/doc/',
		title: 'Published page',
		isSaving: false,
	};
	record = { id: 7, cortext_defines_trait: false };
	mockActions.publish.mockResolvedValue( {} );
	mockActions.unpublish.mockResolvedValue( {} );

	useDispatch.mockImplementation( ( store ) =>
		store === noticesStore ? noticesDispatch : {}
	);

	useSelect.mockImplementation( ( mapSelect ) =>
		mapSelect( ( store ) => {
			if ( store === editorStore ) {
				return {
					getEditedPostAttribute: ( key ) => editorState[ key ],
					isSavingPost: () => editorState.isSaving,
				};
			}
			if ( store === coreStore ) {
				return {
					getEntityRecord: () => record,
				};
			}
			return {};
		} )
	);
} );

describe( 'DocumentPublishToggle', () => {
	it( 'publishes through the same action as the command palette', async () => {
		render( <DocumentPublishToggle postId={ 7 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Publish' } ) );

		await waitFor( () =>
			expect( mockActions.publish ).toHaveBeenCalledWith( { id: 7 } )
		);
		expect( mockActions.unpublish ).not.toHaveBeenCalled();
	} );

	it( 'unpublishes a public page', async () => {
		editorState.status = 'publish';

		render( <DocumentPublishToggle postId={ 7 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Unpublish' } ) );

		await waitFor( () =>
			expect( mockActions.unpublish ).toHaveBeenCalledWith( { id: 7 } )
		);
	} );

	it( 'asks before unpublishing a collection', async () => {
		record = { id: 7, cortext_defines_trait: true };
		editorState.status = 'publish';

		render( <DocumentPublishToggle postId={ 7 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Unpublish' } ) );
		expect( mockActions.unpublish ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Confirm' } ) );

		await waitFor( () =>
			expect( mockActions.unpublish ).toHaveBeenCalledWith( { id: 7 } )
		);
	} );

	it( 'reports why publishing was refused', async () => {
		mockActions.publish.mockRejectedValue(
			new Error(
				"Couldn't publish this document because it references an archived collection. Unarchive the collection first."
			)
		);

		render( <DocumentPublishToggle postId={ 7 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Publish' } ) );

		await waitFor( () =>
			expect( noticesDispatch.createErrorNotice ).toHaveBeenCalledWith(
				"Couldn't publish this document because it references an archived collection. Unarchive the collection first.",
				{
					id: 'cortext-document-publish',
					type: 'snackbar',
				}
			)
		);
	} );

	it( 'hides publishing for an unpublished row (lives only in its collections)', () => {
		record = {
			id: 7,
			cortext_defines_trait: false,
			cortext_in_tree: false,
			crtxt_trait: [ 12 ],
		};
		editorState.status = 'private';

		const { container } = render( <DocumentPublishToggle postId={ 7 } /> );

		expect( screen.queryByRole( 'button' ) ).toBeNull();
		expect( container.firstChild ).toBeNull();
	} );

	it( 'keeps publishing for a page in the tree that carries a trait', () => {
		record = {
			id: 7,
			cortext_defines_trait: false,
			cortext_in_tree: true,
			crtxt_trait: [ 12 ],
		};
		editorState.status = 'private';

		render( <DocumentPublishToggle postId={ 7 } /> );

		expect( screen.getByRole( 'button' ) ).toBeTruthy();
	} );

	it( 'keeps the unpublish control for an already-public row', () => {
		record = {
			id: 7,
			cortext_defines_trait: false,
			cortext_in_tree: false,
			crtxt_trait: [ 12 ],
		};
		editorState.status = 'publish';

		render( <DocumentPublishToggle postId={ 7 } /> );

		expect(
			screen.getByRole( 'button', { name: 'Unpublish' } )
		).toBeTruthy();
	} );

	it( 'keeps publishing for a collection (defines its own trait)', () => {
		record = {
			id: 7,
			cortext_defines_trait: true,
			crtxt_trait: [ 7 ],
		};

		render( <DocumentPublishToggle postId={ 7 } /> );

		expect(
			screen.getByRole( 'button', { name: 'Publish' } )
		).toBeTruthy();
	} );

	it( 'disables publishing while a document is archived', () => {
		editorState.status = 'crtxt_archived';

		render( <DocumentPublishToggle postId={ 7 } /> );

		const publish = screen.getByRole( 'button', { name: 'Publish' } );
		expect( publish ).toBeDisabled();
		fireEvent.click( publish );
		expect( mockActions.publish ).not.toHaveBeenCalled();
	} );
} );
