import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockCreate = jest.fn();
let mockOwner = null;

// The block reads the document it sits in from the editor store.
jest.mock( '@wordpress/data', () => {
	const actual = jest.requireActual( '@wordpress/data' );
	return new Proxy( actual, {
		get: ( target, key ) =>
			key === 'useSelect'
				? ( mapSelect ) =>
						mapSelect( () => ( {
							getCurrentPost: () => mockOwner,
						} ) )
				: target[ key ],
	} );
} );

jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: 'core/editor',
} ) );

jest.mock( '../../../src/components/CollectionDataViews', () => () => null );

jest.mock( '@wordpress/block-editor', () => ( {
	...jest.requireActual( '@wordpress/block-editor' ),
	useBlockProps: ( props ) => props,
	InspectorControls: () => null,
} ) );

jest.mock( '../../../src/documents', () => ( {
	useCreateCollectionDocument: () => mockCreate,
} ) );

jest.mock( '../../../src/components/CanvasOwnerInspector', () => ( {
	__esModule: true,
	default: () => null,
	useIsCanvasOwnerBlock: () => false,
} ) );

jest.mock( '../../../src/components/CanvasReadyContext', () => ( {
	useCanvasReadySignals: () => ( {} ),
} ) );

jest.mock( '../../../src/documents/readOnlyStore', () => ( {
	useIsDocumentFrozen: () => false,
} ) );

jest.mock( '../../../src/hooks/useToolbarOutsideContent', () => ( {
	__esModule: true,
	default: () => null,
} ) );

import Edit from '../../../src/blocks/data-view/edit';

async function createFrom( owner ) {
	mockOwner = owner;
	mockCreate.mockResolvedValue( { id: 99 } );
	render(
		<Edit
			attributes={ {} }
			clientId="block-1"
			context={ {} }
			setAttributes={ jest.fn() }
		/>
	);
	fireEvent.change( screen.getByLabelText( 'Name' ), {
		target: { value: 'Books' },
	} );
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Create collection' } )
	);
	await waitFor( () => expect( mockCreate ).toHaveBeenCalled() );
	return mockCreate.mock.calls[ 0 ][ 0 ];
}

beforeEach( () => {
	mockCreate.mockReset();
	// Placeholder measures itself.
	global.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
} );

describe( 'Collection view block, new collection', () => {
	it( 'nests the collection under the page it is created on', async () => {
		await expect(
			createFrom( { id: 5, type: 'crtxt_document' } )
		).resolves.toEqual( { title: 'Books', parent: 5 } );
	} );

	it( 'creates it at the top level from a collection', async () => {
		await expect(
			createFrom( {
				id: 5,
				type: 'crtxt_document',
				cortext_defines_trait: true,
			} )
		).resolves.toEqual( { title: 'Books' } );
	} );

	it( 'creates it under a document in a collection', async () => {
		await expect(
			createFrom( {
				id: 5,
				type: 'crtxt_document',
				cortext_in_tree: false,
			} )
		).resolves.toEqual( { title: 'Books', parent: 5 } );
	} );
} );
