/**
 * Tests for `src/sources/configs/postTypes.js`: picking which kind of
 * content from this site a synced collection shows.
 */

import {
	POST_TYPE_SOURCE,
	postTypeOptions,
} from '../../../src/sources/configs/postTypes';
import { getSourceConfig } from '../../../src/sources/registry';

describe( 'post types settings step', () => {
	it( 'offers posts, pages and custom types, but not Cortext’s own or the editor’s', () => {
		expect(
			postTypeOptions( {
				post: { slug: 'post', name: 'Posts' },
				page: { slug: 'page', name: 'Pages' },
				book: { slug: 'book', name: 'Books' },
				crtxt_document: { slug: 'crtxt_document', name: 'Documents' },
				wp_block: { slug: 'wp_block', name: 'Patterns' },
				attachment: { slug: 'attachment', name: 'Media' },
			} )
		).toEqual( [
			{ value: 'post', label: 'Posts' },
			{ value: 'page', label: 'Pages' },
			{ value: 'book', label: 'Books' },
		] );
	} );

	it( 'is ready once a type is picked', () => {
		const step = getSourceConfig( POST_TYPE_SOURCE );

		expect( step.isReady( { post_type: 'post' } ) ).toBe( true );
		expect( step.isReady( {} ) ).toBe( false );
	} );
} );
