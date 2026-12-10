import { defaultParseSearch } from '@tanstack/react-router';

import {
	carryPinnedPeek,
	formatPeekParam,
	lastPeek,
	parsePeekParam,
	setPinnedPeekCarry,
	stringifySearch,
	withPeeks,
	withoutPeeks,
} from '../../../src/router/peekSearch';

describe( 'parsePeekParam', () => {
	it( 'reads one peek', () => {
		expect( parsePeekParam( 'side:launch-plan-838' ) ).toEqual( [
			{ mode: 'side', uri: 'launch-plan-838' },
		] );
	} );

	it( 'reads a centered peek as the modal mode', () => {
		expect( parsePeekParam( 'center:838' ) ).toEqual( [
			{ mode: 'modal', uri: '838' },
		] );
	} );

	it( 'reads repeated peeks in order, and the last one wins', () => {
		const peeks = parsePeekParam( [ 'side:a-1', 'center:b-2' ] );
		expect( peeks ).toEqual( [
			{ mode: 'side', uri: 'a-1' },
			{ mode: 'modal', uri: 'b-2' },
		] );
		expect( lastPeek( peeks ) ).toEqual( { mode: 'modal', uri: 'b-2' } );
	} );

	it( 'keeps colons inside the URI', () => {
		expect( parsePeekParam( 'side:a:b-3' ) ).toEqual( [
			{ mode: 'side', uri: 'a:b-3' },
		] );
	} );

	it( 'skips values that are not a peek', () => {
		expect(
			parsePeekParam( [
				'launch-plan-838',
				'full:launch-plan-838',
				'modal:launch-plan-838',
				'sideways:launch-plan-838',
				'side:',
				838,
				null,
				'center:ok-1',
			] )
		).toEqual( [ { mode: 'modal', uri: 'ok-1' } ] );
		expect( parsePeekParam( undefined ) ).toEqual( [] );
		expect( lastPeek( parsePeekParam( undefined ) ) ).toBeNull();
	} );
} );

describe( 'formatPeekParam', () => {
	it( 'writes nothing, one value, or a list', () => {
		expect( formatPeekParam( [] ) ).toBeUndefined();
		expect( formatPeekParam( [ { mode: 'modal', uri: 'a-1' } ] ) ).toBe(
			'center:a-1'
		);
		expect(
			formatPeekParam( [
				{ mode: 'side', uri: 'a-1' },
				{ mode: 'modal', uri: 'b-2' },
			] )
		).toEqual( [ 'side:a-1', 'center:b-2' ] );
	} );

	it( 'leaves out peeks without an address or a peek mode', () => {
		expect(
			formatPeekParam( [
				{ mode: 'full', uri: 'a-1' },
				{ mode: 'side', uri: '' },
			] )
		).toBeUndefined();
	} );

	it( 'keeps the key when clearing, and the other params', () => {
		const next = withoutPeeks( { peek: 'side:a-1', collection: 7 } );
		expect( next ).toEqual( { collection: 7 } );
		expect( Object.hasOwn( next, 'peek' ) ).toBe( true );
		expect(
			withPeeks( { collection: 7 }, [ { mode: 'side', uri: 'a-1' } ] )
		).toEqual( { collection: 7, peek: 'side:a-1' } );
	} );
} );

describe( 'stringifySearch', () => {
	it( 'repeats the parameter once per peek, in order', () => {
		const search = {
			collection: 7,
			peek: [ 'side:a-1', 'center:b-2' ],
		};
		const href = stringifySearch( search );
		expect( href ).toBe(
			'?collection=7&peek=side%3Aa-1&peek=center%3Ab-2'
		);
		expect( defaultParseSearch( href ) ).toEqual( search );
	} );

	it( 'round-trips one peek and none', () => {
		expect(
			defaultParseSearch( stringifySearch( { peek: 'side:a-1' } ) )
		).toEqual( { peek: 'side:a-1' } );
		expect( stringifySearch( { peek: undefined } ) ).toBe( '' );
		expect( stringifySearch( { collection: 7, peek: undefined } ) ).toBe(
			'?collection=7'
		);
	} );
} );

describe( 'carryPinnedPeek', () => {
	afterEach( () => setPinnedPeekCarry( false ) );

	const run = ( search, next ) =>
		carryPinnedPeek( { search, next: () => next } );

	it( 'carries a pinned side peek to a navigation that drops it', () => {
		setPinnedPeekCarry( true );
		expect( run( { peek: 'side:a-1' }, {} ) ).toEqual( {
			peek: 'side:a-1',
		} );
	} );

	it( 'leaves the peek behind when it is not pinned', () => {
		expect( run( { peek: 'side:a-1' }, {} ) ).toEqual( {} );
	} );

	it( 'only carries side peeks', () => {
		setPinnedPeekCarry( true );
		expect( run( { peek: 'center:a-1' }, {} ) ).toEqual( {} );
	} );

	it( 'respects a navigation that sets the peek itself', () => {
		setPinnedPeekCarry( true );
		expect( run( { peek: 'side:a-1' }, withoutPeeks( {} ) ) ).toEqual(
			withoutPeeks( {} )
		);
		expect( run( { peek: 'side:a-1' }, { peek: 'side:b-2' } ) ).toEqual( {
			peek: 'side:b-2',
		} );
	} );
} );
