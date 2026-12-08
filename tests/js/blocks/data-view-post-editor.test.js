import { act, fireEvent, render, screen } from '@testing-library/react';
import {
	getBlockType,
	registerBlockType,
	unregisterBlockType,
} from '@wordpress/blocks';

jest.mock( '@wordpress/core-data', () => ( {
	...jest.requireActual( '@wordpress/core-data' ),
	useEntityRecords: jest.fn(),
} ) );

jest.mock( '@wordpress/block-editor', () => ( {
	InspectorControls: () => null,
	useBlockProps: () => ( {} ),
} ) );

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

jest.mock( '../../../src/components/PublicDataView', () => ( {
	__esModule: true,
	PublicDataViews: ( { init } ) => (
		<div data-testid="public-data-views">
			{ init.views.map( ( entry ) => entry.view.type ).join( ',' ) }
		</div>
	),
	PublicDataViewErrorBoundary: ( { children } ) => children,
} ) );

import apiFetch from '@wordpress/api-fetch';
import { useEntityRecords } from '@wordpress/core-data';
import {
	RegistryProvider,
	createRegistry,
	createReduxStore,
} from '@wordpress/data';
import '../../../src/components/collectionsBlockCategory';
import metadata from '../../../src/blocks/data-view/block.json';
import PostEditorEdit from '../../../src/blocks/data-view/post-editor/edit';
import { initFromRender } from '../../../src/blocks/data-view/post-editor/Preview';

const getEntityRecord = jest.fn();

// Stands in for core-data's `core` store so the edit's selects resolve to
// whatever `getEntityRecord` returns.
function renderEdit( props ) {
	const registry = createRegistry();
	registry.register(
		createReduxStore( 'core', {
			reducer: ( state = {} ) => state,
			selectors: {
				getEntityRecord: ( state, ...args ) =>
					getEntityRecord( ...args ),
			},
		} )
	);
	return render(
		<RegistryProvider value={ registry }>
			<PostEditorEdit setAttributes={ jest.fn() } { ...props } />
		</RegistryProvider>
	);
}

function rendered( views ) {
	return `<div data-cortext-data-view=""><script type="application/json" class="cortext-dv-init">${ JSON.stringify(
		{ views }
	) }</script></div>`;
}

beforeAll( () => {
	// The placeholder measures itself.
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	if ( ! getBlockType( metadata.name ) ) {
		registerBlockType( metadata.name, {
			...metadata,
			edit: () => null,
			save: () => null,
		} );
	}
} );

afterAll( () => {
	unregisterBlockType( metadata.name );
} );

beforeEach( () => {
	jest.clearAllMocks();
	useEntityRecords.mockReturnValue( {
		records: [ { id: 7, title: { rendered: 'Books' } } ],
		isResolving: false,
		hasResolved: true,
	} );
} );

describe( 'initFromRender', () => {
	it( 'reads the init data the server render embeds', () => {
		const views = [ { slug: 'default', view: { type: 'list' } } ];

		expect( initFromRender( rendered( views ) ) ).toEqual( { views } );
	} );

	it( 'returns null when the render is empty', () => {
		expect( initFromRender( '' ) ).toBeNull();
	} );
} );

describe( 'PostEditorEdit', () => {
	it( 'offers only published collections', () => {
		renderEdit( { attributes: {} } );

		expect( useEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			expect.objectContaining( { status: 'publish' } )
		);
	} );

	it( 'saves only the chosen collection', async () => {
		const setAttributes = jest.fn();
		renderEdit( { attributes: {}, setAttributes } );

		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Books' } ) );
		} );

		expect( setAttributes ).toHaveBeenCalledWith( { collectionId: 7 } );
	} );

	it( 'previews what the server renders', async () => {
		apiFetch.mockResolvedValue( {
			rendered: rendered( [
				{ slug: 'default', view: { type: 'list' } },
				{ slug: 'covers', view: { type: 'grid' } },
			] ),
		} );

		renderEdit( { attributes: { collectionId: 7 } } );

		expect(
			await screen.findByTestId( 'public-data-views' )
		).toHaveTextContent( 'list,grid' );
		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/wp/v2/block-renderer/cortext/data-view',
				method: 'POST',
				data: {
					context: 'edit',
					attributes: { collectionId: 7 },
				},
			} )
		);
	} );

	it( 'says so when the preview cannot load', async () => {
		apiFetch.mockRejectedValue( new Error( 'offline' ) );

		renderEdit( { attributes: { collectionId: 7 } } );

		expect(
			await screen.findByText( 'The preview could not be loaded.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );
} );
