import { searchEmojis } from '../../../../src/components/palette/emojiSearch';

function emoji( id, name, keywords = [], native = id ) {
	return { id, name, keywords, skins: [ { native } ] };
}

const data = {
	categories: [
		{ id: 'people', emojis: [ 'grinning', 'heart_eyes', 'rocket_man' ] },
		{ id: 'travel', emojis: [ 'rocket', 'sun', 'no_skin' ] },
	],
	emojis: {
		grinning: emoji( 'grinning', 'Grinning Face', [ 'smile', 'happy' ] ),
		heart_eyes: emoji( 'heart_eyes', 'Smiling Face with Heart-Eyes', [
			'love',
		] ),
		rocket_man: emoji( 'rocket_man', 'Astronaut', [ 'space', 'rocket' ] ),
		rocket: emoji( 'rocket', 'Rocket', [ 'launch', 'space' ] ),
		sun: emoji( 'sun', 'Sun', [ 'weather', 'sunny' ] ),
		no_skin: { id: 'no_skin', name: 'Broken', keywords: [], skins: [] },
	},
};

const ids = ( results ) => results.map( ( result ) => result.id );

describe( 'searchEmojis', () => {
	it( 'lists the first emoji in the picker order when the search is empty', () => {
		expect( ids( searchEmojis( data, '', 2 ) ) ).toEqual( [
			'grinning',
			'heart_eyes',
		] );
		expect( ids( searchEmojis( data, '  ' ) ) ).toEqual( [
			'grinning',
			'heart_eyes',
			'rocket_man',
			'rocket',
			'sun',
		] );
	} );

	it( 'puts name matches before keyword matches', () => {
		expect( ids( searchEmojis( data, 'rock' ) ) ).toEqual( [
			'rocket_man',
			'rocket',
		] );
		expect( ids( searchEmojis( data, 'Rocket' ) ) ).toEqual( [
			'rocket_man',
			'rocket',
		] );
		expect( ids( searchEmojis( data, 'space' ) ) ).toEqual( [
			'rocket_man',
			'rocket',
		] );
		expect( ids( searchEmojis( data, 'astro' ) ) ).toEqual( [
			'rocket_man',
		] );
	} );

	it( 'ranks a word the name starts with above one it only contains', () => {
		expect( ids( searchEmojis( data, 'eyes' ) ) ).toEqual( [
			'heart_eyes',
		] );
		expect( ids( searchEmojis( data, 'inning' ) ) ).toEqual( [
			'grinning',
		] );
		expect( ids( searchEmojis( data, 'sun' ) ) ).toEqual( [ 'sun' ] );
	} );

	it( 'needs every word of the search to match', () => {
		expect( ids( searchEmojis( data, 'face heart' ) ) ).toEqual( [
			'heart_eyes',
		] );
		expect( ids( searchEmojis( data, 'face rocket' ) ) ).toEqual( [] );
	} );

	it( 'returns the name and the default skin, and stops at the limit', () => {
		expect( searchEmojis( data, 'rocket', 1 ) ).toEqual( [
			{ id: 'rocket_man', name: 'Astronaut', native: 'rocket_man' },
		] );
	} );
} );
