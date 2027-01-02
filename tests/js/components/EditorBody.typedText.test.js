import { store as blockEditorStore } from '@wordpress/block-editor';
import {
	createBlock,
	getBlockType,
	registerBlockType,
	setDefaultBlockName,
	unregisterBlockType,
} from '@wordpress/blocks';
import { createReduxStore, createRegistry } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';

import { createTypedTextWriter } from '../../../src/components/EditorBody';

const POST_ID = 41;
const BLOCKS = {
	'core/post-title': {},
	'core/paragraph': { content: { type: 'string', default: '' } },
};

function setup( { body = [ '' ], title = 'Trip to Lisbon', ...options } = {} ) {
	const registry = createRegistry();
	registry.register( blockEditorStore );
	registry.register(
		createReduxStore( editorStore.name, {
			reducer: ( state = { id: POST_ID, title }, action ) =>
				action.type === 'EDIT' ? { ...state, ...action.edits } : state,
			actions: {
				editPost: ( edits ) => ( { type: 'EDIT', edits } ),
			},
			selectors: {
				getCurrentPostId: ( state ) => state.id,
				getEditedPostAttribute: ( state, name ) => state[ name ],
			},
		} )
	);
	registry
		.dispatch( blockEditorStore )
		.resetBlocks( [
			createBlock( 'core/post-title' ),
			...body.map( ( content ) =>
				createBlock( 'core/paragraph', { content } )
			),
		] );

	return {
		registry,
		write: createTypedTextWriter( registry, {
			needsTitle: title === '',
			postId: POST_ID,
			...options,
		} ),
		paragraphs: () =>
			registry
				.select( blockEditorStore )
				.getBlocks()
				.slice( 1 )
				.map( ( { attributes } ) => attributes.content ),
		title: () =>
			registry.select( editorStore ).getEditedPostAttribute( 'title' ),
		cursorBlock: () =>
			registry.select( blockEditorStore ).getSelectedBlock(),
	};
}

describe( 'createTypedTextWriter', () => {
	beforeAll( () => {
		Object.entries( BLOCKS ).forEach( ( [ name, attributes ] ) => {
			if ( ! getBlockType( name ) ) {
				registerBlockType( name, {
					apiVersion: 3,
					title: name,
					category: 'text',
					attributes,
					save: () => null,
				} );
			}
		} );
		setDefaultBlockName( 'core/paragraph' );
	} );

	afterAll( () => Object.keys( BLOCKS ).forEach( unregisterBlockType ) );

	it( 'fills the first line and leaves the cursor after the text', () => {
		const { write, paragraphs, cursorBlock } = setup();

		expect( write( 'Book the flights' ) ).toBe( true );

		expect( paragraphs() ).toEqual( [ 'Book the flights' ] );
		expect( cursorBlock().attributes.content ).toBe( 'Book the flights' );
	} );

	it( 'makes a paragraph of each line, as plain text', () => {
		const { write, paragraphs, cursorBlock } = setup();

		write( 'One <b>&\n\nThree' );

		expect( paragraphs() ).toEqual( [ 'One &lt;b>&amp;', '', 'Three' ] );
		expect( cursorBlock().attributes.content ).toBe( 'Three' );
	} );

	it( 'replaces its own lines when the text grows', () => {
		const { write, paragraphs } = setup();

		write( 'One\nTw' );
		write( 'One\nTwo\nThree' );

		expect( paragraphs() ).toEqual( [ 'One', 'Two', 'Three' ] );
	} );

	it( 'starts with the title of a document without one', () => {
		const { write, paragraphs, title } = setup( { title: '' } );

		write( 'Trip to Porto\nBook the flights\nTell Ana' );

		expect( title() ).toBe( 'Trip to Porto' );
		expect( paragraphs() ).toEqual( [ 'Book the flights', 'Tell Ana' ] );
	} );

	it( 'goes before the text a document already has', () => {
		const { write, paragraphs } = setup( { body: [ 'Old text' ] } );

		write( 'New text' );

		expect( paragraphs() ).toEqual( [ 'New text', 'Old text' ] );
	} );

	it( 'leaves the cursor alone when it is somewhere else', () => {
		const { write, paragraphs, cursorBlock } = setup( {
			leavesCursor: true,
		} );

		write( 'Book the flights' );

		expect( paragraphs() ).toEqual( [ 'Book the flights' ] );
		expect( cursorBlock() ).toBeNull();
	} );

	it( 'never writes in another document', () => {
		const { registry, write, paragraphs } = setup();
		registry.dispatch( editorStore ).editPost( { id: 42 } );

		expect( write( 'Book the flights' ) ).toBe( false );
		expect( paragraphs() ).toEqual( [ '' ] );
	} );
} );
