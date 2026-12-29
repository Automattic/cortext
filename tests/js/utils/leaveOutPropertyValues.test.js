import { leaveOutPropertyValues } from '../../../src/utils/leaveOutPropertyValues.js';

const sent = ( options ) => leaveOutPropertyValues( options, ( o ) => o ).data;
const path = '/wp/v2/crtxt_documents/12';

test( 'saving the icon leaves the property values out', () => {
	expect(
		sent( {
			path,
			method: 'PUT',
			data: {
				id: 12,
				title: 'Tent',
				meta: {
					cortext_document_icon: 'tent',
					'field-3': null,
					'place-coords-4': '',
					'place-address-4': '',
					'person-guests-5': '',
				},
			},
		} )
	).toEqual( {
		id: 12,
		title: 'Tent',
		meta: { cortext_document_icon: 'tent' },
	} );
} );

test.each( [
	[
		'a property saved on its own',
		{ path, data: { id: 12, meta: { 'field-3': null } } },
	],
	[
		'a place with its coordinates',
		{
			path,
			data: { meta: { 'field-4': 'Oslo', 'place-coords-4': '59,10' } },
		},
	],
	[
		'a new document',
		{
			path: '/wp/v2/crtxt_documents',
			data: { meta: { cortext_document_icon: 'tent', 'field-3': 5 } },
		},
	],
	[ 'a save without meta', { path, data: { title: 'Tent' } } ],
] )( '%s is sent as it is', ( name, options ) => {
	expect( sent( options ) ).toBe( options.data );
} );
