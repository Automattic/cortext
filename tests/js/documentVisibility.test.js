import {
	hiddenCount,
	personTags,
	visibilityLabel,
	visibilitySummary,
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

describe( 'visibilitySummary', () => {
	it( 'says a published document is public', () => {
		expect( visibilitySummary( { isPublic: true } ).isPublic ).toBe( true );
	} );

	it( 'says a row is public through the collections that show it', () => {
		const summary = visibilitySummary( {
			isPublic: false,
			publicThrough: [ { id: 4, title: 'Books' } ],
		} );
		expect( summary.isPublic ).toBe( true );
		expect( summary.text ).toContain( 'as a row of Books' );
	} );

	it( 'says a document nobody publishes is private', () => {
		const summary = visibilitySummary( {
			isPublic: false,
			publicThrough: [],
		} );
		expect( summary.isPublic ).toBe( false );
		expect( summary.text ).toContain( 'only these people' );
	} );
} );

describe( 'visibilityLabel', () => {
	it( 'names each way the web sees a document', () => {
		expect( visibilityLabel( { visibility: 'public' } ) ).toBe( 'Public' );
		expect(
			visibilityLabel( {
				visibility: 'through',
				through: [
					{ id: 4, title: 'Books' },
					{ id: 5, title: 'Films' },
				],
			} )
		).toBe( 'Public as a row of Books, Films' );
		expect( visibilityLabel( { visibility: 'private' } ) ).toBe(
			'Private'
		);
	} );
} );
