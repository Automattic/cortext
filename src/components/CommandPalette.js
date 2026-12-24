// tech-debt.md#td-command-palette-host-glue: use WordPress' palette UI, but keep it on a local
// registry so core/wp-admin commands do not show up in Cortext.

import { store as commandsStore, useCommand } from '@wordpress/commands';
import { store as coreStore } from '@wordpress/core-data';
import { store as keyboardShortcutsStore } from '@wordpress/keyboard-shortcuts';
import { dateI18n } from '@wordpress/date';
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
	funnel,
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
import { rankCommands, splitDocuments } from './paletteRanking';
import { appHref } from './relations/relationUtils';
import { FilterChips, FilterPicker } from './search/SearchFilters';
import {
	FILTER_TYPES,
	MORE_TYPES,
	filterLabel,
	removeFilter,
	setFilter,
	typedFilters,
	usualFilters,
} from './search/filterValues';
import SearchTrialSwitch, { useTrialMode } from './search/SearchTrialSwitch';
import useDebouncedValue from '../hooks/useDebouncedValue';
import {
	searchKey,
	useDocumentSearch,
	useFilterValues,
} from '../hooks/useDocumentSearch';
import useMediaQuery from '../hooks/useMediaQuery';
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
const NO_RESULT = { key: '', documents: EMPTY_DOCUMENTS, total: 0 };
const NO_FILTERS = [];
// How many of the filters named by what's typed are offered.
const MAX_TYPED_FILTERS = 2;
const PICKER_WIDTH = 280;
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

function editedLabel( edited ) {
	const day = ( date ) => dateI18n( 'Y-m-d', date );
	const now = new Date();
	if ( day( edited ) === day( now ) ) {
		return __( 'Edited today', 'cortext' );
	}
	return sprintf(
		/* translators: %s: date the document was last edited */
		__( 'Edited %s', 'cortext' ),
		dateI18n(
			dateI18n( 'Y', edited ) === dateI18n( 'Y', now )
				? /* translators: short date in this year, see https://www.php.net/date */
				  __( 'M j', 'cortext' )
				: /* translators: short date in another year, see https://www.php.net/date */
				  __( 'M j, Y', 'cortext' ),
			edited
		)
	);
}

// Where a document is, who created it and when it was edited.
function documentDetails( document ) {
	return [
		document.collection?.title || document.parent_title,
		document.author?.name,
		document.edited && editedLabel( document.edited ),
	]
		.filter( Boolean )
		.join( ' · ' );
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
	// Enter pressed on a command found by its initials before the documents
	// arrived. It waits for them: one with that name goes first.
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

	// Filters start over each time the palette opens.
	const [ filters, setFilters ] = useState( NO_FILTERS );
	const [ trialMode, setTrialMode ] = useTrialMode();
	const [ picker, setPicker ] = useState( null );
	const [ inputFocusKey, setInputFocusKey ] = useState( 0 );
	const containerRef = useRef();
	const isFiltering = filters.length > 0;
	const isSearching =
		isPaletteOpen && ! prompt && ( Boolean( search ) || isFiltering );
	const filterValues = useFilterValues( isPaletteOpen );
	const currentKey = isSearching ? searchKey( search, filters ) : '';
	useDocumentSearch(
		isSearching ? searchKey( search && debouncedSearch, filters ) : '',
		setResult
	);
	useEffect( () => {
		if ( ! isSearching ) {
			setResult( NO_RESULT );
		}
	}, [ isSearching ] );

	const isDocumentSearchPending =
		Boolean( currentKey ) && result.key !== currentKey;
	const hasFilterRow = isPaletteOpen && ! prompt && trialMode !== 'b';
	// The opening list stays until the first filter's documents arrive, so
	// it doesn't empty in between.
	const showsOpeningList = ! search && ( ! isFiltering || result.key === '' );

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

	const changeFilters = useCallback( ( change ) => {
		hasMovedRef.current = false;
		heldEnterRef.current = false;
		setFilters( change );
		setPicker( null );
		setInputFocusKey( ( key ) => key + 1 );
	}, [] );

	// Reset the palette whenever it closes, regardless of how it closed.
	useEffect( () => {
		if ( ! isPaletteOpen ) {
			changeSearch( '' );
			setFilters( NO_FILTERS );
			setPicker( null );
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

		if ( showsOpeningList ) {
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

		// Filters are about documents, so the actions leave while there are any.
		const ranked = isFiltering ? [] : rankCommands( commands, search );
		const { before, after, hasExact } = splitDocuments(
			result.documents,
			search,
			ranked[ 0 ]?.match
		);
		const searchEntry = ( document ) =>
			documentEntry( 'document', document, {
				location: null,
				labelPieces: document.title_pieces,
				details: documentDetails( document ),
				snippet: document.snippet,
			} );
		const foundNothing =
			isFiltering && ! isDocumentSearchPending && result.total === 0;
		// "A" has every filter in view already. "B" offers them all here.
		// Together, the list only offers what the words typed name, which the
		// chips don't say.
		const typed =
			trialMode === 'a'
				? []
				: typedFilters( search, filters, filterValues ).slice(
						0,
						MAX_TYPED_FILTERS
				  );
		const usual =
			trialMode === 'b' && ! foundNothing
				? usualFilters( result.documents, filters, filterValues )
						.filter(
							( { type } ) =>
								! typed.some(
									( { filter } ) => filter.type === type
								)
						)
						.map( ( filter ) => ( { filter, rest: search } ) )
				: [];
		const filterEntries = [ ...typed, ...usual ].map(
			( { filter, rest } ) => ( {
				value: `filter-${ filter.type }-${ filter.value }`,
				label: filterLabel( filter ),
				labelPieces: [ { text: filterLabel( filter ), match: false } ],
				hint:
					rest && rest !== search
						? sprintf(
								/* translators: %s: words still searched for */
								__( 'and “%s”', 'cortext' ),
								rest
						  )
						: null,
				icon: funnel,
				isFilter: true,
				run: () => {
					changeSearch( rest );
					changeFilters( ( current ) =>
						setFilter( current, filter )
					);
				},
			} )
		);
		const documentsHeading = isDocumentSearchPending
			? __( 'Documents', 'cortext' )
			: sprintf(
					/* translators: %d: number of documents found */
					__( 'Documents · %d', 'cortext' ),
					result.total
			  );
		const newTitle = search.trim();
		const canCreateTyped =
			canCreate && newTitle && ! hasExact && ! isDocumentSearchPending;
		return [
			section(
				'filters',
				__( 'Narrow it down', 'cortext' ),
				filterEntries
			),
			section( 'documents', documentsHeading, before.map( searchEntry ) ),
			section(
				'actions',
				__( 'Actions', 'cortext' ),
				ranked.map( ( { command } ) => commandEntry( command ) )
			),
			section(
				'more-documents',
				before.length > 0
					? __( 'More documents', 'cortext' )
					: documentsHeading,
				after.map( searchEntry )
			),
			section(
				'clear-filters',
				null,
				foundNothing
					? [
							{
								value: 'clear-filters',
								label: __( 'Remove all filters', 'cortext' ),
								icon: funnel,
								isFallback: true,
								run: () => changeFilters( NO_FILTERS ),
							},
					  ]
					: []
			),
			section(
				'create',
				null,
				canCreateTyped
					? [
							{
								value: 'create-document',
								label: sprintf(
									/* translators: %s: title of the new document */
									__( 'New document “%s”', 'cortext' ),
									newTitle
								),
								icon: newIcon,
								isFallback: true,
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
		changeFilters,
		changeSearch,
		close,
		contextualCommands,
		createDocument,
		filterValues,
		filters,
		focusCanvas,
		isDocumentSearchPending,
		isFiltering,
		showsOpeningList,
		isPaletteOpen,
		isStarting,
		navigate,
		openId,
		prompt,
		recents,
		record,
		related,
		result.documents,
		result.total,
		run,
		search,
		staticCommands,
		trialMode,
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
	// Enter goes to the best result, not to a filter offered above it. With
	// no results, it goes to the first thing that can be done about it.
	const firstEntry =
		entries.find(
			( { isFilter, isFallback } ) => ! isFilter && ! isFallback
		) ?? ( isDocumentSearchPending ? null : entries[ 0 ] );
	const firstValue = firstEntry?.value;

	useLayoutEffect( () => {
		if ( ! prompt && ! ( hasMovedRef.current && hasSelected ) ) {
			setSelectedValue( firstValue );
		}
		// cmdk highlights the first row again on each search, so this also
		// runs when it changes the highlight.
	}, [ firstValue, hasSelected, prompt, search, selectedValue ] );

	useEffect( () => {
		if ( heldEnterRef.current && ! isDocumentSearchPending ) {
			heldEnterRef.current = false;
			firstEntry?.run();
		}
	}, [ firstEntry, isDocumentSearchPending ] );

	const selectedPath = selected?.document?.path;
	const hasTabs = isWordPressAffordancesEnabled();

	const handleKeyDown = ( event ) => {
		if ( prompt || event.nativeEvent?.isComposing ) {
			return;
		}
		// What's listed isn't what the filter just picked will find.
		if ( event.key === 'Enter' && isFiltering && showsOpeningList ) {
			event.preventDefault();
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
		if (
			event.key === 'Enter' &&
			isDocumentSearchPending &&
			! isFiltering &&
			! hasMovedRef.current &&
			rankCommands(
				[ ...staticCommands, ...contextualCommands ],
				search
			)[ 0 ]?.match === 'initials'
		) {
			event.preventDefault();
			heldEnterRef.current = true;
		}
	};

	const hasRoomForFilterKeys = useMediaQuery( '(min-width: 782px)' );
	const shortcuts = [
		{ keys: '↑↓', label: __( 'Select', 'cortext' ) },
		{
			keys: '↵',
			label:
				selected && ! selectedPath
					? __( 'Run', 'cortext' )
					: __( 'Open', 'cortext' ),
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
		hasRoomForFilterKeys &&
			hasFilterRow && {
				keys: 'Tab',
				label: __( 'Filters', 'cortext' ),
			},
		hasRoomForFilterKeys &&
			isFiltering && {
				keys: '⌫',
				label: __( 'Remove filter', 'cortext' ),
			},
	].filter( Boolean );

	let note = null;
	if ( isFiltering && ! isDocumentSearchPending && result.total === 0 ) {
		note = __( 'No documents match.', 'cortext' );
	} else if ( isStarting && showsOpeningList ) {
		note = __( 'Documents you open will show up here.', 'cortext' );
	}

	const focusInput = () => setInputFocusKey( ( key ) => key + 1 );
	const openPicker = ( type, chip ) => {
		if ( picker?.type === type ) {
			setPicker( null );
			return;
		}
		const box = containerRef.current.getBoundingClientRect();
		const { left, bottom } = chip.getBoundingClientRect();
		setPicker( {
			type,
			chip,
			style: {
				insetInlineStart: Math.max(
					8,
					Math.min( left - box.left, box.width - PICKER_WIDTH - 8 )
				),
				top: bottom - box.top + 4,
			},
		} );
	};
	const chipProps = {
		filters,
		openType: picker?.type ?? null,
		onOpen: openPicker,
		hasSearch: Boolean( search.trim() ),
		onToggle: ( toggled ) =>
			changeFilters( ( current ) =>
				current.some( ( { type } ) => type === toggled )
					? removeFilter( current, toggled )
					: setFilter( current, { type: toggled, value: 1 } )
			),
		onRemove: ( type ) =>
			changeFilters( ( current ) => removeFilter( current, type ) ),
		onLeave: focusInput,
	};
	const isSet = ( type ) =>
		filters.some( ( filter ) => filter.type === type );
	const barTypes = [
		...FILTER_TYPES.filter(
			( type ) =>
				isSet( type ) ||
				// Nothing to choose with one person writing. It shows until
				// that's known, so it doesn't come in late.
				type !== 'author' ||
				filterValues.people.length !== 1
		),
		...MORE_TYPES.filter( isSet ),
		...( MORE_TYPES.every( isSet ) ? [] : [ 'more' ] ),
	];

	return (
		<>
			{ registrations }
			<SearchTrialSwitch
				mode={ trialMode }
				onChange={ ( mode ) => {
					setPicker( null );
					setTrialMode( mode );
				} }
			/>
			<CortextCommandMenu
				containerRef={ containerRef }
				inputFocusKey={ inputFocusKey }
				filterTokens={
					isFiltering && ! prompt && trialMode === 'b' ? (
						<FilterChips
							{ ...chipProps }
							className="is-in-box"
							types={ filters.map( ( { type } ) => type ) }
						/>
					) : null
				}
				filterBar={
					hasFilterRow ? (
						<FilterChips
							{ ...chipProps }
							className="is-below-box"
							types={ barTypes }
						/>
					) : null
				}
				filterPicker={
					picker && isPaletteOpen && ! prompt ? (
						<FilterPicker
							key={ picker.type }
							type={ picker.type }
							style={ picker.style }
							values={ filterValues }
							filter={ filters.find(
								( { type } ) => type === picker.type
							) }
							hidden={ filters.map( ( { type } ) => type ) }
							onPick={ ( filter ) => {
								if (
									filter.type === 'more' &&
									filter.value === 'created'
								) {
									setPicker( { ...picker, type: 'created' } );
									return;
								}
								changeFilters( ( current ) =>
									setFilter(
										current,
										filter.type === 'more'
											? { type: filter.value, value: 1 }
											: filter
									)
								);
							} }
							onClear={ () => chipProps.onRemove( picker.type ) }
							onClose={ () => {
								picker.chip.focus();
								setPicker( null );
							} }
							onBlur={ ( target ) => {
								if ( target !== picker.chip ) {
									setPicker( null );
								}
							} }
						/>
					) : null
				}
				onRemoveLastFilter={
					isFiltering
						? () =>
								changeFilters( ( current ) =>
									current.slice( 0, -1 )
								)
						: null
				}
				onEnterFilters={
					isFiltering && trialMode === 'b'
						? () =>
								[
									...containerRef.current.querySelectorAll(
										'[data-filter-type]'
									),
								]
									.pop()
									?.focus()
						: null
				}
				prompt={ prompt }
				onLeavePrompt={ leavePrompt }
				search={ search }
				setSearch={ changeSearch }
				sections={ sections }
				note={ note }
				shortcuts={ shortcuts }
				isDocumentSearchPending={ isDocumentSearchPending }
				selectedValue={ selectedValue }
				onSelectedValueChange={ setSelectedValue }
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
