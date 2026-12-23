import { __, _n, sprintf } from '@wordpress/i18n';

import { collectionColorVar } from '../../documents/collectionColor';

// What the Graph view's collection filter and search do to a loaded graph.
// Kept apart from the pane so they can be tested without rendering it.

// The CSS color of a group: its collection's, or gray outside collections.
export function groupColor( color ) {
	return collectionColorVar( color ) ?? 'var(--cortext-option-gray-fg)';
}

// Documents outside any collection share one group.
export const OUTSIDE = 'outside';

// The group a document is filtered and colored by: its collection, the
// collection itself, or none.
export function groupOf( node ) {
	if ( node.kind === 'collection' ) {
		return node.id;
	}
	return node.collection ?? OUTSIDE;
}

// Documents take the color of their collection, the one it has across the
// app, so each collection reads as one cluster.
export function withColors( graph ) {
	const colors = new Map(
		graph.collections.map( ( { id, color } ) => [ id, color ] )
	);
	return {
		...graph,
		nodes: graph.nodes.map( ( node ) => ( {
			...node,
			color: colors.get( groupOf( node ) ) ?? null,
		} ) ),
	};
}

// Each group on the map, with its color and how many documents it has.
export function buildGroups( graph ) {
	const counts = new Map();
	graph.nodes.forEach( ( node ) => {
		const group = groupOf( node );
		counts.set( group, ( counts.get( group ) ?? 0 ) + 1 );
	} );
	const groups = graph.collections
		.filter( ( collection ) => counts.has( collection.id ) )
		.map( ( collection ) => ( {
			key: collection.id,
			label: collection.title,
			color: collection.color,
			count: counts.get( collection.id ),
		} ) )
		.sort( ( a, b ) => a.label.localeCompare( b.label ) );
	if ( counts.has( OUTSIDE ) ) {
		groups.push( {
			key: OUTSIDE,
			label: __( 'Outside collections', 'cortext' ),
			color: null,
			count: counts.get( OUTSIDE ),
		} );
	}
	return groups;
}

// The documents in `ids` and the links between them. Links are counted
// again, so sizes and cards match what's left.
function keepDocuments( graph, ids ) {
	const edges = graph.edges.filter(
		( edge ) => ids.has( edge.source ) && ids.has( edge.target )
	);
	const degree = new Map();
	edges.forEach( ( { source, target } ) => {
		degree.set( source, ( degree.get( source ) ?? 0 ) + 1 );
		degree.set( target, ( degree.get( target ) ?? 0 ) + 1 );
	} );
	return {
		...graph,
		nodes: graph.nodes
			.filter( ( node ) => degree.has( node.id ) )
			.map( ( node ) => ( { ...node, degree: degree.get( node.id ) } ) ),
		edges,
	};
}

// The documents and links left once hidden groups are taken out. A document
// whose every link went to a hidden one goes too, as on the full map.
export function visibleGraph( graph, hidden ) {
	if ( ! hidden.size ) {
		return graph;
	}
	return keepDocuments(
		graph,
		new Set(
			graph.nodes
				.filter( ( node ) => ! hidden.has( groupOf( node ) ) )
				.map( ( node ) => node.id )
		)
	);
}

// The part of the map within `steps` links of a document.
export function nearbyGraph( graph, id, steps ) {
	const near = new Set( [ id ] );
	for ( let step = 0; step < steps; step++ ) {
		const reached = [];
		graph.edges.forEach( ( { source, target } ) => {
			if ( near.has( source ) !== near.has( target ) ) {
				reached.push( source, target );
			}
		} );
		reached.forEach( ( node ) => near.add( node ) );
	}
	return keepDocuments( graph, near );
}

// The documents whose title has `search`, by title, and the set to light:
// those documents and the ones they link to.
export function searchMatches( graph, search ) {
	const query = search.trim().toLocaleLowerCase();
	if ( ! query ) {
		return { matches: [], lit: null };
	}
	const matches = graph.nodes
		.filter( ( node ) => node.title.toLocaleLowerCase().includes( query ) )
		.sort( ( a, b ) => a.title.localeCompare( b.title ) );
	const ids = new Set( matches.map( ( node ) => node.id ) );
	const lit = new Set( ids );
	graph.edges.forEach( ( { source, target } ) => {
		if ( ids.has( source ) ) {
			lit.add( target );
		}
		if ( ids.has( target ) ) {
			lit.add( source );
		}
	} );
	return { matches, lit };
}

// The documents of a group, to light when its color is pointed at.
export function groupIds( graph, key ) {
	return new Set(
		graph.nodes
			.filter( ( node ) => groupOf( node ) === key )
			.map( ( node ) => node.id )
	);
}

// The line under a document's title on its hover card: its collection and,
// when asked for, how many links it has on the map. By id, apart from the
// documents, so changing it doesn't lay the map out again.
export function subtitlesOf( graph, { linkCounts = false } = {} ) {
	const titles = new Map(
		graph.collections.map( ( collection ) => [
			collection.id,
			collection.title,
		] )
	);
	const subtitles = new Map();
	graph.nodes.forEach( ( node ) => {
		let place = node.collection ? titles.get( node.collection ) : null;
		if ( node.kind === 'collection' ) {
			place = __( 'Collection', 'cortext' );
		}
		const links = linkCounts
			? sprintf(
					/* translators: %d: number of links a document has on the graph. */
					_n( '%d link', '%d links', node.degree ?? 0, 'cortext' ),
					node.degree ?? 0
			  )
			: null;
		subtitles.set(
			node.id,
			[ place, links ].filter( Boolean ).join( ' · ' )
		);
	} );
	return subtitles;
}

// What a relation is called as seen from `fromId`: the fields that document
// holds for it, or the other side's when it holds none.
export function relationName( edge, fromId ) {
	const names = edge.names ?? {};
	const own = names[ fromId ];
	const other = Object.values( names )[ 0 ];
	return ( own ?? other ?? [] ).join( ', ' );
}
