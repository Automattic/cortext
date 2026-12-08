// tech-debt.md#td-command-palette-host-glue: use WordPress' palette UI, but keep it on a local
// registry so core/wp-admin commands do not show up in Cortext.

import { store as commandsStore, useCommand } from '@wordpress/commands';
import { store as keyboardShortcutsStore } from '@wordpress/keyboard-shortcuts';
import { store as preferencesStore } from '@wordpress/preferences';
import {
	createRegistry,
	RegistryProvider,
	useDispatch,
	useRegistry,
	useSelect,
} from '@wordpress/data';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { home as homeIcon, share, tag, tip } from '@wordpress/icons';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import { preloadAbilities } from '../abilities/runAbility';
import CommandPalettePreview from './CommandPalettePreview';
import AppPaletteCommands from './AppPaletteCommands';
import CollectionPaletteCommands from './CollectionPaletteCommands';
import DocumentPaletteCommands from './DocumentPaletteCommands';
import PlacePaletteCommands from './PlacePaletteCommands';
import CortextCommandMenu, {
	CommandDescriptionContext,
} from './CortextCommandMenu';
import { outranksDocuments } from './paletteRanking';
import useDebouncedValue from '../hooks/useDebouncedValue';
import useDocuments from '../hooks/useDocuments';
import { useRecents } from '../hooks/useRecents';
import { useWorkspaceHomePath } from '../hooks/useWorkspaceHomePath';
import {
	COMMAND_PALETTE_OPENED_EVENT,
	notifyProductEvent,
} from '../hooks/productEvents';
import { useTour } from '../tour/TourContext';
import { collectionHint, listIconForRecord } from '../documents';
import { GRAPH_URI, TRAITS_URI } from '../router/useResolveEntity';

const OPEN_COMMAND_PALETTE_EVENT = 'cortext:open-command-palette';
const DEFAULT_COMMAND_CONTEXT = 'root';
// cmdk derives item values from the command names in CortextCommandMenu.
const DOCUMENT_COMMAND_VALUE_PREFIX = 'document-cortext/document/';
const RECENT_COMMAND_VALUE_PREFIX = 'recent-cortext/recent/';
const EMPTY_DOCUMENTS = [];

export function openCommandPalette() {
	window.dispatchEvent( new Event( OPEN_COMMAND_PALETTE_EVENT ) );
}

function createCommandPaletteRegistry( parentRegistry ) {
	const registry = createRegistry( {}, parentRegistry );
	registry.register( commandsStore );
	registry.register( keyboardShortcutsStore );
	registry.register( preferencesStore );
	return registry;
}

function CommandPaletteOpenBridge() {
	const { open } = useDispatch( commandsStore );

	useEffect( () => {
		window.addEventListener( OPEN_COMMAND_PALETTE_EVENT, open );
		return () =>
			window.removeEventListener( OPEN_COMMAND_PALETTE_EVENT, open );
	}, [ open ] );

	return null;
}

function focusCanvasAfterPaletteCloses( canvasRef ) {
	window.setTimeout( () => {
		canvasRef?.current?.focus( { preventScroll: true } );
	}, 0 );
}

function documentTitle( doc ) {
	const title = doc?.title?.trim?.() || __( '(untitled)', 'cortext' );
	const collectionTitle = doc?.collection?.title?.trim?.();
	if ( ! collectionTitle ) {
		return title;
	}
	return sprintf(
		/* translators: 1: document title, 2: collection title */
		__( '%1$s in %2$s', 'cortext' ),
		title,
		collectionTitle
	);
}

function HomeCommandRegistration( {
	canvasRef,
	homePath,
	isResolvingHomePath,
} ) {
	const navigate = useNavigate();
	const goHome = useCallback(
		( { close } ) => {
			if ( ! homePath ) {
				close();
				focusCanvasAfterPaletteCloses( canvasRef );
				return;
			}
			navigate( {
				to: '/$',
				params: { _splat: homePath },
			} );
			close();
			focusCanvasAfterPaletteCloses( canvasRef );
		},
		[ canvasRef, homePath, navigate ]
	);

	useCommand( {
		name: 'cortext/home',
		label: __( 'Go to home', 'cortext' ),
		context: DEFAULT_COMMAND_CONTEXT,
		icon: homeIcon,
		disabled: ! homePath || isResolvingHomePath,
		callback: goHome,
	} );
	return null;
}

function TraitsCommandRegistration() {
	const navigate = useNavigate();
	const goToTraits = useCallback(
		( { close } ) => {
			navigate( { to: '/$', params: { _splat: TRAITS_URI } } );
			close();
		},
		[ navigate ]
	);

	useCommand( {
		name: 'cortext/traits',
		label: __( 'Browse traits', 'cortext' ),
		keywords: [ __( 'collections', 'cortext' ) ],
		context: DEFAULT_COMMAND_CONTEXT,
		icon: tag,
		callback: goToTraits,
	} );
	return null;
}

function GraphCommandRegistration() {
	const navigate = useNavigate();
	const goToGraph = useCallback(
		( { close } ) => {
			navigate( { to: '/$', params: { _splat: GRAPH_URI } } );
			close();
		},
		[ navigate ]
	);

	useCommand( {
		name: 'cortext/graph',
		label: __( 'Open the graph', 'cortext' ),
		keywords: [
			__( 'connections', 'cortext' ),
			__( 'map', 'cortext' ),
			__( 'links', 'cortext' ),
			__( 'backlinks', 'cortext' ),
		],
		context: DEFAULT_COMMAND_CONTEXT,
		icon: share,
		callback: goToGraph,
	} );
	return null;
}

function TourCommandRegistration() {
	const { restart } = useTour();
	const takeTour = useCallback(
		( { close } ) => {
			restart();
			close();
		},
		[ restart ]
	);

	useCommand( {
		name: 'cortext/take-tour',
		label: __( 'Take the tour', 'cortext' ),
		keywords: [ __( 'help', 'cortext' ), __( 'onboarding', 'cortext' ) ],
		context: DEFAULT_COMMAND_CONTEXT,
		icon: tip,
		callback: takeTour,
	} );
	return null;
}

function RecentCommandRegistration( { canvasRef, recent } ) {
	const navigate = useNavigate();
	const goToRecent = useCallback(
		( { close } ) => {
			if ( recent?.path ) {
				navigate( {
					to: '/$',
					params: { _splat: recent.path },
				} );
			}
			close();
			focusCanvasAfterPaletteCloses( canvasRef );
		},
		[ canvasRef, navigate, recent?.path ]
	);

	useCommand( {
		name: `cortext/recent/${ recent.id }`,
		label: documentTitle( recent ),
		searchLabel: sprintf(
			/* translators: %s: title of a recent document */
			__( 'Open recent: %s', 'cortext' ),
			documentTitle( recent )
		),
		context: DEFAULT_COMMAND_CONTEXT,
		icon: listIconForRecord( recent ),
		keywords: [ __( 'recent', 'cortext' ) ],
		disabled: ! recent.path,
		callback: goToRecent,
	} );
	return null;
}

function documentDescription( doc ) {
	// Rows ship their most specific readable collection on `doc.collection`
	// so identical row titles in the search results stay disambiguated.
	// Pages, collections and rows with no readable collection have none on
	// the wire and fall back to the search excerpt.
	return collectionHint( doc ) || doc?.excerpt?.trim?.() || '';
}

function DocumentCommandRegistration( { canvasRef, document } ) {
	const navigate = useNavigate();
	const goToDocument = useCallback(
		( { close } ) => {
			if ( document?.path ) {
				navigate( {
					to: '/$',
					params: { _splat: document.path },
				} );
			}
			close();
			focusCanvasAfterPaletteCloses( canvasRef );
		},
		[ canvasRef, navigate, document?.path ]
	);

	useCommand( {
		name: `cortext/document/${ document.id }`,
		label: document.title?.trim?.() || __( '(untitled)', 'cortext' ),
		context: DEFAULT_COMMAND_CONTEXT,
		icon: listIconForRecord( document ),
		disabled: ! document.path,
		callback: goToDocument,
	} );
	return null;
}

function documentCommandValue( doc ) {
	return `${ DOCUMENT_COMMAND_VALUE_PREFIX }${ doc.id }`;
}

function documentCommandValues( documents ) {
	return documents.map( documentCommandValue );
}

function recentCommandValue( recent ) {
	return `${ RECENT_COMMAND_VALUE_PREFIX }${ recent.id }`;
}

function DocumentResultsRegistration( {
	canvasRef,
	search,
	onPendingChange,
	onDescriptionsChange,
	onDocumentsResolved,
} ) {
	const { documents, hasResolved, error } = useDocuments( {
		search,
		perPage: 10,
		// The preview asks for their rows before their content arrives.
		includeTables: true,
	} );
	const hasFreshDocuments = hasResolved && ! error;
	// `useDocuments` keeps the previous documents while a refresh is in
	// flight (intentional, to avoid flicker during refinement) and also on
	// a failed fetch (which we explicitly hide below). Track whether we
	// have ever resolved successfully so we don't render anything before
	// the first response arrives.
	const [ hasEverResolved, setHasEverResolved ] = useState( false );

	useEffect( () => {
		onPendingChange( ! hasResolved );
		return () => onPendingChange( false );
	}, [ hasResolved, onPendingChange ] );

	// `useLayoutEffect` so the parent's controlled `selectedValue` gets
	// pointed at the new first document in the same commit as the freshly
	// mounted DocumentCommandRegistration children. With a plain
	// `useEffect`, the user would see a frame where the new documents
	// rendered without a visible highlight (cmdk's old pick is filtered
	// out by the new query) before React flushed the selection update.
	useLayoutEffect( () => {
		if ( ! hasFreshDocuments ) {
			return;
		}
		setHasEverResolved( true );
		onDocumentsResolved( documents );
	}, [ hasFreshDocuments, documents, onDocumentsResolved ] );

	// Clear resolved documents when the request fails or this list unmounts so
	// the preview cannot point to a stale result.
	useEffect( () => {
		if ( error ) {
			onDocumentsResolved( EMPTY_DOCUMENTS );
		}
	}, [ error, onDocumentsResolved ] );

	useEffect( () => {
		return () => onDocumentsResolved( EMPTY_DOCUMENTS );
	}, [ onDocumentsResolved ] );

	useEffect( () => {
		if ( ! hasFreshDocuments ) {
			return undefined;
		}
		const map = new Map();
		for ( const doc of documents ) {
			const description = documentDescription( doc );
			if ( description ) {
				map.set( `cortext/document/${ doc.id }`, description );
			}
		}
		onDescriptionsChange( map );
		return undefined;
	}, [ documents, hasFreshDocuments, onDescriptionsChange ] );

	useEffect( () => {
		return () => onDescriptionsChange( new Map() );
	}, [ onDescriptionsChange ] );

	// Hide everything until the first successful response, and drop the
	// stale list whenever a fetch fails so the user does not navigate to a
	// document that no longer matches their query.
	if ( ! hasEverResolved || error ) {
		return null;
	}

	return documents.map( ( doc ) => (
		<DocumentCommandRegistration
			key={ doc.id }
			canvasRef={ canvasRef }
			document={ doc }
		/>
	) );
}

function CommandPaletteContents( {
	appRegistry,
	canvasRef,
	homePath,
	isResolvingHomePath,
	isSidebarCollapsed,
	setSidebarCollapsed,
} ) {
	const { recents } = useRecents();
	const registry = useRegistry();
	const [ search, setSearch ] = useState( '' );
	// The documents callback reads the latest search without changing
	// identity on every keystroke.
	const searchRef = useRef( search );
	searchRef.current = search;
	const debouncedSearch = useDebouncedValue( search, 150 );
	const [ isFetchingDocuments, setIsFetchingDocuments ] = useState( false );
	const [ documentDescriptions, setDocumentDescriptions ] = useState(
		() => new Map()
	);
	const [ resolvedDocuments, setResolvedDocuments ] =
		useState( EMPTY_DOCUMENTS );
	// Controlled cmdk selection. When the first batch of documents arrives,
	// anchor the selection on the first result so it doesn't sit on whatever
	// recent/static command was selected before. After that cmdk owns the
	// value: arrow-key moves, item unmounts (search refinement that drops
	// the prior selection) and clicks all flow back here. Clearing the
	// input resets the anchor so the next session starts fresh.
	const [ selectedValue, setSelectedValue ] = useState();
	// An action that needs input, like a title or a destination, swaps the
	// list for its own prompt until it runs or the user goes back.
	const [ prompt, setPrompt ] = useState( null );
	const isPaletteOpen = useSelect(
		( select ) => select( commandsStore ).isOpen(),
		[]
	);

	const isDebouncing = search !== debouncedSearch;
	const shouldFetchDocuments =
		isPaletteOpen && Boolean( debouncedSearch ) && ! prompt;
	const isDocumentSearchPending =
		Boolean( search ) && ( isDebouncing || isFetchingDocuments );

	useEffect( () => {
		if ( isPaletteOpen ) {
			notifyProductEvent( COMMAND_PALETTE_OPENED_EVENT );
			// Palette actions run through abilities; load their client
			// while the user picks one.
			preloadAbilities();
		}
	}, [ isPaletteOpen ] );

	// cmdk does not call `onValueChange` for its initial uncontrolled selection.
	// Select the first recent explicitly on every open so its preview is
	// available. Recents can be replaced while the palette is open, so keep a
	// highlight that is still listed: a current recent, or a command.
	useEffect( () => {
		if ( ! isPaletteOpen || search || prompt ) {
			return;
		}
		const recentValues = recents.map( recentCommandValue );
		setSelectedValue( ( current ) => {
			const isListedCommand =
				Boolean( current ) &&
				! current.startsWith( DOCUMENT_COMMAND_VALUE_PREFIX ) &&
				! current.startsWith( RECENT_COMMAND_VALUE_PREFIX );
			if ( isListedCommand || recentValues.includes( current ) ) {
				return current;
			}
			return recentValues[ 0 ];
		} );
	}, [ isPaletteOpen, search, prompt, recents ] );

	// Reset the input and the controlled selection whenever the palette
	// closes, regardless of how it closed. Picking a result calls
	// `close()` directly without going through `closeAndReset`, so without
	// this the next open would land with a stale search string and a
	// selection pinned to an item that may no longer be relevant.
	useEffect( () => {
		if ( ! isPaletteOpen ) {
			setSearch( '' );
			setSelectedValue( undefined );
			setPrompt( null );
		}
	}, [ isPaletteOpen ] );

	const openPrompt = useCallback( ( nextPrompt ) => {
		setPrompt( nextPrompt );
		setSearch( nextPrompt.initialSearch ?? '' );
		setSelectedValue( undefined );
	}, [] );

	const leavePrompt = useCallback( () => {
		setPrompt( null );
		setSearch( '' );
		setSelectedValue( undefined );
	}, [] );

	const focusCanvas = useCallback(
		() => focusCanvasAfterPaletteCloses( canvasRef ),
		[ canvasRef ]
	);

	// Whether the highlighted action is one cmdk ranks above the documents
	// for the current search.
	const isOutrankingAction = useCallback(
		( value ) => {
			const { getCommands } = registry.select( commandsStore );
			const command = [
				...getCommands( false ),
				...getCommands( true ),
			].find(
				( candidate ) =>
					( candidate.searchLabel ?? candidate.label ) === value
			);
			return (
				Boolean( command ) &&
				outranksDocuments( value, searchRef.current, command.keywords )
			);
		},
		[ registry ]
	);

	const handleDocumentsResolved = useCallback(
		( documents ) => {
			setResolvedDocuments( documents );
			if ( documents.length === 0 ) {
				return;
			}
			const values = documentCommandValues( documents );
			setSelectedValue( ( current ) => {
				// If the user's current selection survived into the new
				// result set, keep it, and keep an action the search
				// matches better than any document. Otherwise jump to the
				// first new doc so the highlight does not blink off while
				// cmdk's internal recovery is still scheduled.
				const isAction =
					Boolean( current ) &&
					! current.startsWith( DOCUMENT_COMMAND_VALUE_PREFIX ) &&
					! current.startsWith( RECENT_COMMAND_VALUE_PREFIX );
				if (
					values.includes( current ) ||
					( isAction && isOutrankingAction( current ) )
				) {
					return current;
				}
				return values[ 0 ];
			} );
		},
		[ isOutrankingAction ]
	);

	// Show previews for search results and recents. Other commands leave the
	// pane empty.
	const previewDoc = useMemo( () => {
		if ( ! selectedValue ) {
			return null;
		}
		if ( search ) {
			return (
				resolvedDocuments.find(
					( doc ) => documentCommandValue( doc ) === selectedValue
				) ?? null
			);
		}
		return (
			recents.find(
				( recent ) => recentCommandValue( recent ) === selectedValue
			) ?? null
		);
	}, [ search, selectedValue, resolvedDocuments, recents ] );

	return (
		<CommandDescriptionContext.Provider value={ documentDescriptions }>
			<CommandPaletteOpenBridge />
			<DocumentPaletteCommands
				focusCanvas={ focusCanvas }
				openPrompt={ openPrompt }
			/>
			<CollectionPaletteCommands
				focusCanvas={ focusCanvas }
				openPrompt={ openPrompt }
			/>
			<PlacePaletteCommands setSidebarCollapsed={ setSidebarCollapsed } />
			<AppPaletteCommands
				isSidebarCollapsed={ isSidebarCollapsed }
				setSidebarCollapsed={ setSidebarCollapsed }
			/>
			<HomeCommandRegistration
				canvasRef={ canvasRef }
				homePath={ homePath }
				isResolvingHomePath={ isResolvingHomePath }
			/>
			<TraitsCommandRegistration />
			<GraphCommandRegistration />
			<TourCommandRegistration />
			{ recents.map( ( recent ) => (
				<RecentCommandRegistration
					key={ `recent:${ recent.id }` }
					canvasRef={ canvasRef }
					recent={ recent }
				/>
			) ) }
			{ shouldFetchDocuments && (
				<DocumentResultsRegistration
					canvasRef={ canvasRef }
					search={ debouncedSearch }
					onPendingChange={ setIsFetchingDocuments }
					onDescriptionsChange={ setDocumentDescriptions }
					onDocumentsResolved={ handleDocumentsResolved }
				/>
			) }
			<CortextCommandMenu
				prompt={ prompt }
				onLeavePrompt={ leavePrompt }
				search={ search }
				setSearch={ setSearch }
				isDocumentSearchPending={ isDocumentSearchPending }
				selectedValue={ selectedValue }
				onSelectedValueChange={ setSelectedValue }
				previewPane={
					// The preview needs the app registry, where the block editor
					// store and its private actions are registered.
					<RegistryProvider value={ appRegistry }>
						<CommandPalettePreview
							doc={ previewDoc }
							documents={ search ? resolvedDocuments : recents }
						/>
					</RegistryProvider>
				}
			/>
		</CommandDescriptionContext.Provider>
	);
}

export default function CommandPalette( {
	canvasRef,
	isSidebarCollapsed,
	setSidebarCollapsed,
} ) {
	const { homePath, isResolvingHomePath } = useWorkspaceHomePath();
	const appRegistry = useRegistry();
	const registry = useMemo(
		() => createCommandPaletteRegistry( appRegistry ),
		[ appRegistry ]
	);

	return (
		<RegistryProvider value={ registry }>
			<CommandPaletteContents
				appRegistry={ appRegistry }
				canvasRef={ canvasRef }
				homePath={ homePath }
				isResolvingHomePath={ isResolvingHomePath }
				isSidebarCollapsed={ isSidebarCollapsed }
				setSidebarCollapsed={ setSidebarCollapsed }
			/>
		</RegistryProvider>
	);
}
