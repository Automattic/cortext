import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { addQueryArgs } from '@wordpress/url';
import {
	useState,
	useMemo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
} from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { isInTree } from '../../documents/capabilities';
import { SIDEBAR_TREE_CHANGED_EVENT } from '../../hooks/sidebarTreeInvalidation';

export const ROOT_PARENT_ID = 0;
export const SIDEBAR_TREE_PER_PAGE = 20;
export const SIDEBAR_TREE_PREFERENCES_PATH =
	'/cortext/v1/sidebar-tree-preferences';

const DOCUMENTS_PATH = '/wp/v2/crtxt_documents';
const ACTIVE_STATUSES = [ 'draft', 'private', 'publish' ];
const TREE_FIELDS = [
	'id',
	'type',
	'parent',
	'menu_order',
	'status',
	'slug',
	'title',
	'meta',
	'cortext_defines_trait',
	'cortext_has_tree_children',
	'cortext_frozen',
];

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

function treeTitle( title ) {
	if ( typeof title === 'string' ) {
		return { raw: title, rendered: title };
	}
	if ( ! title || typeof title !== 'object' ) {
		return undefined;
	}
	return {
		raw: title.raw ?? title.rendered ?? '',
		rendered: title.rendered ?? title.raw ?? '',
	};
}

// Overlay the selected record's tree-consumed fields from core-data onto the
// loaded REST snapshots. `title` is compared on `raw` alone: core-data holds
// the raw string, while a snapshot's `rendered` came through `the_title`, so
// comparing both would treat every texturized title as edited. `status` keeps
// row actions current, and `slug` feeds canonical sidebar navigation.
export function overlaySidebarTreeRecord( branches, recordId, fields ) {
	if ( ! fields ) {
		return branches;
	}

	const title = treeTitle( fields.title );
	let nextBranches;
	for ( const [ key, branch ] of branches ) {
		const index = branch.records.findIndex(
			( record ) => record.id === recordId
		);
		const record = branch.records[ index ];
		if ( ! record ) {
			continue;
		}
		const titleChanged =
			title !== undefined && record.title?.raw !== title.raw;
		const iconChanged =
			typeof fields.icon === 'string' &&
			record.meta?.cortext_document_icon !== fields.icon;
		const statusChanged =
			typeof fields.status === 'string' &&
			record.status !== fields.status;
		const slugChanged =
			typeof fields.slug === 'string' && record.slug !== fields.slug;
		if (
			! titleChanged &&
			! iconChanged &&
			! statusChanged &&
			! slugChanged
		) {
			continue;
		}

		const records = [ ...branch.records ];
		const nextRecord = { ...record };
		if ( titleChanged ) {
			nextRecord.title = title;
		}
		if ( iconChanged ) {
			nextRecord.meta = {
				...( record.meta ?? {} ),
				cortext_document_icon: fields.icon,
			};
		}
		if ( statusChanged ) {
			nextRecord.status = fields.status;
		}
		if ( slugChanged ) {
			nextRecord.slug = fields.slug;
		}
		records[ index ] = nextRecord;
		nextBranches ??= new Map( branches );
		nextBranches.set( key, { ...branch, records } );
	}
	return nextBranches ?? branches;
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

async function fetchBranchPage( parentId, page ) {
	const response = await apiFetch( {
		path: buildSidebarTreeBranchPath( parentId, page ),
		parse: false,
	} );
	const records = await response.json();
	const safeRecords = Array.isArray( records ) ? records : [];
	return {
		records: safeRecords,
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
	const selectedRecordId = normalizeId(
		selectedId ?? selectedCollectionId ?? 0
	);
	const selectedTreeFields = useSelect(
		( select ) => {
			if ( selectedRecordId < 1 ) {
				return null;
			}
			// Only read a record the editor has already loaded. Calling
			// `getEditedEntityRecord` first would start the record fetch from
			// here, ahead of the editor, and a page opened that way can mount
			// with empty content and save it over the real body.
			if (
				! select( coreStore ).hasEntityRecord(
					'postType',
					DOCUMENT_POST_TYPE,
					selectedRecordId
				)
			) {
				return null;
			}
			const record = select( coreStore ).getEditedEntityRecord(
				'postType',
				DOCUMENT_POST_TYPE,
				selectedRecordId
			);
			if ( ! record ) {
				return null;
			}
			return {
				title: record.title,
				icon: record.meta?.cortext_document_icon,
				status: record.status,
				slug: record.slug,
			};
		},
		[ selectedRecordId ]
	);

	useEffect( () => {
		branchesRef.current = branches;
	}, [ branches ] );

	useEffect( () => {
		expandedIdsRef.current = expandedIds;
	}, [ expandedIds ] );

	// The overlay below only covers the selected record, so when the selection
	// moves, write the outgoing record's last core-data fields into the
	// snapshots. Otherwise its row would fall back to the pre-edit copy. A
	// layout effect commits it before paint, so the stale title never flashes.
	// It depends on the selection only, never on `branches`, so it cannot loop.
	// tech-debt.md#td-sidebar-tree-local-cache
	const lastSelectedRef = useRef( {
		id: selectedRecordId,
		fields: selectedTreeFields,
	} );
	useLayoutEffect( () => {
		const previous = lastSelectedRef.current;
		lastSelectedRef.current = {
			id: selectedRecordId,
			fields: selectedTreeFields,
		};
		if ( previous.id === selectedRecordId || ! previous.fields ) {
			return;
		}
		setBranches( ( current ) =>
			overlaySidebarTreeRecord( current, previous.id, previous.fields )
		);
	}, [ selectedRecordId, selectedTreeFields ] );

	// Branch membership and pagination stay local. Render-path consumers get
	// the active entity's title, icon, status, and slug from core-data without
	// refetching every loaded parent/page.
	const displayBranches = useMemo(
		() =>
			overlaySidebarTreeRecord(
				branches,
				selectedRecordId,
				selectedTreeFields
			),
		[ branches, selectedRecordId, selectedTreeFields ]
	);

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

	const loadBranch = useCallback( async ( parentId, options = {} ) => {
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

		const promise = fetchBranchPage( key, page )
			.then( ( result ) => {
				const previousBranch =
					branchesRef.current.get( key ) ?? EMPTY_BRANCH;
				const nextBranch = {
					records: append
						? mergeRecords( previousBranch.records, result.records )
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
					const previousBranch = previous.get( key ) ?? EMPTY_BRANCH;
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
	}, [] );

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
			let refreshed = null;
			for ( let page = 1; page <= pagesToLoad; page++ ) {
				refreshed = await loadBranch( key, {
					page,
					append: page > 1,
					force: true,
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
		async ( parentId, childId ) => {
			const key = parentKey( parentId );
			const targetId = normalizeId( childId );
			let branch = branchesRef.current.get( key );
			if (
				branch?.records.some( ( record ) => record.id === targetId )
			) {
				return branch;
			}
			branch = await loadBranch( key );
			while (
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
		async ( id, { persist = true } = {} ) => {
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
				await loadBranchUntilContains( parentId, record.id );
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

	useEffect( () => {
		const handleTreeChange = ( event ) => {
			const parentId = event?.detail?.parentId;
			const revealId = normalizeId( event?.detail?.revealId );
			let refreshPromise;
			if ( normalizeId( parentId ) > 0 || parentId === ROOT_PARENT_ID ) {
				refreshPromise = refreshBranch( parentId );
			} else {
				refreshPromise = refreshLoadedBranches();
			}
			if ( revealId > 0 ) {
				Promise.resolve( refreshPromise ).finally( () => {
					revealRecordPath( revealId );
				} );
			}
		};
		window.addEventListener( SIDEBAR_TREE_CHANGED_EVENT, handleTreeChange );
		return () =>
			window.removeEventListener(
				SIDEBAR_TREE_CHANGED_EVENT,
				handleTreeChange
			);
	}, [ refreshBranch, refreshLoadedBranches, revealRecordPath ] );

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
