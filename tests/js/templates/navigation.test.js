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

import { useOpenTemplate } from '../../../src/templates/navigation';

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
