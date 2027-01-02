import { act, fireEvent, render, screen } from '@testing-library/react';
import {
	registerBlockType,
	createBlock,
	unregisterBlockType,
} from '@wordpress/blocks';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { dispatch, select } from '@wordpress/data';
import {
	ShortcutProvider,
	store as keyboardShortcutsStore,
} from '@wordpress/keyboard-shortcuts';

import { unlock } from '../../../src/lock-unlock';
import useToolbarOutsideContent from '../../../src/hooks/useToolbarOutsideContent';

const BLOCK = 'cortext-test/block';
const isHidden = () =>
	unlock( select( blockEditorStore ) ).isBlockInterfaceHidden();

function Block( { clientId, name = 'Block' } ) {
	const ref = useToolbarOutsideContent( clientId, true );
	return (
		<div ref={ ref } role="group" aria-label={ name } tabIndex={ -1 }>
			<span>{ name } edge</span>
			<div role="row">
				<button type="button">{ name } value</button>
				<span>{ name } gap</span>
			</div>
			<input aria-label={ `${ name } field` } />
		</div>
	);
}

function setUp() {
	const blocks = [ createBlock( BLOCK ), createBlock( BLOCK ) ];
	dispatch( blockEditorStore ).resetBlocks( blocks );
	dispatch( blockEditorStore ).selectBlock( blocks[ 0 ].clientId );
	return blocks;
}

// The editor may still move focus into a block it has just selected.
const settle = () =>
	act( () => new Promise( ( resolve ) => setTimeout( resolve ) ) );

// What a browser does with a press: the press, then focus on the closest
// element that takes it.
function press( element, focused ) {
	fireEvent.mouseDown( element );
	act( () => focused.focus() );
}

describe( 'useToolbarOutsideContent', () => {
	beforeAll( () => {
		registerBlockType( BLOCK, {
			apiVersion: 3,
			title: 'Block',
			category: 'text',
			edit: () => null,
			save: () => null,
		} );
		dispatch( keyboardShortcutsStore ).registerShortcut( {
			name: 'core/block-editor/focus-toolbar',
			category: 'global',
			description: 'Focus the toolbar',
			keyCombination: { modifier: 'alt', character: 'F10' },
		} );
	} );
	afterAll( () => unregisterBlockType( BLOCK ) );

	it( 'hides the toolbar in the content and shows it on the block', async () => {
		const [ { clientId } ] = setUp();
		render( <Block clientId={ clientId } /> );
		await settle();
		expect( isHidden() ).toBe( false );

		act( () => screen.getByText( 'Block value' ).focus() );
		expect( isHidden() ).toBe( true );

		act( () => screen.getByRole( 'group' ).focus() );
		expect( isHidden() ).toBe( false );
	} );

	it( 'tells a press on a row from a press on the block', async () => {
		const [ { clientId } ] = setUp();
		render( <Block clientId={ clientId } /> );
		await settle();
		const block = screen.getByRole( 'group' );

		press( screen.getByText( 'Block gap' ), block );
		expect( isHidden() ).toBe( true );

		press( screen.getByText( 'Block edge' ), block );
		expect( isHidden() ).toBe( false );
	} );

	it( 'selects the block on Escape, then leaves Escape to the editor', async () => {
		const [ { clientId } ] = setUp();
		render( <Block clientId={ clientId } /> );
		await settle();
		const block = screen.getByRole( 'group' );
		act( () => screen.getByText( 'Block value' ).focus() );

		// `fireEvent` returns false when a listener prevented the default.
		expect(
			fireEvent.keyDown( screen.getByText( 'Block value' ), {
				key: 'Escape',
			} )
		).toBe( false );
		expect( block ).toHaveFocus();
		expect( isHidden() ).toBe( false );
		expect( fireEvent.keyDown( block, { key: 'Escape' } ) ).toBe( true );
	} );

	it( 'counts focus the editor moves in while selecting as the block', async () => {
		const [ first, second ] = setUp();
		render( <Block clientId={ second.clientId } /> );
		act( () => {
			dispatch( blockEditorStore ).selectBlock( second.clientId );
		} );
		act( () => screen.getByRole( 'textbox' ).focus() );
		expect( isHidden() ).toBe( false );

		await settle();
		act( () => screen.getByText( 'Block value' ).focus() );
		expect( isHidden() ).toBe( true );
		act( () => {
			dispatch( blockEditorStore ).selectBlock( first.clientId );
		} );
		expect( isHidden() ).toBe( false );
	} );

	it( 'counts focus that selects the block as being in the content', () => {
		const [ , second ] = setUp();
		render( <Block clientId={ second.clientId } /> );
		act( () => {
			screen.getByText( 'Block value' ).focus();
			dispatch( blockEditorStore ).selectBlock( second.clientId );
		} );
		expect( isHidden() ).toBe( true );

		// Right away, before the editor could have moved focus itself.
		act( () => screen.getByRole( 'textbox' ).focus() );
		expect( isHidden() ).toBe( true );
	} );

	it( 'leaves Escape to a field', async () => {
		const [ { clientId } ] = setUp();
		render( <Block clientId={ clientId } /> );
		await settle();
		const field = screen.getByRole( 'textbox' );
		act( () => field.focus() );

		expect( fireEvent.keyDown( field, { key: 'Escape' } ) ).toBe( true );
		expect( field ).toHaveFocus();
	} );

	it( 'moves to the toolbar from the content with the shortcut', async () => {
		const [ { clientId } ] = setUp();
		render(
			<ShortcutProvider>
				<Block clientId={ clientId } />
				<div className="block-editor-block-contextual-toolbar">
					<button type="button">Toolbar</button>
				</div>
			</ShortcutProvider>
		);
		await settle();
		const value = screen.getByText( 'Block value' );
		act( () => value.focus() );
		fireEvent.keyDown( value, { key: 'F10', altKey: true } );

		expect( isHidden() ).toBe( false );
		expect( screen.getByText( 'Toolbar' ) ).toHaveFocus();
	} );

	it( 'gives the toolbar back to other blocks', async () => {
		const [ first, second ] = setUp();
		const { rerender, unmount } = render(
			<>
				<Block clientId={ first.clientId } name="First" />
				<Block clientId={ second.clientId } name="Second" />
			</>
		);
		await settle();
		act( () => screen.getByText( 'First value' ).focus() );
		expect( isHidden() ).toBe( true );

		act( () => {
			dispatch( blockEditorStore ).selectBlock( second.clientId );
		} );
		expect( isHidden() ).toBe( false );
		act( () => {
			dispatch( blockEditorStore ).selectBlock( first.clientId );
		} );
		expect( isHidden() ).toBe( false );
		act( () => {
			dispatch( blockEditorStore ).selectBlock( second.clientId );
		} );

		await settle();
		act( () => screen.getByText( 'Second value' ).focus() );
		expect( isHidden() ).toBe( true );
		rerender( <Block clientId={ first.clientId } name="First" /> );
		expect( isHidden() ).toBe( false );
		unmount();
	} );
} );
