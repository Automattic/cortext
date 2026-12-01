import {
	hiddenCount,
	personTags,
} from '../../src/components/documentVisibility';

describe( 'personTags', () => {
	it( 'puts you first, then who created it', () => {
		expect( personTags( { isCurrentUser: true, isAuthor: true } ) ).toEqual(
			[ 'You', 'Created it' ]
		);
	} );

	it( 'has no tags for everyone else', () => {
		expect(
			personTags( { isCurrentUser: false, isAuthor: false } )
		).toEqual( [] );
	} );
} );

describe( 'hiddenCount', () => {
	it( 'counts the people the list leaves out', () => {
		expect( hiddenCount( { total: 15, users: new Array( 12 ) } ) ).toBe(
			3
		);
	} );

	it( 'never goes below zero', () => {
		expect( hiddenCount( { total: 2, users: new Array( 2 ) } ) ).toBe( 0 );
	} );
} );
