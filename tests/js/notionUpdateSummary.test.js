/**
 * Tests for `src/components/notionUpdateSummary.js`: the line an import of
 * a collection imported before ends with.
 */

import { updateSummary } from '../../src/components/notionUpdateSummary';

describe( 'updateSummary', () => {
	it( 'lists what was added, updated and moved to Trash', () => {
		expect( updateSummary( { created: 1, updated: 3, trashed: 2 } ) ).toBe(
			'Updated from Notion: 1 new document, 3 updated, 2 moved to Trash.'
		);
	} );

	it( 'counts what left a collection and lives on in another', () => {
		expect( updateSummary( { trashed: 1, left: 2 } ) ).toBe(
			'Updated from Notion: 1 moved to Trash, 2 left their collection.'
		);
		expect( updateSummary( { left: 1 } ) ).toBe(
			'Updated from Notion: 1 left its collection.'
		);
	} );

	it( 'leaves out what didn’t happen', () => {
		expect( updateSummary( { created: 0, updated: 2, trashed: 0 } ) ).toBe(
			'Updated from Notion: 2 updated.'
		);
	} );

	it( 'says so when nothing changed', () => {
		expect( updateSummary( {} ) ).toBe( 'Already up to date with Notion.' );
	} );

	it( 'names Secure Custom Fields for its imports', () => {
		expect( updateSummary( { updated: 1, source: 'scf' } ) ).toBe(
			'Updated from Secure Custom Fields: 1 updated.'
		);
		expect( updateSummary( { source: 'scf' } ) ).toBe(
			'Already up to date with Secure Custom Fields.'
		);
	} );
} );
