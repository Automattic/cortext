/**
 * Runs the cases shared with `tests/php/test-url-title.php`.
 */
import fixture from '../../fixtures/url-labels.json';
import { urlLabel, urlTitleFromMeta } from '../../../src/utils/urlLabel';

describe( 'urlLabel', () => {
	it.each( fixture.cases.map( ( testCase ) => [ testCase.name, testCase ] ) )(
		'%s',
		( _name, { url, title, expected } ) => {
			expect( urlLabel( url, title ) ).toBe( expected );
		}
	);
} );

describe( 'urlTitleFromMeta', () => {
	const entry = { url: 'https://example.com', title: 'Example' };

	it( 'gives the title of the address the property holds', () => {
		expect(
			urlTitleFromMeta(
				{ 'url-title-7': entry },
				'field-7',
				'https://example.com'
			)
		).toBe( entry );
	} );

	it( 'gives none once the address changes', () => {
		expect(
			urlTitleFromMeta(
				{ 'url-title-7': entry },
				'field-7',
				'https://example.org'
			)
		).toBeNull();
	} );
} );
