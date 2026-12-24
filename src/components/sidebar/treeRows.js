import { rowRect } from '../rowDisplacement';
import { DROP_EASING, canAnimateDrop } from '../dropLanding';

/** How far one level sits from the next, as in Sidebar.scss. */
export const TREE_INDENT = 16;

/**
 * The documents the tree shows, in order, each with its depth.
 *
 * @param {Object[]}    nodes       Tree nodes, as `{ page, children }`.
 * @param {Set<number>} expandedIds Open rows.
 * @return {{rows: Object[], depths: Map<number, number>}} What `dropTree` takes.
 */
export function visibleRows( nodes, expandedIds ) {
	const rows = [];
	const depths = new Map();
	const walk = ( siblings, depth ) =>
		siblings.forEach( ( { page, children } ) => {
			rows.push( {
				...page,
				child_count: page.cortext_has_tree_children === false ? 0 : 1,
			} );
			depths.set( page.id, depth );
			if ( expandedIds.has( page.id ) ) {
				walk( children, depth + 1 );
			}
		} );
	walk( nodes, 0 );
	return { rows, depths };
}

/**
 * Names the "Show more" and the error under a document, which make room for a
 * dragged row like the documents do.
 *
 * @param {number} id Document, 0 for the top level.
 * @return {string[]} Their row IDs.
 */
export const extraRowIds = ( id ) => [ `more:${ id }`, `error:${ id }` ];

/**
 * Measures the rows the tree shows, without the room they're making.
 *
 * @param {HTMLElement} list        Element that holds the tree.
 * @param {Set<number>} visibleIds  Documents on show.
 * @param {Set<number>} expandedIds Open rows.
 * @return {Object[]} Rows top to bottom, as `{ rowId, el, rect,
 *                    listLeft, previewDirection }`. `rect.top` counts from the list, so
 *                    it stays right as the sidebar scrolls.
 */
export function measureRows( list, visibleIds, expandedIds ) {
	const { top, left } = list.getBoundingClientRect();
	const { direction } = window.getComputedStyle( list );
	return [ ...list.querySelectorAll( '[data-tree-row]' ) ]
		.map( ( el ) => {
			const [ kind, owner ] = el.dataset.treeRow.split( ':' );
			const rowId = owner ? el.dataset.treeRow : Number( kind );
			const ownerId = Number( owner );
			const isShown = owner
				? ownerId === 0 ||
				  ( visibleIds.has( ownerId ) && expandedIds.has( ownerId ) )
				: visibleIds.has( rowId );
			if ( ! isShown ) {
				return null;
			}
			const rect = rowRect( el );
			return {
				rowId,
				el,
				rect: { ...rect, top: rect.top - Math.round( top ) },
				listLeft: left,
				previewDirection: direction,
			};
		} )
		.filter( Boolean );
}

/**
 * Slides rows from where they were to where they are now, and fades in the
 * ones that weren't there. It adds to the room they're making, if any.
 *
 * @param {Map}      before   Where each row was, by ID.
 * @param {Object[]} rows     From `measureRows`.
 * @param {number}   duration In milliseconds.
 */
export function slideRows( before, rows, duration ) {
	if ( ! canAnimateDrop( window ) ) {
		return;
	}
	const options = { duration, easing: DROP_EASING };
	rows.forEach( ( { rowId, el, rect } ) => {
		if ( ! before.has( rowId ) ) {
			el.animate( { opacity: [ 0, 1 ] }, options );
			return;
		}
		const distance = before.get( rowId ) - rect.top;
		if ( distance ) {
			el.animate(
				{
					transform: [
						`translateY(${ distance }px)`,
						'translateY(0)',
					],
				},
				{ ...options, composite: 'add' }
			);
		}
	} );
}
