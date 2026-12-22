import { act, render } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { register, select } from '@wordpress/data';
import { RichTextData } from '@wordpress/rich-text';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { store as coreStore } from '@wordpress/core-data';
import { store as editorStore } from '@wordpress/editor';

import MissingDocuments from '../../../src/folder/MissingDocuments';
import missingDocumentsStore from '../../../src/folder/missingDocumentsStore';

const mockState = {};

function mockStore( name, selectors ) {
	const { createReduxStore } = jest.requireActual( '@wordpress/data' );
	return createReduxStore( name, {
		reducer: ( state = 0 ) => state,
		selectors: Object.fromEntries(
			Object.entries( selectors ).map( ( [ key, get ] ) => [
				key,
				( _, ...args ) => get( ...args ),
			] )
		),
	} );
}

jest.mock( '@wordpress/api-fetch', () => jest.fn() );
jest.mock( '@wordpress/block-editor', () => ( {
	store: mockStore( 'core/block-editor', {
		getBlocks: () => mockState.blocks,
	} ),
} ) );
jest.mock( '@wordpress/core-data', () => ( {
	store: mockStore( 'core', { canUser: () => mockState.canCreate } ),
} ) );
jest.mock( '@wordpress/editor', () => ( {
	store: mockStore( 'core/editor', {
		getCurrentPostId: () => 7,
		getCurrentPost: () => mockState.post,
		getCurrentPostAttribute: ( name ) => mockState.post[ name ],
	} ),
} ) );
jest.mock( '../../../src/folder/missingDocumentFormat', () => ( {} ) );

async function missingFor( { canCreate = true, ...post } ) {
	Object.assign( mockState, {
		canCreate,
		post: { cortext_file: { path: 'Plan.md' }, status: 'private', ...post },
		blocks: [
			{
				attributes: {
					content: RichTextData.fromHTMLString( 'See [[Nowhere]].' ),
				},
			},
		],
	} );
	apiFetch.mockResolvedValue( { missing: [ 'Nowhere' ] } );
	render( <MissingDocuments /> );
	await act( () => jest.advanceTimersByTimeAsync( 400 ) );
	return select( missingDocumentsStore ).getMissing( 7 );
}

describe( 'MissingDocuments', () => {
	beforeAll( () =>
		[ blockEditorStore, coreStore, editorStore ].forEach( register )
	);
	beforeEach( () => {
		jest.useFakeTimers();
		jest.clearAllMocks();
	} );
	afterEach( () => jest.useRealTimers() );

	it( 'marks the links that find no document', async () => {
		expect( await missingFor( {} ) ).toEqual( [ 'nowhere' ] );
	} );

	it.each( [
		[ 'the person can’t create documents', { canCreate: false } ],
		[ 'documents aren’t kept in a folder', { cortext_file: null } ],
		[ 'the document is locked', { cortext_frozen: { frozen_by: 1 } } ],
	] )( 'leaves links as plain text when %s', async ( _, state ) => {
		expect( await missingFor( state ) ).toEqual( [] );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );
} );
