import { defaultStringifySearch } from '@tanstack/react-router';

// The `peek` search parameter: one `<mode>:<uri>` value per peek, in the
// order they stack, as in `?p=/projects-12&peek=side:launch-plan-838`. The
// URI is the peek's full-screen address. Only the last peek opens for now.
export const PEEK_SEARCH_PARAM = 'peek';

// The address uses the interface's words; the peek uses its mode ids.
const MODE_BY_TOKEN = { side: 'side', center: 'modal' };
const TOKEN_BY_MODE = { side: 'side', modal: 'center' };

function parsePeekValue( value ) {
	if ( typeof value !== 'string' ) {
		return null;
	}
	const separator = value.indexOf( ':' );
	if ( separator < 0 ) {
		return null;
	}
	const token = value.slice( 0, separator );
	const uri = value.slice( separator + 1 );
	if ( ! Object.hasOwn( MODE_BY_TOKEN, token ) || ! uri ) {
		return null;
	}
	return { mode: MODE_BY_TOKEN[ token ], uri };
}

// Reads the parameter as TanStack hands it over: a string for one value, an
// array when it repeats. Values that don't parse are skipped.
export function parsePeekParam( value ) {
	const values = Array.isArray( value ) ? value : [ value ];
	return values.map( parsePeekValue ).filter( Boolean );
}

export function lastPeek( peeks ) {
	return peeks.length ? peeks[ peeks.length - 1 ] : null;
}

export function formatPeekParam( peeks ) {
	const values = peeks
		.filter( ( peek ) => TOKEN_BY_MODE[ peek?.mode ] && peek.uri )
		.map( ( { mode, uri } ) => `${ TOKEN_BY_MODE[ mode ] }:${ uri }` );
	if ( values.length === 0 ) {
		return undefined;
	}
	return values.length === 1 ? values[ 0 ] : values;
}

// Sets the peeks on a search object. The key stays even when there are none,
// so the pinned-peek carry below knows the navigation decided on its own.
export function withPeeks( search, peeks ) {
	return { ...search, [ PEEK_SEARCH_PARAM ]: formatPeekParam( peeks ) };
}

export function withoutPeeks( search ) {
	return withPeeks( search, [] );
}

// Drops the last peek, so the one under it opens again.
export function withoutLastPeek( search ) {
	return withPeeks(
		search,
		parsePeekParam( search?.[ PEEK_SEARCH_PARAM ] ).slice( 0, -1 )
	);
}

// TanStack writes arrays as JSON. Write each peek as its own `peek=` value
// instead, which TanStack's parser already reads back as an array.
export function stringifySearch( search ) {
	const { [ PEEK_SEARCH_PARAM ]: peek, ...rest } = search ?? {};
	const values = ( Array.isArray( peek ) ? peek : [ peek ] ).filter(
		( value ) => value !== undefined && value !== null
	);
	if ( values.length === 0 ) {
		return defaultStringifySearch( rest );
	}
	const params = new URLSearchParams(
		defaultStringifySearch( rest ).replace( /^\?/, '' )
	);
	values.forEach( ( value ) =>
		params.append( PEEK_SEARCH_PARAM, String( value ) )
	);
	return `?${ params.toString() }`;
}

// A pinned side peek stays open as you move between pages, so navigations
// that don't set `peek` themselves carry it over. The provider keeps this
// flag in step with the pin; the router is a module singleton, so the flag is
// too.
let isPinnedPeekCarried = false;

export function setPinnedPeekCarry( isCarried ) {
	isPinnedPeekCarried = Boolean( isCarried );
}

export function carryPinnedPeek( { search, next } ) {
	const result = next( search );
	if (
		! isPinnedPeekCarried ||
		Object.hasOwn( result, PEEK_SEARCH_PARAM ) ||
		lastPeek( parsePeekParam( search?.[ PEEK_SEARCH_PARAM ] ) )?.mode !==
			'side'
	) {
		return result;
	}
	return { ...result, [ PEEK_SEARCH_PARAM ]: search[ PEEK_SEARCH_PARAM ] };
}
