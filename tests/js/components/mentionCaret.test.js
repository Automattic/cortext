/**
 * Tests for moving the caret out of a non editable wrapper, where rich text
 * puts it after Backspace removes the space after a trailing mention.
 */

import {
	moveCaretOutOfNonEditable,
	retainCaretOutsideNonEditable,
} from '../../../src/components/mention/caret';

function paragraph( html ) {
	document.body.innerHTML = `<p contenteditable="true">${ html }</p>`;
	return document.querySelector( 'p' );
}

const WRAPPER =
	'<span contenteditable="false" data-rich-text-bogus="true"><a class="cortext-mention">Library</a></span>';

describe( 'moveCaretOutOfNonEditable', () => {
	it( 'moves a caret inside a trailing wrapper after the padding', () => {
		const p = paragraph( `Docs: ${ WRAPPER }﻿` );
		const wrapper = p.querySelector( '[data-rich-text-bogus]' );
		const inside = document.createTextNode( '' );
		wrapper.appendChild( inside );
		document.getSelection().collapse( inside, 0 );

		expect( moveCaretOutOfNonEditable( document ) ).toBe( true );

		const selection = document.getSelection();
		expect( selection.anchorNode ).toBe( wrapper.nextSibling );
		expect( selection.anchorOffset ).toBe( 1 );
	} );

	it( 'moves it before the text that follows a wrapper mid-sentence', () => {
		const p = paragraph( `Docs: ${ WRAPPER }, then more` );
		const wrapper = p.querySelector( '[data-rich-text-bogus]' );
		document.getSelection().collapse( wrapper, 0 );

		expect( moveCaretOutOfNonEditable( document ) ).toBe( true );

		const selection = document.getSelection();
		expect( selection.anchorNode ).toBe( wrapper.nextSibling );
		expect( selection.anchorOffset ).toBe( 0 );
	} );

	it( 'moves it right after a wrapper with nothing after it', () => {
		const p = paragraph( `Docs: ${ WRAPPER }` );
		const wrapper = p.querySelector( '[data-rich-text-bogus]' );
		document.getSelection().collapse( wrapper, 0 );

		expect( moveCaretOutOfNonEditable( document ) ).toBe( true );

		const selection = document.getSelection();
		expect( selection.anchorNode ).toBe( p );
		expect( selection.anchorOffset ).toBe( 2 );
	} );

	it( 'leaves a caret in the text alone', () => {
		const p = paragraph( `Docs: ${ WRAPPER }﻿` );
		document.getSelection().collapse( p.firstChild, 3 );

		expect( moveCaretOutOfNonEditable( document ) ).toBe( false );
		expect( document.getSelection().anchorOffset ).toBe( 3 );
	} );
} );

describe( 'retainCaretOutsideNonEditable', () => {
	it( 'moves the caret before a key pressed ahead of selectionchange', () => {
		const p = paragraph( `Docs: ${ WRAPPER }\ufeff` );
		const wrapper = p.querySelector( '[data-rich-text-bogus]' );
		const release = retainCaretOutsideNonEditable( document );
		document.getSelection().collapse( wrapper, 0 );

		p.dispatchEvent(
			new window.KeyboardEvent( 'keydown', { bubbles: true } )
		);

		expect( document.getSelection().anchorNode ).toBe(
			wrapper.nextSibling
		);
		release();
	} );
} );
