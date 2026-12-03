import { __ } from '@wordpress/i18n';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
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
import { chevronLeft, plugins } from '@wordpress/icons';

import './ImportPane.scss';
import ImportHistory from './ImportHistory';
import NotionPicker from './NotionPicker';
import { NotionConnectForm, NotionConnection } from './NotionConnect';
import {
	connect,
	disconnect,
	extractCollections,
	extractPages,
	getConnection,
	runImport,
} from './notionImport';
import { DOCUMENT_POST_TYPE, FULL_PAGE_COLLECTION_QUERY } from '../collections';
import { ACTIVE_PAGES_QUERY } from './page-queries';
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

	// Imports run one after another, so they don't compete for Notion's
	// rate limit.
	const queue = useRef( Promise.resolve() );

	// Queue one server-side import: a page, or the collections picked
	// together. The client orchestrates the start → tick loop and shows the
	// progress on each item, keyed by Notion id. An item that's importing or
	// waiting its turn can't start another one.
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
				status: 'queued',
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

			const run = () => {
				updateCards( ( prev ) => ( { ...prev, status: 'running' } ) );
				return runImport(
					source,
					( progress ) => {
						if ( ! started && progress.document_id ) {
							started = true;
							refreshSidebar();
						}
						updateCards( ( prev, id ) => ( {
							...prev,
							status:
								progress.status === 'done' ? 'done' : 'running',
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
			};
			queue.current = queue.current.then( run );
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
// take many batches; the picker shows once the collections and the first
// batch are in, and a failed list can be tried again.
function ImportBody( {
	collectionsList,
	pagesList,
	onImportPage,
	onImportCollections,
	importJobs,
} ) {
	const lists = [ collectionsList, pagesList ];
	const failed = lists.find( ( list ) => list.hasResolved && list.error );
	const failure = failed && (
		<VStack spacing={ 3 } alignment="left">
			<Notice status="error" isDismissible={ false }>
				{ failed.error }
			</Notice>
			<Button variant="primary" onClick={ failed.retry }>
				{ __( 'Retry', 'cortext' ) }
			</Button>
		</VStack>
	);
	// The tree shows once the collections are in and the first pages have
	// come; the rest of the pages join it as they arrive. A list that fails
	// later keeps what came, so the tree and what's picked in it stay.
	// Looking again after Notion shared nothing starts from the spinner.
	const searching =
		lists.every( ( list ) => ! list.data?.length ) &&
		lists.some( ( list ) => ! list.hasResolved );
	if ( ! collectionsList.data || ! pagesList.data || searching ) {
		return (
			failure || (
				<HStack justify="flex-start" expanded={ false }>
					<Spinner />
					<Text variant="muted">
						{ __( 'Searching Notion…', 'cortext' ) }
					</Text>
				</HStack>
			)
		);
	}
	if (
		! failed &&
		lists.every( ( list ) => list.hasResolved && ! list.data.length )
	) {
		return (
			<NothingShared
				onRetry={ () => lists.forEach( ( list ) => list.retry() ) }
			/>
		);
	}

	return (
		<VStack spacing={ 4 }>
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>
					{ __( 'What should we bring over?', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ __(
						'Picking a page brings everything inside it.',
						'cortext'
					) }
				</Text>
			</VStack>
			{ failure }
			<NotionPicker
				pages={ pagesList.data }
				collections={ collectionsList.data }
				importJobs={ importJobs }
				onImportPages={ onImportPage }
				onImportCollections={ onImportCollections }
			/>
			{ ! pagesList.hasResolved && (
				<HStack justify="flex-start" expanded={ false }>
					<Spinner />
					<Text variant="muted">
						{ __( 'Still finding pages…', 'cortext' ) }
					</Text>
				</HStack>
			) }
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

// Resolves a list of Notion items the saved connection can reach, such as
// the collections or the pages, and fetches again whenever `connectedAt`
// changes. `fetch( onPartial )` resolves with an object holding the list under
// `field`, and can call `onPartial` with what it has so far, which `data`
// holds while `hasResolved` is still false. Shape echoes `useQuerySelect`:
// `(hasResolved && error)` indicates a terminal failure, and `data` keeps
// what came before it.
function useNotionList( connectedAt, fetch, field ) {
	const [ retryToken, setRetryToken ] = useState( 0 );
	const loadedFor = useRef( connectedAt );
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
		// Trying again keeps what came before until the first batch replaces
		// it; another connection starts empty.
		const sameConnection = loadedFor.current === connectedAt;
		loadedFor.current = connectedAt;
		setResolution( ( prev ) => ( {
			isResolving: true,
			hasResolved: false,
			data: sameConnection ? prev.data : null,
			error: null,
		} ) );

		// A list that comes in batches shows each one as it arrives.
		const onPartial = ( response ) => {
			if ( ! cancelled ) {
				setResolution( {
					isResolving: true,
					hasResolved: false,
					data: response[ field ],
					error: null,
				} );
			}
		};
		fetch( onPartial )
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
					setResolution( ( prev ) => ( {
						isResolving: false,
						hasResolved: true,
						data: prev.data,
						error: err?.message ?? String( err ),
					} ) );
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
