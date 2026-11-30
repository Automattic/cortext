/**
 * Tests for `propertySnapshot`, the text a property reference shows.
 */

import { propertySnapshot } from '../../../src/components/mention/propertySnapshot';
import { mapField } from '../../../src/hooks/fieldMapping';

const notes = mapField( {
	id: 237,
	title: { raw: 'Notes' },
	meta: { type: 'text' },
} );

describe( 'propertySnapshot', () => {
	it( 'shows a saved, HTML-encoded value as written', () => {
		expect(
			propertySnapshot( notes, {
				meta: { 'field-237': 'x &lt; y &amp; z' },
			} )
		).toEqual( { text: 'x < y & z', empty: false } );
	} );

	it( 'falls back to the property name when the value is empty', () => {
		expect( propertySnapshot( notes, { meta: {} } ) ).toEqual( {
			text: 'Notes',
			empty: true,
		} );
	} );
} );
