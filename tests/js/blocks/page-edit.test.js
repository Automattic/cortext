import { render, waitFor } from '@testing-library/react';

const mockCreate = jest.fn();
const mockReplaceBlocks = jest.fn();
const mockRemoveBlock = jest.fn();
const mockMarkNotPersistent = jest.fn();
const mockCreateErrorNotice = jest.fn();
const mockNavigate = jest.fn();
const mockRequestForDocument = jest.fn();
const mockEditor = {
	justInserted: true,
	blockExists: true,
	postId: 7,
};

jest.mock( '@wordpress/block-editor', () => ( {
	__esModule: true,
	store: 'core/block-editor',
	useBlockProps: () => ( { className: 'wp-block-cortext-page' } ),
} ) );

jest.mock( '@wordpress/blocks', () => ( {
	createBlock: ( name, attributes ) => ( { name, attributes } ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Spinner: () => null,
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: ( store ) =>
		store === 'core/notices'
			? { createErrorNotice: mockCreateErrorNotice }
			: {
					removeBlock: mockRemoveBlock,
					replaceBlocks: mockReplaceBlocks,
					__unstableMarkNextChangeAsNotPersistent:
						mockMarkNotPersistent,
			  },
	useRegistry: () => ( {
		select: ( store ) =>
			store === 'core/editor'
				? { getCurrentPostId: () => mockEditor.postId }
				: {
						wasBlockJustInserted: () => mockEditor.justInserted,
						getBlock: () =>
							mockEditor.blockExists
								? { name: 'cortext/page' }
								: null,
				  },
	} ),
} ) );

jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '../../../src/documents/actions', () => ( {
	useCreateDocument: () => mockCreate,
} ) );

jest.mock( '../../../src/documents/uri', () => ( {
	documentUri: ( record ) => `untitled-${ record.id }`,
} ) );

jest.mock( '../../../src/components/mention/options', () => ( {
	getMentionHtml: ( { id, url } ) =>
		`<a class="cortext-mention" data-crtxt-mention="${ id }" href="${ url }">(untitled)</a> `,
} ) );

jest.mock( '../../../src/components/SurfaceFocusContext', () => ( {
	useSurfaceFocusIntent: () => ( {
		requestForDocument: mockRequestForDocument,
	} ),
} ) );

import PageEdit from '../../../src/blocks/page/edit';

beforeEach( () => {
	jest.clearAllMocks();
	Object.assign( mockEditor, {
		justInserted: true,
		blockExists: true,
		postId: 7,
	} );
} );

describe( 'PageEdit', () => {
	it( 'creates a child page, links to it, and opens it', async () => {
		mockCreate.mockResolvedValue( { id: 42, link: '/?p=42', parent: 7 } );

		const { rerender } = render( <PageEdit clientId="block-1" /> );
		rerender( <PageEdit clientId="block-1" /> );

		await waitFor( () => expect( mockNavigate ).toHaveBeenCalled() );

		expect( mockCreate ).toHaveBeenCalledTimes( 1 );
		expect( mockCreate ).toHaveBeenCalledWith( { parent: 7 } );
		expect( mockReplaceBlocks ).toHaveBeenCalledWith( 'block-1', {
			name: 'core/paragraph',
			attributes: {
				content:
					'<a class="cortext-mention" data-crtxt-mention="42" href="/?p=42">(untitled)</a> ',
			},
		} );
		expect( mockRequestForDocument ).toHaveBeenCalledWith( 42 );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'untitled-42' },
		} );
		expect( mockRemoveBlock ).not.toHaveBeenCalled();
	} );

	it( 'removes a block from saved content or undo without creating a page', () => {
		mockEditor.justInserted = false;

		render( <PageEdit clientId="block-1" /> );

		// Out of undo history, so Undo can carry on past it.
		expect( mockMarkNotPersistent ).toHaveBeenCalledTimes( 1 );
		expect( mockRemoveBlock ).toHaveBeenCalledWith( 'block-1', false );
		expect( mockCreate ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'deleted the block', { blockExists: false } ],
		[ 'opened another document', { postId: 8 } ],
	] )(
		'stays put when someone %s while the page was made',
		async ( _label, change ) => {
			let resolveCreate;
			mockCreate.mockReturnValue(
				new Promise( ( resolve ) => {
					resolveCreate = resolve;
				} )
			);

			render( <PageEdit clientId="block-1" /> );
			Object.assign( mockEditor, change );
			resolveCreate( { id: 42, link: '/?p=42', parent: 7 } );
			await Promise.resolve();
			await Promise.resolve();

			expect( mockReplaceBlocks ).not.toHaveBeenCalled();
			expect( mockNavigate ).not.toHaveBeenCalled();
			expect( mockRequestForDocument ).not.toHaveBeenCalled();
		}
	);

	it( 'gives back the empty line and says so when the page cannot be created', async () => {
		mockCreate.mockRejectedValue( new Error( 'Nope' ) );

		render( <PageEdit clientId="block-1" /> );

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't create the page.",
				{ type: 'snackbar' }
			)
		);
		expect( mockReplaceBlocks ).toHaveBeenCalledWith( 'block-1', {
			name: 'core/paragraph',
			attributes: undefined,
		} );
		expect( mockRemoveBlock ).not.toHaveBeenCalled();
		expect( mockNavigate ).not.toHaveBeenCalled();
	} );
} );
