import {
	commandMatch,
	initialsOf,
	rankCommands,
	splitDocuments,
} from '../../../src/components/paletteRanking';

const command = ( label, extra ) => ( {
	name: label,
	label,
	category: 'view',
	...extra,
} );

describe( 'initialsOf', () => {
	it( 'takes them with and without the small words', () => {
		expect( initialsOf( 'Go to Trash' ) ).toEqual( [ 'gtt', 'gt' ] );
		expect( initialsOf( 'Go to the graph' ) ).toEqual( [ 'gttg', 'gg' ] );
		expect( initialsOf( 'New document…' ) ).toContain( 'nd' );
	} );

	it( 'ignores accents and punctuation', () => {
		expect( initialsOf( 'Añadir “Álbum”…' ) ).toContain( 'aa' );
	} );

	it( 'gives none to a single word', () => {
		expect( initialsOf( 'Duplicate' ) ).toEqual( [] );
	} );
} );

describe( 'commandMatch', () => {
	it( 'needs all the initials', () => {
		const share = command( 'Who can see this document?' );
		expect( commandMatch( share, 'wcsd' ) ).toBe( 'initials' );
		expect( commandMatch( share, 'wcs' ) ).toBeNull();
	} );

	it( 'matches the start of words and keywords, not letters inside them', () => {
		const dark = command( 'Color scheme: Dark', {
			keywords: [ 'switch to dark mode' ],
		} );
		expect( commandMatch( dark, 'dark mo' ) ).toBe( 'words' );
		expect( commandMatch( dark, 'ark' ) ).toBeNull();
	} );

	it( 'matches the whole name, ellipsis or not', () => {
		expect( commandMatch( command( 'Rename…' ), 'rename' ) ).toBe(
			'exact'
		);
	} );
} );

describe( 'commands that remove or expose something', () => {
	it.each( [
		[ 'trash', 'Move to Trash' ],
		[ 'archive', 'Send to archive' ],
		[ 'publish', 'Make public' ],
		[ 'unpublish', 'Stop publishing' ],
		[ 'remove-icon', 'Remove icon' ],
		[ 'remove-cover', 'Remove cover' ],
		[ 'favorite', 'Remove from favorites' ],
	] )( 'needs the name typed for %s', ( action, label ) => {
		const guarded = command( label, {
			name: `cortext/action/${ action }`,
		} );
		for ( const initials of initialsOf( label ) ) {
			expect( commandMatch( guarded, initials ) ).toBeNull();
		}
		expect( commandMatch( guarded, label.slice( 0, 2 ) ) ).toBeNull();
		expect( commandMatch( guarded, label.slice( 0, 4 ) ) ).toBe( 'words' );
		expect( commandMatch( guarded, label ) ).toBe( 'exact' );
	} );

	it( 'finds one by a whole name of two letters', () => {
		const trash = command( '删除', { name: 'cortext/action/trash' } );
		expect( commandMatch( trash, '删除' ) ).toBe( 'exact' );
	} );
} );

describe( 'rankCommands', () => {
	it( 'puts initials first, and places before what changes a document', () => {
		const labels = ( search, commands ) =>
			rankCommands( commands, search ).map(
				( entry ) => entry.command.label
			);
		const commands = [
			command( 'Get this', { category: 'edit' } ),
			command( 'Give tea', { category: 'action' } ),
			command( 'Go to Trash' ),
		];

		expect( labels( 'gt', commands ) ).toEqual( [
			'Go to Trash',
			'Give tea',
			'Get this',
		] );
		expect( labels( 'gt', [ ...commands ].reverse() ) ).toEqual( [
			'Go to Trash',
			'Give tea',
			'Get this',
		] );
	} );
} );

describe( 'everyday words', () => {
	const labels = ( search, commands ) =>
		rankCommands( commands, search ).map(
			( entry ) => entry.command.label
		);

	it( 'puts a new document before anything else that is new', () => {
		const commands = [
			[ 'new-collection', 'New collection…' ],
			[ 'new-collection-inside', 'New collection inside…' ],
			[ 'new-document-inside', 'New document inside…' ],
			[ 'new-document', 'New document…' ],
		].map( ( [ name, label ] ) =>
			command( label, {
				name: `cortext/action/${ name }`,
				category: 'action',
			} )
		);

		expect( labels( 'new', commands )[ 0 ] ).toBe( 'New document…' );
		expect( labels( 'new collection', commands )[ 0 ] ).toBe(
			'New collection…'
		);
	} );

	it( 'finds moving to Trash by "delete", after going there', () => {
		const commands = [
			command( 'Move to Trash', {
				name: 'cortext/action/trash',
				category: 'edit',
				keywords: [ 'delete' ],
			} ),
			command( 'Go to Trash', { keywords: [ 'deleted' ] } ),
		];

		expect( labels( 'delete', commands ) ).toEqual( [
			'Go to Trash',
			'Move to Trash',
		] );
		expect( labels( 'de', commands ) ).toEqual( [ 'Go to Trash' ] );
	} );
} );

describe( 'splitDocuments', () => {
	const documents = [
		{ id: 1, title: 'Notes on GT' },
		{ id: 2, title: 'GT racing' },
		{ id: 3, title: 'gt' },
	];
	const ids = ( list ) => list.map( ( { id } ) => id );

	it( 'keeps only the document with that name above initials', () => {
		const { before, after, hasExact } = splitDocuments(
			documents,
			'gt',
			'initials'
		);
		expect( ids( before ) ).toEqual( [ 3 ] );
		expect( ids( after ) ).toEqual( [ 1, 2 ] );
		expect( hasExact ).toBe( true );
	} );

	it( 'keeps titles that start with the search above other commands', () => {
		const { before } = splitDocuments( documents, 'gt', 'words' );
		expect( ids( before ) ).toEqual( [ 2, 3 ] );
	} );
} );
