import { __, sprintf } from '@wordpress/i18n';
import {
	useState,
	useMemo,
	useRef,
	useCallback,
	useEffect,
} from '@wordpress/element';
import { closestCenter, pointerWithin } from '@dnd-kit/core';

import {
	collectAncestorIds,
	computeDropTarget,
	dropDestination,
} from '../document-tree';
import { POST_TYPE } from '../page-queries';
import { documentTitle } from '../../documents';
import useDropLanding from '../../hooks/useDropLanding';
import dragAnnouncements from '../dragAnnouncements';
import { isPressAndHold, useSidebarSensors } from './dragSensors';
import {
	DROP_EASING,
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
} from '../dropLanding';

export const AUTO_EXPAND_DELAY = 700;
const MOVE_NOTICE_ID = 'cortext-document-move-error';

export function parseDropId( id ) {
	if ( typeof id !== 'string' ) {
		return null;
	}
	const [ zone, rest ] = id.split( ':' );
	const pageId = Number( rest );
	if ( ! pageId || ! [ 'before', 'inside', 'after' ].includes( zone ) ) {
		return null;
	}
	return { zone, targetId: pageId };
}

/**
 * What a screen reader calls the place a dragged document is over.
 *
 * @param {string} zone  `before`, `inside` or `after`.
 * @param {string} title Title of the document the place is next to or in.
 * @return {string} The place's name.
 */
export function dropPlaceName( zone, title ) {
	if ( zone === 'before' ) {
		/* translators: %s: document title */
		return sprintf( __( 'the place before %s', 'cortext' ), title );
	}
	if ( zone === 'after' ) {
		/* translators: %s: document title */
		return sprintf( __( 'the place after %s', 'cortext' ), title );
	}
	/* translators: %s: document title */
	return sprintf( __( 'the place inside %s', 'cortext' ), title );
}

/**
 * The place a drop over a row's zone stands for. Below an open row with
 * children, the next place is above its first child, so `after` lands there
 * rather than after the whole branch.
 *
 * @param {?Object}     drop        `{ zone, targetId }` from the drop zone.
 * @param {number}      draggedId   Document being moved.
 * @param {Array}       records     Loaded tree records.
 * @param {Set<number>} expandedIds Open rows.
 * @return {?Object} `{ zone, targetId }` of the place, or null.
 */
export function resolveDrop( drop, draggedId, records, expandedIds ) {
	if ( drop?.zone !== 'after' || ! expandedIds?.has( drop.targetId ) ) {
		return drop ?? null;
	}
	const firstChild = records
		.filter(
			( record ) =>
				( record.parent || 0 ) === drop.targetId &&
				record.id !== draggedId
		)
		.sort( ( a, b ) => ( a.menu_order || 0 ) - ( b.menu_order || 0 ) )[ 0 ];
	return firstChild ? { zone: 'before', targetId: firstChild.id } : drop;
}

/**
 * How deep a dropped document sits: its new parent's depth plus one.
 *
 * @param {Object} drop    `{ zone, targetId }`.
 * @param {Array}  records Loaded tree records.
 * @return {number} Depth, 0 at the top level.
 */
export function dropDepth( drop, records ) {
	if ( ! drop.targetId ) {
		return 0;
	}
	const depth = collectAncestorIds( drop.targetId, records ).length;
	return drop.zone === 'inside' ? depth + 1 : depth;
}

/**
 * The places a keyboard drag steps through, top to bottom: every drop zone
 * on screen that leads somewhere the document can go, once per place.
 *
 * @param {Array}  containers Enabled droppable containers.
 * @param {Map}    rects      Measured droppable rects by id.
 * @param {Object} tree       `{ draggedId, records, expandedIds }`.
 * @return {Array<{id: string, center: number}>} Places in reading order.
 */
export function keyboardPlaces( containers, rects, tree ) {
	const places = [];
	containers.forEach( ( container ) => {
		const rect = rects.get( container.id );
		const drop = resolveDrop(
			parseDropId( container.id ),
			tree.draggedId,
			tree.records,
			tree.expandedIds
		);
		if ( ! rect?.height || ! drop ) {
			return;
		}
		const destination = dropDestination(
			tree.draggedId,
			drop.targetId,
			drop.zone,
			tree.records
		);
		if ( ! destination ) {
			return;
		}
		places.push( {
			id: container.id,
			key: `${ destination.parent }:${ destination.index }`,
			center: rect.top + rect.height / 2,
		} );
	} );
	places.sort( ( a, b ) => a.center - b.center );
	return places.filter(
		( place, index ) => index === 0 || places[ index - 1 ].key !== place.key
	);
}

// Arrow keys move the dragged copy from place to place in the tree.
function treeKeyboardCoordinates( event, { context }, tree ) {
	if ( event.code !== 'ArrowDown' && event.code !== 'ArrowUp' ) {
		return undefined;
	}
	event.preventDefault();
	const { collisionRect, droppableContainers, droppableRects } = context;
	if ( ! collisionRect ) {
		return undefined;
	}
	const center = collisionRect.top + collisionRect.height / 2;
	const places = keyboardPlaces(
		droppableContainers.getEnabled(),
		droppableRects,
		tree
	);
	const next =
		event.code === 'ArrowDown'
			? places.find( ( place ) => place.center > center + 0.5 )
			: places.findLast( ( place ) => place.center < center - 0.5 );
	if ( ! next ) {
		return undefined;
	}
	return {
		x: collisionRect.left,
		y: next.center - collisionRect.height / 2,
	};
}

// The pointer picks the zone under it. A keyboard drag has no pointer, so it
// takes the zone its copy is centered on.
export function treeCollisionDetection( args ) {
	return args.pointerCoordinates
		? pointerWithin( args )
		: closestCenter( args );
}

function focusDocumentRow( id ) {
	document
		.querySelector(
			`#cortext-sidebar [data-cortext-document-id="${ id }"] > .cortext-sidebar__row-wrapper > .cortext-sidebar__row`
		)
		?.focus();
}

/**
 * Drag-and-drop state for the sidebar tree: sensors, DnD-kit handlers,
 * auto-expand while hovering an `inside` drop zone, the landing of the
 * dragged copy, and the move itself.
 *
 * Dragging works on any node in the tree, pages and nested collections
 * alike. They share one ordered list here; each move hits the same
 * `crtxt_document` REST endpoint. A move shows in the tree before it's
 * saved; if the save fails, the document goes back to its place.
 *
 * @param {Object}   args
 * @param {Array}    args.pages             Loaded `crtxt_document` records (every non-row document: pages and collections).
 * @param {Set}      args.expandedIds       Currently expanded node ids (from `useSidebarTree`).
 * @param {Function} args.expand            Expand callback from `useSidebarTree`.
 * @param {Function} args.loadBranch        Loads a lazy tree branch.
 * @param {Function} args.loadWholeBranch   Loads every page of a lazy tree branch.
 * @param {Function} args.moveRecords       Moves loaded records in the tree.
 * @param {Function} args.refreshBranch     Refreshes a loaded lazy tree branch.
 * @param {Function} args.getBranch         Reads a lazy tree branch state.
 * @param {Function} args.saveEntityRecord  core-data dispatcher used to persist moves.
 * @param {Function} args.createErrorNotice Notices dispatcher for a failed move.
 */
export default function useSidebarDnd( {
	pages,
	expandedIds,
	expand,
	loadBranch,
	loadWholeBranch,
	moveRecords,
	refreshBranch,
	getBranch,
	saveEntityRecord,
	createErrorNotice,
} ) {
	const [ draggedId, setDraggedId ] = useState( null );
	const [ activeDrop, setActiveDrop ] = useState( null );
	const autoExpandTimerRef = useRef( null );
	const recordsRef = useRef( pages );
	const treeRef = useRef( {} );
	const keyboardDragRef = useRef( false );
	const copyRef = useRef( null );
	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding();

	// `pages` already lists every document in the tree: in the unified model
	// pages and collections share one post type and one query
	// (`cortext_in_tree`).
	useEffect( () => {
		recordsRef.current = pages;
	}, [ pages ] );
	treeRef.current = { draggedId, records: pages, expandedIds };

	const coordinateGetter = useCallback(
		( event, args ) =>
			treeKeyboardCoordinates( event, args, treeRef.current ),
		[]
	);
	const sensors = useSidebarSensors( coordinateGetter );

	const clearAutoExpandTimer = useCallback( () => {
		if ( autoExpandTimerRef.current ) {
			clearTimeout( autoExpandTimerRef.current );
			autoExpandTimerRef.current = null;
		}
	}, [] );

	const saveMove = useCallback(
		async ( updates, records ) => {
			const before = updates.map( ( { id } ) =>
				records.find( ( r ) => r.id === id )
			);
			let saved = true;
			try {
				// A move can touch both post types, so save each record
				// through the endpoint that owns it.
				await Promise.all(
					updates.map( ( u ) => {
						const record = records.find( ( r ) => r.id === u.id );
						return saveEntityRecord(
							'postType',
							record?.type ?? POST_TYPE,
							u,
							{ throwOnError: true }
						);
					} )
				);
			} catch {
				saved = false;
				moveRecords(
					updates.map( ( { id }, index ) => ( {
						id,
						parent: Number( before[ index ]?.parent || 0 ),
						menu_order: before[ index ]?.menu_order || 0,
					} ) )
				);
				createErrorNotice?.(
					__(
						"Couldn't move the document, so it's back where it was.",
						'cortext'
					),
					{ id: MOVE_NOTICE_ID, type: 'snackbar' }
				);
			}
			const sourceParent = Number( before[ 0 ]?.parent || 0 );
			refreshBranch?.( sourceParent );
			if ( updates[ 0 ].parent !== sourceParent ) {
				refreshBranch?.( updates[ 0 ].parent );
			}
			return saved;
		},
		[ saveEntityRecord, moveRecords, refreshBranch, createErrorNotice ]
	);

	/**
	 * Moves a document before, after or inside another, or to the top level
	 * (`inside` 0). When the new place has loaded, the tree shows the move
	 * at once; otherwise the document stays put until the place loads.
	 *
	 * @param {number} activeId Document to move.
	 * @param {Object} drop     `{ zone, targetId }`.
	 * @return {?Object} Null when it can't move there; otherwise `{ shown }`,
	 *                   whether the tree shows it already, and `saved`, a
	 *                   promise of whether it saved.
	 */
	const moveDocument = useCallback(
		( activeId, { zone, targetId } ) => {
			const records = recordsRef.current;
			const active = records.find( ( r ) => r.id === activeId );
			const target = records.find( ( r ) => r.id === targetId );
			if ( ! active || ( targetId && ! target ) ) {
				return null;
			}
			const destinationParent =
				zone === 'inside' ? targetId : Number( target.parent || 0 );
			const branch = getBranch?.( destinationParent );
			const isComplete =
				branch?.hasResolved && branch.page >= branch.totalPages;
			const isKnownEmpty =
				zone === 'inside' &&
				! branch?.hasResolved &&
				target?.cortext_has_tree_children === false;

			const finish = ( updates, saving ) => {
				if ( zone === 'inside' && targetId ) {
					expand( targetId );
				}
				return saving.then( ( saved ) => saved && updates );
			};

			if ( isComplete || isKnownEmpty ) {
				const updates = computeDropTarget(
					activeId,
					targetId,
					zone,
					records
				);
				if ( ! updates ) {
					return null;
				}
				moveRecords(
					updates,
					isKnownEmpty ? [ destinationParent ] : undefined
				);
				return {
					shown: true,
					saved: finish( updates, saveMove( updates, records ) ),
				};
			}

			// Its siblings before and after it have to be known to keep
			// their order, so it only goes inside a branch that isn't whole.
			if ( zone !== 'inside' ) {
				return null;
			}
			if ( ! dropDestination( activeId, targetId, zone, records ) ) {
				return null;
			}
			// It stays in its place until the new one has loaded, then moves
			// like into a whole branch.
			const saved = loadWholeBranch( destinationParent ).then(
				( loaded ) => {
					const byId = new Map();
					[ ...records, ...( loaded?.records ?? [] ) ].forEach(
						( record ) => byId.set( record.id, record )
					);
					const merged = [ ...byId.values() ];
					const updates =
						loaded?.hasResolved && ! loaded.error
							? computeDropTarget(
									activeId,
									targetId,
									zone,
									merged
							  )
							: null;
					if ( ! updates ) {
						createErrorNotice?.(
							__(
								"Couldn't move the document, so it's back where it was.",
								'cortext'
							),
							{ id: MOVE_NOTICE_ID, type: 'snackbar' }
						);
						return false;
					}
					moveRecords( updates );
					return finish( updates, saveMove( updates, merged ) );
				}
			);
			return { shown: false, saved };
		},
		[
			createErrorNotice,
			expand,
			getBranch,
			loadWholeBranch,
			moveRecords,
			saveMove,
		]
	);

	/**
	 * Moves a document to the end of another's children, or of the top level
	 * (0), and gives the focus to its row once it shows there.
	 *
	 * @param {number} activeId Document to move.
	 * @param {number} parentId New parent, 0 for the top level.
	 */
	const moveDocumentInto = useCallback(
		( activeId, parentId ) => {
			const move = moveDocument( activeId, {
				zone: 'inside',
				targetId: parentId,
			} );
			if ( ! move ) {
				return;
			}
			const focus = () =>
				window.requestAnimationFrame( () =>
					focusDocumentRow( activeId )
				);
			if ( move.shown ) {
				focus();
			} else {
				move.saved.then( focus );
			}
		},
		[ moveDocument ]
	);

	const handleDragStart = useCallback(
		( { active, activatorEvent } ) => {
			finishLanding();
			keyboardDragRef.current =
				activatorEvent?.type?.startsWith( 'key' ) ?? false;
			const id = active?.data?.current?.pageId ?? null;
			setDraggedId( id );
		},
		[ finishLanding ]
	);

	const handleDragOver = useCallback(
		( { over } ) => {
			const drop = resolveDrop(
				over ? parseDropId( over.id ) : null,
				draggedId,
				pages,
				expandedIds
			);
			clearAutoExpandTimer();
			if (
				! drop ||
				! draggedId ||
				! dropDestination( draggedId, drop.targetId, drop.zone, pages )
			) {
				setActiveDrop( null );
				return;
			}
			setActiveDrop( drop );

			// Load what's inside a row as soon as the drag is over it, so a
			// drop there can show in place; open it once the pointer rests.
			if (
				drop.zone === 'inside' &&
				! expandedIds.has( drop.targetId )
			) {
				const target = pages.find( ( r ) => r.id === drop.targetId );
				if (
					target?.cortext_has_tree_children !== false &&
					! getBranch?.( drop.targetId )?.hasResolved
				) {
					loadBranch?.( drop.targetId );
				}
				autoExpandTimerRef.current = setTimeout( () => {
					expand( drop.targetId );
				}, AUTO_EXPAND_DELAY );
			}
		},
		[
			draggedId,
			pages,
			expandedIds,
			expand,
			getBranch,
			loadBranch,
			clearAutoExpandTimer,
		]
	);

	const handleDragEnd = useCallback(
		( event ) => {
			const activeId = draggedId;
			// Holding a row and letting go opens its menu (DocumentRow).
			const over = isPressAndHold( event ) ? null : event.over;
			const drop = resolveDrop(
				over ? parseDropId( over.id ) : null,
				activeId,
				recordsRef.current,
				expandedIds
			);
			setDraggedId( null );
			setActiveDrop( null );
			clearAutoExpandTimer();

			const isKeyboard = keyboardDragRef.current;
			const move =
				drop && activeId ? moveDocument( activeId, drop ) : null;
			if ( move && ! move.shown && isKeyboard ) {
				move.saved.then( () => focusDocumentRow( activeId ) );
			}
			if ( move?.shown ) {
				// The copy's content moves to the new depth as it lands.
				const copy = copyRef.current;
				if ( copy ) {
					copy.style.transition = `padding-inline-start ${ DROP_MOVE_DURATION }ms ${ DROP_EASING }`;
					copy.style.setProperty(
						'--cortext-depth',
						String( dropDepth( drop, recordsRef.current ) )
					);
				}
			}
			prepareLanding(
				isKeyboard ? () => focusDocumentRow( activeId ) : null,
				{
					// A move into a place still loading lands the copy home
					// first; the document moves once the place has loaded.
					duration: move?.shown
						? DROP_MOVE_DURATION
						: DROP_RETURN_DURATION,
				}
			);
		},
		[
			draggedId,
			expandedIds,
			moveDocument,
			prepareLanding,
			clearAutoExpandTimer,
		]
	);

	const handleDragCancel = useCallback( () => {
		const activeId = draggedId;
		setDraggedId( null );
		setActiveDrop( null );
		clearAutoExpandTimer();
		prepareLanding(
			keyboardDragRef.current ? () => focusDocumentRow( activeId ) : null,
			{ duration: DROP_RETURN_DURATION }
		);
	}, [ draggedId, clearAutoExpandTimer, prepareLanding ] );

	// Documents and places by name, for screen readers.
	const accessibility = useMemo( () => {
		const titleOf = ( id ) =>
			documentTitle( pages.find( ( page ) => page.id === id ) );
		return {
			announcements: dragAnnouncements( ( item ) => {
				const drop = parseDropId( item.id );
				if ( ! drop ) {
					return titleOf( item.data?.current?.pageId );
				}
				const draggedPageId = treeRef.current.draggedId;
				const place = resolveDrop(
					drop,
					draggedPageId,
					pages,
					expandedIds
				);
				// A place it can't go has no name, so it is heard as none.
				if (
					! place ||
					! dropDestination(
						draggedPageId,
						place.targetId,
						place.zone,
						pages
					)
				) {
					return '';
				}
				return dropPlaceName( place.zone, titleOf( place.targetId ) );
			} ),
		};
	}, [ pages, expandedIds ] );

	const draggedPage = draggedId
		? pages.find( ( p ) => p.id === draggedId )
		: null;
	const draggedDepth = draggedId
		? collectAncestorIds( draggedId, pages ).length
		: 0;

	return {
		sensors,
		accessibility,
		collisionDetection: treeCollisionDetection,
		dropAnimation,
		copyRef,
		draggedId,
		draggedPage,
		draggedDepth,
		activeDrop,
		moveDocument,
		moveDocumentInto,
		handlers: {
			handleDragStart,
			handleDragOver,
			handleDragEnd,
			handleDragCancel,
		},
	};
}
