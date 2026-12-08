jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
// The real package pulls in an ES module Jest can't load.
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import BlockCommentButton from '../../../src/components/comments/BlockCommentButton';
import { keepCommentOnTransform } from '../../../src/components/comments/blockComments';
import {
	getEntry,
	loadComments,
	resetCommentsStore,
	send,
	setEditorActions,
} from '../../../src/components/comments/commentsStore';

const ROSA = { id: 2, name: 'Rosa Ortega', avatar: '' };

function blockThread( id ) {
	return {
		id,
		author: ROSA,
		content: 'Too long',
		date: '2026-12-01T10:00:00Z',
		can_edit: true,
		anchor: 'block',
		resolved: null,
		replies: [],
	};
}

describe( 'BlockCommentButton', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		resetCommentsStore();
	} );

	it( 'starts a thread on the block and anchors it there', async () => {
		const anchor = jest.fn();
		setEditorActions( 9, { anchor, clearAnchor: jest.fn() } );
		apiFetch.mockResolvedValue( {
			threads: [],
			open: 0,
			can_comment: true,
		} );

		render( <BlockCommentButton clientId="abc" documentId={ 9 } /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Comment' } )
		);

		apiFetch.mockResolvedValueOnce( {
			threads: [ blockThread( 21 ) ],
			open: 1,
			can_comment: true,
			created: 21,
		} );
		fireEvent.change(
			screen.getByRole( 'textbox', { name: 'Comment on this block' } ),
			{ target: { value: 'Too long' } }
		);
		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Comment' } ).at( -1 )
		);

		await waitFor( () =>
			expect( anchor ).toHaveBeenCalledWith( 'abc', 21 )
		);
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/9/comments',
			method: 'POST',
			data: { content: 'Too long', parent: 0, anchor: 'block' },
		} );
	} );

	it( 'opens the thread a block already has', async () => {
		apiFetch.mockResolvedValue( {
			threads: [ blockThread( 21 ) ],
			open: 1,
			can_comment: true,
		} );

		render(
			<BlockCommentButton
				clientId="abc"
				documentId={ 9 }
				threadId={ 21 }
			/>
		);
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: '1 comment on this block',
			} )
		);

		expect( await screen.findByText( 'Too long' ) ).toBeInTheDocument();
	} );

	it( 'hides when the document takes no comments and the block has none', async () => {
		apiFetch.mockResolvedValue( {
			threads: [],
			open: 0,
			can_comment: false,
		} );

		const { container } = render(
			<BlockCommentButton clientId="abc" documentId={ 9 } />
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalled() );
		expect( container ).toBeEmptyDOMElement();
	} );
} );

describe( 'loadComments', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		resetCommentsStore();
	} );

	it( 'keeps an answer when a later request fails', async () => {
		apiFetch
			.mockResolvedValueOnce( {
				threads: [],
				open: 0,
				can_comment: true,
			} )
			.mockRejectedValueOnce( new Error( 'Comment not found.' ) );

		const first = send( 9, { path: '/first' } );
		const second = send( 9, { path: '/second' } ).catch( () => null );
		await Promise.all( [ first, second ] );

		expect( getEntry( 9 ).isLoaded ).toBe( true );
		expect( getEntry( 9 ).data.threads ).toEqual( [] );
	} );

	it( 'ignores an answer older than the one shown', async () => {
		let answerFirst;
		apiFetch
			.mockReturnValueOnce(
				new Promise( ( resolve ) => {
					answerFirst = resolve;
				} )
			)
			.mockResolvedValueOnce( {
				threads: [],
				open: 2,
				can_comment: true,
			} );

		const first = send( 9, { path: '/first' } );
		await send( 9, { path: '/second' } );
		answerFirst( { threads: [], open: 1, can_comment: true } );
		await first;

		expect( getEntry( 9 ).data.open ).toBe( 2 );
	} );

	it( 'waits for an explicit refresh after a failed load', async () => {
		apiFetch.mockRejectedValueOnce( new Error( 'offline' ) );
		await loadComments( 9 );
		await loadComments( 9 );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		apiFetch.mockResolvedValueOnce( {
			threads: [],
			open: 0,
			can_comment: true,
		} );
		await loadComments( 9, { force: true } );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );
} );

describe( 'keepCommentOnTransform', () => {
	const paragraph = {
		name: 'core/paragraph',
		attributes: { metadata: { cortextCommentId: 21 } },
	};
	const heading = { name: 'core/heading', attributes: {}, innerBlocks: [] };

	it( 'carries the thread over when one block becomes another', () => {
		expect(
			keepCommentOnTransform( heading, [ paragraph ], 0, [ heading ] )
				.attributes.metadata
		).toEqual( { cortextCommentId: 21 } );
	} );

	it( 'drops it when blocks merge or split', () => {
		expect(
			keepCommentOnTransform( heading, [ paragraph, paragraph ], 0, [
				heading,
			] )
		).toBe( heading );
	} );
} );
