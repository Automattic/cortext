// The filters the palette's search takes. A filter is the same thing wherever
// it's added: `{ type, value, name }`, one of each type at most.
import { __, sprintf } from '@wordpress/i18n';

import { documentTitle } from '../../documents';
import { hasOtherPeople } from '../../settings';

// Named after the arguments of `/cortext/v1/documents`.
const FILTER_TYPES = [ 'titles_only', 'within', 'author', 'edited' ];
// Behind "More" until they're set.
const MORE_TYPES = [ 'created', 'public', 'with_archived' ];
// On or off, with nothing to choose.
export const TOGGLE_TYPES = [ 'titles_only', 'public', 'with_archived' ];

/**
 * The filters to show, in order. Choosing who created a document only makes
 * sense when there is more than one person.
 *
 * @param {string[]} setTypes Types of the filters set.
 * @param {Object}   values   People and places.
 * @return {string[]} Types.
 */
export function visibleTypes( setTypes, values ) {
	const isSet = ( type ) => setTypes.includes( type );
	const hasPeople =
		values.status === 'ready' ? values.people.length > 1 : hasOtherPeople();
	return [
		...FILTER_TYPES.filter(
			( type ) => type !== 'author' || hasPeople || isSet( type )
		),
		...MORE_TYPES.filter( isSet ),
		...( MORE_TYPES.every( isSet ) ? [] : [ 'more' ] ),
	];
}

/**
 * The filters as arguments for the server. "Titles only" waits for words to
 * look for.
 *
 * @param {Object[]} filters Filters.
 * @param {string}   search  Text searched for.
 * @return {string} Query string, empty when nothing narrows the search.
 */
export function filterQuery( filters, search ) {
	const params = new URLSearchParams();
	filters
		.filter( ( { type } ) => type !== 'titles_only' || search.trim() )
		.forEach( ( { type, value } ) => params.set( type, value ) );
	return params.toString();
}

function periodOptions() {
	return [
		{ value: 'today', name: __( 'Today', 'cortext' ) },
		{ value: 'week', name: __( 'Last 7 days', 'cortext' ) },
		{ value: 'month', name: __( 'Last 30 days', 'cortext' ) },
		{ value: 'year', name: __( 'Last 12 months', 'cortext' ) },
	];
}

function personName( person ) {
	return person.is_you
		? /* translators: %s: the current user's name */
		  sprintf( __( '%s (you)', 'cortext' ), person.name )
		: person.name;
}

/**
 * What a filter can be set to.
 *
 * @param {string} type   Filter type.
 * @param {Object} values People and places from the server.
 * @return {Object[]} Options with `value` and `name`.
 */
export function filterOptions( type, values ) {
	const { people, places } = values;
	switch ( type ) {
		case 'within':
			return places.map( ( place ) => ( {
				value: place.id,
				name: documentTitle( place ),
				detail: place.collection?.title || place.parent_title,
				place,
			} ) );
		case 'author':
			return [ ...people ]
				.sort( ( a, b ) => Number( b.is_you ) - Number( a.is_you ) )
				.map( ( person ) => ( {
					value: person.id,
					name: person.name,
					label: personName( person ),
				} ) );
		case 'edited':
		case 'created':
			return periodOptions();
		case 'more':
			return [
				{ value: 'created', name: __( 'Created', 'cortext' ) },
				{
					value: 'public',
					name: __( 'Public', 'cortext' ),
					detail: __( 'Only what visitors can see', 'cortext' ),
				},
				{
					value: 'with_archived',
					name: __( 'Archived', 'cortext' ),
					detail: __( 'Search them too', 'cortext' ),
				},
			];
	}
	return [];
}

/**
 * The name of a filter's type, for a filter that isn't set.
 *
 * @param {string} type Filter type.
 */
export function typeLabel( type ) {
	return {
		titles_only: __( 'Titles only', 'cortext' ),
		within: __( 'In', 'cortext' ),
		author: __( 'By', 'cortext' ),
		edited: __( 'Edited', 'cortext' ),
		created: __( 'Created', 'cortext' ),
		public: __( 'Public', 'cortext' ),
		with_archived: __( 'With archived', 'cortext' ),
		more: __( 'More', 'cortext' ),
	}[ type ];
}

/**
 * What a set filter says.
 *
 * @param {Object} filter Filter.
 */
export function filterLabel( filter ) {
	const { type, value, name } = filter;
	switch ( type ) {
		case 'within':
			/* translators: %s: page or collection the documents are in */
			return sprintf( __( 'In %s', 'cortext' ), name );
		case 'author':
			/* translators: %s: person who created the documents */
			return sprintf( __( 'By %s', 'cortext' ), name );
		case 'edited':
			return {
				today: __( 'Edited today', 'cortext' ),
				week: __( 'Edited in the last 7 days', 'cortext' ),
				month: __( 'Edited in the last 30 days', 'cortext' ),
				year: __( 'Edited in the last 12 months', 'cortext' ),
			}[ value ];
		case 'created':
			return {
				today: __( 'Created today', 'cortext' ),
				week: __( 'Created in the last 7 days', 'cortext' ),
				month: __( 'Created in the last 30 days', 'cortext' ),
				year: __( 'Created in the last 12 months', 'cortext' ),
			}[ value ];
	}
	return typeLabel( type );
}

export function setFilter( filters, filter ) {
	return filters.some( ( { type } ) => type === filter.type )
		? filters.map( ( current ) =>
				current.type === filter.type ? filter : current
		  )
		: [ ...filters, filter ];
}

export function removeFilter( filters, type ) {
	return filters.filter( ( filter ) => filter.type !== type );
}

export function fold( text ) {
	return text.normalize( 'NFD' ).replace( /\p{M}/gu, '' ).toLowerCase();
}

// The words that name a period or the titles, and the ones that can come
// before a name, as in "in tasks" or "by ana".
function vocabulary() {
	return [
		{
			filter: { type: 'edited', value: 'today' },
			names: [
				__( 'today', 'cortext' ),
				__( 'edited today', 'cortext' ),
			],
		},
		{
			filter: { type: 'edited', value: 'week' },
			names: [ __( 'this week', 'cortext' ), __( 'week', 'cortext' ) ],
		},
		{
			filter: { type: 'edited', value: 'month' },
			names: [ __( 'this month', 'cortext' ), __( 'month', 'cortext' ) ],
		},
		{
			filter: { type: 'edited', value: 'year' },
			names: [ __( 'this year', 'cortext' ), __( 'year', 'cortext' ) ],
		},
		{
			filter: { type: 'titles_only', value: 1 },
			names: [ __( 'titles only', 'cortext' ), __( 'title', 'cortext' ) ],
		},
	];
}

const MIN_LETTERS = 3;

/**
 * Filters named by the words typed, so "beta leo" offers "By Leo" and keeps
 * "beta" as the search. The words can be at the start or at the end.
 *
 * @param {string}   search  Text typed.
 * @param {Object[]} filters Filters already set.
 * @param {Object}   values  People and places.
 * @return {{filter: Object, rest: string}[]} Filters with the search left.
 */
export function typedFilters( search, filters, values ) {
	const typed = search.trim().split( /\s+/ ).filter( Boolean );
	const isSet = ( type ) => filters.some( ( f ) => f.type === type );
	const candidates = [
		...filterOptions( 'author', values ).map( ( { value, name } ) => ( {
			filter: { type: 'author', value, name },
			// A person is also found by their surname.
			names: [ name, ...name.split( ' ' ).slice( 1 ) ],
			before: __( 'by', 'cortext' ),
		} ) ),
		...filterOptions( 'within', values ).map( ( { value, name } ) => ( {
			filter: { type: 'within', value, name },
			names: [ name ],
			before: __( 'in', 'cortext' ),
		} ) ),
		...vocabulary(),
	].filter( ( { filter } ) => ! isSet( filter.type ) );

	const found = [];
	for ( let length = typed.length; length > 0; length-- ) {
		[ typed.length - length, 0 ].forEach( ( start ) => {
			const run = fold(
				typed.slice( start, start + length ).join( ' ' )
			);
			const rest = [
				...typed.slice( 0, start ),
				...typed.slice( start + length ),
			].join( ' ' );
			candidates.forEach( ( { filter, names, before } ) => {
				const hasBefore = before && run.startsWith( `${ before } ` );
				const name = hasBefore ? run.slice( before.length + 1 ) : run;
				if (
					name.length >= ( hasBefore ? 1 : MIN_LETTERS ) &&
					names.some( ( one ) => fold( one ).startsWith( name ) ) &&
					! found.some(
						( other ) =>
							other.filter.type === filter.type &&
							other.filter.value === filter.value
					)
				) {
					found.push( { filter, rest } );
				}
			} );
		} );
	}
	return found;
}
