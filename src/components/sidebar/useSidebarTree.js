import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { useRegistry } from '@wordpress/data';
import { addQueryArgs } from '@wordpress/url';
import {
	useState,
	useMemo,
	useCallback,
	useEffect,
	useRef,
} from '@wordpress/element';

import { isInTree } from '../../documents/capabilities';
import { SIDEBAR_TREE_CHANGED_EVENT } from '../../hooks/sidebarTreeInvalidation';
import {
	expectTreeRecords,
	TREE_FIELDS,
	treePlacement,
	useTreeRecords,
} from './treeRecords';

export const ROOT_PARENT_ID = 0;
export const SIDEBAR_TREE_PER_PAGE = 20;
// How far down a branch a move or a restore goes to show its document. A
// branch of thousands would load whole otherwise.
const REVEAL_MAX_PAGES = 5;
export const SIDEBAR_TREE_PREFERENCES_PATH =
	'/cortext/v1/sidebar-tree-preferences';

const DOCUMENTS_PATH = '/wp/v2/crtxt_documents';
const ACTIVE_STATUSES = [ 'draft', 'private', 'publish' ];
const EMPTY_BRANCH = {
	records: [],
	page: 0,
	total: 0,
	totalPages: 0,
	isLoading: false,
	hasResolved: false,
	error: null,
};

function parentKey( parentId ) {
	const parsed = Number( parentId );
	return Number.isFinite( parsed ) && parsed > 0 ? Math.floor( parsed ) : 0;
}

function normalizeId( value ) {
	const parsed = Number( value );
	return Number.isFinite( parsed ) && parsed > 0 ? Math.floor( parsed ) : 0;
}

function normalizeIds( ids ) {
	if ( ! Array.isArray( ids ) ) {
		return [];
	}
	const seen = new Set();
	const out = [];
	ids.forEach( ( value ) => {
		const id = normalizeId( value );
		if ( id > 0 && ! seen.has( id ) ) {
			seen.add( id );
			out.push( id );
		}
	} );
	return out;
}

function headerNumber( response, name, fallback ) {
	const value = response?.headers?.get?.( name );
	const parsed = Number( value );
	return Number.isFinite( parsed ) && parsed >= 0 ? parsed : fallback;
}

function mergeRecords( current, incoming ) {
	const byId = new Map();
	const out = [];
	[ ...( current ?? [] ), ...( incoming ?? [] ) ].forEach( ( record ) => {
		const id = normalizeId( record?.id );
		if ( id < 1 ) {
			return;
		}
		if ( byId.has( id ) ) {
			const index = byId.get( id );
			out[ index ] = record;
			return;
		}
		byId.set( id, out.length );
		out.push( record );
	} );
	return out;
}

/**
 * Moves loaded records to the parent and order a move gives them, so the
 * tree shows the move before it's saved. A record whose new parent's branch
 * hasn't loaded leaves its place and shows up once that branch loads, unless
 * the parent is in `emptyParents`: one known to have no children, whose
 * branch starts with this record alone.
 *
 * @param {Map}      branches       Branch state by parent id.
 * @param {Array}    updates        `{ id, parent?, menu_order? }` per record.
 * @param {number[]} [emptyParents] Parents known to have no children.
 * @return {Map} The branches after the move.
 */
export function applyRecordMoves( branches, updates, emptyParents = [] ) {
	const byId = new Map(
		updates.map( ( update ) => [ normalizeId( update.id ), update ] )
	);
	const next = new Map( branches );
	const reordered = new Set();
	const leaving = [];
	branches.forEach( ( branch, key ) => {
		if ( ! branch.records.some( ( record ) => byId.has( record.id ) ) ) {
			return;
		}
		const records = [];
		branch.records.forEach( ( record ) => {
			const update = byId.get( record.id );
			if ( ! update ) {
				records.push( record );
				return;
			}
			const moved = { ...record };
			if ( update.parent !== undefined ) {
				moved.parent = update.parent;
			}
			if ( update.menu_order !== undefined ) {
				moved.menu_order = update.menu_order;
				reordered.add( key );
			}
			if ( parentKey( moved.parent ) === key ) {
				records.push( moved );
			} else {
				leaving.push( moved );
			}
		} );
		next.set( key, { ...branch, records } );
	} );

	leaving.forEach( ( record ) => {
		const key = parentKey( record.parent );
		let branch = next.get( key );
		if ( ! branch?.hasResolved ) {
			if ( ! emptyParents.includes( key ) ) {
				return;
			}
			branch = { ...EMPTY_BRANCH, page: 1, hasResolved: true };
		}
		next.set( key, { ...branch, records: [ ...branch.records, record ] } );
		reordered.add( key );
	} );

	reordered.forEach( ( key ) => {
		const branch = next.get( key );
		if ( branch ) {
			next.set( key, {
				...branch,
				records: [ ...branch.records ].sort(
					( a, b ) => ( a.menu_order || 0 ) - ( b.menu_order || 0 )
				),
			} );
		}
	} );
	return next;
}

function branchHasMore( branch ) {
	return Boolean(
		branch?.hasResolved &&
			branch.totalPages > 0 &&
			branch.page < branch.totalPages
	);
}

function buildNodesForParent( parentId, branches, seen = new Set() ) {
	const branch = branches.get( parentKey( parentId ) );
	if ( ! branch?.records?.length ) {
		return [];
	}
	return branch.records.map( ( page ) => {
		const id = normalizeId( page.id );
		if ( id < 1 || seen.has( id ) ) {
			return { page, children: [], branch: branches.get( id ) };
		}
		const nextSeen = new Set( seen );
		nextSeen.add( id );
		return {
			page,
			children: buildNodesForParent( id, branches, nextSeen ),
			branch: branches.get( id ),
		};
	} );
}

function findRecordInBranches( branches, id ) {
	const targetId = normalizeId( id );
	if ( targetId < 1 ) {
		return null;
	}
	for ( const branch of branches.values() ) {
		const record = branch.records.find( ( item ) => item.id === targetId );
		if ( record ) {
			return record;
		}
	}
	return null;
}

function collectDescendantIds( parentId, branches ) {
	const normalizedParent = normalizeId( parentId );
	if ( normalizedParent < 1 ) {
		return new Set();
	}

	const childrenByParent = new Map();
	branches.forEach( ( branch ) => {
		branch.records.forEach( ( record ) => {
			const id = normalizeId( record?.id );
			if ( id < 1 ) {
				return;
			}
			const recordParent = parentKey( record?.parent );
			if ( ! childrenByParent.has( recordParent ) ) {
				childrenByParent.set( recordParent, [] );
			}
			childrenByParent.get( recordParent ).push( id );
		} );
	} );

	const descendants = new Set();
	const stack = [ ...( childrenByParent.get( normalizedParent ) ?? [] ) ];
	while ( stack.length > 0 ) {
		const id = stack.pop();
		if ( descendants.has( id ) ) {
			continue;
		}
		descendants.add( id );
		stack.push( ...( childrenByParent.get( id ) ?? [] ) );
	}
	return descendants;
}

// The page preloads the first page of the root and open branches, and the
// open documents, from Screen::preload_paths(): change the query there too,
// or the sidebar waits for it again.
export function buildSidebarTreeBranchPath( parentId, page = 1 ) {
	return addQueryArgs( DOCUMENTS_PATH, {
		context: 'edit',
		parent: parentKey( parentId ),
		page: Math.max( 1, Math.floor( Number( page ) || 1 ) ),
		per_page: SIDEBAR_TREE_PER_PAGE,
		status: ACTIVE_STATUSES,
		cortext_in_tree: 1,
		cortext_tree_order: 1,
		orderby: 'menu_order',
		order: 'asc',
		_fields: TREE_FIELDS.join( ',' ),
	} );
}

// A single record also says whether it's in the tree, since a page can sit
// under a row, which the sidebar doesn't list. Branches only hold documents
// in the tree, and their fields match what the page preloads.
export function buildSidebarTreeRecordPath( id ) {
	return addQueryArgs( `${ DOCUMENTS_PATH }/${ normalizeId( id ) }`, {
		context: 'edit',
		_fields: [ ...TREE_FIELDS, 'cortext_in_tree' ].join( ',' ),
	} );
}

async function fetchBranchPage( registry, loadedIds, parentId, page ) {
	const receiveRecords = expectTreeRecords( registry, loadedIds );
	const [ response ] = await Promise.all( [
		apiFetch( {
			path: buildSidebarTreeBranchPath( parentId, page ),
			parse: false,
		} ),
		// core-data drops records of a post type it hasn't loaded.
		registry.resolveSelect( coreStore ).getEntitiesConfig( 'postType' ),
	] );
	const records = await response.json();
	const safeRecords = Array.isArray( records ) ? records : [];
	receiveRecords( safeRecords );
	return {
		records: safeRecords.map( treePlacement ),
		total: headerNumber( response, 'X-WP-Total', safeRecords.length ),
		totalPages: headerNumber(
			response,
			'X-WP-TotalPages',
			safeRecords.length > 0 ? page : 0
		),
	};
}

/**
 * State for the sidebar's lazy-loaded document tree.
 *
 * @param {Object}  args
 * @param {?number} args.selectedId           Currently selected page id, or null.
 * @param {?number} args.selectedCollectionId Currently selected collection id, or null.
 */
export default function useSidebarTree( { selectedId, selectedCollectionId } ) {
	const [ branches, setBranches ] = useState( () => new Map() );
	const [ expandedIds, setExpandedIds ] = useState( () => new Set() );
	const [ isResolvingPreferences, setIsResolvingPreferences ] =
		useState( true );
	const branchesRef = useRef( branches );
	const expandedIdsRef = useRef( expandedIds );
	const loadingRef = useRef( new Map() );
	const preferenceWriteRef = useRef( Promise.resolve() );
	const registry = useRegistry();
	const displayBranches = useTreeRecords( branches );

	useEffect( () => {
		branchesRef.current = branches;
	}, [ branches ] );

	useEffect( () => {
		expandedIdsRef.current = expandedIds;
	}, [ expandedIds ] );

	const loadedRecords = useMemo( () => {
		const byId = new Map();
		displayBranches.forEach( ( branch ) => {
			branch.records.forEach( ( record ) => {
				byId.set( record.id, record );
			} );
		} );
		return [ ...byId.values() ];
	}, [ displayBranches ] );

	const getBranch = useCallback(
		( parentId ) => branchesRef.current.get( parentKey( parentId ) ),
		[]
	);

	const loadBranch = useCallback(
		async ( parentId, options = {} ) => {
			const key = parentKey( parentId );
			const current = branchesRef.current.get( key ) ?? EMPTY_BRANCH;
			const append = options.append === true;
			const force = options.force === true;
			const page = append
				? Math.max( 1, current.page + 1 )
				: Math.max( 1, Math.floor( Number( options.page ) || 1 ) );

			if (
				! force &&
				! append &&
				current.hasResolved &&
				current.page >= page
			) {
				return current;
			}
			if ( append && current.hasResolved && ! branchHasMore( current ) ) {
				return current;
			}

			const loadKey = `${ key }:${ page }`;
			if ( loadingRef.current.has( loadKey ) ) {
				return loadingRef.current.get( loadKey );
			}
			setBranches( ( previous ) => {
				const next = new Map( previous );
				next.set( key, {
					...( previous.get( key ) ?? EMPTY_BRANCH ),
					isLoading: true,
					error: null,
				} );
				return next;
			} );

			const loadedIds =
				options.loadedIds ?? current.records.map( ( { id } ) => id );
			const promise = fetchBranchPage( registry, loadedIds, key, page )
				.then( ( result ) => {
					const previousBranch =
						branchesRef.current.get( key ) ?? EMPTY_BRANCH;
					const nextBranch = {
						records: append
							? mergeRecords(
									previousBranch.records,
									result.records
							  )
							: result.records,
						page,
						total: result.total,
						totalPages: result.totalPages,
						isLoading: false,
						hasResolved: true,
						error: null,
					};
					// The ref takes the branch now, not when React gets to the
					// update: what runs next (reopening saved branches, say)
					// reads it, and would ask for it again.
					branchesRef.current = new Map( branchesRef.current ).set(
						key,
						nextBranch
					);
					setBranches( ( previous ) =>
						new Map( previous ).set( key, nextBranch )
					);
					return nextBranch;
				} )
				.catch( ( error ) => {
					let nextBranch;
					setBranches( ( previous ) => {
						const previousBranch =
							previous.get( key ) ?? EMPTY_BRANCH;
						nextBranch = {
							...previousBranch,
							isLoading: false,
							hasResolved: previousBranch.hasResolved,
							error,
						};
						const next = new Map( previous );
						next.set( key, nextBranch );
						branchesRef.current = next;
						return next;
					} );
					return nextBranch;
				} )
				.finally( () => {
					loadingRef.current.delete( loadKey );
				} );
			loadingRef.current.set( loadKey, promise );
			return promise;
		},
		[ registry ]
	);

	const loadMore = useCallback(
		( parentId ) => loadBranch( parentId, { append: true } ),
		[ loadBranch ]
	);

	const refreshBranch = useCallback(
		async ( parentId ) => {
			const key = parentKey( parentId );
			const current = branchesRef.current.get( key );
			if ( ! current?.hasResolved ) {
				return loadBranch( key, { force: true } );
			}
			const pagesToLoad = Math.max( 1, current.page );
			// Page 1 replaces the branch, so the next pages need these from here.
			const loadedIds = current.records.map( ( { id } ) => id );
			let refreshed = null;
			for ( let page = 1; page <= pagesToLoad; page++ ) {
				refreshed = await loadBranch( key, {
					page,
					append: page > 1,
					force: true,
					loadedIds,
				} );
			}
			return refreshed;
		},
		[ loadBranch ]
	);

	const loadWholeBranch = useCallback(
		async ( parentId ) => {
			let branch = await loadBranch( parentId );
			while ( branchHasMore( branch ) && ! branch.error ) {
				branch = await loadBranch( parentId, { append: true } );
			}
			return branch;
		},
		[ loadBranch ]
	);

	const moveRecords = useCallback( ( updates, emptyParents ) => {
		branchesRef.current = applyRecordMoves(
			branchesRef.current,
			updates,
			emptyParents
		);
		setBranches( ( previous ) =>
			applyRecordMoves( previous, updates, emptyParents )
		);
	}, [] );

	const refreshLoadedBranches = useCallback( () => {
		const parentIds = [ ...branchesRef.current.keys() ];
		return Promise.allSettled(
			parentIds.map( ( parentId ) => refreshBranch( parentId ) )
		);
	}, [ refreshBranch ] );

	const persistExpanded = useCallback( ( ids ) => {
		const expanded = normalizeIds( ids );
		const write = () =>
			apiFetch( {
				path: SIDEBAR_TREE_PREFERENCES_PATH,
				method: 'PUT',
				data: { expanded },
			} );
		const promise = preferenceWriteRef.current.then( write, write );
		preferenceWriteRef.current = promise.catch( () => {} );
		return promise.catch( () => {} );
	}, [] );

	const setExpanded = useCallback(
		( updater, { persist = true } = {} ) => {
			const previous = expandedIdsRef.current;
			const next =
				typeof updater === 'function'
					? updater( previous )
					: new Set( normalizeIds( updater ) );
			expandedIdsRef.current = next;
			setExpandedIds( next );
			if ( persist ) {
				persistExpanded( [ ...next ] );
			}
		},
		[ persistExpanded ]
	);

	const expand = useCallback(
		( id, options = {} ) => {
			const normalized = normalizeId( id );
			if ( normalized < 1 ) {
				return;
			}
			setExpanded( ( previous ) => {
				if ( previous.has( normalized ) ) {
					return previous;
				}
				const next = new Set( previous );
				next.add( normalized );
				return next;
			}, options );
			loadBranch( normalized );
		},
		[ loadBranch, setExpanded ]
	);

	const toggleExpand = useCallback(
		( id ) => {
			const normalized = normalizeId( id );
			if ( normalized < 1 ) {
				return;
			}
			let shouldLoad = false;
			setExpanded( ( previous ) => {
				const next = new Set( previous );
				if ( next.has( normalized ) ) {
					next.delete( normalized );
					const descendants = collectDescendantIds(
						normalized,
						branchesRef.current
					);
					descendants.forEach( ( descendantId ) => {
						next.delete( descendantId );
					} );
				} else {
					next.add( normalized );
					shouldLoad = true;
				}
				return next;
			} );
			if ( shouldLoad ) {
				loadBranch( normalized );
			}
		},
		[ loadBranch, setExpanded ]
	);

	// Branches reopened together share ancestors. While they reopen, each
	// record is asked for once, so the page's preload of it answers every
	// branch that needs it; afterwards records are asked for fresh again.
	const restoringRecordsRef = useRef( null );
	const fetchRecord = useCallback( async ( id ) => {
		const normalized = normalizeId( id );
		if ( normalized < 1 ) {
			return null;
		}
		const loaded = findRecordInBranches( branchesRef.current, normalized );
		if ( loaded ) {
			return loaded;
		}
		const restoring = restoringRecordsRef.current;
		if ( restoring?.has( normalized ) ) {
			return restoring.get( normalized );
		}
		const request = apiFetch( {
			path: buildSidebarTreeRecordPath( normalized ),
		} ).catch( () => null );
		restoring?.set( normalized, request );
		return request;
	}, [] );

	const loadBranchUntilContains = useCallback(
		async ( parentId, childId, maxPages = Infinity ) => {
			const key = parentKey( parentId );
			const targetId = normalizeId( childId );
			let branch = branchesRef.current.get( key );
			if (
				branch?.records.some( ( record ) => record.id === targetId )
			) {
				return branch;
			}
			branch = await loadBranch( key );
			let pages = 1;
			while (
				pages++ < maxPages &&
				branch?.hasResolved &&
				! branch.records.some( ( record ) => record.id === targetId ) &&
				branchHasMore( branch )
			) {
				branch = await loadBranch( key, { append: true } );
			}
			return branch;
		},
		[ loadBranch ]
	);

	const revealRecordPath = useCallback(
		async ( id, { persist = true, maxPages } = {} ) => {
			let cursor = await fetchRecord( id );
			if ( ! cursor ) {
				return;
			}
			const chain = [];
			const seen = new Set();
			while ( cursor && ! seen.has( cursor.id ) ) {
				// A page under a row sits outside the sidebar, which never
				// lists the row, so there's nothing to open up to it.
				if ( ! isInTree( cursor ) ) {
					return;
				}
				seen.add( cursor.id );
				chain.unshift( cursor );
				const parentId = normalizeId( cursor.parent );
				if ( parentId < 1 ) {
					break;
				}
				cursor = await fetchRecord( parentId );
			}

			let parentId = ROOT_PARENT_ID;
			for ( const record of chain ) {
				await loadBranchUntilContains( parentId, record.id, maxPages );
				parentId = record.id;
			}

			const ancestorIds = chain
				.slice( 0, -1 )
				.map( ( record ) => record.id );
			if ( ancestorIds.length > 0 ) {
				setExpanded(
					( previous ) => {
						let changed = false;
						const next = new Set( previous );
						ancestorIds.forEach( ( ancestorId ) => {
							if ( ! next.has( ancestorId ) ) {
								next.add( ancestorId );
								changed = true;
							}
						} );
						return changed ? next : previous;
					},
					{ persist }
				);
				ancestorIds.forEach( ( ancestorId ) =>
					loadBranch( ancestorId )
				);
			}
		},
		[ fetchRecord, loadBranch, loadBranchUntilContains, setExpanded ]
	);

	useEffect( () => {
		loadBranch( ROOT_PARENT_ID );
	}, [ loadBranch ] );

	// Read once the open branches are back, so the first reveal finds the
	// open document there instead of asking for it.
	const selectedTargetRef = useRef( null );
	selectedTargetRef.current = selectedId ?? selectedCollectionId ?? null;
	useEffect( () => {
		let cancelled = false;
		const restoringRecords = new Map();
		restoringRecordsRef.current = restoringRecords;
		setIsResolvingPreferences( true );
		// After the root branch, so reopening finds the top-level records
		// there instead of asking for each again.
		Promise.all( [
			apiFetch( { path: SIDEBAR_TREE_PREFERENCES_PATH } ),
			loadBranch( ROOT_PARENT_ID ),
		] )
			.then( ( [ response ] ) => {
				if ( cancelled ) {
					return;
				}
				const ids = normalizeIds( response?.expanded );
				const restored = new Set( ids );
				expandedIdsRef.current = restored;
				setExpandedIds( restored );
				// Still resolving until the open branches, and then the way
				// down to the open document, are back too, so the sidebar
				// can show the tree whole instead of growing.
				return Promise.allSettled(
					ids.map( ( id ) =>
						revealRecordPath( id, { persist: false } ).then( () =>
							loadBranch( id )
						)
					)
				).then( () => {
					const targetId = selectedTargetRef.current;
					return targetId === null || cancelled
						? undefined
						: revealRecordPath( targetId, { persist: true } );
				} );
			} )
			.catch( () => {} )
			.finally( () => {
				if ( restoringRecordsRef.current === restoringRecords ) {
					restoringRecordsRef.current = null;
				}
				if ( ! cancelled ) {
					setIsResolvingPreferences( false );
				}
			} );
		return () => {
			cancelled = true;
		};
	}, [ loadBranch, revealRecordPath ] );

	useEffect( () => {
		const targetId = selectedId ?? selectedCollectionId ?? null;
		// The restore above reveals the document open on load.
		if ( targetId === null || isResolvingPreferences ) {
			return;
		}
		revealRecordPath( targetId, { persist: true } );
	}, [
		selectedId,
		selectedCollectionId,
		isResolvingPreferences,
		revealRecordPath,
	] );

	// In an effect, so the row is in its new place by then.
	const [ revealed, setRevealed ] = useState( null );
	useEffect( () => {
		revealed?.onReveal?.();
	}, [ revealed ] );

	useEffect( () => {
		const handleTreeChange = ( event ) => {
			const parentId = event?.detail?.parentId;
			const revealId = normalizeId( event?.detail?.revealId );
			const expandId = normalizeId( event?.detail?.expandId );
			let refreshPromise;
			if ( normalizeId( parentId ) > 0 || parentId === ROOT_PARENT_ID ) {
				refreshPromise = refreshBranch( parentId );
			} else {
				refreshPromise = refreshLoadedBranches();
			}
			if ( revealId > 0 ) {
				Promise.resolve( refreshPromise )
					.finally( () =>
						revealRecordPath( revealId, {
							maxPages: REVEAL_MAX_PAGES,
						} )
					)
					.finally( () =>
						setRevealed( { onReveal: event.detail.onReveal } )
					);
			}
			if ( expandId > 0 ) {
				Promise.resolve( refreshPromise ).finally( () => {
					expand( expandId );
				} );
			}
		};
		window.addEventListener( SIDEBAR_TREE_CHANGED_EVENT, handleTreeChange );
		return () =>
			window.removeEventListener(
				SIDEBAR_TREE_CHANGED_EVENT,
				handleTreeChange
			);
	}, [ expand, refreshBranch, refreshLoadedBranches, revealRecordPath ] );

	const tree = useMemo(
		() => buildNodesForParent( ROOT_PARENT_ID, displayBranches ),
		[ displayBranches ]
	);
	const rootBranch = displayBranches.get( ROOT_PARENT_ID ) ?? EMPTY_BRANCH;

	return {
		tree,
		pages: loadedRecords,
		rootBranch,
		isResolvingPages:
			( rootBranch.isLoading && ! rootBranch.hasResolved ) ||
			isResolvingPreferences,
		expandedIds,
		toggleExpand,
		expand,
		loadBranch,
		loadWholeBranch,
		loadMore,
		moveRecords,
		refreshBranch,
		refreshLoadedBranches,
		getBranch,
	};
}
