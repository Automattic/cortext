import apiFetch from '@wordpress/api-fetch';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';

import useDebouncedValue from '../../hooks/useDebouncedValue';
import { addStretches, searchRows, treeRows } from './moveTree';

const SEARCH_DELAY = 150;

/**
 * The places a document can move to: the tree, open at first only down to
 * where the document is, or the results of a search. What's open here doesn't
 * change the sidebar.
 *
 * @param {number} documentId Document that moves.
 * @param {string} search     Search text; the tree shows without it.
 * @return {Object} `rows` to show, null until they load; `path`, the ids of
 *                  the documents above the one that moves, null until they
 *                  load or when some are out of sight; `parent`, the one right
 *                  above; `isStale` while a
 *                  search shows the results of an earlier one; `hasMore` when
 *                  it found more than it shows; `error`; and `toggle` and
 *                  `loadMore` for the tree's rows.
 */
export default function useMovePlaces( documentId, search ) {
	const [ branches, setBranches ] = useState( () => new Map() );
	const [ expandedIds, setExpandedIds ] = useState( () => new Set() );
	const [ isLoaded, setIsLoaded ] = useState( false );
	const [ path, setPath ] = useState( null );
	const [ results, setResults ] = useState( null );
	const [ error, setError ] = useState( null );
	const needle = search.trim();
	const query = useDebouncedValue( needle, SEARCH_DELAY );

	const fetchPlaces = useCallback(
		( args ) =>
			apiFetch( {
				path: addQueryArgs(
					`/cortext/v1/documents/${ documentId }/move-places`,
					args
				),
			} ),
		[ documentId ]
	);

	useEffect( () => {
		let isCurrent = true;
		fetchPlaces().then(
			( response ) => {
				if ( isCurrent ) {
					setBranches( addStretches( new Map(), response.branches ) );
					setExpandedIds( new Set( response.path ) );
					setPath( response.path );
					setIsLoaded( true );
				}
			},
			( loadError ) => isCurrent && setError( loadError )
		);
		return () => {
			isCurrent = false;
		};
	}, [ fetchPlaces ] );

	useEffect( () => {
		if ( ! query ) {
			setResults( null );
			return undefined;
		}
		let isCurrent = true;
		setError( null );
		fetchPlaces( { search: query } ).then(
			( response ) =>
				isCurrent && setResults( { ...response, search: query } ),
			( loadError ) => isCurrent && setError( loadError )
		);
		return () => {
			isCurrent = false;
		};
	}, [ fetchPlaces, query ] );

	const loadingRef = useRef( new Set() );
	const loadMore = useCallback(
		async ( parentId, offset ) => {
			const key = `${ parentId }:${ offset }`;
			if ( loadingRef.current.has( key ) ) {
				return;
			}
			loadingRef.current.add( key );
			setError( null );
			try {
				const response = await fetchPlaces( {
					parent: parentId,
					offset,
				} );
				// Someone may have moved or hidden it since: it opens empty.
				const stretches = response.branches.length
					? response.branches
					: [ { parent: parentId, total: 0, offset, documents: [] } ];
				setBranches( ( previous ) =>
					addStretches( previous, stretches )
				);
			} catch ( loadError ) {
				setError( loadError );
				// Closed again, so opening it tries once more.
				setExpandedIds( ( previous ) => {
					const next = new Set( previous );
					if ( offset === 0 ) {
						next.delete( parentId );
					}
					return next;
				} );
			} finally {
				loadingRef.current.delete( key );
			}
		},
		[ fetchPlaces ]
	);

	const toggle = useCallback(
		( id, isOpen ) => {
			setExpandedIds( ( previous ) => {
				const next = new Set( previous );
				if ( isOpen ) {
					next.add( id );
				} else {
					next.delete( id );
				}
				return next;
			} );
			if ( isOpen && ! branches.has( id ) ) {
				loadMore( id, 0 );
			}
		},
		[ branches, loadMore ]
	);

	const tree = useMemo(
		() =>
			isLoaded ? treeRows( branches, expandedIds, documentId ) : null,
		[ branches, documentId, expandedIds, isLoaded ]
	);
	const parent = useMemo( () => {
		const parentId = path?.at( -1 );
		return parentId
			? [
					...( branches.get( path.at( -2 ) ?? 0 )?.items.values() ??
						[] ),
			  ].find( ( record ) => record?.id === parentId )
			: undefined;
	}, [ branches, path ] );
	const found = useMemo(
		() => results && searchRows( results, documentId ),
		[ documentId, results ]
	);

	return {
		rows: needle ? found : tree,
		path,
		parent,
		isStale: needle !== '' && results?.search !== needle,
		hasMore: Boolean( needle && results?.has_more ),
		error,
		toggle,
		loadMore,
	};
}
