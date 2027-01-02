import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

import { withColors } from '../components/graph/graphFilters';
import { useBacklinksInvalidation } from './backlinksInvalidation';
import { useCollectionRowsInvalidation } from './rowInvalidation';
import { titleText } from '../documents/title';

export const GRAPH_LINK_TYPES = [ 'mention', 'relation', 'parent' ];

const EMPTY = { nodes: [], edges: [], collections: [], truncated: false };

function withTitleText( items ) {
	return ( Array.isArray( items ) ? items : [] ).map( ( item ) => ( {
		...item,
		title: titleText( item.title ),
	} ) );
}

// Loads the graph of links from `GET /cortext/v1/graph`: the whole workspace,
// or the documents around `center` when one is given. Fetches while `enabled`
// and again when mentions or rows change, keeping the last graph on screen
// meanwhile.
export default function useGraph( {
	enabled,
	center = null,
	depth = 1,
	types = GRAPH_LINK_TYPES,
} ) {
	const [ state, setState ] = useState( {
		graph: EMPTY,
		hasResolved: false,
		error: null,
	} );
	const requestIdRef = useRef( 0 );
	const graphKeyRef = useRef( null );
	const typesKey = types.join( ',' );

	const refresh = useCallback( () => {
		if ( ! enabled ) {
			return;
		}
		const requestId = ++requestIdRef.current;
		// With every kind of link turned off there's nothing to ask for.
		if ( ! typesKey ) {
			graphKeyRef.current = null;
			setState( { graph: EMPTY, hasResolved: true, error: null } );
			return;
		}
		const path = addQueryArgs( '/cortext/v1/graph', {
			...( center ? { center, depth } : {} ),
			types: typesKey.split( ',' ),
		} );
		apiFetch( { path } )
			.then( ( data ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				const graph = withColors( {
					nodes: withTitleText( data?.nodes ),
					edges: Array.isArray( data?.edges ) ? data.edges : [],
					collections: withTitleText( data?.collections ),
					truncated: data?.truncated === true,
				} );
				// A save that didn't change the links keeps the same graph, so
				// the map doesn't lay itself out again.
				const key = JSON.stringify( graph );
				if ( key === graphKeyRef.current ) {
					setState( ( current ) =>
						current.error ? { ...current, error: null } : current
					);
					return;
				}
				graphKeyRef.current = key;
				setState( { graph, hasResolved: true, error: null } );
			} )
			.catch( ( error ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				setState( ( current ) => ( {
					...current,
					hasResolved: true,
					error,
				} ) );
			} );
	}, [ enabled, center, depth, typesKey ] );

	useEffect( refresh, [ refresh ] );
	useBacklinksInvalidation( refresh );
	// Relations are properties, so any row change can add or drop a link.
	useCollectionRowsInvalidation( null, refresh );

	return state;
}
