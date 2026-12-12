jest.mock( '../../../src/hooks/useBreadcrumbSegments', () => jest.fn() );
jest.mock( '../../../src/documents/readOnlyStore', () => ( {
	useFrozenDetails: () => null,
} ) );

import { truncate } from '../../../src/components/Breadcrumbs';

const trail = ( ...labels ) =>
	labels.map( ( label ) => ( { key: label, label } ) );
const labelsOf = ( segments ) => segments.map( ( segment ) => segment.label );

describe( 'Breadcrumbs truncate', () => {
	it( 'keeps four segments and collapses the middle of longer paths', () => {
		expect(
			labelsOf(
				truncate( trail( 'Home', 'Workspace', 'Notes', 'Draft' ) )
			)
		).toEqual( [ 'Home', 'Workspace', 'Notes', 'Draft' ] );
		expect(
			labelsOf(
				truncate(
					trail( 'Home', 'Workspace', 'Area', 'Notes', 'Draft' )
				)
			)
		).toEqual( [ 'Home', '…', 'Notes', 'Draft' ] );
	} );

	it( "keeps a template's collection in front of Templates and its title", () => {
		const templateLabels = [
			'Welcome',
			'Team Workspace',
			'Tasks',
			'Templates',
			'Bug report',
		];
		expect(
			labelsOf(
				truncate( trail( ...templateLabels ), { isTemplate: true } )
			)
		).toEqual( [
			'Welcome',
			'Team Workspace',
			'Tasks',
			'Templates',
			'Bug report',
		] );
		expect(
			labelsOf(
				truncate( trail( 'Root', ...templateLabels ), {
					isTemplate: true,
				} )
			)
		).toEqual( [ 'Root', '…', 'Tasks', 'Templates', 'Bug report' ] );
	} );
} );
