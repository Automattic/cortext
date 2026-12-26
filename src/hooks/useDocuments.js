import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

/**
 * Summary of a row's most specific live collection the current user can read.
 *
 * @typedef {Object} CortextDocumentCollection
 * @property {number} id    Collection post id.
 * @property {string} title Plain-text title (falls back to `(untitled)`).
 * @property {string} path  Splat path for the collection, e.g. `collection/projects-12`.
 */

/**
 * One Cortext document as returned by `/cortext/v1/documents`. It uses the
 * same small shape as recents and trash, with an optional excerpt for search.
 *
 * @typedef {Object} CortextDocument
 * @property {number}                    id             Post id.
 * @property {string}                    title          Plain-text title.
 * @property {string}                    path           Splat path for navigation.
 * @property {string}                    [excerpt]      Short plain-text excerpt.
 * @property {string}                    [parent_title] Title of the page it's in, when the user can read that page.
 * @property {string}                    [icon]         Icon JSON blob (pages only).
 * @property {CortextDocumentCollection} [collection]   Most specific live collection the user can read (rows only; absent when none is readable).
 * @property {?{name: string}}           [author]       Who created it (with matches only).
 * @property {string}                    [edited]       When it was last edited (with matches only).
 * @property {boolean}                   [archived]     Whether it's archived (with matches only).
 * @property {Object}                    [matches]      Its `title` and the `lines` of its text where the search is, in pieces with `text` and `match`; a line can have a `label` (with matches only).
 * @property {Object[]}                  [tables]       Up to two tables the document shows at its top level, each with its `collectionId` and, for another collection's table, the views its block keeps (with `includeTables` only).
 */

const DEFAULT_PER_PAGE = 20;

function readNumber( value, fallback ) {
	const parsed = Number( value );
	return Number.isFinite( parsed ) ? parsed : fallback;
}

/**
 * Fetches Cortext documents from the shared document endpoint.
 *
 * @param {Object}  [options]
 * @param {string}  [options.search]        Free-text search string.
 * @param {string}  [options.status]        Lifecycle status filter.
 * @param {number}  [options.page]          1-based page number.
 * @param {number}  [options.perPage]       Page size, clamped server-side to 100.
 * @param {boolean} [options.includeTables] Include the tables each document
 *                                          shows, for previews.
 * @param {?string} [options.filterQuery]   Search filters as a query string,
 *                                          from `filterQuery()`. With one,
 *                                          even empty, documents come with who
 *                                          created them, when they were edited
 *                                          and where the search is in them.
 *
 * @return {{
 *   documents: CortextDocument[],
 *   total: number,
 *   isLoading: boolean,
 *   hasResolved: boolean,
 *   resolvedSearch: ?string,
 *   resolvedFilterQuery: ?string,
 *   error: unknown,
 *   refresh: () => void,
 * }} Current documents plus loading state, the search and filters they answer and a manual
 * refresh trigger.
 */
export default function useDocuments( options = {} ) {
	const {
		search = '',
		status = '',
		page = 1,
		perPage = DEFAULT_PER_PAGE,
		includeTables = false,
		filterQuery = null,
	} = options;

	const [ state, setState ] = useState( {
		documents: [],
		total: 0,
		isLoading: false,
		hasResolved: false,
		resolvedSearch: null,
		resolvedFilterQuery: null,
		error: null,
	} );
	const [ refreshKey, setRefreshKey ] = useState( 0 );
	const requestIdRef = useRef( 0 );

	const refresh = useCallback( () => {
		setRefreshKey( ( key ) => key + 1 );
	}, [] );

	const query = useMemo( () => {
		const params = new URLSearchParams( filterQuery ?? '' );
		if ( filterQuery !== null ) {
			params.set( 'include_matches', '1' );
		}
		if ( search ) {
			params.set( 'search', search );
		}
		if ( status ) {
			params.set( 'status', status );
		}
		if ( page > 1 ) {
			params.set( 'page', String( page ) );
		}
		if ( perPage !== DEFAULT_PER_PAGE ) {
			params.set( 'per_page', String( perPage ) );
		}
		if ( includeTables ) {
			params.set( 'include_tables', '1' );
		}
		const qs = params.toString();
		return qs ? `?${ qs }` : '';
	}, [ search, status, page, perPage, includeTables, filterQuery ] );

	useEffect( () => {
		const requestId = ++requestIdRef.current;

		setState( ( current ) => ( {
			...current,
			isLoading: true,
			hasResolved: false,
			error: null,
		} ) );

		apiFetch( { path: `/cortext/v1/documents${ query }` } )
			.then( ( body ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				const documents = Array.isArray( body?.documents )
					? body.documents
					: [];
				setState( {
					documents,
					total: readNumber( body?.total, documents.length ),
					isLoading: false,
					hasResolved: true,
					resolvedSearch: search,
					resolvedFilterQuery: filterQuery,
					error: null,
				} );
			} )
			.catch( ( error ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				setState( ( current ) => ( {
					...current,
					isLoading: false,
					hasResolved: true,
					resolvedSearch: search,
					resolvedFilterQuery: filterQuery,
					error,
				} ) );
			} );
	}, [ query, search, filterQuery, refreshKey ] );

	return { ...state, refresh };
}
