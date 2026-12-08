jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import CommentsButton from '../../../src/components/comments/CommentsButton';
import {
	resetCommentsStore,
	setAnchors,
	setEditorActions,
} from '../../../src/components/comments/commentsStore';
import { splitThreads } from '../../../src/components/comments/useDocumentComments';

const ROSA = { id: 2, name: 'Rosa Ortega', avatar: '' };
const LEO = { id: 3, name: 'Leo Park', avatar: '' };

function thread( id, overrides = {} ) {
	return {
		id,
		author: ROSA,
		content: `Thread ${ id }`,
		date: '2026-12-01T10:00:00Z',
		can_edit: true,
		resolved: null,
		replies: [],
		...overrides,
	};
}

function response( threads, extra = {} ) {
	return {
		threads,
		open: threads.filter( ( item ) => ! item.resolved ).length,
		can_comment: true,
		...extra,
	};
}

describe( 'splitThreads', () => {
	it( 'keeps open threads in order and puts the latest resolved first', () => {
		const { open, resolved } = splitThreads( [
			thread( 1 ),
			thread( 2, { resolved: { by: LEO, at: '2026-12-02T00:00:00Z' } } ),
			thread( 3 ),
			thread( 4, { resolved: { by: LEO, at: '2026-12-05T00:00:00Z' } } ),
		] );

		expect( open.map( ( item ) => item.id ) ).toEqual( [ 1, 3 ] );
		expect( resolved.map( ( item ) => item.id ) ).toEqual( [ 4, 2 ] );
	} );
} );

describe( 'CommentsButton', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		apiFetch.mockReset();
		resetCommentsStore();
	} );

	it( 'shows the open threads and their replies', async () => {
		apiFetch.mockResolvedValue(
			response( [
				thread( 1, {
					replies: [
						{
							id: 5,
							author: LEO,
							content: 'On it',
							date: '2026-12-01T11:00:00Z',
							can_edit: false,
						},
					],
				} ),
			] )
		);

		render( <CommentsButton documentId={ 9 } /> );

		const button = await screen.findByRole( 'button', {
			name: 'Comments (1 open)',
		} );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/9/comments',
		} );

		fireEvent.click( button );

		expect( await screen.findByText( 'Thread 1' ) ).toBeInTheDocument();
		expect( screen.getByText( 'On it' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Leo Park' ) ).toBeInTheDocument();
	} );

	it( 'starts a thread', async () => {
		apiFetch.mockImplementation( ( request ) =>
			Promise.resolve(
				request.method === 'POST'
					? response( [ thread( 7 ) ] )
					: response( [] )
			)
		);

		render( <CommentsButton documentId={ 9 } /> );
		fireEvent.click( screen.getByRole( 'button', { name: 'Comments' } ) );

		const input = await screen.findByRole( 'textbox', {
			name: 'New comment',
		} );
		expect(
			await screen.findByText( /No comments yet/ )
		).toBeInTheDocument();

		fireEvent.change( input, { target: { value: '  Ship it?  ' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Comment' } ) );

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/cortext/v1/documents/9/comments',
				method: 'POST',
				data: { content: 'Ship it?', parent: 0, anchor: 'document' },
			} )
		);
		expect( await screen.findByText( 'Thread 7' ) ).toBeInTheDocument();
		expect( input ).toHaveValue( '' );
	} );

	it( 'keeps resolved threads folded until asked', async () => {
		apiFetch.mockResolvedValue(
			response( [
				thread( 1, {
					resolved: { by: LEO, at: '2026-12-02T00:00:00Z' },
				} ),
			] )
		);

		render( <CommentsButton documentId={ 9 } /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Comments' } )
		);

		const toggle = await screen.findByRole( 'button', {
			name: '1 resolved',
		} );
		expect( screen.queryByText( 'Thread 1' ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'No open comments.' ) ).toBeInTheDocument();

		fireEvent.click( toggle );

		expect( screen.getByText( 'Thread 1' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Resolved by Leo Park' )
		).toBeInTheDocument();
	} );

	it( 'leaves out every control when the document takes no comments', async () => {
		apiFetch.mockResolvedValue(
			response( [ thread( 1 ) ], { can_comment: false } )
		);

		render( <CommentsButton documentId={ 9 } /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Comments (1 open)' } )
		);

		expect( await screen.findByText( 'Thread 1' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Resolve' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Delete' } )
		).not.toBeInTheDocument();
	} );

	it( 'asks before deleting a thread', async () => {
		apiFetch.mockResolvedValue( response( [ thread( 1 ) ] ) );

		render( <CommentsButton documentId={ 9 } /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Comments (1 open)' } )
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Delete' } )
		);

		expect(
			screen.getByText( 'Delete this comment and its replies?' )
		).toBeInTheDocument();

		apiFetch.mockResolvedValueOnce( response( [] ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/cortext/v1/comments/1',
				method: 'DELETE',
			} )
		);
	} );

	it( 'groups block threads and says when no block points at them', async () => {
		const showThread = jest.fn();
		apiFetch.mockResolvedValue(
			response( [
				thread( 1, { anchor: 'block', content: 'On a paragraph' } ),
				thread( 2, { anchor: 'block', content: 'On a deleted block' } ),
				thread( 3, {
					anchor: 'document',
					content: 'About the whole page',
				} ),
			] )
		);
		setEditorActions( 9, { showThread, clearAnchor: jest.fn() } );
		setAnchors( 9, { 1: 'client-1' } );

		render( <CommentsButton documentId={ 9 } /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Comments (3 open)' } )
		);

		expect( await screen.findByText( 'On blocks' ) ).toBeInTheDocument();
		expect( screen.getByText( 'On the page' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'No longer linked to a block' )
		).toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Show block' } ) );
		expect( showThread ).toHaveBeenCalledWith( 1 );
	} );

	it( 'unanchors the block when its thread is deleted', async () => {
		const clearAnchor = jest.fn();
		apiFetch.mockResolvedValue(
			response( [ thread( 1, { anchor: 'block' } ) ] )
		);
		setEditorActions( 9, { showThread: jest.fn(), clearAnchor } );
		setAnchors( 9, { 1: 'client-1' } );

		render( <CommentsButton documentId={ 9 } /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Comments (1 open)' } )
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Delete' } )
		);
		apiFetch.mockResolvedValueOnce( response( [] ) );
		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Delete' } ).at( -1 )
		);

		await waitFor( () => expect( clearAnchor ).toHaveBeenCalledWith( 1 ) );
	} );

	it( 'shares one copy of the comments between buttons', async () => {
		apiFetch.mockResolvedValueOnce( response( [ thread( 1 ) ] ) );

		render(
			<>
				<CommentsButton documentId={ 9 } />
				<CommentsButton documentId={ 9 } />
			</>
		);

		expect(
			await screen.findAllByRole( 'button', {
				name: 'Comments (1 open)',
			} )
		).toHaveLength( 2 );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );
} );
