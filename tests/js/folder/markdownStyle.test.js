import { withMarkdownStyle } from '../../../src/folder/markdownStyle';

describe( 'withMarkdownStyle', () => {
	it( 'lets the blocks a Markdown file can style keep their style', () => {
		const settings = { attributes: { ordered: { type: 'boolean' } } };

		expect( withMarkdownStyle( settings, 'core/list' ).attributes ).toEqual(
			{
				ordered: { type: 'boolean' },
				markdownStyle: { type: 'object' },
			}
		);
	} );

	it( 'leaves other blocks alone', () => {
		const settings = { attributes: {} };

		expect( withMarkdownStyle( settings, 'core/gallery' ) ).toBe(
			settings
		);
	} );
} );
