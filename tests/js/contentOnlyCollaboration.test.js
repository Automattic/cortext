/**
 * Tests for the content-only live collaboration of Cortext documents.
 */
import { contentOnlySyncConfig } from '../../src/documents/contentOnlyCollaboration';

describe( 'contentOnlySyncConfig', () => {
	it( 'shares content and keeps site-local fields out', () => {
		const applied = [];
		const original = {
			supportsPersistence: true,
			applyChangesToCRDTDoc: ( doc, changes ) => applied.push( changes ),
			getChangesFromCRDTDoc: () => ( {
				blocks: [ 'block' ],
				title: 'Notes',
				author: 7,
				meta: { 'field-12': 'x' },
				crtxt_trait: [ 3 ],
			} ),
		};
		const restricted = contentOnlySyncConfig( original );

		restricted.applyChangesToCRDTDoc(
			{},
			{
				content: '<p>Hi</p>',
				selection: { start: 1 },
				author: 7,
				status: 'publish',
			}
		);
		expect( applied ).toEqual( [
			{ content: '<p>Hi</p>', selection: { start: 1 } },
		] );
		expect( restricted.getChangesFromCRDTDoc( {}, {} ) ).toEqual( {
			blocks: [ 'block' ],
			title: 'Notes',
		} );
		expect( restricted.supportsPersistence ).toBe( true );
		expect( contentOnlySyncConfig( restricted ) ).toBe( restricted );
	} );

	it( 'leaves an unknown config shape alone', () => {
		expect( contentOnlySyncConfig( undefined ) ).toBeNull();
		expect(
			contentOnlySyncConfig( { applyChangesToCRDTDoc: () => {} } )
		).toBeNull();
	} );
} );
