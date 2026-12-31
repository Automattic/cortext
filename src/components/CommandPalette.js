// tech-debt.md#td-command-palette-host-glue: use WordPress' palette UI, but keep it on a local
// registry so core/wp-admin commands do not show up in Cortext.

import { store as commandsStore, useCommand } from '@wordpress/commands';
import { store as coreStore } from '@wordpress/core-data';
import { store as keyboardShortcutsStore } from '@wordpress/keyboard-shortcuts';
import { displayShortcut, isKeyboardEvent } from '@wordpress/keycodes';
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
import {
	bell,
	home as homeIcon,
	plus as newIcon,
	share,
	tag,
	tip,
} from '@wordpress/icons';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import { preloadAbilities } from '../abilities/runAbility';
import { DOCUMENT_POST_TYPE } from '../collections';
import CommandPalettePreview from './CommandPalettePreview';
import AppPaletteCommands from './AppPaletteCommands';
import CollectionPaletteCommands from './CollectionPaletteCommands';
import DocumentPaletteCommands from './DocumentPaletteCommands';
import PlacePaletteCommands from './PlacePaletteCommands';
import CortextCommandMenu from './CortextCommandMenu';
import {
	ACTIVE_STATUSES,
	useCopyToClipboard,
	useDocumentAccess,
	useOpenDocumentId,
	useRunFromPalette,
} from './paletteCommandUtils';
import { rankCommands, splitDocuments, titleHas } from './paletteRanking';
import { appHref } from './relations/relationUtils';
import useDebouncedValue from '../hooks/useDebouncedValue';
import useDocuments from '../hooks/useDocuments';
import useMediaQuery from '../hooks/useMediaQuery';
import { useNotifications } from '../hooks/useNotifications';
import { useRecents } from '../hooks/useRecents';
import useRelatedDocuments from '../hooks/useRelatedDocuments';
import { useWorkspaceHomePath } from '../hooks/useWorkspaceHomePath';
import {
	COMMAND_PALETTE_OPENED_EVENT,
	notifyProductEvent,
} from '../hooks/productEvents';
import { useTour } from '../tour/TourContext';
import {
	documentTitle,
	listIconForRecord,
	useCreateDocument,
} from '../documents';
import { definesTrait, isInTree } from '../documents/capabilities';
import {
	computeDocumentUri,
	GRAPH_URI,
	TRAITS_URI,
} from '../router/useResolveEntity';
import { isWordPressAffordancesEnabled } from '../settings';

const OPEN_COMMAND_PALETTE_EVENT = 'cortext:open-command-palette';
const DEFAULT_COMMAND_CONTEXT = 'root';
const EMPTY_DOCUMENTS = [];
const NO_RESULT = { search: null, documents: EMPTY_DOCUMENTS, failed: false };
const CREATE_VALUE = 'create-document';
// Values that match no entry, so nothing is highlighted. An empty one won't
// do: the list then highlights its first entry by itself. When it already has,
// only a value other than the last one takes the highlight off, hence two.
const NOTHING_SELECTED = [ 'nothing-selected', 'nothing-selected-again' ];
const MOVE_KEYS = /^(ArrowUp|ArrowDown|Home|End)$/;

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
		category: 'view',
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
		category: 'view',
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
		label: __( 'Go to the graph', 'cortext' ),
		keywords: [
			__( 'connections', 'cortext' ),
			__( 'map', 'cortext' ),
			__( 'links', 'cortext' ),
			__( 'backlinks', 'cortext' ),
		],
		category: 'view',
		context: DEFAULT_COMMAND_CONTEXT,
		icon: share,
		callback: goToGraph,
	} );
	return null;
}

function NotificationsCommandRegistration() {
	const { setIsOpen } = useNotifications();
	const openNotifications = useCallback(
		( { close } ) => {
			close();
			setIsOpen( true );
		},
		[ setIsOpen ]
	);

	useCommand( {
		name: 'cortext/notifications',
		label: __( 'Open notifications', 'cortext' ),
		keywords: [ __( 'mentions', 'cortext' ) ],
		category: 'view',
		context: DEFAULT_COMMAND_CONTEXT,
		icon: bell,
		callback: openNotifications,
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
		category: 'action',
		context: DEFAULT_COMMAND_CONTEXT,
		icon: tip,
		callback: takeTour,
	} );
	return null;
}

// Asks the server for the documents that match, and hands them over with the
// search they answer. The previous ones stay listed while the next search
// loads, so the list doesn't empty between keystrokes.
function DocumentSearch( { search, onResult } ) {
	const { documents, resolvedSearch, hasResolved, error } = useDocuments( {
		search,
		perPage: 10,
		// The preview asks for their rows before their content arrives.
		includeTables: true,
	} );

	// `useLayoutEffect` so the highlight reaches the new first result in the
	// frame that lists it.
	useLayoutEffect( () => {
		if ( hasResolved && resolvedSearch === search ) {
			onResult( {
				search,
				// A failed search lists nothing, rather than documents that
				// may not match.
				documents: error ? EMPTY_DOCUMENTS : documents,
				failed: Boolean( error ),
			} );
		}
	}, [ documents, error, hasResolved, onResult, resolvedSearch, search ] );

	useEffect( () => () => onResult( NO_RESULT ), [ onResult ] );

	return null;
}

// How many documents and actions the list opens with. A short window shows
// fewer documents, so the actions still fit without scrolling.
const SHORT_WINDOW_QUERY = '(max-height: 839px)';
const OPENING_RECENTS = { tall: 4, short: 3 };
const OPENING_RELATED = { tall: 3, short: 2 };
const OPENING_ACTIONS = 3;

// The actions worth having in view for what's open, best first. The ones
// that don't apply, or the user can't run, leave their place to the next.
const FALLBACK_ACTIONS = [
	'cortext/action/new-document',
	'cortext/action/new-collection',
];
const START_ACTIONS = [
	...FALLBACK_ACTIONS,
	'cortext/place/import',
	'cortext/take-tour',
];

function openingActionNames( record ) {
	if ( ! record?.id ) {
		return FALLBACK_ACTIONS;
	}
	if ( definesTrait( record ) ) {
		return [
			'cortext/action/new-row',
			'cortext/action/visibility',
			'cortext/action/add-property',
			...FALLBACK_ACTIONS,
		];
	}
	return [
		isInTree( record )
			? 'cortext/action/new-document-inside'
			: 'cortext/action/new-row',
		'cortext/action/visibility',
		'cortext/action/show-in-graph',
		...FALLBACK_ACTIONS,
	];
}

function relatedHeading( record ) {
	const title = documentTitle( record );
	return definesTrait( record )
		? /* translators: %s: collection title */
		  sprintf( __( 'Last edited in %s', 'cortext' ), title )
		: /* translators: %s: document title */
		  sprintf( __( 'Linked to %s', 'cortext' ), title );
}

function visibilityHint( record ) {
	return {
		publish: __( 'Public', 'cortext' ),
		private: __( 'Private', 'cortext' ),
	}[ record?.status ];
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
	const navigate = useNavigate();
	const [ search, setSearch ] = useState( '' );
	const debouncedSearch = useDebouncedValue( search, 150 );
	const [ result, setResult ] = useState( NO_RESULT );
	const [ selectedValue, setSelectedValue ] = useState();
	// An action that needs input, like a title, swaps the list for its own
	// prompt until it runs or the user goes back.
	const [ prompt, setPrompt ] = useState( null );
	// Whether the highlight is where the user put it. Until then it stays on
	// the first entry, also when results arrive above it.
	const hasMovedRef = useRef( false );
	// Enter pressed before the documents arrived, with nothing listed yet that
	// matches, or on a command found by its initials: a document with that name
	// goes first. It waits for them.
	const heldEnterRef = useRef( false );

	const { close } = useDispatch( commandsStore );
	const { isPaletteOpen, contextualCommands, staticCommands } = useSelect(
		( select ) => {
			const store = select( commandsStore );
			return {
				isPaletteOpen: store.isOpen(),
				contextualCommands: store.getCommands( true ),
				staticCommands: store.getCommands( false ),
			};
		},
		[]
	);
	const openId = useOpenDocumentId();
	const { record } = useDocumentAccess( openId );
	const canCreate = useSelect(
		( select ) =>
			select( coreStore ).canUser( 'create', {
				kind: 'postType',
				name: DOCUMENT_POST_TYPE,
			} ),
		[]
	);
	const createDocument = useCreateDocument();
	const windowSize = useMediaQuery( SHORT_WINDOW_QUERY ) ? 'short' : 'tall';
	const related = useRelatedDocuments(
		ACTIVE_STATUSES.includes( record?.status ) ? openId : null,
		isPaletteOpen
	);

	const isDocumentSearchPending =
		Boolean( search ) && result.search !== search;
	const hasSearchFailed =
		Boolean( search ) && result.search === search && result.failed;

	useEffect( () => {
		if ( isPaletteOpen ) {
			notifyProductEvent( COMMAND_PALETTE_OPENED_EVENT );
			// Palette actions run through abilities; load their client
			// while the user picks one.
			preloadAbilities();
		}
	}, [ isPaletteOpen ] );

	const focusCanvas = useCallback(
		() => focusCanvasAfterPaletteCloses( canvasRef ),
		[ canvasRef ]
	);
	const run = useRunFromPalette( focusCanvas );
	const copyToClipboard = useCopyToClipboard();

	// Changing the search, or what the palette asks for, starts over from the
	// first entry.
	const changeSearch = useCallback( ( nextSearch ) => {
		hasMovedRef.current = false;
		heldEnterRef.current = false;
		setSearch( nextSearch );
	}, [] );

	// Reset the palette whenever it closes, regardless of how it closed.
	useEffect( () => {
		if ( ! isPaletteOpen ) {
			changeSearch( '' );
			setSelectedValue( undefined );
			setPrompt( null );
		}
	}, [ changeSearch, isPaletteOpen ] );

	const openPrompt = useCallback(
		( nextPrompt ) => {
			setPrompt( nextPrompt );
			changeSearch( nextPrompt.initialSearch ?? '' );
			setSelectedValue( undefined );
		},
		[ changeSearch ]
	);

	const leavePrompt = useCallback( () => {
		setPrompt( null );
		changeSearch( '' );
		setSelectedValue( undefined );
	}, [ changeSearch ] );

	// Kept apart from the list: registering a command changes the list, and
	// drawing the list again must not register the commands again.
	const registrations = useMemo(
		() => (
			<>
				<CommandPaletteOpenBridge />
				<DocumentPaletteCommands
					focusCanvas={ focusCanvas }
					openPrompt={ openPrompt }
				/>
				<CollectionPaletteCommands
					focusCanvas={ focusCanvas }
					openPrompt={ openPrompt }
				/>
				<PlacePaletteCommands
					setSidebarCollapsed={ setSidebarCollapsed }
				/>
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
				<NotificationsCommandRegistration />
				<TourCommandRegistration />
			</>
		),
		[
			canvasRef,
			focusCanvas,
			homePath,
			isResolvingHomePath,
			isSidebarCollapsed,
			openPrompt,
			setSidebarCollapsed,
		]
	);

	const isStarting = recents.length === 0 && ! openId;
	const sections = useMemo( () => {
		if ( ! isPaletteOpen || prompt ) {
			return [];
		}
		const commands = [ ...staticCommands, ...contextualCommands ];
		const documentEntry = ( prefix, document, extra ) => ( {
			value: `${ prefix }-${ document.id }`,
			label: documentTitle( document ),
			location: document.collection?.title || document.parent_title,
			icon: listIconForRecord( document ),
			document,
			run: () => {
				navigate( { to: '/$', params: { _splat: document.path } } );
				close();
				focusCanvas();
			},
			...extra,
		} );
		const commandEntry = ( command ) => ( {
			value: command.name,
			label: command.label,
			icon: command.icon,
			// Says what a typed action would change.
			location:
				search && command.category === 'edit' && record
					? documentTitle( record )
					: null,
			hint:
				command.name === 'cortext/action/visibility'
					? visibilityHint( record )
					: null,
			run: () => command.callback( { close } ),
		} );
		const section = ( id, heading, entries ) => ( {
			id,
			heading,
			entries,
		} );

		if ( ! search ) {
			const names = isStarting
				? START_ACTIONS
				: openingActionNames( record );
			const actions = names
				.map( ( name ) =>
					commands.find( ( command ) => command.name === name )
				)
				.filter( Boolean )
				.slice( 0, isStarting ? names.length : OPENING_ACTIONS );
			const shownRecents = recents
				.filter( ( recent ) => recent.id !== openId && recent.path )
				.slice( 0, OPENING_RECENTS[ windowSize ] );
			const shownRelated = related
				.filter(
					( { id } ) =>
						! shownRecents.some( ( recent ) => recent.id === id )
				)
				.slice( 0, OPENING_RELATED[ windowSize ] );
			return [
				section(
					'recent',
					__( 'Recent', 'cortext' ),
					shownRecents.map( ( recent ) =>
						documentEntry( 'recent', recent )
					)
				),
				section(
					'related',
					relatedHeading( record ),
					shownRelated.map( ( document ) =>
						documentEntry( 'related', document, {
							// Says what joins it. The heading already names
							// the collection of its last edited rows.
							location: document.link,
						} )
					)
				),
				section(
					'actions',
					__( 'Actions', 'cortext' ),
					actions.map( commandEntry )
				),
			].filter( ( { entries } ) => entries.length > 0 );
		}

		const ranked = rankCommands( commands, search );
		const { before, after, hasExact } = splitDocuments(
			result.documents,
			search,
			ranked[ 0 ]?.match
		);
		const searchEntry = ( document ) =>
			documentEntry( 'document', document, {
				// Documents in a collection are told apart by it.
				description: document.collection?.title
					? ''
					: document.excerpt?.trim(),
			} );
		const newTitle = search.trim();
		const canCreateTyped =
			canCreate &&
			newTitle &&
			! hasExact &&
			! isDocumentSearchPending &&
			! hasSearchFailed;
		return [
			section(
				'documents',
				__( 'Documents', 'cortext' ),
				before.map( searchEntry )
			),
			section(
				'actions',
				__( 'Actions', 'cortext' ),
				ranked.map( ( { command } ) => commandEntry( command ) )
			),
			section(
				'more-documents',
				before.length > 0
					? __( 'More documents', 'cortext' )
					: __( 'Documents', 'cortext' ),
				after.map( searchEntry )
			),
			section(
				'create',
				null,
				canCreateTyped
					? [
							{
								value: CREATE_VALUE,
								label: sprintf(
									/* translators: %s: title of the new document */
									__( 'New document “%s”', 'cortext' ),
									newTitle
								),
								icon: newIcon,
								run: () =>
									run( close, async () => {
										const created = await createDocument( {
											title: newTitle,
										} );
										navigate( {
											to: '/$',
											params: {
												_splat: computeDocumentUri(
													created
												),
											},
										} );
									} ),
							},
					  ]
					: []
			),
		].filter( ( { entries } ) => entries.length > 0 );
	}, [
		canCreate,
		close,
		contextualCommands,
		createDocument,
		focusCanvas,
		hasSearchFailed,
		isDocumentSearchPending,
		isPaletteOpen,
		isStarting,
		navigate,
		openId,
		prompt,
		recents,
		record,
		related,
		result.documents,
		run,
		search,
		staticCommands,
		windowSize,
	] );
	const entries = useMemo(
		() => sections.flatMap( ( section ) => section.entries ),
		[ sections ]
	);
	const previewDocuments = useMemo(
		() => entries.map( ( { document } ) => document ).filter( Boolean ),
		[ entries ]
	);
	const selected = entries.find( ( { value } ) => value === selectedValue );
	const hasSelected = Boolean( selected );
	// Creating a document takes choosing it: Enter after a search that finds
	// nothing doesn't.
	const firstEntry = entries[ 0 ];
	const firstMatch = firstEntry?.value === CREATE_VALUE ? null : firstEntry;
	const firstValue = firstMatch?.value ?? NOTHING_SELECTED[ 0 ];

	useLayoutEffect( () => {
		if ( ! prompt && ! ( hasMovedRef.current && hasSelected ) ) {
			hasMovedRef.current = false;
			setSelectedValue( firstValue );
		}
	}, [ firstValue, hasSelected, prompt, search ] );

	const changeSelectedValue = ( value ) => {
		// The list picks another entry by itself when the highlighted one goes,
		// or none when it's empty. In a prompt that's what it should do.
		if (
			prompt ||
			( value && ( value !== CREATE_VALUE || hasMovedRef.current ) )
		) {
			setSelectedValue( value );
		} else {
			setSelectedValue( ( current ) =>
				current === NOTHING_SELECTED[ 0 ]
					? NOTHING_SELECTED[ 1 ]
					: NOTHING_SELECTED[ 0 ]
			);
		}
	};

	useEffect( () => {
		if ( heldEnterRef.current && ! isDocumentSearchPending ) {
			heldEnterRef.current = false;
			firstMatch?.run();
		}
	}, [ firstMatch, isDocumentSearchPending ] );

	const selectedPath = selected?.document?.path;
	const hasTabs = isWordPressAffordancesEnabled();

	const handleKeyDown = ( event ) => {
		if ( prompt || event.nativeEvent?.isComposing ) {
			return;
		}
		if ( MOVE_KEYS.test( event.key ) ) {
			hasMovedRef.current = true;
			heldEnterRef.current = false;
			return;
		}
		if ( selectedPath && isKeyboardEvent.primary( event, 'l' ) ) {
			event.preventDefault();
			run( close, () =>
				copyToClipboard(
					new URL( appHref( selectedPath ), window.location.href )
						.href,
					__( 'Link copied.', 'cortext' )
				)
			);
			return;
		}
		if (
			selectedPath &&
			hasTabs &&
			isKeyboardEvent.primary( event, 'Enter' )
		) {
			event.preventDefault();
			window.open( appHref( selectedPath ), '_blank' );
			close();
			return;
		}
		// Documents left from the previous search may not match this one.
		const isListedMatch =
			firstMatch &&
			( ! firstMatch.document ||
				titleHas( firstMatch.document, search ) );
		if (
			event.key === 'Enter' &&
			isDocumentSearchPending &&
			! hasMovedRef.current &&
			( ! isListedMatch ||
				rankCommands(
					[ ...staticCommands, ...contextualCommands ],
					search
				)[ 0 ]?.match === 'initials' )
		) {
			event.preventDefault();
			heldEnterRef.current = true;
		}
	};

	let note = null;
	if ( isStarting && ! search ) {
		note = __( 'Documents you open will show up here.', 'cortext' );
	} else if ( hasSearchFailed ) {
		note = __( "Couldn't search your documents.", 'cortext' );
	} else if ( search && ! isDocumentSearchPending && ! firstMatch ) {
		note = __( 'Nothing matches.', 'cortext' );
	}

	const shortcuts = [
		{ keys: '↑↓', label: __( 'Select', 'cortext' ) },
		selected && {
			keys: '↵',
			label: selectedPath
				? __( 'Open', 'cortext' )
				: __( 'Run', 'cortext' ),
		},
		selectedPath &&
			hasTabs && {
				keys: displayShortcut.primary( '↵' ),
				label: __( 'New tab', 'cortext' ),
			},
		selectedPath && {
			keys: displayShortcut.primary( 'l' ),
			label: __( 'Copy link', 'cortext' ),
		},
	].filter( Boolean );

	return (
		<>
			{ registrations }
			{ isPaletteOpen && debouncedSearch && search && ! prompt && (
				<DocumentSearch
					search={ debouncedSearch }
					onResult={ setResult }
				/>
			) }
			<CortextCommandMenu
				prompt={ prompt }
				onLeavePrompt={ leavePrompt }
				search={ search }
				setSearch={ changeSearch }
				sections={ sections }
				note={ note }
				shortcuts={ shortcuts }
				selectedValue={ selectedValue }
				onSelectedValueChange={ changeSelectedValue }
				onKeyDown={ handleKeyDown }
				onPointerMove={ () => {
					hasMovedRef.current = true;
				} }
				previewPane={
					// The preview needs the app registry, where the block editor
					// store and its private actions are registered.
					<RegistryProvider value={ appRegistry }>
						<CommandPalettePreview
							doc={ selected?.document ?? null }
							documents={ previewDocuments }
						/>
					</RegistryProvider>
				}
			/>
		</>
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
