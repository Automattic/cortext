/**
 * Runs the cases shared with `tests/php/test-fields-property-text.php`.
 */
import fixture from '../../fixtures/property-markup.json';
import { formatPropertyMarkup } from '../../../src/utils/propertyMarkup';

describe( 'formatPropertyMarkup', () => {
	it.each( fixture.cases.map( ( testCase ) => [ testCase.name, testCase ] ) )(
		'%s',
		( _name, { config, value, expected } ) => {
			expect( formatPropertyMarkup( value, config ) ).toBe( expected );
		}
	);
} );
