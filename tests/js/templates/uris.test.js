import {
	parseTemplatesUri,
	templateUri,
	templatesListUri,
} from '../../../src/templates/uris';

describe( 'template addresses', () => {
	it( 'builds the address of a template and of each list', () => {
		expect( templateUri( 318 ) ).toBe( 'templates/318' );
		expect( templatesListUri() ).toBe( 'templates' );
		expect( templatesListUri( 210 ) ).toBe( '210/templates' );
		expect( templatesListUri( { id: 210, slug: 'tasks' } ) ).toBe(
			'tasks-210/templates'
		);
	} );

	it( 'reads them back', () => {
		expect( parseTemplatesUri( 'templates' ) ).toEqual( {
			list: true,
			collectionId: null,
		} );
		expect( parseTemplatesUri( 'tasks-210/templates' ) ).toEqual( {
			list: true,
			collectionId: 210,
		} );
		expect( parseTemplatesUri( 'templates/318' ) ).toEqual( {
			templateId: 318,
		} );
	} );

	it( 'leaves other addresses alone', () => {
		expect( parseTemplatesUri( 'tasks-210' ) ).toBe( null );
		expect( parseTemplatesUri( 'trash/12' ) ).toBe( null );
		expect( parseTemplatesUri( 'templates/' ) ).toBe( null );
		expect( parseTemplatesUri( 'oops/templates' ) ).toBe( null );
	} );
} );
