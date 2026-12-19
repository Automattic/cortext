import { useNavigate, useParams, useSearch } from '@wordpress/route';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { normalizeRowDetailMode, setPeekToFullStage } from './rowDetailUtils';
import { getPeekAddress, getPeekKind, getPeekKindForUri } from './peek/kinds';
import { getPeekRestore } from './peek/restoreKinds';
import {
	PEEK_SEARCH_PARAM,
	lastPeek,
	parsePeekParam,
	setPinnedPeekCarry,
	withPeeks,
	withoutLastPeek,
	withoutPeeks,
} from '../router/peekSearch';
import { parseTarget } from '../router/entityRouteReducer';
import {
	DOCUMENT_OPENED_EVENT,
	notifyProductEvent,
} from '../hooks/productEvents';
import { useActiveEditor } from './ActiveEditorContext';
import { useDocumentTrashInvalidation } from '../hooks/documentTrashInvalidation';
import { useDocumentArchiveInvalidation } from '../hooks/documentArchiveInvalidation';
import {
	joinNextViewTransition,
	whenViewTransitionsSettled,
} from '../hooks/viewTransition';

// Split the contexts so callers don't rerender on state they do not use:
// chips need actions, tables need peek state, and the host needs save and
// transition hooks.
//
// The action and state contexts ship with safe defaults so that consumers
// rendered outside the app shell (e.g. CollectionDataViews inside the block
// editor preview of a data-view block) keep working: opening a row is a no-op
// there, and there is no peek to read. Only the host hook requires the real
// provider, since rendering the peek surface without it makes no sense.
const NO_PEEK_ACTIONS = {
	openDocument: () => {},
	closeDocument: () => {},
	requestMode: () => {},
	registerPeekSource: () => () => {},
};
const NO_PEEK_STATE = { peek: null, isPinned: false };

const PeekActionsContext = createContext( NO_PEEK_ACTIONS );
const PeekStateContext = createContext( NO_PEEK_STATE );
const PeekOpenIdContext = createContext( null );
const PeekSurfaceContext = createContext( null );

export function useDocumentPeekActions() {
	return useContext( PeekActionsContext );
}

export function useDocumentPeekState() {
	return useContext( PeekStateContext );
}

// Tables only need to know which row is open. Reading the whole peek state
// would re-render every cell on each mode switch.
export function useOpenDocumentId() {
	return useContext( PeekOpenIdContext );
}

export function useDocumentPeekSurface() {
	const value = useContext( PeekSurfaceContext );
	if ( ! value ) {
		throw new Error(
			'useDocumentPeekSurface must be used inside DocumentPeekProvider'
		);
	}
	return value;
}

// If the route never starts a view transition for the full-screen swap, close
// the peek anyway after this long.
const PEEK_TO_FULL_FALLBACK_MS = 2000;
// Matches the shell's resize transition in RowDetailView.scss.
const PEEK_RESIZE_MS = 280;

function peekKey( peek ) {
	return peek ? `${ peek.mode }:${ peek.uri }` : '';
}

function openPeekKey( peek ) {
	return peek && ! peek.isExiting
		? peekKey( { mode: peek.mode, uri: getPeekAddress( peek ) } )
		: '';
}

// Keep peek state at app scope. The address says which document is peeked
// and how (see router/peekSearch.js): user actions write it, and Back,
// Forward, reloads and links read it, both through the same flush-first
// transitions. DocumentPeekHost renders the heavy RowDetailView stack
// separately, so action-only callers do not import it.
export function DocumentPeekProvider( { children } ) {
	const navigate = useNavigate();
	const { registerPeekEditor } = useActiveEditor();
	const search = useSearch( { strict: false } );
	const params = useParams( { strict: false } );
	const pageUriRef = useRef( '' );
	pageUriRef.current = params?._splat ?? '';
	const urlPeeks = parsePeekParam( search?.[ PEEK_SEARCH_PARAM ] );
	const urlPeeksRef = useRef( urlPeeks );
	urlPeeksRef.current = urlPeeks;
	const urlPeek = lastPeek( urlPeeks );
	const urlKey = peekKey( urlPeek );
	const urlKeyRef = useRef( urlKey );
	urlKeyRef.current = urlKey;

	// peek: null | { docId, slug, postType, collectionId, mode, source, back, adoptableCollectionIds }
	// source is the table behind the peek: { collectionId, getRowList, refresh, onModeChange }
	// back, on a peek opened from a list, leads back to it: { label, onBack }.
	// adoptableCollectionIds, on a peek opened from the address, lists the
	// collections whose table can take it over once the table mounts.
	const [ peek, setPeek ] = useState( null );
	const peekRef = useRef( peek );
	peekRef.current = peek;
	// The address of the peek the last transition set. A transition that
	// isn't part of a click can see its address arrive before its state;
	// this tells the address reader the two already agree.
	const appliedKeyRef = useRef( '' );

	// A peek in the address that still has to find its document:
	// null | { uri, mode, kind }
	const [ restoring, setRestoring ] = useState( null );
	const restoringRef = useRef( restoring );
	restoringRef.current = restoring;

	// What each address opened last, so Back and Forward reopen a peek without
	// fetching it again. The table behind it comes from the registry below.
	// Moving documents to or from the Trash or the archive forgets it all, so
	// Back checks a removed document again like a reload would.
	const contextByUriRef = useRef( new Map() );
	const forgetOpenedDocuments = useCallback(
		() => contextByUriRef.current.clear(),
		[]
	);
	useDocumentTrashInvalidation( forgetOpenedDocuments );
	useDocumentArchiveInvalidation( forgetOpenedDocuments );

	// Every mounted table, so a peek rebuilt from the address can use the
	// page's table for its properties and previous/next.
	const sourcesRef = useRef( new Set() );
	const findSource = useCallback( ( collectionId ) => {
		for ( const source of sourcesRef.current ) {
			if ( String( source.collectionId ) === String( collectionId ) ) {
				return source;
			}
		}
		return null;
	}, [] );

	// Reopens a peek this session already opened at that address, with the
	// table behind it if it's still on the page.
	const knownPeek = useCallback(
		( { uri, mode } ) => {
			const known = contextByUriRef.current.get( uri );
			if ( ! known ) {
				return null;
			}
			const usesSource =
				known.collectionId && getPeekKind( known.postType ).usesSource;
			return {
				...known,
				mode,
				source: usesSource ? findSource( known.collectionId ) : null,
				// The table may mount after the peek reopens.
				adoptableCollectionIds: usesSource
					? [ Number( known.collectionId ) ]
					: [],
			};
		},
		[ findSource ]
	);

	// The pin lives in memory. Closing the peek or opening it full-page clears
	// it, but row-to-row moves keep it so a pinned peek stays put.
	const [ isPinned, setIsPinned ] = useState( false );
	const isPinnedRef = useRef( isPinned );
	isPinnedRef.current = isPinned;
	useLayoutEffect( () => {
		setPinnedPeekCarry(
			isPinned && peek?.mode === 'side' && ! peek?.isExiting
		);
	}, [ isPinned, peek?.mode, peek?.isExiting ] );
	useEffect( () => () => setPinnedPeekCarry( false ), [] );

	// RowDetailView exposes flush/discard through onApi. Run it before close or
	// row switches so unsaved edits do not vanish.
	const detailApiRef = useRef( null );
	const [ pendingTransition, setPendingTransition ] = useState( null );
	const [ saveError, setSaveError ] = useState( null );

	// Full screen keeps the peek on screen until the route swaps the page in,
	// then closes it inside that view transition so the panel grows into it.
	const pendingFullExitRef = useRef( null );
	const cancelPendingFullExit = useCallback( () => {
		const pending = pendingFullExitRef.current;
		if ( ! pending ) {
			return;
		}
		pending.leave();
		clearTimeout( pending.timeout );
		pendingFullExitRef.current = null;
		setPeekToFullStage( null );
	}, [] );
	useEffect( () => cancelPendingFullExit, [ cancelPendingFullExit ] );
	const exitToFull = useCallback( () => {
		const finish = () => {
			clearTimeout( pendingFullExitRef.current?.timeout );
			pendingFullExitRef.current = null;
			setPeekToFullStage( 'entering' );
			setPeek( null );
			whenViewTransitionsSettled( 0 ).then( () =>
				setPeekToFullStage( null )
			);
		};
		setPeekToFullStage( 'leaving' );
		setPeek( ( current ) =>
			current ? { ...current, isExiting: true } : current
		);
		pendingFullExitRef.current = {
			leave: joinNextViewTransition( finish ),
			timeout: setTimeout( () => {
				pendingFullExitRef.current?.leave();
				finish();
			}, PEEK_TO_FULL_FALLBACK_MS ),
		};
	}, [] );

	const setDetailApi = useCallback(
		( api ) => {
			detailApiRef.current = api;
			registerPeekEditor( api );
		},
		[ registerPeekEditor ]
	);

	// Saving the peek mode re-renders the whole collection view, so it waits
	// until the resize is over and the main thread is free. Any other
	// transition saves it right away, while the collection is still mounted.
	const pendingModeSaveRef = useRef( null );
	const saveModeNow = useCallback( () => {
		const save = pendingModeSaveRef.current;
		pendingModeSaveRef.current = null;
		save?.();
	}, [] );
	const saveModeLater = useCallback(
		( save ) => {
			pendingModeSaveRef.current = save;
			setTimeout( () => {
				if ( typeof window.requestIdleCallback === 'function' ) {
					window.requestIdleCallback( saveModeNow, {
						timeout: 1000,
					} );
				} else {
					saveModeNow();
				}
			}, PEEK_RESIZE_MS );
		},
		[ saveModeNow ]
	);

	// Transitions that come from the address (Back, Forward, a reload) only
	// update the peek; the rest write the address too. The address can stack
	// peeks, and only the last one opens. `stack` says what happens to the
	// ones already there:
	// - reset: the peek replaces them all.
	// - push: the peek goes over them.
	// - top: the peek replaces the last one.
	// - pop: the last one goes, and the one under it opens again.
	const writePeekAddress = useCallback(
		( nextPeek, { replace = false, stack = 'reset' } = {} ) => {
			const uri = nextPeek ? getPeekAddress( nextPeek ) : null;
			navigate( {
				search: ( current ) => {
					const peeks =
						stack === 'reset'
							? []
							: parsePeekParam( current?.[ PEEK_SEARCH_PARAM ] );
					const kept =
						stack === 'push' ? peeks : peeks.slice( 0, -1 );
					return withPeeks( current, [
						...kept,
						...( uri ? [ { mode: nextPeek.mode, uri } ] : [] ),
					] );
				},
				replace,
			} );
		},
		[ navigate ]
	);

	const applyTransition = useCallback(
		( transition ) => {
			setSaveError( null );
			setPendingTransition( null );
			cancelPendingFullExit();
			if ( transition.type !== 'mode' ) {
				saveModeNow();
				setRestoring( null );
			}
			const write = ! transition.fromUrl;

			if ( transition.type === 'close' ) {
				// A peek stacked over another gives way to it. One this
				// session hasn't opened yet comes back through the address.
				const under = write
					? lastPeek( urlPeeksRef.current.slice( 0, -1 ) )
					: null;
				const nextPeek = under ? knownPeek( under ) : null;
				appliedKeyRef.current = openPeekKey( nextPeek );
				setPeek( nextPeek );
				setIsPinned( false );
				if ( write ) {
					writePeekAddress( null, {
						replace: transition.replace,
						stack: 'pop',
					} );
				}
				transition.after?.();
			} else if ( transition.type === 'restore' ) {
				appliedKeyRef.current = '';
				setPeek( null );
				setIsPinned( false );
				setRestoring( transition.restoring );
			} else if ( transition.type === 'peek' ) {
				const nextPeek = transition.peek;
				const uri = getPeekAddress( nextPeek );
				if ( uri ) {
					contextByUriRef.current.set( uri, {
						docId: nextPeek.docId,
						slug: nextPeek.slug,
						postType: nextPeek.postType,
						collectionId: nextPeek.collectionId,
					} );
				}
				// Reopening what's already open doesn't add a step.
				const isSame =
					openPeekKey( peekRef.current ) === openPeekKey( nextPeek );
				appliedKeyRef.current = openPeekKey( nextPeek );
				setPeek( nextPeek );
				setIsPinned( ( current ) =>
					transition.preservePin ? current : false
				);
				if ( write ) {
					writePeekAddress( nextPeek, {
						replace: transition.replace || isSame,
						stack: transition.stack,
					} );
				}
			} else if ( transition.type === 'mode' ) {
				appliedKeyRef.current = openPeekKey(
					peekRef.current && {
						...peekRef.current,
						mode: transition.mode,
					}
				);
				setPeek( ( current ) =>
					current ? { ...current, mode: transition.mode } : current
				);
				if ( write && peekRef.current ) {
					writePeekAddress(
						{ ...peekRef.current, mode: transition.mode },
						{ replace: true, stack: 'top' }
					);
				}
			} else if ( transition.type === 'full' ) {
				appliedKeyRef.current = '';
				setIsPinned( false );
				if ( peekRef.current ) {
					exitToFull();
				}
				const { uri, search: locationSearch } = transition.location;
				navigate( {
					to: '/$',
					params: { _splat: uri },
					search: ( current ) =>
						withoutPeeks( locationSearch( current ) ),
				} );
			}
		},
		[
			cancelPendingFullExit,
			exitToFull,
			knownPeek,
			navigate,
			saveModeNow,
			writePeekAddress,
		]
	);

	const runTransition = useCallback(
		async ( transition, options = {} ) => {
			const api = detailApiRef.current;
			setSaveError( null );

			// Capture the open peek's source before flushing. flush may
			// resolve after RowDetailView has already unmounted (close / full),
			// so its onSaved won't reach us. We trigger source.refresh here
			// instead, with the same "only when there were pending edits"
			// signal the old CDV runDetailTransition used.
			const refreshAfterFlush = api?.hasPendingEdits?.() ?? false;
			const sourceToRefresh = peekRef.current?.source ?? null;
			// A transition read from the address is dropped when the address
			// moved on while the editor saved, like Forward right after Back.
			// The newer address already matches the open peek.
			const isStale = () =>
				transition.fromUrl && transition.urlKey !== urlKeyRef.current;

			if ( options.discard ) {
				api?.discard?.();
				if ( isStale() ) {
					setSaveError( null );
					setPendingTransition( null );
					return true;
				}
				applyTransition( transition );
				sourceToRefresh?.refresh?.();
				return true;
			}

			if ( api?.flush ) {
				const didSave = await api.flush();
				if ( ! didSave ) {
					setPendingTransition( transition );
					setSaveError(
						__(
							"Couldn't save changes. Retry or discard your edits to continue.",
							'cortext'
						)
					);
					return false;
				}
			}

			if ( isStale() ) {
				setPendingTransition( null );
				return true;
			}
			applyTransition( transition );
			if ( refreshAfterFlush ) {
				sourceToRefresh?.refresh?.();
			}
			return true;
		},
		[ applyTransition ]
	);

	const openDocument = useCallback(
		( {
			id,
			slug = '',
			postType = null,
			collectionId = null,
			preferredMode = null,
			source = null,
			over = false,
			back = null,
		} ) => {
			if ( ! id ) {
				return;
			}
			notifyProductEvent( DOCUMENT_OPENED_EVENT );
			const current = peekRef.current;
			const currentMode = current?.mode;
			// Over a peek of another kind, the new one stacks, so closing it
			// goes back there. Over one of its own kind it takes its place.
			const isOpen = Boolean( current && ! current.isExiting );
			const stacks = over && isOpen && current.postType !== postType;
			// If a side/modal peek is already open, reuse its mode. Caller
			// preference only matters for the first open; without one, the
			// kind's own default applies. A stacked peek takes its own mode.
			const isSticky =
				! stacks &&
				( currentMode === 'side' || currentMode === 'modal' );
			const nextMode = isSticky
				? currentMode
				: normalizeRowDetailMode(
						preferredMode ?? getPeekKind( postType ).defaultMode
				  );
			const preservePin = isSticky && isPinnedRef.current;

			if ( nextMode === 'full' ) {
				const location = getPeekKind( postType ).getFullScreenLocation(
					{ id, slug, collectionId }
				);
				if ( location ) {
					runTransition( { type: 'full', location } );
				}
				return;
			}

			let stack = 'reset';
			if ( stacks ) {
				stack = 'push';
			} else if ( over && isOpen ) {
				stack = 'top';
			}

			runTransition( {
				type: 'peek',
				preservePin,
				stack,
				peek: {
					docId: id,
					slug,
					postType,
					collectionId,
					mode: nextMode,
					source,
					// Taking the place of its own kind keeps the way back.
					back: stack === 'top' ? back ?? current.back : back,
				},
			} );
		},
		[ runTransition ]
	);

	const closeDocument = useCallback(
		() => runTransition( { type: 'close' } ),
		[ runTransition ]
	);

	// Closes the peek and goes back to the list it was opened from.
	const goBack = useCallback(
		() =>
			runTransition( {
				type: 'close',
				after: peekRef.current?.back?.onBack,
			} ),
		[ runTransition ]
	);

	// Closes without adding a step, for a peek that should never have opened.
	const dismissDocument = useCallback(
		() => runTransition( { type: 'close', replace: true } ),
		[ runTransition ]
	);

	const requestMode = useCallback(
		( mode ) => {
			const current = peekRef.current;
			if ( ! current ) {
				return;
			}
			if ( mode === 'full' ) {
				const location = getPeekKind(
					current.postType
				).getFullScreenLocation( {
					id: current.docId,
					slug: current.slug,
					collectionId: current.collectionId,
				} );
				if ( location ) {
					runTransition( { type: 'full', location } );
				}
				return;
			}
			if ( mode === current.mode ) {
				return;
			}
			// The editor stays mounted across modes, so there are no edits to
			// flush first. Switch right away so the resize starts on the click.
			applyTransition( { type: 'mode', mode } );
			saveModeLater( () => current.source?.onModeChange?.( mode ) );
		},
		[ applyTransition, runTransition, saveModeLater ]
	);

	const goToAdjacentDocument = useCallback(
		( direction ) => {
			const current = peekRef.current;
			if ( ! current ) {
				return;
			}
			const rows = current.source?.getRowList?.() ?? [];
			const idx = rows.findIndex(
				( candidate ) =>
					String( candidate?.id ) === String( current.docId )
			);
			if ( idx < 0 ) {
				return;
			}
			const nextRow = rows[ idx + direction ];
			if ( ! nextRow?.id ) {
				return;
			}
			// Moving through the table replaces the step, so Back still
			// closes the peek.
			runTransition( {
				type: 'peek',
				preservePin: true,
				replace: true,
				stack: 'top',
				peek: {
					...current,
					docId: nextRow.id,
					slug: nextRow.slug ?? '',
				},
			} );
		},
		[ runTransition ]
	);

	const retryPendingTransition = useCallback( () => {
		if ( pendingTransition ) {
			runTransition( pendingTransition );
		}
	}, [ pendingTransition, runTransition ] );

	const discardPendingTransition = useCallback( () => {
		if ( pendingTransition ) {
			runTransition( pendingTransition, { discard: true } );
		}
	}, [ pendingTransition, runTransition ] );

	const togglePin = useCallback( () => {
		setIsPinned( ( current ) => ! current );
	}, [] );

	// A table holding a rebuilt peek's document takes it over: the peek shows
	// that table's properties and walks its rows.
	const registerPeekSource = useCallback( ( source ) => {
		if ( ! source?.collectionId ) {
			return () => {};
		}
		sourcesRef.current.add( source );
		setPeek( ( current ) =>
			current?.adoptableCollectionIds &&
			! current.source &&
			current.adoptableCollectionIds.includes(
				Number( source.collectionId )
			)
				? {
						...current,
						collectionId: source.collectionId,
						source,
				  }
				: current
		);
		return () => {
			sourcesRef.current.delete( source );
		};
	}, [] );

	// Read the address. This runs when the peek in it changes, not when the
	// peek state does, so the render between a write and its arrival doesn't
	// undo the write.
	useEffect( () => {
		const current = peekRef.current;
		if (
			urlKey === openPeekKey( current ) ||
			urlKey === appliedKeyRef.current
		) {
			if ( ! urlPeek ) {
				setRestoring( null );
			}
			return;
		}
		if ( ! urlPeek ) {
			setRestoring( null );
			if ( current && ! current.isExiting ) {
				runTransition( { type: 'close', fromUrl: true, urlKey } );
			}
			return;
		}
		if (
			current &&
			! current.isExiting &&
			getPeekAddress( current ) === urlPeek.uri
		) {
			applyTransition( {
				type: 'mode',
				mode: urlPeek.mode,
				fromUrl: true,
			} );
			return;
		}
		const kind = getPeekKindForUri( urlPeek.uri );
		if ( ! kind ) {
			navigate( { search: withoutLastPeek, replace: true } );
			return;
		}
		const known = knownPeek( urlPeek );
		if ( known ) {
			runTransition( {
				type: 'peek',
				fromUrl: true,
				urlKey,
				peek: known,
			} );
			return;
		}
		runTransition( {
			type: 'restore',
			fromUrl: true,
			urlKey,
			restoring: { uri: urlPeek.uri, mode: urlPeek.mode, kind },
		} );
		// Only a new peek in the address should start a transition.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ urlKey ] );

	// Pick the collection a rebuilt peek shows: the page's table holding the
	// document, then the page itself when it's one of the document's
	// collections, then the document's first collection.
	const onRestored = useCallback(
		( { docId, slug, postType, traitIds } ) => {
			const pending = restoringRef.current;
			if ( ! pending ) {
				return;
			}
			const { usesSource } = getPeekKind( postType );
			let source = null;
			for ( const candidate of usesSource ? sourcesRef.current : [] ) {
				if ( traitIds.includes( Number( candidate.collectionId ) ) ) {
					source = candidate;
					break;
				}
			}
			const pageId = parseTarget( pageUriRef.current ).id ?? null;
			let collectionId = traitIds[ 0 ] ?? null;
			if ( source ) {
				collectionId = source.collectionId;
			} else if ( pageId && traitIds.includes( pageId ) ) {
				collectionId = pageId;
			}
			const nextPeek = {
				docId,
				slug,
				postType,
				collectionId,
				mode: pending.mode,
				source,
				adoptableCollectionIds: usesSource ? traitIds : [],
			};
			// A stale slug in the address gives way to the current one.
			const isCanonical = getPeekAddress( nextPeek ) === pending.uri;
			applyTransition( {
				type: 'peek',
				peek: nextPeek,
				fromUrl: isCanonical,
				replace: true,
				stack: 'top',
			} );
		},
		[ applyTransition ]
	);

	// A document that's gone or out of reach leaves the page without its
	// peek, back to the one under it if there is one.
	const onRestoreMissing = useCallback( () => {
		setRestoring( null );
		navigate( { search: withoutLastPeek, replace: true } );
	}, [ navigate ] );

	const actions = useMemo(
		() => ( {
			openDocument,
			closeDocument,
			requestMode,
			registerPeekSource,
		} ),
		[ openDocument, closeDocument, requestMode, registerPeekSource ]
	);
	const state = useMemo( () => ( { peek, isPinned } ), [ peek, isPinned ] );
	const surface = useMemo(
		() => ( {
			saveError,
			setDetailApi,
			goToAdjacentDocument,
			retryPendingTransition,
			discardPendingTransition,
			togglePin,
			dismissDocument,
			goBack,
		} ),
		[
			dismissDocument,
			goBack,
			saveError,
			setDetailApi,
			goToAdjacentDocument,
			retryPendingTransition,
			discardPendingTransition,
			togglePin,
		]
	);

	const Restore = restoring ? getPeekRestore( restoring.kind ) : null;

	return (
		<PeekActionsContext.Provider value={ actions }>
			<PeekStateContext.Provider value={ state }>
				<PeekOpenIdContext.Provider value={ peek?.docId ?? null }>
					<PeekSurfaceContext.Provider value={ surface }>
						{ Restore && (
							<Restore
								key={ restoring.uri }
								uri={ restoring.uri }
								onResolved={ onRestored }
								onMissing={ onRestoreMissing }
							/>
						) }
						{ children }
					</PeekSurfaceContext.Provider>
				</PeekOpenIdContext.Provider>
			</PeekStateContext.Provider>
		</PeekActionsContext.Provider>
	);
}
