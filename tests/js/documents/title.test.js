/**
 * Tests for `src/documents/title.js`: the title shown for a document.
 */

import {
	collectionHint,
	documentTitle,
	editedTitle,
	titleText,
} from '../../../src/documents/title';

const STORED = 'R&amp;D: a &lt; b';
const SHOWN = 'R&D: a < b';

describe( 'documentTitle', () => {
	it( 'shows a rendered title as text, not as entities', () => {
		expect(
			documentTitle( {
				title: {
					raw: "Don't stop 6x64",
					rendered: 'Don&#8217;t stop 6&#215;64',
				},
			} )
		).toBe( 'Don’t stop 6×64' );
	} );

	it( 'falls back to the raw title, then to untitled', () => {
		expect( documentTitle( { title: { raw: ' Notes ' } } ) ).toBe(
			'Notes'
		);
		expect( documentTitle( { title: { raw: '', rendered: '' } } ) ).toBe(
			'(untitled)'
		);
	} );

	it( 'shows a stored title as text wherever it comes from', () => {
		expect( documentTitle( { title: STORED } ) ).toBe( SHOWN );
		expect( documentTitle( { title: { raw: STORED } } ) ).toBe( SHOWN );
		expect( collectionHint( { collection: { title: STORED } } ) ).toBe(
			`in ${ SHOWN }`
		);
	} );
} );

describe( 'titleText', () => {
	it.each( [
		[ STORED, SHOWN ],
		[ { raw: STORED, rendered: 'R&#038;D: a &lt; b' }, SHOWN ],
		[ { rendered: STORED }, SHOWN ],
		[ SHOWN, SHOWN ],
		[ '&amp;lt;', '&lt;' ],
		[ 'R&amp;D', 'R&D' ],
		[ 'a &lt; b', 'a < b' ],
		[ 'R&#038;D', 'R&D' ],
		[ 'R&#x26;D', 'R&D' ],
		[ 'One &semi; two', 'One ; two' ],
		// Old entity names also work without the semicolon in HTML.
		[ 'Sales&regions', 'Sales&regions' ],
		[ 'Cut&copy', 'Cut&copy' ],
		[ 'Ideas&notes', 'Ideas&notes' ],
		[ 'Ideas&notes; plans', 'Ideas&notes; plans' ],
		[ undefined, '' ],
		[ { raw: '' }, '' ],
	] )( 'reads %j as %j', ( title, text ) => {
		expect( titleText( title ) ).toBe( text );
	} );
} );

describe( 'editedTitle', () => {
	it( 'keeps the entities of a title that has them', () => {
		expect( editedTitle( 'R&D: a < b > c', { raw: STORED } ) ).toBe(
			'R&amp;D: a &lt; b &gt; c'
		);
	} );

	it( 'saves the text as typed when the title has none', () => {
		expect( editedTitle( 'Q&A', { raw: 'Questions' } ) ).toBe( 'Q&A' );
		expect( editedTitle( 'Q&A', undefined ) ).toBe( 'Q&A' );
	} );

	it( 'reads back as what the person typed', () => {
		const typed = 'Use &lt;b&gt; & <i>';
		expect( titleText( editedTitle( typed, STORED ) ) ).toBe( typed );
	} );
} );
