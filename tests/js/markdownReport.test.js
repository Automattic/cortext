/**
 * Tests for `src/components/markdownReport.js`: what couldn't be imported
 * says which file or link, and why.
 */

import {
	againSummary,
	fileWhy,
	markdownCauses,
	markdownDetail,
} from '../../src/components/markdownReport';

const texts = ( ...args ) =>
	markdownCauses( ...args ).map( ( { text } ) => text );

describe( 'markdownReport', () => {
	it( 'says why for everything the server can report', () => {
		// The causes and details `includes/Import/Markdown` writes.
		for ( const [ cause, detail ] of [
			[ 'file_too_large', '5 MB' ],
			[ 'file_too_large', '' ],
			[ 'file_damaged', '' ],
			[ 'file_damaged', 'link' ],
			[ 'file_damaged', 'locked' ],
			[ 'file_damaged', 'damaged' ],
			[ 'file_damaged', 'outside' ],
			[ 'file_type_not_allowed', '' ],
			[ 'file_not_in_export', '' ],
			[ 'not_in_export', '' ],
			[ 'page_not_imported', '' ],
			[ 'file_failed', '' ],
			[ 'save_error', '' ],
			[ 'too_large', '' ],
			[ 'not_text', '' ],
			[ 'link', '' ],
			[ 'locked', '' ],
			[ 'damaged', '' ],
			[ 'outside', '' ],
		] ) {
			expect( [ cause, detail, fileWhy( cause, detail ) ] ).not.toEqual( [
				cause,
				detail,
				'',
			] );
		}
	} );

	it( 'names each file, unused ones too, and how many more there are', () => {
		const document = {
			kinds: { file: 1, unused_file: 3 },
			labels: [ 'a.svg', 'b.pdf' ],
			causes: [
				{ cause: 'file_type_not_allowed', label: 'a.svg', detail: '' },
			],
		};
		expect( texts( 'file_not_copied', document ) ).toEqual( [
			'“a.svg”: this site doesn’t accept that kind of file',
			'“b.pdf”: no document uses it',
			'And 2 more.',
		] );
		expect( markdownDetail( 'file_not_copied', document ) ).toBe( '' );
	} );

	it( 'says what importing again added', () => {
		expect( againSummary( { created: 0 } ) ).toMatch( 'Nothing new' );
		expect( againSummary( { created: 2 } ) ).toMatch( '2 new documents' );
	} );
} );
