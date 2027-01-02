/**
 * Tests for `src/components/markdownReport.js`: what couldn't be imported
 * says which file or link, and why.
 */

import {
	againSummary,
	fileWhy,
	markdownCauses,
	markdownDetail,
	markdownLabel,
	propertiesChoice,
	propertiesOutcome,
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
			[ 'file_damaged', 'encoding' ],
			[ 'file_damaged', 'not_finished' ],
			[ 'file_type_not_allowed', '' ],
			[ 'file_not_in_export', '' ],
			[ 'not_in_export', '' ],
			[ 'page_not_imported', '' ],
			[ 'file_failed', '' ],
			[ 'save_error', '' ],
			[ 'too_large', '' ],
			[ 'not_text', '' ],
			[ 'encoding', '' ],
			[ 'not_finished', '' ],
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

	it( 'says which dates couldn’t be used', () => {
		expect( markdownLabel( 'date_not_used', 1 ) ).toBe(
			'1 date that couldn’t be used for its document'
		);
		expect(
			markdownDetail( 'date_not_used', {
				kinds: { property: 1 },
				labels: [ 'updated' ],
				count: 1,
			} )
		).toMatch( 'updated' );
	} );

	it( 'says what importing again added', () => {
		expect( againSummary( { created: 0 } ) ).toBe(
			'Nothing new: everything was already here.'
		);
		expect( againSummary( { created: 0 }, true ) ).toBe(
			'Nothing new: someone else already imported these documents.'
		);
		expect( againSummary( { created: 2 } ) ).toMatch( '2 new documents' );
		expect( againSummary( { created: 0, updated: 3 } ) ).toBe(
			'Added properties to 3 documents that were already here.'
		);
		expect( againSummary( { created: 1, updated: 3 } ) ).toMatch(
			/^1 new document\..* Added properties to 3 documents/
		);
	} );

	it( 'calls tags by their name when there’s nothing else', () => {
		expect(
			propertiesChoice( {
				properties: [ 'tags' ],
				with_properties: 6,
				collection: 'Mem export',
			} )
		).toEqual( {
			label: 'Keep the tags of 6 documents in a collection called “Mem export”',
			help: undefined,
		} );
		expect(
			propertiesOutcome( { names: [ 'tags' ], left_out: 1, kept: 2 } )
		).toEqual( [
			'Tags were left out of 1 document.',
			'To add them, import the same files again and keep the tags.',
			'2 documents that were already here with their tags keep them.',
		] );
	} );
} );
