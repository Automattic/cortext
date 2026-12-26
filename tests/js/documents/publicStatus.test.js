import {
	isSeenByVisitors,
	rowDifference,
	stillPublicMessages,
	untitledPublishWarning,
	visibilityDescription,
	visibilityLabel,
	visibilityOf,
} from '../../../src/documents/publicStatus';

const GIFTS = { id: 1, title: 'Gifts', path: 'gifts-1', public: true };
const WISHES = { id: 2, title: 'Wishes', path: 'wishes-2', public: true };
const KITCHEN = { id: 3, title: 'Kitchen', path: 'kitchen-3', public: false };

function record( status, places = {}, title = 'Moka pot' ) {
	return {
		id: 9,
		status,
		title: { raw: title },
		cortext_public_places: { in: [], shows: [], ...places },
	};
}

const label = ( ...args ) =>
	visibilityLabel( visibilityOf( record( ...args ) ) );

describe( 'visibilityLabel', () => {
	it.each( [
		[ 'a private document', [ 'private' ], 'Private' ],
		[ 'a published document', [ 'publish' ], 'Public' ],
		[
			'a row of a public collection',
			[ 'private', { in: [ GIFTS, KITCHEN ] } ],
			'Public through Gifts',
		],
		[
			'a row of two public collections',
			[ 'private', { in: [ GIFTS, WISHES ] } ],
			'Public through 2 collections',
		],
		[
			'a published row of a public collection',
			[ 'publish', { in: [ GIFTS ] } ],
			'Public',
		],
		[
			'a row of a private collection',
			[ 'private', { in: [ KITCHEN ] } ],
			'Private',
		],
		[
			'a new row of a public collection',
			[ 'private', { in: [ GIFTS ] }, '' ],
			'Public through Gifts',
		],
		[
			'a row with only spaces for a title',
			[ 'private', { in: [ GIFTS ] }, '  ' ],
			'Public through Gifts',
		],
		[
			'an unnamed draft of a public collection',
			[ 'draft', { in: [ GIFTS ] }, '' ],
			'Private until it has a title',
		],
		[ 'a draft', [ 'draft' ], 'Private' ],
		[ 'an untitled document', [ 'draft', {}, '' ], 'Private' ],
		[
			'an archived row of a public collection',
			[ 'crtxt_archived', { in: [ GIFTS ] } ],
			'Private',
		],
		[
			'a trashed row of a public collection',
			[ 'trash', { in: [ GIFTS ] } ],
			'Private',
		],
	] )( 'says how %s is', ( name, args, expected ) => {
		expect( label( ...args ) ).toBe( expected );
	} );
} );

describe( 'rowDifference', () => {
	const mark = ( collection, ...args ) => {
		const difference = rowDifference( record( ...args ), collection.id );
		return difference && visibilityLabel( difference );
	};

	it( 'says nothing when a row is like its collection', () => {
		expect( mark( GIFTS, 'private', { in: [ GIFTS ] } ) ).toBeNull();
		expect( mark( GIFTS, 'publish', { in: [ GIFTS ] } ) ).toBeNull();
		expect( mark( GIFTS, 'private', { in: [ GIFTS ] }, '' ) ).toBeNull();
		expect( mark( KITCHEN, 'private', { in: [ KITCHEN ] } ) ).toBeNull();
		expect( mark( KITCHEN, 'draft', { in: [ KITCHEN ] }, '' ) ).toBeNull();
	} );

	it( 'marks a public row of a private collection', () => {
		expect( mark( KITCHEN, 'publish', { in: [ KITCHEN ] } ) ).toBe(
			'Public'
		);
		expect( mark( KITCHEN, 'private', { in: [ GIFTS, KITCHEN ] } ) ).toBe(
			'Public through Gifts'
		);
	} );

	it( 'marks a row visitors do not see in a public collection', () => {
		expect( mark( GIFTS, 'draft', { in: [ GIFTS ] }, '' ) ).toBe(
			'Private until it has a title'
		);
		expect( mark( GIFTS, 'crtxt_archived', { in: [ GIFTS ] } ) ).toBe(
			'Private'
		);
	} );

	it( 'says nothing about a row that came without its collections', () => {
		expect( rowDifference( { id: 9, status: 'private' }, 1 ) ).toBeNull();
	} );
} );

describe( 'stillPublicMessages', () => {
	it( 'names what stays public after unpublishing', () => {
		expect(
			stillPublicMessages(
				visibilityOf(
					record( 'private', {
						in: [ GIFTS ],
						shows: [ WISHES, KITCHEN ],
					} )
				)
			)
		).toEqual( [
			'Visitors still see its title and properties in Gifts.',
			'The collection it shows is still public: Wishes.',
		] );
	} );

	it( 'does not talk of a title the row lacks', () => {
		expect(
			stillPublicMessages(
				visibilityOf( record( 'private', { in: [ GIFTS ] }, '' ) )
			)
		).toEqual( [ 'Visitors still see it as “(untitled)” in Gifts.' ] );
	} );

	it( 'says nothing when nothing stays public', () => {
		expect(
			stillPublicMessages(
				visibilityOf( record( 'private', { shows: [ KITCHEN ] } ) )
			)
		).toEqual( [] );
	} );
} );

describe( 'untitledPublishWarning', () => {
	const warn = ( slug, places ) => {
		const untitled = { ...record( 'private', places, '' ), slug };
		return untitledPublishWarning( visibilityOf( untitled ), untitled );
	};

	it.each( [ '', '97-2' ] )( 'mentions the number for “%s”', ( slug ) => {
		expect( warn( slug, {} ) ).toContain( 'its address will use a number' );
	} );

	it( 'leaves out the address of one that had a title before', () => {
		expect( warn( 'tea-set', {} ) ).toBe(
			"It has no title. If you publish it now, its page won't show one."
		);
	} );
} );

describe( 'visibilityDescription', () => {
	const describeIt = ( options, ...args ) =>
		visibilityDescription( visibilityOf( record( ...args ) ), {
			status: args[ 0 ],
			...options,
		} ).join( ' ' );

	it( 'says what visitors see and what they do not', () => {
		const text = describeIt( {}, 'private', { in: [ GIFTS ] } );
		expect( text ).toBe(
			"Public through the collection Gifts. Visitors can see its title and properties there, but can't open it. Its text stays private. To make it private, take it out of Gifts or make Gifts private."
		);
		expect(
			describeIt( {}, 'private', { in: [ GIFTS, WISHES ] } )
		).toContain( 'Public through these collections: Gifts, Wishes.' );
	} );

	it( 'says visitors see a row without a title', () => {
		expect( describeIt( {}, 'private', { in: [ GIFTS ] }, '' ) ).toContain(
			"Visitors can see it there as “(untitled)”, with its properties, but can't open it."
		);
	} );

	it( 'names every public collection of a published row', () => {
		expect(
			describeIt( {}, 'publish', { in: [ GIFTS, WISHES ] } )
		).toContain(
			'They can also see its title and properties in Gifts, Wishes.'
		);
	} );

	it( 'says a password is needed', () => {
		expect( describeIt( { hasPassword: true }, 'publish' ) ).toContain(
			'need its password'
		);
	} );

	it( 'warns that publishing also publishes the collections it shows', () => {
		expect(
			describeIt( {}, 'private', { shows: [ GIFTS, KITCHEN ] } )
		).toBe(
			"Can't see it The collection it shows is still public: Gifts. Publishing it also publishes the collection it shows, with its documents: Kitchen."
		);
	} );

	it( 'does not talk of the title of a published document without one', () => {
		expect(
			describeIt(
				{ hasPassword: true },
				'publish',
				{ in: [ GIFTS ] },
				''
			)
		).toBe(
			'Public. Visitors can open it, and need its password to read it. They can also see it as “(untitled)” in Gifts.'
		);
	} );

	it( 'says which collections go public with an untitled draft', () => {
		expect(
			describeIt( {}, 'draft', { in: [ GIFTS ], shows: [ KITCHEN ] }, '' )
		).toBe(
			"Can't see it Once it has a title, visitors see it in Gifts. Publishing it also publishes the collection it shows, with its documents: Kitchen."
		);
	} );

	it.each( [
		[ 'trash', "Can't see documents in Trash" ],
		[ 'crtxt_archived', "Can't see archived documents" ],
	] )( 'explains %s', ( status, expected ) => {
		expect( describeIt( {}, status, { in: [ GIFTS ] } ) ).toBe( expected );
	} );
} );

describe( 'a collection without a page of its own', () => {
	const SHOP = { id: 4, title: 'Shop', path: 'shop-4' };

	it( 'is public through the documents that show it', () => {
		const one = visibilityOf( record( 'publish', { pages: [ SHOP ] } ) );
		expect( isSeenByVisitors( one ) ).toBe( true );
		expect( visibilityLabel( one ) ).toBe( 'Public through Shop' );
		expect(
			visibilityDescription( one, {
				status: 'publish',
				isCollection: true,
			} )
		).toEqual( [
			'Public through the document Shop.',
			'Visitors can see it there, but it has no page of its own.',
			'To make it private, take it out of Shop or make Shop private.',
		] );
		expect(
			label( 'publish', { pages: [ SHOP, { ...SHOP, id: 5 } ] } )
		).toBe( 'Public through 2 documents' );
	} );

	it( 'is private once no public document shows it', () => {
		const none = visibilityOf( record( 'publish', { pages: [] } ) );
		expect( isSeenByVisitors( none ) ).toBe( false );
		expect( visibilityLabel( none ) ).toBe( 'Private' );
	} );
} );
