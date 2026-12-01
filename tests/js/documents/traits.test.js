import {
	inheritedTraitReason,
	liveTraits,
	newPropertyScope,
	retiredCarrierIds,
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

	it( 'shows no retired collection on a page in the tree', () => {
		const archived = { id: 1, title: 'Projects', active: false };
		const trashed = { id: 2, title: 'People', active: false };

		expect( visibleTraits( [ archived, trashed ], true ) ).toEqual( [] );
	} );

	it( 'shows the live collections of a page in the tree', () => {
		const projects = { id: 1, title: 'Projects', active: true };
		const archived = { id: 2, title: 'Archived', active: false };

		expect( visibleTraits( [ projects, archived ], true ) ).toEqual( [
			projects,
		] );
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

	it( 'does not mark a trait that only archived or trashed ones bring', () => {
		const authors = {
			id: 1,
			title: 'Authors',
			active: false,
			implied_by: [],
		};
		const people = { id: 2, title: 'People', implied_by: [ 1 ] };

		expect( withInheritedFrom( [ authors, people ] )[ 1 ] ).toEqual(
			people
		);
	} );

	it( 'names the live trait to remove when another that brings it is archived', () => {
		const authors = {
			id: 1,
			title: 'Authors',
			singular_name: 'Author',
			active: false,
			implied_by: [],
		};
		const editors = {
			id: 3,
			title: 'Editors',
			singular_name: 'Editor',
			implied_by: [],
		};
		const people = { id: 2, title: 'People', implied_by: [ 1, 3 ] };

		expect(
			withInheritedFrom( [ authors, editors, people ] )[ 2 ]
		).toEqual( {
			...people,
			inheritedFrom: 'Editor',
		} );
	} );

	it( 'names a live trait further up through an archived one', () => {
		const novelists = {
			id: 4,
			title: 'Novelists',
			singular_name: 'Novelist',
			implied_by: [],
		};
		const authors = {
			id: 1,
			title: 'Authors',
			active: false,
			implied_by: [ 4 ],
		};
		const people = { id: 2, title: 'People', implied_by: [ 1 ] };

		expect(
			withInheritedFrom( [ novelists, authors, people ] )[ 2 ]
		).toEqual( {
			...people,
			inheritedFrom: 'Novelist',
		} );
	} );

	it( 'keeps marking the traits of a row retired with all of them', () => {
		const authors = {
			id: 1,
			title: 'Authors',
			singular_name: 'Author',
			active: false,
			implied_by: [],
		};
		const people = {
			id: 2,
			title: 'People',
			active: false,
			implied_by: [ 1 ],
		};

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

describe( 'liveTraits', () => {
	it( 'keeps only the live traits the user can read', () => {
		const projects = { id: 1, title: 'Projects', active: true };
		const archived = { id: 2, title: 'Archived', active: false };
		const hidden = { id: 3, active: true, readable: false };

		expect( liveTraits( [ projects, archived, hidden ] ) ).toEqual( [
			projects,
		] );
	} );
} );

describe( 'retiredCarrierIds', () => {
	it( 'has nothing to drop along with a trait of its own', () => {
		const people = { id: 2, active: true, implied_by: [] };

		expect( retiredCarrierIds( 2, [ people ] ) ).toEqual( [] );
	} );

	it( 'lists the retired traits that bring one, all the way up', () => {
		const people = { id: 2, active: true, implied_by: [ 3 ] };
		const authors = { id: 3, active: false, implied_by: [ 4 ] };
		const editors = { id: 4, active: false, implied_by: [] };

		expect(
			retiredCarrierIds( 2, [ people, authors, editors ] ).sort()
		).toEqual( [ 3, 4 ] );
	} );

	it.each( [
		[ 'live', { active: true } ],
		[ 'unreadable', { active: false, readable: false } ],
	] )( 'gives up when a trait in the chain is %s', ( _label, extra ) => {
		const people = { id: 2, active: true, implied_by: [ 3 ] };
		const authors = { id: 3, active: false, implied_by: [ 4 ] };
		const editors = { id: 4, implied_by: [], ...extra };

		expect( retiredCarrierIds( 2, [ people, authors, editors ] ) ).toBe(
			null
		);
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

describe( 'inheritedTraitReason', () => {
	it( 'names the trait to remove first', () => {
		expect( inheritedTraitReason( { inheritedFrom: 'Meeting' } ) ).toBe(
			'Inherited from Meeting. Remove Meeting first.'
		);
	} );

	it( 'says no more when the user cannot read that trait', () => {
		expect( inheritedTraitReason( { inheritedFrom: '' } ) ).toBe(
			'Inherited from another trait on this document.'
		);
	} );
} );
