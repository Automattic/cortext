import { readFileSync } from 'fs';
import { resolve } from 'path';

describe( 'registerBlocks', () => {
	it( 'adds the Markdown style before the blocks that hold it register', () => {
		const source = readFileSync(
			resolve( __dirname, '../../../src/components/registerBlocks.js' ),
			'utf8'
		);

		// A callout registered first never gets the attribute, and the
		// editor drops an alert's marker on the first save.
		expect(
			source.indexOf( "import '../folder/markdownStyle'" )
		).toBeLessThan( source.indexOf( "import '../blocks'" ) );
	} );
} );
