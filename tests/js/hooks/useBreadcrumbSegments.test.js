/**
 * Tests for `src/hooks/useBreadcrumbSegments.js`: the breadcrumb chain and the
 * collections offered for multi-collection items. core-data, data, and the
 * router are mocked so each case controls the records and navigation.
 */

import { renderHook } from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
	useEntityRecord: jest.fn(),
	useEntityRecords: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: jest.fn(),
	useSelect: jest.fn(),
} ) );

const mockNavigate = jest.fn();
jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

import { useEntityRecord, useEntityRecords } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import useBreadcrumbSegments from '../../../src/hooks/useBreadcrumbSegments';

const page = { id: 4, parent: 0, title: { raw: 'Workspace' } };
const collection = { id: 10, parent: 4, title: { raw: 'Invoices' } };
const row = {
	id: 50,
	parent: 0,
	crtxt_trait: [ 7 ],
	cortext_in_tree: false,
	title: { raw: 'INV-1' },
};
const term = { id: 7, slug: '10' };

const projects = { id: 1, parent: 0, title: { raw: 'Projects' } };
const people = { id: 2, parent: 0, title: { raw: 'People' } };

let lists;
let byId;
const getEntityRecord = jest.fn( ( kind, name, id ) => byId[ kind ]?.[ id ] );

function render( document, openedFromCollectionId = null ) {
	useEntityRecord.mockReturnValue( { record: document } );
	return renderHook( () =>
		useBreadcrumbSegments( document?.id ?? null, openedFromCollectionId )
	).result.current;
}

function labelsOf( items ) {
	return items.map( ( item ) => item.label );
}

beforeEach( () => {
	jest.clearAllMocks();
	lists = { ancestors: [], collections: [], terms: [] };
	byId = {
		postType: { 4: page, 10: collection, 50: row },
		taxonomy: { 7: term },
	};
	useEntityRecords.mockImplementation( ( kind, name, query ) => {
		if ( kind === 'taxonomy' ) {
			return { records: lists.terms };
		}
		return {
			records: query.cortext_collections
				? lists.collections
				: lists.ancestors,
		};
	} );
	useSelect.mockImplementation( ( mapSelect ) =>
		mapSelect( () => ( { getEntityRecord } ) )
	);
} );

describe( 'useBreadcrumbSegments', () => {
	it( 'builds the chain from the cached lists without fetching by id', () => {
		lists = {
			ancestors: [ page ],
			collections: [ collection ],
			terms: [ term ],
		};

		expect( labelsOf( render( row ).segments ) ).toEqual( [
			'Workspace',
			'Invoices',
			'INV-1',
		] );
		expect( getEntityRecord ).not.toHaveBeenCalled();
	} );

	it( 'waits for the ancestors before asking for one by id', () => {
		lists.ancestors = null;

		expect( labelsOf( render( row ).segments ) ).toEqual( [ 'INV-1' ] );
		expect( getEntityRecord ).not.toHaveBeenCalledWith(
			'postType',
			expect.anything(),
			expect.anything()
		);
	} );

	it( 'resolves ancestors missing from the cached lists by id', () => {
		expect( labelsOf( render( row ).segments ) ).toEqual( [
			'Workspace',
			'Invoices',
			'INV-1',
		] );
	} );

	it( 'reads fallback terms in view context, like the terms list', () => {
		render( row );

		expect( getEntityRecord ).toHaveBeenCalledWith(
			'taxonomy',
			'crtxt_trait',
			7,
			{ context: 'view' }
		);
	} );

	it( 'stops at the last ancestor that has loaded', () => {
		delete byId.postType[ 10 ];

		expect( labelsOf( render( row ).segments ) ).toEqual( [ 'INV-1' ] );
	} );

	describe( 'with traits', () => {
		beforeEach( () => {
			// Mirror term slug is the collection's post id.
			lists = {
				ancestors: [],
				collections: [ projects, people ],
				terms: [
					{ id: 11, slug: '1' },
					{ id: 22, slug: '2' },
				],
			};
		} );

		it( 'returns the collection as the parent for a single-collection row and offers no others', () => {
			const result = render( {
				id: 100,
				title: { raw: 'Ada' },
				crtxt_trait: [ 11 ],
				cortext_in_tree: false,
				parent: 0,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [
				'Projects',
				'Ada',
			] );
			expect( result.collections ).toEqual( [] );
		} );

		it( 'skips an unresolved membership when choosing the parent', () => {
			lists.terms = [
				{ id: 99, slug: '999' },
				{ id: 22, slug: '2' },
			];

			const result = render( {
				id: 100,
				title: { raw: 'Ada' },
				crtxt_trait: [ 99, 22 ],
				cortext_in_tree: false,
				parent: 0,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [
				'People',
				'Ada',
			] );
			expect( result.collections ).toEqual( [] );
		} );

		it( 'skips a trashed collection fetched by id', () => {
			lists.terms.push( { id: 33, slug: '3' } );
			byId.postType[ 3 ] = {
				id: 3,
				parent: 0,
				status: 'trash',
				title: { raw: 'Archive' },
			};

			const result = render( {
				id: 100,
				title: { raw: 'Ada' },
				crtxt_trait: [ 33, 22 ],
				cortext_in_tree: false,
				parent: 0,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [
				'People',
				'Ada',
			] );
			expect( result.collections ).toEqual( [] );
		} );

		it( 'skips an archived collection while another one is live', () => {
			lists.terms.push( { id: 55, slug: '5' } );
			byId.postType[ 5 ] = {
				id: 5,
				parent: 0,
				status: 'crtxt_archived',
				title: { raw: 'Old projects' },
			};

			const result = render( {
				id: 100,
				title: { raw: 'Ada' },
				crtxt_trait: [ 55, 11, 22 ],
				cortext_in_tree: false,
				parent: 0,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [ 'Ada' ] );
			expect( labelsOf( result.collections ) ).toEqual( [
				'People',
				'Projects',
			] );
		} );

		it( 'keeps the collection of a row retired together with it', () => {
			lists.terms.push( { id: 33, slug: '3' } );
			byId.postType[ 3 ] = {
				id: 3,
				parent: 0,
				status: 'trash',
				title: { raw: 'Old tasks' },
			};

			const result = render( {
				id: 100,
				title: { raw: 'Ada' },
				crtxt_trait: [ 33 ],
				cortext_in_tree: false,
				parent: 0,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [
				'Old tasks',
				'Ada',
			] );
			expect( result.collections ).toEqual( [] );
		} );

		const ada = {
			id: 100,
			title: { raw: 'Ada' },
			crtxt_trait: [ 11, 22 ],
			cortext_in_tree: false,
			parent: 0,
		};

		it( 'shows the item alone and offers its collections when it was opened from none of them', () => {
			const result = render( ada );

			// No arbitrary collection is chosen as the parent.
			expect( labelsOf( result.segments ) ).toEqual( [ 'Ada' ] );
			expect( labelsOf( result.collections ) ).toEqual( [
				'People',
				'Projects',
			] );
			expect(
				result.collections.some( ( item ) => item.isCurrent )
			).toBe( false );
		} );

		it( 'climbs into the collection the item was opened from', () => {
			const result = render( ada, 2 );

			expect( labelsOf( result.segments ) ).toEqual( [
				'People',
				'Ada',
			] );
			expect( result.segments[ 0 ].isContextCollection ).toBe( true );
			expect(
				result.collections.find( ( item ) => item.isCurrent )?.label
			).toBe( 'People' );
		} );

		it( 'ignores an opened-from collection the item is not in', () => {
			expect( labelsOf( render( ada, 999 ).segments ) ).toEqual( [
				'Ada',
			] );
		} );

		it( 'reopens the item from the collection picked in the menu', () => {
			const result = render( ada );

			result.collections
				.find( ( item ) => item.label === 'Projects' )
				.onClick();

			const { to, search } = mockNavigate.mock.calls[ 0 ][ 0 ];
			// The path stays, so a row opened from Trash or Archived stays there.
			expect( to ).toBe( '.' );
			expect( search( { view: 'x' } ) ).toEqual( {
				view: 'x',
				collection: 1,
				collectionRow: 100,
			} );
		} );

		it( 'climbs a tree page with traits through its parent pages, with no collection menu', () => {
			lists.ancestors = [ page ];
			const result = render( {
				id: 101,
				title: { raw: 'Reading list' },
				crtxt_trait: [ 11, 22 ],
				cortext_in_tree: true,
				parent: 4,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [
				'Workspace',
				'Reading list',
			] );
			expect( result.collections ).toEqual( [] );
		} );

		it( 'keeps the parent pages of a tree page with a single trait', () => {
			const result = render( {
				id: 102,
				title: { raw: 'Reading list' },
				crtxt_trait: [ 11 ],
				cortext_in_tree: true,
				parent: 4,
			} );

			expect( labelsOf( result.segments ) ).toEqual( [
				'Workspace',
				'Reading list',
			] );
		} );

		it( 'returns no segments or collections without a document', () => {
			const result = render( null );

			expect( result.segments ).toEqual( [] );
			expect( result.collections ).toEqual( [] );
		} );
	} );
} );

describe( 'useBreadcrumbSegments without a document', () => {
	it( 'requests no document until there is an ID', () => {
		useEntityRecord.mockReturnValue( { record: null } );
		const { rerender } = renderHook(
			( { id } ) => useBreadcrumbSegments( id ),
			{ initialProps: { id: null } }
		);
		const lastDocumentCall = () =>
			useEntityRecord.mock.calls
				.filter( ( [ , name ] ) => name === 'crtxt_document' )
				.at( -1 );

		expect( lastDocumentCall()[ 3 ] ).toEqual( { enabled: false } );

		rerender( { id: 10 } );

		expect( lastDocumentCall().slice( 2 ) ).toEqual( [
			10,
			{ enabled: true },
		] );
	} );
} );

describe( 'useBreadcrumbSegments for templates', () => {
	const rowTemplate = {
		id: 318,
		title: { raw: 'Bug report' },
		meta: {
			cortext_template_kind: 'row',
			cortext_template_collection_id: 10,
		},
	};

	function renderTemplateTrail( { template = null, templatesList = null } ) {
		useEntityRecord.mockImplementation( ( _kind, name, id ) => ( {
			record: name === 'crtxt_template' ? template : byId.postType[ id ],
		} ) );
		return renderHook( () =>
			useBreadcrumbSegments( template?.id ?? null, null, {
				postType: template ? 'crtxt_template' : null,
				templatesList,
			} )
		).result.current.segments;
	}

	it( "follows a row template's collection, then Templates and its title", () => {
		const segments = renderTemplateTrail( { template: rowTemplate } );

		expect( labelsOf( segments ) ).toEqual( [
			'Workspace',
			'Invoices',
			'Templates',
			'Bug report',
		] );
		expect( segments.at( -1 ).isCurrent ).toBe( true );

		// The collection and its templates list both lead somewhere.
		segments.at( -3 ).onClick();
		expect( mockNavigate ).toHaveBeenLastCalledWith( {
			to: '/$',
			params: { _splat: '10' },
		} );
		segments.at( -2 ).onClick();
		expect( mockNavigate ).toHaveBeenLastCalledWith( {
			to: '/$',
			params: { _splat: '10/templates' },
		} );
	} );

	it( 'puts a sidebar template under Templates alone', () => {
		const segments = renderTemplateTrail( {
			template: {
				id: 322,
				title: { raw: 'Project brief' },
				meta: { cortext_template_kind: 'page' },
			},
		} );

		expect( labelsOf( segments ) ).toEqual( [
			'Templates',
			'Project brief',
		] );
		segments[ 0 ].onClick();
		expect( mockNavigate ).toHaveBeenLastCalledWith( {
			to: '/$',
			params: { _splat: 'templates' },
		} );
	} );

	it( "ends a collection's templates list on Templates", () => {
		const segments = renderTemplateTrail( {
			templatesList: { collectionId: 10 },
		} );

		expect( labelsOf( segments ) ).toEqual( [
			'Workspace',
			'Invoices',
			'Templates',
		] );
		expect( segments.at( -1 ) ).toEqual(
			expect.objectContaining( { isCurrent: true, onClick: null } )
		);
		expect( segments.at( -2 ).onClick ).toEqual( expect.any( Function ) );
	} );
} );
