import { renderHook } from '@testing-library/react';

const mockNavigate = jest.fn();
jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );
const mockOpenDocument = jest.fn();
jest.mock( '../../../src/components/DocumentPeekProvider', () => ( {
	useDocumentPeekActions: () => ( { openDocument: mockOpenDocument } ),
} ) );
jest.mock( '../../../src/templates/actions', () => ( {
	createTemplate: jest.fn(),
} ) );
const mockInstantiateTemplate = jest.fn();
jest.mock( '../../../src/templates/hooks', () => ( {
	useInstantiateTemplate: () => mockInstantiateTemplate,
} ) );
const mockCreateRowDocument = jest.fn();
jest.mock( '../../../src/components/rowDocumentCreation', () => ( {
	useCreateRowDocument: () => mockCreateRowDocument,
} ) );
const mockCreateDocument = jest.fn();
jest.mock( '../../../src/documents/actions', () => ( {
	useCreateDocument: () => mockCreateDocument,
} ) );
jest.mock( '../../../src/hooks/sidebarTreeInvalidation', () => ( {
	notifySidebarTreeChanged: jest.fn(),
} ) );

import { notifySidebarTreeChanged } from '../../../src/hooks/sidebarTreeInvalidation';
import {
	useCreateFromTemplateAndOpen,
	useOpenTemplate,
} from '../../../src/templates/navigation';

beforeEach( () => {
	jest.clearAllMocks();
} );

describe( 'useOpenTemplate', () => {
	it( "opens a collection's template in the peek", () => {
		const { result } = renderHook( () => useOpenTemplate() );

		result.current( 318, { collectionId: 7 } );

		expect( mockOpenDocument ).toHaveBeenCalledWith( {
			id: 318,
			postType: 'crtxt_template',
			collectionId: 7,
			preferredMode: 'modal',
			over: true,
			back: null,
		} );
		expect( mockNavigate ).not.toHaveBeenCalled();
	} );

	it( 'opens any other template full screen', () => {
		const { result } = renderHook( () => useOpenTemplate() );

		result.current( 322 );

		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'templates/322' },
		} );
		expect( mockOpenDocument ).not.toHaveBeenCalled();
	} );
} );

describe( 'useCreateFromTemplateAndOpen', () => {
	it( "creates a collection's document from a template and opens it full page", async () => {
		mockInstantiateTemplate.mockResolvedValue( {
			id: 840,
			slug: 'bug-report',
		} );
		const { result } = renderHook( () => useCreateFromTemplateAndOpen() );

		await result.current( { id: 318 }, { collectionId: 7 } );

		expect( mockInstantiateTemplate ).toHaveBeenCalledWith( 318 );
		const [ [ location ] ] = mockNavigate.mock.calls;
		expect( location ).toMatchObject( {
			to: '/$',
			params: { _splat: 'bug-report-840' },
		} );
		// The page knows which collection the document came from.
		expect( location.search( {} ) ).toMatchObject( {
			collection: 7,
		} );
		expect( notifySidebarTreeChanged ).not.toHaveBeenCalled();
	} );

	it( 'creates a blank document in the collection', async () => {
		mockCreateRowDocument.mockResolvedValue( { id: 841, slug: '' } );
		const { result } = renderHook( () => useCreateFromTemplateAndOpen() );

		await result.current( null, { collectionId: 7 } );

		expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
			collectionId: 7,
		} );
		expect( mockNavigate ).toHaveBeenCalledWith(
			expect.objectContaining( {
				to: '/$',
				params: { _splat: '841' },
			} )
		);
	} );

	it( 'creates a page and shows it in the sidebar', async () => {
		mockCreateDocument.mockResolvedValue( { id: 842, slug: 'notes' } );
		const { result } = renderHook( () => useCreateFromTemplateAndOpen() );

		await result.current( null );

		expect( notifySidebarTreeChanged ).toHaveBeenCalledWith( {
			revealId: 842,
		} );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'notes-842' },
		} );
	} );
} );
