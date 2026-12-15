/**
 * Tests for `src/documents/title.js`: the title shown for a document.
 */

import { documentTitle } from '../../../src/documents/title';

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
} );
