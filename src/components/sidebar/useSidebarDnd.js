import { __ } from '@wordpress/i18n';
import {
	useState,
	useMemo,
	useRef,
	useCallback,
	useEffect,
	useLayoutEffect,
} from '@wordpress/element';
import { getScrollableAncestors } from '@dnd-kit/core';

import { computeDropTarget, dropDestination } from '../document-tree';
import { POST_TYPE } from '../page-queries';
import { documentTitle } from '../../documents';
import { documentFeatures } from '../../documents/capabilities';
import useDropLanding from '../../hooks/useDropLanding';
import useEdgeScroll from '../../hooks/useEdgeScroll';
import useTreeDrop, {
	dropPlaceName,
	parseDropId,
	treeDragInstructions,
} from '../../hooks/useTreeDrop';
import dragAnnouncements from '../dragAnnouncements';
import { isPressAndHold, useSidebarSensors } from './dragSensors';
import {
	DROP_EASING,
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
} from '../dropLanding';
import { ROW_DRAGGING_CLASS, useRowDisplacement } from '../rowDisplacement';
import { dropTree, subItemDestination, subItemDropDepth } from '../subItemDrop';
import {
	TREE_INDENT,
	extraRowIds,
	measureRows,
	slideRows,
	visibleRows,
} from './treeRows';

const MOVE_NOTICE_ID = 'cortext-document-move-error';
const NOT_MEASURED = { rows: [], tree: null };

// The sidebar takes any depth, but not everything it lists holds documents.
function canGoInside( parent, { byId } ) {
	return ! parent || documentFeatures( byId.get( parent )?.row ).hierarchy;
}

function focusDocumentRow( id ) {
	document
		.querySelector(
			`#cortext-sidebar [data-cortext-document-id="${ id }"] > .cortext-sidebar__row-wrapper > .cortext-sidebar__row`
		)
		?.focus();
}

/**
 * Drag-and-drop state for the sidebar tree: sensors, DnD-kit handlers, the gap
 * that opens where the document would go, the landing of the dragged copy, and
 * the move itself. The places and the gap are the ones of a table's sub-items.
 *
 * Dragging works on any node in the tree, pages and nested collections
 * alike. They share one ordered list here; each move hits the same
 * `crtxt_document` REST endpoint. A move shows in the tree before it's
 * saved; if the save fails, the document goes back to its place.
 *
 * @param {Object}   args
 * @param {Object[]} args.nodes             The tree as it shows, from `useSidebarTree`.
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
	nodes,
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
	// From picking a document up until its copy has landed.
	const [ isMoving, setIsMoving ] = useState( false );
	// The rows' boxes, and the tree they were measured in.
	const [ measured, setMeasured ] = useState( NOT_MEASURED );
	const { rows } = measured;
	const rowsRef = useRef( rows );
	const shownRef = useRef( null );
	const listRef = useRef( null );
	const settleRef = useRef( null );
	const scrollRef = useRef( [] );
	const pointerRef = useRef( null );
	const recordsRef = useRef( pages );
	const keyboardDragRef = useRef( false );
	const copyRef = useRef( null );
	const {
		dropAnimation: landingAnimation,
		prepareLanding,
		finishLanding,
	} = useDropLanding();

	// `pages` already lists every document in the tree: in the unified model
	// pages and collections share one post type and one query
	// (`cortext_in_tree`).
	useEffect( () => {
		recordsRef.current = pages;
	}, [ pages ] );

	const visible = useMemo(
		() => visibleRows( nodes, expandedIds ),
		[ nodes, expandedIds ]
	);
	const tree = useMemo( () => {
		if ( ! draggedId || ! visible.depths.has( draggedId ) ) {
			return null;
		}
		const next = dropTree(
			visible.rows,
			visible.depths,
			draggedId,
			canGoInside
		);
		return {
			...next,
			movingIds: new Set(
				[ ...next.movingIds ].flatMap( ( id ) => [
					id,
					...extraRowIds( id ),
				] )
			),
		};
	}, [ draggedId, visible ] );
	const treeRef = useRef( tree );
	treeRef.current = tree;

	const preload = useCallback(
		( id ) => {
			if ( ! getBranch?.( id )?.hasResolved ) {
				loadBranch?.( id );
			}
		},
		[ getBranch, loadBranch ]
	);
	const {
		detectDrop,
		displacement: displacementAt,
		dropFrom,
		dropPlaces,
		finish: finishDrop,
		keyboardCoordinates,
		place,
		start: startDrop,
	} = useTreeDrop( {
		tree,
		indent: TREE_INDENT,
		expandedIds,
		onExpand: expand,
		onPreload: preload,
		// Nothing else below takes documents.
		endReach: Infinity,
	} );

	const displacement = useMemo( () => {
		if ( ! tree || rows.length === 0 ) {
			return null;
		}
		// Rows that just showed up have no box yet: the gap stays as it is
		// until they do.
		if ( measured.tree !== tree ) {
			return shownRef.current;
		}
		const next = displacementAt( rows, place );
		// Boxes in the list, which scrolls with its rows.
		const inList = ( box ) =>
			box && { ...box, left: box.left - rows[ 0 ].listLeft };
		return {
			...next,
			placeholder: inList( next.placeholder ),
			parent: inList( next.parent ),
		};
	}, [ displacementAt, measured, place, rows, tree ] );
	shownRef.current = displacement;

	// Before the rows move, so they slide, and off before they go back.
	useLayoutEffect( () => {
		if ( ! draggedId ) {
			return undefined;
		}
		const { classList } = document.body;
		classList.add( ROW_DRAGGING_CLASS );
		return () => classList.remove( ROW_DRAGGING_CLASS );
	}, [ draggedId ] );
	useRowDisplacement( rows, displacement );

	useLayoutEffect( () => {
		const list = listRef.current;
		const settle = settleRef.current;
		if ( ! list || ( ! tree && ! settle ) ) {
			return;
		}
		const next = measureRows(
			list,
			new Set( visible.depths.keys() ),
			expandedIds
		);
		if ( tree ) {
			// A row that opens under the dragged one pushes the rest down.
			if ( rowsRef.current.length > 0 ) {
				slideRows(
					new Map(
						rowsRef.current.map( ( { rowId, rect } ) => [
							rowId,
							rect.top,
						] )
					),
					next,
					DROP_RETURN_DURATION
				);
			}
			rowsRef.current = next;
			setMeasured( { rows: next, tree } );
			return;
		}
		// The drag is over: from where each row was on screen to its place.
		settleRef.current = null;
		slideRows(
			settle.tops,
			next.filter( ( { rowId } ) => rowId !== settle.draggedId ),
			settle.duration
		);
		rowsRef.current = [];
		setMeasured( NOT_MEASURED );
	}, [ expandedIds, tree, visible ] );

	const getScrollers = useCallback(
		() => getScrollableAncestors( listRef.current ),
		[]
	);
	useEdgeScroll( {
		isDragging: draggedId !== null,
		pointerRef,
		getScrollers,
	} );

	// The rows count from the list, wherever it has scrolled to.
	const collisionDetection = useCallback(
		( args ) => {
			const { pointerCoordinates: pointer } = args;
			pointerRef.current = pointer;
			return detectDrop(
				{
					...args,
					pointerCoordinates: pointer && {
						x: pointer.x,
						y:
							pointer.y -
							listRef.current.getBoundingClientRect().top,
					},
				},
				rowsRef.current
			);
		},
		[ detectDrop ]
	);
	const coordinateGetter = useCallback(
		( event, args ) => {
			const next = keyboardCoordinates( event, args, rowsRef.current );
			return (
				next && {
					x: next.x,
					y: next.y + listRef.current.getBoundingClientRect().top,
				}
			);
		},
		[ keyboardCoordinates ]
	);
	const sensors = useSidebarSensors( coordinateGetter );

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
			rowsRef.current = [];
			startDrop( {
				isRtl:
					window.getComputedStyle( listRef.current ).direction ===
					'rtl',
				screenWidth:
					activatorEvent?.type === 'touchstart'
						? window.innerWidth
						: null,
			} );
			setIsMoving( true );
			setDraggedId( active?.data?.current?.pageId ?? null );
		},
		[ finishLanding, startDrop ]
	);

	const handleDragOver = useCallback(
		( { over } ) => {
			dropFrom( over );
		},
		[ dropFrom ]
	);

	// Ends the drag with the copy on its way to the document's place, and the
	// other rows to theirs.
	const land = useCallback(
		( duration ) => {
			const { top } = listRef.current.getBoundingClientRect();
			settleRef.current = {
				draggedId,
				duration,
				tops: new Map(
					rowsRef.current
						.filter(
							( { rowId } ) =>
								! treeRef.current?.movingIds.has( rowId )
						)
						.map( ( { rowId, el } ) => [
							rowId,
							el.getBoundingClientRect().top - top,
						] )
				),
			};
			scrollRef.current = getScrollers().map( ( node ) => ( {
				node,
				top: node.scrollTop,
			} ) );
			pointerRef.current = null;
			const isKeyboard = keyboardDragRef.current;
			finishDrop();
			setDraggedId( null );
			prepareLanding(
				() => {
					setIsMoving( false );
					if ( isKeyboard ) {
						focusDocumentRow( draggedId );
					}
				},
				{ duration }
			);
		},
		[ draggedId, finishDrop, getScrollers, prepareLanding ]
	);

	// On a drop, dnd-kit scrolls the document's old place back into view. The
	// list has to stay where it is.
	const dropAnimation = useCallback(
		( args ) => {
			scrollRef.current.forEach( ( { node, top } ) => {
				node.scrollTop = top;
			} );
			scrollRef.current = [];
			return landingAnimation( args );
		},
		[ landingAnimation ]
	);

	const handleDragEnd = useCallback(
		( event ) => {
			const current = treeRef.current;
			// Holding a row and letting go opens its menu (DocumentRow).
			const drop = isPressAndHold( event )
				? null
				: parseDropId( event.over?.id );
			const destination =
				current && drop ? subItemDestination( drop, current ) : null;
			const move =
				destination && ! destination.isOrigin
					? moveDocument( draggedId, drop )
					: null;
			if ( move && ! move.shown && keyboardDragRef.current ) {
				move.saved.then( () => focusDocumentRow( draggedId ) );
			}
			if ( move?.shown && copyRef.current ) {
				// The copy's content moves to the new depth as it lands.
				copyRef.current.style.transition = `padding-inline-start ${ DROP_MOVE_DURATION }ms ${ DROP_EASING }`;
				copyRef.current.style.setProperty(
					'--cortext-depth',
					String( subItemDropDepth( drop, current ) )
				);
			}
			// A move into a place still loading lands the copy home first; the
			// document moves once the place has loaded. What's under a document
			// comes back out with it, which takes longer.
			const isAlone =
				current?.records.length === current?.others.length + 1;
			land(
				move?.shown && isAlone
					? DROP_MOVE_DURATION
					: DROP_RETURN_DURATION
			);
		},
		[ draggedId, land, moveDocument ]
	);

	const handleDragCancel = useCallback(
		() => land( DROP_RETURN_DURATION ),
		[ land ]
	);

	// Documents and places by name, for screen readers.
	const accessibility = useMemo( () => {
		const titleOf = ( id ) =>
			documentTitle( pages.find( ( page ) => page.id === id ) );
		return {
			announcements: dragAnnouncements( ( item ) => {
				const drop = parseDropId( item.id );
				return drop
					? dropPlaceName( drop.zone, titleOf( drop.targetId ) )
					: titleOf( item.data?.current?.pageId );
			} ),
			screenReaderInstructions: treeDragInstructions(),
		};
	}, [ pages ] );

	const draggedPage = draggedId
		? pages.find( ( p ) => p.id === draggedId )
		: null;
	const draggedDepth = visible.depths.get( draggedId ) ?? 0;

	return {
		sensors,
		accessibility,
		collisionDetection,
		dropAnimation,
		copyRef,
		draggedPage,
		draggedDepth,
		displacement,
		dropPlaces,
		isMoving,
		listRef,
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
