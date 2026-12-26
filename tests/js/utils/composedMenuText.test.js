import { readComposedMenuText } from '../../../src/utils/composedMenuText';

describe( 'readComposedMenuText', () => {
	let field;
	let events;
	let stop;

	beforeEach( () => {
		document.body.innerHTML =
			'<p class="block-editor-rich-text__editable"></p>';
		field = document.querySelector( 'p' );
		events = [];
		for ( const type of [ 'compositionstart', 'compositionend' ] ) {
			field.addEventListener( type, () => events.push( type ) );
		}
		stop = readComposedMenuText( document );
	} );

	afterEach( () => stop() );

	function compose( text, isComposing = true ) {
		field.textContent = text;
		document
			.getSelection()
			.collapse( field.firstChild, field.textContent.length );
		field.dispatchEvent(
			new window.InputEvent( 'input', { bubbles: true, isComposing } )
		);
	}

	it.each( [ '/page', 'See @mig', '#mee', 'See #mee', '[[wel' ] )(
		'lets rich text read "%s" and keeps composing',
		( text ) => {
			compose( text );
			expect( events ).toEqual( [
				'compositionend',
				'compositionstart',
			] );
		}
	);

	it.each( [ 'Plain words', 'and/or', 'C#sharp', `@${ 'a'.repeat( 51 ) }` ] )(
		'leaves "%s" alone',
		( text ) => {
			compose( text );
			expect( events ).toEqual( [] );
		}
	);

	it( 'leaves text typed without composing alone', () => {
		compose( '/page', false );
		expect( events ).toEqual( [] );
	} );

	it( 'reads only up to the caret', () => {
		field.textContent = 'Hi @mig';
		document.getSelection().collapse( field.firstChild, 2 );
		field.dispatchEvent(
			new window.InputEvent( 'input', {
				bubbles: true,
				isComposing: true,
			} )
		);
		expect( events ).toEqual( [] );
	} );
} );
