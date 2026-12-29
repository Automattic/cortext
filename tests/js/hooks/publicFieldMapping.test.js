import { fireEvent, render, screen } from '@testing-library/react';
import { filterSortAndPaginate } from '@wordpress/dataviews/wp';

import { filterSortAndPaginateWithGroups } from '../../../src/components/groupedFilters';
import { buildPublicFields } from '../../../src/hooks/publicFieldMapping';

describe( 'buildPublicFields', () => {
	it( 'calls the title what the collection calls it', () => {
		const titleOf = ( name ) =>
			buildPublicFields( [], name ).find( ( { id } ) => id === 'title' );

		expect( titleOf( 'Recipe' ).label ).toBe( 'Recipe' );
		expect( titleOf( '' ).label ).toBe( 'Title' );
		expect( titleOf( undefined ).label ).toBe( 'Title' );
	} );

	it( 'exposes files by filename and leaves them out of search and filters', () => {
		const [ , files ] = buildPublicFields( [
			{ id: 44, label: 'Attachments', type: 'files', options: null },
		] ).filter( ( field ) => [ 'title', 'field-44' ].includes( field.id ) );

		const item = {
			meta: {
				'field-44': [
					{
						id: 1,
						url: 'https://example.test/a.pdf',
						filename: 'a.pdf',
					},
				],
			},
		};
		expect( files ).toEqual(
			expect.objectContaining( {
				type: 'array',
				enableGlobalSearch: false,
				filterBy: false,
			} )
		);
		expect( files.getValue( { item } ) ).toEqual( [ 'a.pdf' ] );
	} );

	it( 'tells a Status from a select for the board', () => {
		const [ status, select ] = buildPublicFields( [
			{ id: 1, label: 'Status', type: 'select', statusGroups: true },
			{ id: 2, label: 'Priority', type: 'select', statusGroups: false },
		] ).filter( ( field ) =>
			[ 'field-1', 'field-2' ].includes( field.id )
		);

		expect( status.cortextFieldType ).toBe( 'select' );
		expect( status.cortextOptionGroups ).toHaveLength( 3 );
		expect( select.cortextOptionGroups ).toEqual( [] );
	} );

	it( 'adds a card preview field for each files property', () => {
		const fields = buildPublicFields( [
			{ id: 44, label: 'Attachments', type: 'files', options: null },
		] );

		expect(
			fields.find( ( field ) => field.id === 'preview-field-44' )
		).toEqual(
			expect.objectContaining( {
				type: 'media',
				label: 'Attachments preview',
			} )
		);
	} );

	it( 'marks public text-like fields as searchable', () => {
		const fields = buildPublicFields( [
			{ id: 11, label: 'Notes', type: 'text', options: null },
			{ id: 22, label: 'Author', type: 'relation', options: null },
			{ id: 33, label: 'Score', type: 'number', options: null },
		] );

		expect( fields.find( ( field ) => field.id === 'title' ) ).toEqual(
			expect.objectContaining( { enableGlobalSearch: true } )
		);
		expect( fields.find( ( field ) => field.id === 'field-11' ) ).toEqual(
			expect.objectContaining( { enableGlobalSearch: true } )
		);
		expect( fields.find( ( field ) => field.id === 'field-22' ) ).toEqual(
			expect.objectContaining( { enableGlobalSearch: true } )
		);
		expect( fields.find( ( field ) => field.id === 'field-33' ) ).toEqual(
			expect.objectContaining( { enableGlobalSearch: false } )
		);
	} );

	it( 'searches public custom text fields in the local DataViews pass', () => {
		const fields = buildPublicFields( [
			{ id: 11, label: 'Notes', type: 'text', options: null },
		] );

		const { data } = filterSortAndPaginate(
			[
				{
					id: 1,
					title: { rendered: 'Alpha' },
					meta: { 'field-11': 'needle in the notes' },
				},
				{
					id: 2,
					title: { rendered: 'Needle title' },
					meta: { 'field-11': 'plain notes' },
				},
				{
					id: 3,
					title: { rendered: 'Gamma' },
					meta: { 'field-11': 'plain notes' },
				},
			],
			{ search: 'needle' },
			fields
		);

		expect( data.map( ( item ) => item.id ) ).toEqual( [ 1, 2 ] );
	} );

	it( 'uses editor-like public filter operators for text fields', () => {
		const fields = buildPublicFields( [
			{ id: 11, label: 'Notes', type: 'text', options: null },
		] );
		const notes = fields.find( ( field ) => field.id === 'field-11' );

		expect( notes.filterBy ).toEqual( {
			operators: [
				'is',
				'isNot',
				'contains',
				'notContains',
				'startsWith',
			],
		} );

		const { data } = filterSortAndPaginate(
			[
				{ id: 1, meta: { 'field-11': 'needle in the notes' } },
				{ id: 2, meta: { 'field-11': 'plain notes' } },
			],
			{
				filters: [
					{
						field: 'field-11',
						operator: 'contains',
						value: 'needle',
					},
				],
			},
			fields
		);

		expect( data.map( ( item ) => item.id ) ).toEqual( [ 1 ] );
	} );

	it( 'uses native number filters in the public client pass', () => {
		const fields = buildPublicFields( [
			{ id: 33, label: 'Score', type: 'number', options: null },
		] );
		const scoreField = fields.find( ( field ) => field.id === 'field-33' );

		expect( scoreField.type ).toBe( 'number' );
		expect(
			scoreField.getValue( {
				item: { meta: { 'field-33': '5' } },
			} )
		).toBe( 5 );

		const { data } = filterSortAndPaginate(
			[
				{ id: 1, meta: { 'field-33': '5' } },
				{ id: 2, meta: { 'field-33': '7' } },
			],
			{
				filters: [
					{
						field: 'field-33',
						operator: 'greaterThan',
						value: 5,
					},
				],
			},
			fields
		);

		expect( data.map( ( item ) => item.id ) ).toEqual( [ 2 ] );
	} );

	it( 'uses the native URL field type', () => {
		const fields = buildPublicFields( [
			{ id: 44, label: 'Website', type: 'url', options: null },
		] );

		expect( fields.find( ( field ) => field.id === 'field-44' ).type ).toBe(
			'url'
		);
	} );

	it( 'shows a link by its title, after the site’s icon when it loads', () => {
		const item = {
			meta: {
				'field-44': 'https://www.example.com/a',
				'url-title-44': {
					url: 'https://www.example.com/a',
					title: 'A page',
					icon: 'https://www.example.com/icon.png',
				},
			},
		};
		const renderLink = ( fullAddress, meta = item.meta ) => {
			const [ field ] = buildPublicFields( [
				{ id: 44, label: 'Website', type: 'url', fullAddress },
			] ).filter( ( { id } ) => id === 'field-44' );
			return render( field.render( { item: { meta } } ) ).container;
		};

		expect( renderLink( false ).innerHTML ).toContain( '>A page<' );
		const container = renderLink( false );
		const icon = container.querySelector( 'img' );
		expect( icon ).toHaveAttribute( 'loading', 'lazy' );
		expect( icon ).toHaveAttribute( 'referrerpolicy', 'no-referrer' );
		fireEvent.error( icon );
		expect( container.querySelector( 'img, svg' ) ).toBeNull();
		expect(
			renderLink( false, { 'field-44': item.meta[ 'field-44' ] } )
				.textContent
		).toBe( 'example.com/a' );
		expect( renderLink( true ).textContent ).toBe(
			'https://www.example.com/a'
		);
	} );

	it( 'filters a published Status by group', () => {
		const fields = buildPublicFields( [
			{
				id: 55,
				label: 'Status',
				type: 'select',
				options: JSON.stringify( [
					{ value: 'todo', label: 'Todo', group: 'todo' },
					{ value: 'shipped', label: 'Shipped', group: 'done' },
				] ),
			},
		] );
		const result = filterSortAndPaginateWithGroups(
			[
				{ id: 1, meta: { 'field-55': 'todo' } },
				{ id: 2, meta: { 'field-55': 'shipped' } },
			],
			{
				filters: [
					{
						field: 'field-55',
						operator: 'isNone',
						value: [ 'group:done' ],
					},
				],
			},
			fields
		);

		expect( result.data.map( ( row ) => row.id ) ).toEqual( [ 1 ] );
	} );

	it( 'renders public select values with their saved label and color', () => {
		const fields = buildPublicFields( [
			{
				id: 55,
				label: 'Status',
				type: 'select',
				options: JSON.stringify( [
					{
						value: 'in-progress',
						label: 'In progress',
						color: '#f0c36d',
					},
				] ),
			},
		] );
		const status = fields.find( ( field ) => field.id === 'field-55' );
		const rendered = status.render( {
			item: { meta: { 'field-55': 'in-progress' } },
		} );

		expect( rendered.props ).toEqual(
			expect.objectContaining( {
				label: 'In progress',
				color: '#f0c36d',
			} )
		);
	} );

	it( 'links titles and related documents only to web addresses', () => {
		const link = 'mailto:someone@example.com';
		const fields = buildPublicFields( [
			{ id: 77, label: 'Related', type: 'relation' },
		] );
		const item = {
			title: { rendered: 'Sub-items' },
			link,
			meta: { 'field-77': [ { id: 7, title: { raw: '0.9' }, link } ] },
		};

		render(
			<>
				{ fields
					.find( ( { id } ) => id === 'title' )
					.render( { item } ) }
				{ fields
					.find( ( { id } ) => id === 'field-77' )
					.render( { item } ) }
			</>
		);

		expect( screen.getByText( /Sub-items/ ) ).toBeInTheDocument();
		expect( screen.getByText( '0.9' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'link' ) ).toBeNull();
	} );

	it( 'links titles and related documents only where readers can open them', () => {
		const fields = buildPublicFields( [
			{ id: 22, label: 'Milestone', type: 'relation', options: null },
		] );
		const title = fields.find( ( field ) => field.id === 'title' );
		const milestone = fields.find( ( field ) => field.id === 'field-22' );
		const item = {
			id: 1,
			title: { rendered: 'Sub-items' },
			link: 'https://example.com/cortext/sub-items/',
			meta: {
				'field-22': [
					{
						id: 7,
						title: { raw: '0.9' },
						link: 'https://example.com/cortext/0-9/',
					},
					{ id: 8, title: { raw: '1.0' }, link: '' },
				],
			},
		};

		render(
			<>
				{ title.render( { item } ) }
				{ milestone.render( { item } ) }
			</>
		);

		expect(
			screen.getByRole( 'link', { name: 'Sub-items' } )
		).toHaveAttribute( 'href', 'https://example.com/cortext/sub-items/' );
		expect( screen.getByRole( 'link', { name: '0.9' } ) ).toHaveAttribute(
			'href',
			'https://example.com/cortext/0-9/'
		);
		expect( screen.queryByRole( 'link', { name: '1.0' } ) ).toBeNull();
		expect( screen.getByText( '1.0' ) ).toBeInTheDocument();
		// Readers get no icon for a document they can't open.
		expect(
			document.querySelectorAll( '.cortext-relation-icon' )
		).toHaveLength( 1 );
		// Rows without a page stay plain text.
		const { container } = render(
			title.render( { item: { title: { rendered: 'Draft' } } } )
		);
		expect( container.innerHTML ).toBe( 'Draft' );
	} );

	it( 'shows a document icon before its title, outside the link', () => {
		const title = buildPublicFields( [] ).find(
			( field ) => field.id === 'title'
		);
		const { container } = render(
			title.render( {
				item: {
					title: { rendered: 'Logo' },
					link: 'https://example.com/logo/',
					icon_url: 'https://example.com/logo.png',
					meta: { cortext_document_icon: '{"type":"image","id":5}' },
				},
			} )
		);

		const image = container.querySelector( 'img' );
		expect( image ).toHaveAttribute(
			'src',
			'https://example.com/logo.png'
		);
		expect( image.closest( '[aria-hidden="true"]' ) ).not.toBeNull();
		expect(
			screen.getByRole( 'link', { name: 'Logo' } )
		).not.toContainElement( image );
	} );
} );
