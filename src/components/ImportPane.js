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
import { chevronLeft, page, plugins, upload } from '@wordpress/icons';

import './ImportPane.scss';
import Badge from './Badge';
import ImportHistory from './ImportHistory';
import MarkdownImport from './MarkdownImport';
import NotionPicker from './NotionPicker';
import NotionExportUpload from './NotionExportUpload';
import useImportActivity from './useImportActivity';
import useMarkdownImport from './useMarkdownImport';
import { notesSummary } from './notionSkippedSummary';
import { NotionConnectForm, NotionConnection } from './NotionConnect';
import {
	connect,
	disconnect,
	extractCollections,
	extractPages,
	getConnection,
	runImport,
} from './notionImport';
import { previewImport } from './notionImportPreview';
import { afterImport, applyInvalidationPack } from '../documents/invalidation';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';

export default function ImportPane() {
	/*
	 * Notion connection, saved per user on the server
	 */

	// `null` until the first GET resolves, then the server's
	// `{ connected, needs_token, workspace_name, connected_at }`.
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

	// Changes every time a token is saved, so the lists and what the tree
	// marks as importing start over after a reconnect.
	const connectedAt = connection?.connected ? connection.connected_at : null;

	// Drop what the tree marks whenever the connection changes.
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

	// Where each picked item's import is, keyed by Notion data source or
	// page id, for the tree: `{ status, document_id?, document_slug? }`.
	const [ importJobs, setImportJobs ] = useState( {} );
	const { invalidateResolution } = useDispatch( 'core' );
	const activity = useImportActivity();
	const { track, update } = activity;

	// Bumped when an import stops, so the recent imports load again.
	const [ historyKey, setHistoryKey ] = useState( 0 );
	const refreshHistory = useCallback(
		() => setHistoryKey( ( n ) => n + 1 ),
		[]
	);

	// Here rather than in its screen, so it goes on while someone looks at
	// another one.
	const markdown = useMarkdownImport( activity, refreshHistory );

	// Imports run one after another, so they don't compete for Notion's
	// rate limit.
	const queue = useRef( Promise.resolve() );

	// Queue one server-side import: a page, or the collections picked
	// together, from Notion or from an uploaded export. The client
	// orchestrates the start → tick loop, shows the job under Imports and
	// marks each item in the tree. An item that's importing or waiting its
	// turn can't start another one.
	const runJob = useCallback(
		( ids, source, job, documentOf ) => {
			if ( ( ! connectedAt && ! source.export_id ) || ! ids.length ) {
				return;
			}

			const updateItems = ( change ) =>
				setImportJobs( ( prev ) => {
					const next = { ...prev };
					for ( const id of ids ) {
						next[ id ] = { ...prev[ id ], ...change( id ) };
					}
					return next;
				} );
			updateItems( () => ( { status: 'queued' } ) );

			const key = `${ Date.now() }-${ ids.join( ',' ) }`;
			track( key, {
				...job,
				source: source.export_id ? 'notion-export' : 'notion',
				status: 'queued',
			} );

			// The collections or the page the import starts from show in the
			// sidebar tree and in the lists of `afterImport`. Refresh them
			// once they exist, right after `/import/start` returns, and again
			// at the end for the pages and collections a page import nests
			// under it.
			const refreshSidebar = () => {
				applyInvalidationPack( invalidateResolution, afterImport );
				notifySidebarTreeChanged();
			};
			let started = false;

			const run = () => {
				updateItems( () => ( { status: 'running' } ) );
				update( key, { status: 'running' } );
				return runImport(
					source,
					( progress ) => {
						if ( ! started && progress.document_id ) {
							started = true;
							refreshSidebar();
						}
						update( key, progressOf( progress ) );
					},
					// A failed import is listed once the server has it.
					refreshHistory
				)
					.then( ( final ) => {
						updateItems( ( id ) => ( {
							status: 'done',
							...documentOf( final, id ),
						} ) );
						refreshSidebar();
						refreshHistory();
					} )
					.catch( ( err ) => {
						updateItems( () => ( { status: 'error' } ) );
						update( key, {
							status: 'error',
							message: err?.message ?? String( err ),
						} );
					} );
			};
			queue.current = queue.current.then( run );
		},
		[ connectedAt, invalidateResolution, refreshHistory, track, update ]
	);

	const importPage = useCallback(
		( item ) =>
			runJob(
				[ item.id ],
				item.source,
				{ title: item.title, kind: 'page', namesCollections: true },
				( final ) => ( {
					document_id: final.document_id,
					document_slug: final.document_slug,
				} )
			),
		[ runJob ]
	);

	// Collections picked together import as one job; each item in the tree
	// opens its own collection.
	const importCollections = useCallback(
		( ids, title, from = {} ) =>
			runJob(
				ids,
				{ ...from, data_source_ids: ids },
				{
					title,
					kind: 'collection',
					namesCollections: ids.length > 1,
				},
				( final, id ) => {
					const own = final.collections?.find(
						( c ) => c.data_source_id === id
					);
					return {
						document_id: own?.document_id,
						document_slug: own?.document_slug,
					};
				}
			),
		[ runJob ]
	);

	// What's picked in an uploaded export imports the same way, with the
	// export's id.
	const importExportPage = useCallback(
		( exportId, item ) =>
			importPage( {
				...item,
				source: { ...item.source, export_id: exportId },
			} ),
		[ importPage ]
	);
	const importExportCollections = useCallback(
		( exportId, ids, title ) =>
			importCollections( ids, title, { export_id: exportId } ),
		[ importCollections ]
	);

	const jobs = activity.jobs.map( ( job ) => ( {
		...job,
		noteLines: notesSummary( job.notes, job.namesCollections ),
	} ) );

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
	const needsToken = !! connection?.needs_token;
	const showForm = ! isConnected || isChangingToken;

	// Where the pane is: the ways to import, or one of them. Until someone
	// picks, an import of files that stopped halfway comes first, and then a
	// saved connection goes straight to Notion, even when its secret has to be
	// pasted again.
	const [ picked, setPicked ] = useState( null );
	let view = 'loading';
	if ( picked ) {
		view = picked;
	} else if ( connection !== null && markdown.state.phase !== 'loading' ) {
		if ( markdown.state.phase === 'paused' ) {
			view = 'markdown';
			// It stays there once the import goes on and isn't paused anymore.
			setPicked( view );
		} else {
			view = isConnected || needsToken ? 'notion' : 'start';
		}
	}
	const pick = ( source ) => {
		if ( source === 'markdown' && markdown.state.phase === 'done' ) {
			markdown.reset();
		}
		setPicked( source );
	};

	const history = (
		<ImportHistory key="history" refreshKey={ historyKey } jobs={ jobs } />
	);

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
			{ view === 'markdown' && (
				<MarkdownImport
					markdown={ markdown }
					onNotionExport={ () => setPicked( 'notion-export' ) }
				/>
			) }
			{ /* On the start screen it follows the ways to import; in a flow it
			   comes first, since what's running matters more than what to pick
			   next. Importing files shows its own progress and result instead.
			   Keyed in one list, so it keeps its state across screens. */ }
			{ view === 'start'
				? [
						<ImportSources
							key="sources"
							isConnected={ isConnected }
							isMarkdownOpen={
								! [ 'idle', 'done' ].includes(
									markdown.state.phase
								)
							}
							onPick={ pick }
						/>,
						history,
				  ]
				: [ view !== 'markdown' && history ] }
			{ view === 'notion' && needsToken && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'Couldn’t read your saved Notion secret. This can happen when the site’s security keys change. Paste it again below to reconnect.',
						'cortext'
					) }
				</Notice>
			) }
			{ view === 'notion' && showForm && (
				<NotionConnectForm
					onSave={ handleSaveToken }
					onCancel={
						isConnected ? handleCancelChangeToken : undefined
					}
				/>
			) }
			{ view === 'notion-export' && (
				<NotionExportUpload
					importJobs={ importJobs }
					onImportPages={ importExportPage }
					onImportCollections={ importExportCollections }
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
			{ view !== 'markdown' && (
				<Text className="cortext-import-pane__note" variant="muted">
					{ __(
						'Import is still in beta, so some things may not import cleanly. Anything that doesn’t is listed under Imports, with links to fix it by hand.',
						'cortext'
					) }
				</Text>
			) }
		</div>
	);
}

// The part of a tick response the Imports list shows. Retries report only
// the wait, so fields a response leaves out keep their last value.
function progressOf( progress ) {
	const fields = {
		job_id: progress.job_id,
		phase: progress.phase,
		retryAfter: progress.retryAfter,
		processed: progress.processed,
		total: progress.total,
		updating: progress.updating,
		created: progress.created,
		updated: progress.updated,
		trashed: progress.trashed,
		left: progress.left,
		contentTotal: progress.content_total,
		contentDone: progress.content_done,
		notes: progress.notes,
	};
	const change = Object.fromEntries(
		Object.entries( fields ).filter(
			( [ , value ] ) => value !== undefined
		)
	);
	if ( progress.phase === 'content' ) {
		// Kept once set, so importing a row's own pages later doesn't swap
		// the content's progress for the total's.
		change.contentStarted = true;
	}
	if ( progress.status === 'done' ) {
		change.status = 'done';
	}
	return change;
}

// The ways to bring content in, each opening its own flow.
const MARKDOWN_SOURCES = [
	{
		key: 'markdown',
		icon: page,
		title: () => __( 'Import files once', 'cortext' ),
		description: () =>
			__(
				'Drop a ZIP or some Markdown files. You get a copy in Cortext, and your files stay as they are.',
				'cortext'
			),
		meta: () => __( 'Works with Mem, Obsidian and Bear', 'cortext' ),
		action: ( { isMarkdownOpen } ) =>
			isMarkdownOpen
				? __( 'Go on with your import', 'cortext' )
				: __( 'Import files', 'cortext' ),
	},
];
const NOTION_SOURCES = [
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
		action: ( { isConnected } ) =>
			isConnected
				? __( 'Pick what to import', 'cortext' )
				: __( 'Connect', 'cortext' ),
	},
	{
		key: 'notion-export',
		icon: upload,
		title: () => __( 'Upload a Notion export', 'cortext' ),
		description: () =>
			__(
				'Export from Notion as HTML and drop the file here. No integration needed, and everything in it comes along.',
				'cortext'
			),
		meta: () => __( 'Any size, a page or the whole workspace', 'cortext' ),
		action: () => __( 'Upload', 'cortext' ),
	},
];

function ImportSources( { onPick, ...status } ) {
	return (
		<>
			<SourceGroup
				title={ __( 'Markdown', 'cortext' ) }
				sources={ MARKDOWN_SOURCES }
				status={ status }
				onPick={ onPick }
			/>
			<SourceGroup
				title={ __( 'Notion', 'cortext' ) }
				sources={ NOTION_SOURCES }
				status={ status }
				onPick={ onPick }
			/>
		</>
	);
}

function SourceGroup( { title, sources, status, onPick } ) {
	return (
		<section className="cortext-import-pane__section">
			<HStack justify="flex-start" expanded={ false } spacing={ 2 }>
				<Heading level={ 3 }>{ title }</Heading>
				<Badge>{ __( 'Beta', 'cortext' ) }</Badge>
			</HStack>
			<ul className="cortext-import-sources">
				{ sources.map( ( source ) => (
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
								{ source.action( status ) }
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
					{ __( 'What should we import?', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ __(
						'Picking a page imports everything inside it.',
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
				onPreview={ previewImport }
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
					'In Notion, open each top-level page you want to import, then ••• → Connections and pick your integration. Come back here once that’s done.',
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
