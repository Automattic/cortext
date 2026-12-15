/**
 * Published documents draw their property icons in PHP from
 * `includes/Editor/document-properties-icons.json`: the collection glyph for
 * a collection without an icon, and one icon per property type. This keeps
 * the file equal to the icons the editor shows; when a glyph changes, paste
 * the received value from this test's failure into the file.
 */
import { renderToString } from '@wordpress/element';
import { Icon } from '@wordpress/components';

import { ADD_FIELD_TYPES } from '../../../src/components/fields/fieldTypes';
import { CORTEXT_GLYPHS } from '../../../src/components/cortextIcons';
import serverIcons from '../../../includes/Editor/document-properties-icons.json';

describe( 'document-properties-icons.json', () => {
	it( 'matches the editor icons', () => {
		expect( serverIcons ).toEqual( {
			collection: renderToString(
				<Icon icon={ CORTEXT_GLYPHS.collection } />
			),
			types: Object.fromEntries(
				ADD_FIELD_TYPES.map( ( fieldType ) => [
					fieldType.value,
					renderToString( <Icon icon={ fieldType.icon } /> ),
				] )
			),
		} );
	} );
} );
