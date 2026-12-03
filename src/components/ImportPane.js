import { __, _n, sprintf } from '@wordpress/i18n';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CheckboxControl,
	CardBody,
	Icon,
	Notice,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import {
	chevronDown,
	chevronLeft,
	chevronRight,
	plugins,
} from '@wordpress/icons';

import { useNavigate } from '@tanstack/react-router';

import './ImportPane.scss';
import ImportHistory from './ImportHistory';
import { NotionConnectForm, NotionConnection } from './NotionConnect';
import {
	connect,
	disconnect,
	extractCollections,
	extractPages,
	getConnection,
	runImport,
} from './notionImport';
import { notesSummary, skippedSummary } from './notionSkippedSummary';
import { updateSummary } from './notionUpdateSummary';
import { DOCUMENT_POST_TYPE, FULL_PAGE_COLLECTION_QUERY } from '../collections';
import { ACTIVE_PAGES_QUERY } from './page-queries';
import { computeDocumentUri } from '../router/useResolveEntity';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';

export default function ImportPane() {
	/*
	 * Notion connection, saved per user on the server
	 */

	// `null` until the first GET resolves, then the server's
	// `{ connected, workspace_name, connected_at }`.
	const [ connection, setConnection ] = useState( null );
	const [ connectionError, setConnectionError ] = useState( null );
	const [ isChangingToken, setIsChangingToken ] = useState( false );

	useEffect( () => {
		// Cortext 0.5.1 and earlier kept the token in this browser; clear any
		// copy left there so page scripts can't read it.
		window.localStorage.removeItem( 'cortext.notionKey' );
		getConnection()
			.then( setConnection )
			.catch( ( err ) => {
				setConnection( { connected: false } );
				setConnectionError( err?.message ?? String( err ) );
			} );
	}, [] );

	// Changes every time a token is saved, so the lists and per-card
	// progress start over after a reconnect.
	const connectedAt = connection?.connected ? connection.connected_at : null;

	// Drop stale per-card import progress whenever the connection changes.
	useEffect( () => {
		setImportJobs( {} );
	}, [ connectedAt ] );

	/*
	 * Extract the Notion collections and pages available to import
	 */

	const collectionsList = useNotionList(
		connectedAt,
		extractCollections,
		'collections'
	);
	const pagesList = useNotionList( connectedAt, extractPages, 'pages' );

	// Per-item import progress, keyed by Notion data-source or page id:
	// { status: 'idle'|'running'|'done'|'error', processed: 0, message?, document_id? }
	const [ importJobs, setImportJobs ] = useState( {} );
	const { invalidateResolution } = useDispatch( 'core' );

	// Bumped when an import stops, so the recent imports load again.
	const [ historyKey, setHistoryKey ] = useState( 0 );

	// Run one server-side import: a page, or the collections picked
	// together. The client orchestrates the start → tick loop and shows the
	// progress on each card, keyed by Notion id. Several imports can run in
	// parallel; a card that's importing can't start another one.
	const runJob = useCallback(
		( ids, source, cardProgress ) => {
			if ( ! connectedAt || ! ids.length ) {
				return;
			}

			const updateCards = ( update ) =>
				setImportJobs( ( prev ) => {
					const next = { ...prev };
					for ( const id of ids ) {
						next[ id ] = update( prev[ id ] ?? {}, id );
					}
					return next;
				} );

			updateCards( () => ( {
				status: 'running',
				processed: 0,
				message: null,
			} ) );

			// The collections or the page the import starts from are
			// `crtxt_document`s, so they show in the sidebar tree (the
			// non-row document query) and in the collections lookup
			// Favorites resolves titles from. Refresh both once they exist,
			// right after `/import/start` returns, and again at the end for
			// the pages and collections a page import nests under it.
			const refreshSidebar = () => {
				invalidateResolution( 'getEntityRecords', [
					'postType',
					DOCUMENT_POST_TYPE,
					ACTIVE_PAGES_QUERY,
				] );
				invalidateResolution( 'getEntityRecords', [
					'postType',
					DOCUMENT_POST_TYPE,
					FULL_PAGE_COLLECTION_QUERY,
				] );
				notifySidebarTreeChanged();
			};
			let started = false;
			const refreshHistory = () => setHistoryKey( ( key ) => key + 1 );

			runImport(
				source,
				( progress ) => {
					if ( ! started && progress.document_id ) {
						started = true;
						refreshSidebar();
					}
					updateCards( ( prev, id ) => ( {
						...prev,
						status: progress.status === 'done' ? 'done' : 'running',
						phase: progress.phase,
						retryAfter: progress.retryAfter ?? 0,
						message: null,
						...cardProgress( progress, id, prev ),
					} ) );
				},
				// A failed import is listed once the server has it.
				refreshHistory
			)
				.then( () => {
					refreshSidebar();
					refreshHistory();
				} )
				.catch( ( err ) => {
					updateCards( ( prev ) => ( {
						status: 'error',
						processed: prev.processed ?? 0,
						message: err?.message ?? String( err ),
					} ) );
				} );
		},
		[ connectedAt, invalidateResolution ]
	);

	// A page's card shows the whole job.
	const importPage = useCallback(
		( item ) =>
			runJob( [ item.id ], item.source, ( progress, id, prev ) => ( {
				processed: progress.processed ?? prev.processed ?? 0,
				updating: progress.updating ?? prev.updating,
				created: progress.created ?? prev.created ?? 0,
				updated: progress.updated ?? prev.updated ?? 0,
				trashed: progress.trashed ?? prev.trashed ?? 0,
				contentTotal: progress.content_total ?? prev.contentTotal ?? 0,
				contentDone: progress.content_done ?? prev.contentDone ?? 0,
				skipped: progress.skipped ?? prev.skipped,
				notes: progress.notes ?? prev.notes,
				document_id: progress.document_id ?? prev.document_id,
				document_slug: progress.document_slug ?? prev.document_slug,
			} ) ),
		[ runJob ]
	);

	// Each picked collection's card shows its own part of the job.
	const importCollections = useCallback(
		( ids ) =>
			runJob( ids, { data_source_ids: ids }, ( progress, id, prev ) => {
				const own = progress.collections?.find(
					( c ) => c.data_source_id === id
				);
				return {
					notes: own
						? progress.notes?.filter(
								( note ) =>
									note.collection_id === own.document_id
						  )
						: prev.notes,
					processed: own?.processed ?? prev.processed ?? 0,
					updating: own?.updating ?? prev.updating,
					created: own?.created ?? prev.created ?? 0,
					updated: own?.updated ?? prev.updated ?? 0,
					trashed: own?.trashed ?? prev.trashed ?? 0,
					contentTotal: own?.content_total ?? prev.contentTotal ?? 0,
					contentDone: own?.content_done ?? prev.contentDone ?? 0,
					skipped: own?.skipped ?? prev.skipped,
					document_id: own?.document_id ?? prev.document_id,
					document_slug: own?.document_slug ?? prev.document_slug,
				};
			} ),
		[ runJob ]
	);

	// Rejects with the server's error so the form can show it.
	const handleSaveToken = ( token ) =>
		connect( token ).then( ( next ) => {
			setConnectionError( null );
			setIsChangingToken( false );
			setConnection( next );
		} );
	const handleChangeToken = () => setIsChangingToken( true );
	const handleCancelChangeToken = () => setIsChangingToken( false );
	const handleDisconnect = () => {
		disconnect()
			.then( ( next ) => {
				setConnectionError( null );
				setIsChangingToken( false );
				setConnection( next );
			} )
			.catch( ( err ) =>
				setConnectionError( err?.message ?? String( err ) )
			);
	};

	const isConnected = !! connection?.connected;
	const showForm = ! isConnected || isChangingToken;

	// Where the pane is: the ways to import, or one of them. Until someone
	// picks, a saved connection goes straight to Notion.
	const [ picked, setPicked ] = useState( null );
	let view = 'loading';
	if ( connection !== null ) {
		view = picked ?? ( isConnected ? 'notion' : 'start' );
	}

	return (
		<div className="cortext-import-pane">
			{ view === 'start' || view === 'loading' ? (
				<VStack spacing={ 2 }>
					<Heading level={ 2 }>{ __( 'Import', 'cortext' ) }</Heading>
					<Text
						className="cortext-import-pane__description"
						variant="muted"
					>
						{ __( 'Bring your stuff into Cortext.', 'cortext' ) }
					</Text>
				</VStack>
			) : (
				<HStack className="cortext-import-pane__bar">
					<Button
						className="cortext-import-pane__back"
						variant="tertiary"
						size="compact"
						icon={ chevronLeft }
						onClick={ () => setPicked( 'start' ) }
					>
						{ __( 'Import', 'cortext' ) }
					</Button>
					{ view === 'notion' && ! showForm && (
						<NotionConnection
							workspaceName={ connection.workspace_name }
							onChangeToken={ handleChangeToken }
							onDisconnect={ handleDisconnect }
						/>
					) }
				</HStack>
			) }
			{ connectionError && (
				<Notice status="error" isDismissible={ false }>
					{ connectionError }
				</Notice>
			) }
			{ view === 'loading' && (
				<HStack justify="flex-start" expanded={ false }>
					<Spinner />
				</HStack>
			) }
			{ view === 'start' && (
				<ImportSources onPick={ ( source ) => setPicked( source ) } />
			) }
			{ view === 'notion' && showForm && (
				<NotionConnectForm
					onSave={ handleSaveToken }
					onCancel={
						isConnected ? handleCancelChangeToken : undefined
					}
				/>
			) }
			{ view === 'notion' && ! showForm && (
				<ImportBody
					collectionsList={ collectionsList }
					pagesList={ pagesList }
					onImportPage={ importPage }
					onImportCollections={ importCollections }
					importJobs={ importJobs }
				/>
			) }
			<ImportHistory refreshKey={ historyKey } />
			<Text className="cortext-import-pane__note" variant="muted">
				{ __(
					'Import is still in beta, so some things may not come across cleanly. Anything that doesn’t is listed under Recent imports, with links to fix it by hand.',
					'cortext'
				) }
			</Text>
		</div>
	);
}

// The ways to bring content in, each opening its own flow.
const SOURCES = [
	{
		key: 'notion',
		icon: plugins,
		title: () => __( 'Connect Notion', 'cortext' ),
		description: () =>
			__(
				'Pick the pages and collections you want. Import again any time to pick up what changed.',
				'cortext'
			),
		meta: () => __( 'About 2 minutes to set up', 'cortext' ),
		action: () => __( 'Connect', 'cortext' ),
	},
];

function ImportSources( { onPick } ) {
	return (
		<section className="cortext-import-pane__section">
			<HStack justify="flex-start" expanded={ false } spacing={ 2 }>
				<Heading level={ 3 }>{ __( 'Notion', 'cortext' ) }</Heading>
				<span className="cortext-import-pane__badge">
					{ __( 'Beta', 'cortext' ) }
				</span>
			</HStack>
			<ul className="cortext-import-sources">
				{ SOURCES.map( ( source ) => (
					<li
						key={ source.key }
						className="cortext-import-sources__card"
					>
						<span
							className="cortext-import-sources__icon"
							aria-hidden="true"
						>
							<Icon icon={ source.icon } size={ 20 } />
						</span>
						<Heading level={ 4 }>{ source.title() }</Heading>
						<Text variant="muted">{ source.description() }</Text>
						<Text variant="muted" size="small">
							{ source.meta() }
						</Text>
						<div>
							<Button
								variant="secondary"
								onClick={ () => onPick( source.key ) }
							>
								{ source.action() }
							</Button>
						</div>
					</li>
				) ) }
			</ul>
		</section>
	);
}

// The collections and pages come from separate requests, and the pages can
// take many, so each section loads, fails and retries on its own.
function ImportBody( {
	collectionsList,
	pagesList,
	onImportPage,
	onImportCollections,
	importJobs,
} ) {
	// Names the collections notes point to.
	const titleOf = ( id ) =>
		collectionsList.data?.find( ( c ) => c.id === id )?.title || undefined;

	const isEmpty = ( list ) =>
		list.hasResolved && ! list.error && ! list.data.length;
	if ( isEmpty( collectionsList ) && isEmpty( pagesList ) ) {
		return (
			<NothingShared
				onRetry={ () => {
					collectionsList.retry();
					pagesList.retry();
				} }
			/>
		);
	}

	return (
		<VStack spacing={ 6 }>
			<Heading level={ 2 }>
				{ __( 'What should we bring over?', 'cortext' ) }
			</Heading>
			<section className="cortext-import-pane__section">
				<Heading level={ 4 }>
					{ __( 'Collections', 'cortext' ) }
				</Heading>
				<NotionList list={ collectionsList }>
					{ ( collections ) => (
						<CollectionsList
							collections={ collections }
							onImport={ onImportCollections }
							importJobs={ importJobs }
							titleOf={ titleOf }
						/>
					) }
				</NotionList>
			</section>
			<section className="cortext-import-pane__section">
				<Heading level={ 4 }>{ __( 'Pages', 'cortext' ) }</Heading>
				<NotionList list={ pagesList }>
					{ ( pages ) => (
						<PagesList
							pages={ pages }
							onImport={ onImportPage }
							importJobs={ importJobs }
							titleOf={ titleOf }
						/>
					) }
				</NotionList>
			</section>
		</VStack>
	);
}

// Shown when the integration can see nothing at all, which almost always
// means no page was shared with it yet.
function NothingShared( { onRetry } ) {
	return (
		<VStack
			className="cortext-import-pane__empty"
			spacing={ 3 }
			alignment="left"
		>
			<Heading level={ 2 }>
				{ __(
					'Notion isn’t sharing anything with Cortext yet',
					'cortext'
				) }
			</Heading>
			<Text variant="muted">
				{ __(
					'In Notion, open each top-level page you want to bring, then ••• → Connections and pick your integration. Come back here once that’s done.',
					'cortext'
				) }
			</Text>
			<Button variant="primary" onClick={ onRetry }>
				{ __( 'Look again', 'cortext' ) }
			</Button>
		</VStack>
	);
}

// One section's list once it's in, or its spinner, or its error with a way
// to try again.
function NotionList( { list, children } ) {
	if ( list.hasResolved && list.error ) {
		return (
			<VStack spacing={ 3 } alignment="left">
				<Notice status="error" isDismissible={ false }>
					{ list.error }
				</Notice>
				<Button variant="primary" onClick={ list.retry }>
					{ __( 'Retry', 'cortext' ) }
				</Button>
			</VStack>
		);
	}
	if ( ! list.hasResolved ) {
		return (
			<HStack justify="flex-start" expanded={ false }>
				<Spinner />
				<Text variant="muted">
					{ __( 'Searching Notion…', 'cortext' ) }
				</Text>
			</HStack>
		);
	}
	return children( list.data );
}

function CollectionsList( { collections, onImport, importJobs, titleOf } ) {
	const [ selected, setSelected ] = useState( [] );

	if ( collections.length === 0 ) {
		return (
			<Text variant="muted">
				{ __( 'No collections shared with Cortext yet.', 'cortext' ) }
			</Text>
		);
	}

	const toggle = ( id, isChecked ) =>
		setSelected( ( prev ) =>
			isChecked ? [ ...prev, id ] : prev.filter( ( s ) => s !== id )
		);
	const handleImport = () => {
		onImport( selected );
		setSelected( [] );
	};

	return (
		<VStack spacing={ 4 }>
			<HStack justify="flex-start">
				<Button
					variant="primary"
					size="compact"
					disabled={ ! selected.length }
					accessibleWhenDisabled
					onClick={ handleImport }
				>
					{ selected.length
						? sprintf(
								/* translators: %d: number of collections picked for import */
								_n(
									'Import %d collection',
									'Import %d collections',
									selected.length,
									'cortext'
								),
								selected.length
						  )
						: __( 'Import', 'cortext' ) }
				</Button>
				<Text variant="muted">
					{ __(
						'Pick related collections together to keep the links between them.',
						'cortext'
					) }
				</Text>
			</HStack>
			<ul className="cortext-import-collections">
				{ collections.map( ( c ) => (
					<ImportCard
						key={ c.id }
						item={ { id: c.id, title: c.title } }
						job={ importJobs?.[ c.id ] }
						isSelected={ selected.includes( c.id ) }
						titleOf={ titleOf }
						onSelect={ ( isChecked ) => toggle( c.id, isChecked ) }
					/>
				) ) }
			</ul>
		</VStack>
	);
}

// Pages as a tree: the ones whose parent isn't in the list sit at the top,
// and each opens to show its child pages, which can be imported on their
// own too.
function PagesList( { pages, onImport, importJobs, titleOf } ) {
	const [ expanded, setExpanded ] = useState( {} );

	if ( pages.length === 0 ) {
		return (
			<Text variant="muted">
				{ __( 'No pages shared with Cortext yet.', 'cortext' ) }
			</Text>
		);
	}

	const ids = new Set( pages.map( ( p ) => p.id ) );
	const childrenOf = new Map();
	for ( const page of pages ) {
		const parent = ids.has( page.parent_id ) ? page.parent_id : '';
		childrenOf.set( parent, [
			...( childrenOf.get( parent ) ?? [] ),
			page,
		] );
	}
	const toggle = ( id ) =>
		setExpanded( ( prev ) => ( { ...prev, [ id ]: ! prev[ id ] } ) );

	const renderLevel = ( parentId ) => (
		<ul
			className={
				parentId
					? 'cortext-import-collections cortext-import-collections--nested'
					: 'cortext-import-collections'
			}
		>
			{ childrenOf.get( parentId ).map( ( page ) => {
				const hasChildren = childrenOf.has( page.id );
				const isExpanded = !! expanded[ page.id ];
				return (
					<ImportCard
						key={ page.id }
						item={ {
							id: page.id,
							title: page.title,
							source: { page_id: page.id },
						} }
						job={ importJobs?.[ page.id ] }
						onImport={ onImport }
						titleOf={ titleOf }
						nameCollections
						toggle={
							hasChildren && (
								<Button
									size="small"
									icon={
										isExpanded ? chevronDown : chevronRight
									}
									label={
										isExpanded
											? __(
													'Hide pages inside',
													'cortext'
											  )
											: __(
													'Show pages inside',
													'cortext'
											  )
									}
									aria-expanded={ isExpanded }
									onClick={ () => toggle( page.id ) }
								/>
							)
						}
					>
						{ hasChildren && isExpanded && renderLevel( page.id ) }
					</ImportCard>
				);
			} ) }
		</ul>
	);

	return renderLevel( '' );
}

// One row in the collections or pages list: title, status and action.
// Renders as a card; error state adds an extra line below for the message.
// `toggle` sits before the title, and `children` (a page's nested list)
// after the card. A card with `onSelect` is picked with a checkbox and
// imported from the list's button, so its only action is Open.
function ImportCard( {
	item,
	job,
	onImport,
	isSelected,
	onSelect,
	titleOf,
	nameCollections = false,
	toggle,
	children,
} ) {
	const navigate = useNavigate();

	const [ timeUntilRetry, setTimeUntilRetry ] = useState( null );

	const status = job?.status ?? 'idle';
	const processed = job?.processed ?? 0;
	const contentTotal = job?.contentTotal ?? 0;
	const contentDone = job?.contentDone ?? 0;
	const retryAfter = job?.retryAfter ?? 0;
	const skippedLine =
		status === 'done' ? skippedSummary( job?.skipped ) : null;
	const noteLines =
		status === 'done'
			? notesSummary( job?.notes, titleOf, nameCollections )
			: [];

	useEffect( () => {
		if ( ! retryAfter ) {
			setTimeUntilRetry( null );
			return undefined;
		}

		setTimeUntilRetry( retryAfter );
		const intervalId = window.setInterval( () => {
			setTimeUntilRetry( ( t ) => {
				if ( t === null || t <= 1 ) {
					window.clearInterval( intervalId );
					return null;
				}
				return t - 1;
			} );
		}, 1000 );
		return () => window.clearInterval( intervalId );
	}, [ retryAfter ] );

	let statusLine = null;
	switch ( status ) {
		case 'error':
			statusLine = __( 'Import failed.', 'cortext' );
			break;

		case 'running':
			if ( timeUntilRetry !== null ) {
				statusLine = processed
					? sprintf(
							/* translators: 1: documents processed so far, 2: seconds remaining before retry */
							_n(
								'Imported %1$d document. Waiting for Notion: %2$d s…',
								'Imported %1$d documents. Waiting for Notion: %2$d s…',
								processed,
								'cortext'
							),
							processed,
							timeUntilRetry
					  )
					: sprintf(
							/* translators: %d: seconds remaining before retry */
							__( 'Waiting for Notion: %d s…', 'cortext' ),
							timeUntilRetry
					  );
			} else if ( job?.phase === 'relations' ) {
				statusLine = __( 'Linking documents…', 'cortext' );
			} else if ( job?.phase === 'content' ) {
				statusLine = sprintf(
					/* translators: 1: documents whose content is in, 2: documents whose content is being brought in */
					_n(
						'Bringing in content: %1$d of %2$d document…',
						'Bringing in content: %1$d of %2$d documents…',
						contentTotal,
						'cortext'
					),
					contentDone,
					contentTotal
				);
			} else if ( processed ) {
				statusLine = sprintf(
					/* translators: %d: documents processed */
					_n(
						'Importing %d document…',
						'Importing %d documents…',
						processed,
						'cortext'
					),
					processed
				);
			} else {
				statusLine = __( 'Importing…', 'cortext' );
			}
			break;

		case 'done':
			if ( job?.updating ) {
				statusLine = updateSummary( job );
			} else if ( processed ) {
				statusLine = sprintf(
					/* translators: %d: documents processed */
					_n(
						'%d document imported.',
						'%d documents imported.',
						processed,
						'cortext'
					),
					processed
				);
			}

			break;
	}

	const openTo = job?.document_id
		? computeDocumentUri( {
				id: job.document_id,
				slug: job.document_slug,
		  } )
		: null;

	// Pick the one button that fits the current state.
	let actionButton = null;
	if ( onSelect && status !== 'done' ) {
		// Picked with the checkbox instead.
	} else if ( status === 'running' ) {
		actionButton = (
			<Button variant="secondary" size="compact" disabled aria-busy>
				{ __( 'Importing…', 'cortext' ) }
			</Button>
		);
	} else if ( status === 'done' ) {
		actionButton = (
			<Button
				variant="primary"
				size="compact"
				disabled={ ! openTo }
				onClick={
					openTo
						? () =>
								navigate( {
									to: '/$',
									params: { _splat: openTo },
								} )
						: undefined
				}
			>
				{ __( 'Open', 'cortext' ) }
			</Button>
		);
	} else if ( status === 'error' ) {
		actionButton = (
			<Button
				variant="primary"
				size="compact"
				onClick={ () => onImport( item ) }
			>
				{ __( 'Try again', 'cortext' ) }
			</Button>
		);
	} else {
		actionButton = (
			<Button
				variant="secondary"
				size="compact"
				onClick={ () => onImport( item ) }
			>
				{ __( 'Import', 'cortext' ) }
			</Button>
		);
	}

	return (
		<li className="cortext-import-collections__item" data-status={ status }>
			<Card size="small">
				<CardBody>
					<div className="cortext-import-collections__card-row">
						<HStack>
							<HStack justify="flex-start" expanded={ false }>
								{ toggle }
								{ onSelect ? (
									<CheckboxControl
										__nextHasNoMarginBottom
										className="cortext-import-collections__card-title"
										label={
											item.title ||
											__( '(untitled)', 'cortext' )
										}
										checked={ isSelected }
										disabled={ status === 'running' }
										onChange={ onSelect }
									/>
								) : (
									<Text className="cortext-import-collections__card-title">
										{ item.title ||
											__( '(untitled)', 'cortext' ) }
									</Text>
								) }
							</HStack>
							<HStack expanded={ false }>
								{ statusLine && (
									<Text
										variant="muted"
										className="cortext-import-collections__card-status"
									>
										{ statusLine }
									</Text>
								) }
								{ actionButton && (
									<div className="cortext-import-collections__card-action">
										{ actionButton }
									</div>
								) }
							</HStack>
						</HStack>
					</div>
					{ noteLines.map( ( line, index ) => (
						<Text
							key={ index }
							variant="muted"
							className="cortext-import-collections__card-skipped"
						>
							{ line }
						</Text>
					) ) }
					{ skippedLine && (
						<Text
							variant="muted"
							className="cortext-import-collections__card-skipped"
						>
							{ skippedLine }
						</Text>
					) }
					{ status === 'error' && job?.message && (
						<Text
							variant="muted"
							className="cortext-import-collections__card-error"
						>
							{ sprintf(
								/* translators: %s: upstream error message */
								__( 'Error: %s', 'cortext' ),
								job.message
							) }
						</Text>
					) }
				</CardBody>
			</Card>
			{ children }
		</li>
	);
}

// Resolves a list of Notion items the saved connection can reach, such as
// the collections or the pages, and fetches again whenever `connectedAt`
// changes. `fetch()` resolves with an object holding the list under
// `field`. Shape echoes `useQuerySelect`: `data` is the
// list once resolved, and `(hasResolved && error)` indicates a terminal
// failure.
function useNotionList( connectedAt, fetch, field ) {
	const [ retryToken, setRetryToken ] = useState( 0 );
	const [ resolution, setResolution ] = useState( () => ( {
		isResolving: !! connectedAt,
		hasResolved: false,
		data: null,
		error: null,
	} ) );

	useEffect( () => {
		if ( ! connectedAt ) {
			setResolution( {
				isResolving: false,
				hasResolved: false,
				data: null,
				error: null,
			} );
			return undefined;
		}

		let cancelled = false;
		setResolution( {
			isResolving: true,
			hasResolved: false,
			data: null,
			error: null,
		} );

		fetch()
			.then( ( response ) => {
				if ( ! cancelled ) {
					setResolution( {
						isResolving: false,
						hasResolved: true,
						data: response[ field ],
						error: null,
					} );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setResolution( {
						isResolving: false,
						hasResolved: true,
						data: null,
						error: err?.message ?? String( err ),
					} );
				}
			} );

		return () => {
			cancelled = true;
		};
	}, [ connectedAt, fetch, field, retryToken ] );

	const retry = useCallback( () => {
		setRetryToken( ( n ) => n + 1 );
	}, [] );

	return { ...resolution, retry };
}
