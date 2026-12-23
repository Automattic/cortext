import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import allSettledWithConcurrency from '../components/allSettledWithConcurrency';
import {
	flattenSubItems,
	moveInLevels,
	subItemsQueryArgs,
} from '../components/subItems';
import { fetchRemainingRows } from './fetchRemainingRows';
import {
	fetchRowsPage,
	recordToRow,
	withRowsPatchedSince,
} from './useCollectionRows';

const EXPANDED_KEY_PREFIX = 'cortext.expandedSubItems.';
const SUB_ITEMS_FETCH_CONCURRENCY = 4;
// The most parents one rows request takes.
const PARENTS_PER_REQUEST = 100;
const NO_SUB_ITEMS = new Map();

function readExpandedIds( collectionId ) {
	try {
		const parsed = JSON.parse(
			window.sessionStorage.getItem( EXPANDED_KEY_PREFIX + collectionId )
		);
		return new Set(
			Array.isArray( parsed )
				? parsed.map( Number ).filter( ( id ) => id > 0 )
				: []
		);
	} catch {
		return new Set();
	}
}

function persistExpandedIds( collectionId, ids ) {
	try {
		window.sessionStorage.setItem(
			EXPANDED_KEY_PREFIX + collectionId,
			JSON.stringify( Array.from( ids ) )
		);
	} catch {
		// Storage can be denied; keep the in-memory choice for this session.
	}
}

// Reads the sub-items of up to `PARENTS_PER_REQUEST` rows, every page of
// them, and splits them by parent.
async function fetchSubItems( queryArgs, parentIds ) {
	const args = subItemsQueryArgs( queryArgs, parentIds );
	const firstPage = await fetchRowsPage( args );
	const rest = await fetchRemainingRows(
		( page ) => fetchRowsPage( { ...args, page } ),
		Number( firstPage?.totalPages ) || 1
	);
	const byParent = new Map( parentIds.map( ( id ) => [ id, [] ] ) );
	[
		...( Array.isArray( firstPage?.rows ) ? firstPage.rows : [] ),
		...rest,
	].forEach( ( row ) => byParent.get( row.parent )?.push( row ) );
	return byParent;
}

/**
 * The sub-items a collection's table shows under its rows.
 *
 * The table reads its top level one page at a time; the sub-items of its
 * open rows are read apart, whole, level by level, and kept here. Which rows are open is
 * remembered for the browser session.
 *
 * @param {Object}   options
 * @param {?number}  options.collectionId Collection the table lists.
 * @param {boolean}  options.isNested     Whether the table shows sub-items under their parent.
 * @param {Object[]} options.rows         The page's top-level rows.
 * @param {number}   options.loadSeq      Changes each time the page is read again.
 * @param {?Object}  options.queryArgs    Query arguments of the page's rows request.
 * @param {Function} [options.sortRows]   Orders one parent's sub-items when the view sorts in the browser.
 * @param {Function} [options.onError]    Called when a row's sub-items can't be read.
 * @return {Object} The rows to show, each one's depth, which are open, and
 *                  ways to open one, toggle one, read a closed one's sub-items ahead,
 *                  move one and take a saved record in.
 */
export default function useSubItemRows( {
	collectionId,
	isNested,
	rows,
	loadSeq,
	queryArgs,
	sortRows,
	onError,
} ) {
	const [ expanded, setExpanded ] = useState( () => ( {
		collectionId,
		ids: readExpandedIds( collectionId ),
	} ) );
	const [ childrenByParent, setChildrenByParent ] = useState( NO_SUB_ITEMS );
	// Another collection starts from its own remembered rows.
	if ( expanded.collectionId !== collectionId ) {
		setExpanded( { collectionId, ids: readExpandedIds( collectionId ) } );
		setChildrenByParent( NO_SUB_ITEMS );
	}
	const expandedIds = expanded.ids;

	const childrenRef = useRef( childrenByParent );
	childrenRef.current = childrenByParent;
	const expandedIdsRef = useRef( expandedIds );
	expandedIdsRef.current = expandedIds;
	const rowsRef = useRef( rows );
	rowsRef.current = rows;
	const queryArgsRef = useRef( queryArgs );
	queryArgsRef.current = queryArgs;
	const onErrorRef = useRef( onError );
	onErrorRef.current = onError;

	// Sub-items read for another collection or another request (a new sort,
	// say) must not land in this one.
	const queryKey = JSON.stringify(
		queryArgs ? subItemsQueryArgs( queryArgs, [] ) : null
	);
	const queryKeyRef = useRef( queryKey );
	queryKeyRef.current = queryKey;
	const reloadSeqRef = useRef( 0 );
	// Counts reads and saves in the order they start, so a slow read can't
	// undo a later one, or a value saved since.
	const seqRef = useRef( 0 );
	const landedRef = useRef( new Map() );
	const patchesRef = useRef( [] );

	const takeReads = useCallback( ( reads ) => {
		const newer = [ ...reads ].filter(
			( [ parentId, { seq } ] ) =>
				seq > ( landedRef.current.get( parentId ) ?? 0 )
		);
		if ( newer.length === 0 ) {
			return;
		}
		newer.forEach( ( [ parentId, { seq } ] ) =>
			landedRef.current.set( parentId, seq )
		);
		const patches = patchesRef.current;
		setChildrenByParent( ( current ) => {
			const next = new Map( current );
			newer.forEach( ( [ parentId, { seq, children } ] ) =>
				next.set(
					parentId,
					withRowsPatchedSince( children, patches, seq )
				)
			);
			return next;
		} );
	}, [] );

	const setExpandedIds = useCallback(
		( update ) => {
			setExpanded( ( current ) => {
				const ids = update( current.ids );
				persistExpandedIds( current.collectionId, ids );
				return { ...current, ids };
			} );
		},
		[ setExpanded ]
	);

	const loadSubItems = useCallback(
		async ( parentId ) => {
			const startedFor = queryKeyRef.current;
			const seq = ++seqRef.current;
			try {
				const byParent = await fetchSubItems( queryArgsRef.current, [
					parentId,
				] );
				if ( queryKeyRef.current === startedFor ) {
					const children = byParent.get( parentId );
					takeReads( [ [ parentId, { seq, children } ] ] );
				}
			} catch ( error ) {
				if ( queryKeyRef.current === startedFor ) {
					onErrorRef.current?.( error );
				}
			}
		},
		[ takeReads ]
	);

	// Opens a row and reads its sub-items. The ones already here show at
	// once and are replaced when the read lands.
	const expandRow = useCallback(
		( rowId ) => {
			const id = Number( rowId );
			setExpandedIds( ( ids ) => new Set( ids ).add( id ) );
			loadSubItems( id );
		},
		[ loadSubItems, setExpandedIds ]
	);

	const toggleRow = useCallback(
		( rowId ) => {
			const id = Number( rowId );
			if ( ! expandedIdsRef.current.has( id ) ) {
				expandRow( id );
				return;
			}
			setExpandedIds( ( ids ) => {
				const next = new Set( ids );
				next.delete( id );
				return next;
			} );
		},
		[ expandRow, setExpandedIds ]
	);

	// Each read of the page reads the sub-items on screen again: the open
	// rows' own, then their open sub-items', level by level.
	useEffect( () => {
		if ( ! isNested || ! queryArgsRef.current ) {
			return;
		}
		const reloadSeq = ++reloadSeqRef.current;
		const startedFor = queryKeyRef.current;
		const next = new Map();
		let readError = null;

		async function readLevel( level, levelSeq ) {
			const parentIds = new Set();
			level.forEach( ( row ) => {
				if ( ! expandedIdsRef.current.has( row.id ) ) {
					return;
				}
				if ( row.child_count > 0 ) {
					parentIds.add( row.id );
				} else {
					// It may have lost its last one since the read before.
					// That's as old as the read that says so.
					next.set( row.id, { seq: levelSeq, children: [] } );
				}
			} );
			if ( parentIds.size === 0 ) {
				return;
			}
			const seq = ++seqRef.current;
			const batches = [];
			for ( let i = 0; i < parentIds.size; i += PARENTS_PER_REQUEST ) {
				batches.push(
					[ ...parentIds ].slice( i, i + PARENTS_PER_REQUEST )
				);
			}
			const nextLevel = [];
			const results = await allSettledWithConcurrency(
				batches,
				SUB_ITEMS_FETCH_CONCURRENCY,
				( batch ) => fetchSubItems( queryArgsRef.current, batch )
			);
			results.forEach( ( { value, reason } ) => {
				readError = readError ?? reason ?? null;
				value?.forEach( ( children, parentId ) => {
					next.set( parentId, { seq, children } );
					nextLevel.push( ...children );
				} );
			} );
			await readLevel( nextLevel, seq );
		}

		readLevel( rowsRef.current, ++seqRef.current ).then( () => {
			if (
				reloadSeq !== reloadSeqRef.current ||
				startedFor !== queryKeyRef.current
			) {
				return;
			}
			// A row whose read failed, or that was opened meanwhile, keeps
			// the sub-items it had.
			takeReads( next );
			if ( readError ) {
				onErrorRef.current?.( readError );
			}
		} );
	}, [ isNested, loadSeq, takeReads ] );

	// Replaces a sub-item with the record a save returned, like `patchRow`
	// does for the page's own rows.
	const patchRow = useCallback( ( record ) => {
		const row = recordToRow( record );
		patchesRef.current = [
			...patchesRef.current.filter(
				( patch ) => patch.row.id !== row.id
			),
			{ seq: ++seqRef.current, row },
		];
		setChildrenByParent( ( current ) => {
			let next = current;
			current.forEach( ( children, parentId ) => {
				if ( ! children.some( ( item ) => item.id === row.id ) ) {
					return;
				}
				if ( next === current ) {
					next = new Map( current );
				}
				next.set(
					parentId,
					children.map( ( item ) =>
						item.id === row.id ? { ...item, ...row } : item
					)
				);
			} );
			return next;
		} );
	}, [] );

	// Moves a row in the table before it's saved, opening its new parent, and
	// gives back the page's own rows for the caller to keep. A read of either
	// parent that started before the move can't undo it.
	const moveRow = useCallback(
		( topLevelRows, move ) => {
			const levels = {
				rows: topLevelRows,
				childrenByParent: childrenRef.current,
			};
			const next = moveInLevels( levels, move );
			if ( ! next ) {
				return topLevelRows;
			}
			const seq = ++seqRef.current;
			levels.childrenByParent.forEach( ( children, parentId ) => {
				if ( children.some( ( { id } ) => id === move.rowId ) ) {
					landedRef.current.set( parentId, seq );
				}
			} );
			landedRef.current.set( move.parentId, seq );
			childrenRef.current = next.childrenByParent;
			setChildrenByParent( next.childrenByParent );
			if ( move.parentId > 0 ) {
				setExpandedIds( ( ids ) =>
					new Set( ids ).add( move.parentId )
				);
			}
			return next.rows;
		},
		[ setExpandedIds ]
	);

	const shown = useMemo(
		() =>
			isNested
				? flattenSubItems(
						rows,
						childrenByParent,
						expandedIds,
						sortRows
				  )
				: { rows, depths: NO_SUB_ITEMS },
		[ childrenByParent, expandedIds, isNested, rows, sortRows ]
	);

	return {
		rows: shown.rows,
		depths: shown.depths,
		expandedIds,
		expandRow,
		toggleRow,
		loadSubItems,
		moveRow,
		patchRow,
	};
}
