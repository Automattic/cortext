jest.mock( '../../../../src/hooks/useCollectionFields', () => jest.fn() );
jest.mock( '../../../../src/hooks/useAutosave', () => jest.fn() );
jest.mock( '@wordpress/data', () => ( { useDispatch: jest.fn() } ) );
jest.mock( '@wordpress/editor', () => ( { store: {} } ) );
jest.mock( '@wordpress/core-data', () => ( { useEntityRecord: jest.fn() } ) );
jest.mock( '../../../../src/templates/useTemplateEditing', () => jest.fn() );
jest.mock( '../../../../src/components/TemplateBar', () => () => null );
jest.mock( '../../../../src/components/TemplatePeekActions', () => () => null );

import { PEEK_KINDS } from '../../../../src/components/peek/kinds';
import { PEEK_DETAIL_DATA } from '../../../../src/components/peek/detailData';
import { PEEK_EDITOR_KINDS } from '../../../../src/components/peek/editorKinds';
import { PEEK_RESTORE_KINDS } from '../../../../src/components/peek/restoreKinds';

// A kind lives in four modules, split by bundle. Each must register the same
// post types, or a peek of that kind fails when it opens.
describe( 'peek kind registries', () => {
	const kinds = Object.keys( PEEK_KINDS ).sort();

	it( 'gives every kind its detail data', () => {
		expect( Object.keys( PEEK_DETAIL_DATA ).sort() ).toEqual( kinds );
	} );

	it( 'gives every kind its editor side', () => {
		expect( Object.keys( PEEK_EDITOR_KINDS ).sort() ).toEqual( kinds );
	} );

	it( 'lets every kind find its content from the address', () => {
		expect( Object.keys( PEEK_RESTORE_KINDS ).sort() ).toEqual( kinds );
	} );
} );
