/**
 * Tests for `propertySnapshot`, the text a property reference shows.
 */

import { propertySnapshot } from '../../../src/components/mention/propertySnapshot';
import { propertyField } from '../../../src/utils/propertyFields';

const notes = propertyField( {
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
		).toEqual( {
			text: 'x < y & z',
			html: 'x &lt; y &amp; z',
			empty: false,
		} );
	} );

	it( 'falls back to the property name when the value is empty', () => {
		expect( propertySnapshot( notes, { meta: {} } ) ).toEqual( {
			text: 'Notes',
			html: 'Notes',
			empty: true,
		} );
	} );

	it( 'draws an option as a chip with its color', () => {
		const mood = propertyField( {
			id: 240,
			title: { raw: 'Mood' },
			meta: {
				type: 'select',
				options: JSON.stringify( [
					{ value: 'night', label: 'Nocturnal', color: 'purple' },
				] ),
			},
		} );

		expect(
			propertySnapshot( mood, { meta: { 'field-240': 'night' } } )
		).toEqual( {
			text: 'Nocturnal',
			html: '<span class="cortext-chip cortext-chip--purple">Nocturnal</span>',
			empty: false,
		} );
	} );
} );
