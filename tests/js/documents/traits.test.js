import {
	newPropertyScope,
	traitLabel,
	visibleTraits,
	withInheritedFrom,
} from '../../../src/documents/traits';

describe( 'visibleTraits', () => {
	it( 'shows only the live collections while the row lives somewhere', () => {
		const projects = { id: 1, title: 'Projects', active: true };
		const archived = { id: 2, title: 'Archived', active: false };

		expect( visibleTraits( [ projects, archived ] ) ).toEqual( [
			projects,
		] );
	} );

	it( 'shows every collection of a row retired together with them', () => {
		const collections = [
			{ id: 1, title: 'Projects', active: false },
			{ id: 2, title: 'People', active: false },
		];

		expect( visibleTraits( collections ) ).toEqual( collections );
	} );

	it( 'never shows a collection the user cannot read', () => {
		const projects = { id: 1, title: 'Projects', active: false };
		const hidden = { id: 2, active: true, readable: false };

		expect( visibleTraits( [ projects, hidden ] ) ).toEqual( [ projects ] );
	} );
} );

describe( 'withInheritedFrom', () => {
	it( 'names the trait that brings an inherited one', () => {
		const authors = { id: 1, title: 'Authors', implied_by: [] };
		const people = { id: 2, title: 'People', implied_by: [ 1 ] };

		expect( withInheritedFrom( [ authors, people ] ) ).toEqual( [
			authors,
			{ ...people, inheritedFrom: 'Authors' },
		] );
	} );

	it( 'names that trait by its singular name when it has one', () => {
		const authors = {
			id: 1,
			title: 'Authors',
			singular_name: 'Author',
			implied_by: [],
		};
		const people = { id: 2, title: 'People', implied_by: [ 1 ] };

		expect( withInheritedFrom( [ authors, people ] )[ 1 ] ).toEqual( {
			...people,
			inheritedFrom: 'Author',
		} );
	} );

	it( 'marks an inherited trait whose source the user cannot read', () => {
		const hidden = { id: 1, readable: false, implied_by: [] };
		const people = { id: 2, title: 'People', implied_by: [ 1 ] };

		expect( withInheritedFrom( [ hidden, people ] )[ 1 ] ).toEqual( {
			...people,
			inheritedFrom: '',
		} );
	} );
} );

describe( 'traitLabel', () => {
	it( 'uses the singular name of a collection that has one', () => {
		expect( traitLabel( 'Author', 'Authors' ) ).toBe( 'Author' );
	} );

	it( 'falls back to the title without a singular name', () => {
		expect( traitLabel( '', 'Musicians' ) ).toBe( 'Musicians' );
		expect( traitLabel( undefined, 'Musicians' ) ).toBe( 'Musicians' );
	} );

	it( 'treats a blank singular name as missing', () => {
		expect( traitLabel( '   ', 'Musicians' ) ).toBe( 'Musicians' );
	} );
} );

describe( 'newPropertyScope', () => {
	it( 'names the documents by the singular name', () => {
		expect( newPropertyScope( 'Author', 'Authors' ) ).toBe(
			'Every Author gets this property.'
		);
	} );

	it( 'falls back to the collection title without a singular name', () => {
		expect( newPropertyScope( ' ', 'Authors' ) ).toBe(
			'Every document in Authors gets this property.'
		);
	} );
} );
