import { __, _n, sprintf } from '@wordpress/i18n';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	Notice,
	Spinner,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { chevronDown, chevronRight } from '@wordpress/icons';

import { useNavigate } from '@tanstack/react-router';

import './ImportPane.scss';
import ImportHistory from './ImportHistory';
import { extractCollections, extractPages, runImport } from './notionImport';
import { skippedSummary } from './notionSkippedSummary';
import { updateSummary } from './notionUpdateSummary';
import { DOCUMENT_POST_TYPE, FULL_PAGE_COLLECTION_QUERY } from '../collections';
import { ACTIVE_PAGES_QUERY } from './page-queries';
import { computeDocumentUri } from '../router/useResolveEntity';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';

const NOTION_KEY_STORAGE = 'cortext.notionKey';

export default function ImportPane() {
	/*
	 * Notion API key management
	 */

	const [ notionApiKey, setNotionApiKey ] = useState( () =>
		window.localStorage.getItem( NOTION_KEY_STORAGE )
	);

	const [ isChangingNotionApiKey, setIsChangingNotionApiKey ] =
		useState( false );

	// Drop stale per-card import progress whenever the key changes.
	useEffect( () => {
		setImportJobs( {} );
	}, [ notionApiKey ] );

	/*
	 * Extract the Notion collections and pages available to import
	 */

	const collectionsList = useNotionList(
		notionApiKey,
		extractCollections,
		'collections'
	);
	const pagesList = useNotionList( notionApiKey, extractPages, 'pages' );

	// Per-item import progress, keyed by Notion data-source or page id:
	// { status: 'idle'|'running'|'done'|'error', processed: 0, message?, document_id? }
	const [ importJobs, setImportJobs ] = useState( {} );
	const { invalidateResolution } = useDispatch( 'core' );

	// Bumped when an import stops, so the recent imports load again.
	const [ historyKey, setHistoryKey ] = useState( 0 );

	// Run the server-side import for one collection or page. The client
	// orchestrates the start → tick loop and surfaces progress per Notion
	// id. Several imports can run in parallel; the per-card button state
	// (Importing… / Open / Try again) is the lock against re-entry.
	const importItem = useCallback(
		( item ) => {
			if ( ! notionApiKey || ! item?.id ) {
				return;
			}

			setImportJobs( ( prev ) => ( {
				...prev,
				[ item.id ]: {
					status: 'running',
					processed: 0,
					message: null,
				},
			} ) );

			// The collection or page the import starts from is a
			// `crtxt_document`, so it shows in the sidebar tree (the
			// non-row document query) and in the collections lookup
			// Favorites resolves titles from. Refresh both once it exists,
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
				notionApiKey,
				item.source,
				( progress ) => {
					if ( ! started && progress.document_id ) {
						started = true;
						refreshSidebar();
					}
					setImportJobs( ( prev ) => ( {
						...prev,
						[ item.id ]: {
							...( prev[ item.id ] ?? {} ),
							status:
								progress.status === 'done' ? 'done' : 'running',
							processed: progress.processed ?? 0,
							updating: progress.updating,
							created: progress.created ?? 0,
							updated: progress.updated ?? 0,
							trashed: progress.trashed ?? 0,
							phase: progress.phase,
							contentTotal: progress.content_total ?? 0,
							contentDone: progress.content_done ?? 0,
							skipped: progress.skipped,
							retryAfter: progress.retryAfter ?? 0,
							document_id:
								progress.document_id ??
								prev[ item.id ]?.document_id,
							document_slug:
								progress.document_slug ??
								prev[ item.id ]?.document_slug,
							message: null,
						},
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
					setImportJobs( ( prev ) => ( {
						...prev,
						[ item.id ]: {
							status: 'error',
							processed: prev[ item.id ]?.processed ?? 0,
							message: err?.message ?? String( err ),
						},
					} ) );
				} );
		},
		[ notionApiKey, invalidateResolution ]
	);

	const handleSaveKey = ( nextKey ) => {
		window.localStorage.setItem( NOTION_KEY_STORAGE, nextKey );
		setIsChangingNotionApiKey( false );
		setNotionApiKey( nextKey );
	};
	const handleChangeKey = () => setIsChangingNotionApiKey( true );
	const handleCancelChangeKey = () => setIsChangingNotionApiKey( false );
	const handleForgetKey = () => {
		window.localStorage.removeItem( NOTION_KEY_STORAGE );
		setIsChangingNotionApiKey( false );
		setNotionApiKey( null );
	};

	const showForm = ! notionApiKey || isChangingNotionApiKey;

	return (
		<div className="cortext-import-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>{ __( 'Import', 'cortext' ) }</Heading>
				<Text
					className="cortext-import-pane__description"
					variant="muted"
				>
					{ __(
						'Bring content from other tools into Cortext.',
						'cortext'
					) }
				</Text>
			</VStack>
			<Notice status="warning" isDismissible={ false }>
				{ __(
					'Import is still early. Notion is the only source for now, and some content may not come across cleanly. More sources are coming later.',
					'cortext'
				) }
			</Notice>
			<Heading level={ 3 }>{ __( 'Notion', 'cortext' ) }</Heading>
			{ showForm ? (
				<NoKeyForm
					onSave={ handleSaveKey }
					onCancel={
						notionApiKey ? handleCancelChangeKey : undefined
					}
				/>
			) : (
				<>
					<HStack justify="flex-start">
						<Button variant="secondary" onClick={ handleChangeKey }>
							{ __( 'Change Notion token', 'cortext' ) }
						</Button>
						<Button
							variant="secondary"
							isDestructive={ true }
							onClick={ handleForgetKey }
						>
							{ __( 'Forget token', 'cortext' ) }
						</Button>
					</HStack>
					<ImportBody
						collectionsList={ collectionsList }
						pagesList={ pagesList }
						onImport={ importItem }
						importJobs={ importJobs }
					/>
				</>
			) }
			<ImportHistory refreshKey={ historyKey } />
		</div>
	);
}

// The collections and pages come from separate requests, and the pages can
// take many, so each section loads, fails and retries on its own.
function ImportBody( { collectionsList, pagesList, onImport, importJobs } ) {
	return (
		<VStack spacing={ 6 }>
			{ collectionsList.hasResolved && collectionsList.data && (
				<Text variant="muted">
					{ sprintf(
						/* translators: %d: number of Notion collections found */
						_n(
							'%d collection',
							'%d collections',
							collectionsList.data.length,
							'cortext'
						),
						collectionsList.data.length
					) }
				</Text>
			) }
			<section className="cortext-import-pane__section">
				<Heading level={ 4 }>
					{ __( 'Collections', 'cortext' ) }
				</Heading>
				<NotionList list={ collectionsList }>
					{ ( collections ) => (
						<CollectionsList
							collections={ collections }
							onImport={ onImport }
							importJobs={ importJobs }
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
							onImport={ onImport }
							importJobs={ importJobs }
						/>
					) }
				</NotionList>
			</section>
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

function CollectionsList( { collections, onImport, importJobs } ) {
	if ( collections.length === 0 ) {
		return (
			<Text variant="muted">
				{ __( 'No collections accessible with this key.', 'cortext' ) }
			</Text>
		);
	}
	return (
		<ul className="cortext-import-collections">
			{ collections.map( ( c ) => (
				<ImportCard
					key={ c.id }
					item={ {
						id: c.id,
						title: c.title,
						source: { data_source_id: c.id },
					} }
					job={ importJobs?.[ c.id ] }
					onImport={ onImport }
				/>
			) ) }
		</ul>
	);
}

// Pages as a tree: the ones whose parent isn't in the list sit at the top,
// and each opens to show its child pages, which can be imported on their
// own too.
function PagesList( { pages, onImport, importJobs } ) {
	const [ expanded, setExpanded ] = useState( {} );

	if ( pages.length === 0 ) {
		return (
			<Text variant="muted">
				{ __( 'No pages accessible with this key.', 'cortext' ) }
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
// after the card.
function ImportCard( { item, job, onImport, toggle, children } ) {
	const navigate = useNavigate();

	const [ timeUntilRetry, setTimeUntilRetry ] = useState( null );

	const status = job?.status ?? 'idle';
	const processed = job?.processed ?? 0;
	const contentTotal = job?.contentTotal ?? 0;
	const contentDone = job?.contentDone ?? 0;
	const retryAfter = job?.retryAfter ?? 0;
	const skippedLine =
		status === 'done' ? skippedSummary( job?.skipped ) : null;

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
	let actionButton;
	if ( status === 'running' ) {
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
								<Text className="cortext-import-collections__card-title">
									{ item.title ||
										__( '(untitled)', 'cortext' ) }
								</Text>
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
								<div className="cortext-import-collections__card-action">
									{ actionButton }
								</div>
							</HStack>
						</HStack>
					</div>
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

function NoKeyForm( { onSave, onCancel } ) {
	const [ value, setValue ] = useState( '' );
	const trimmed = value.trim();
	const handleSubmit = ( event ) => {
		event.preventDefault();
		if ( trimmed ) {
			onSave( trimmed );
		}
	};
	return (
		<form className="cortext-import-pane__form" onSubmit={ handleSubmit }>
			<VStack spacing={ 4 } alignment="left">
				<Text>
					{ __(
						'Paste your Notion connection token to begin. The token is stored in this browser only.',
						'cortext'
					) }
				</Text>
				<TextControl
					__nextHasNoMarginBottom
					label={ __( 'Notion connection token', 'cortext' ) }
					type="password"
					value={ value }
					onChange={ setValue }
					autoComplete="off"
					spellCheck={ false }
				/>
				<HStack justify="flex-start">
					<Button
						__next40pxDefaultSize
						variant="primary"
						type="submit"
						disabled={ ! trimmed }
					>
						{ __( 'Connect to Notion', 'cortext' ) }
					</Button>
					{ onCancel && (
						<Button
							__next40pxDefaultSize
							variant="tertiary"
							onClick={ onCancel }
						>
							{ __( 'Cancel', 'cortext' ) }
						</Button>
					) }
				</HStack>
			</VStack>
		</form>
	);
}

// Resolves a list of Notion items reachable with `key`, such as the
// collections or the pages. `fetch( key )` resolves with an object holding
// the list under `field`. Shape echoes `useQuerySelect`: `data` is the
// list once resolved, and `(hasResolved && error)` indicates a terminal
// failure.
function useNotionList( key, fetch, field ) {
	const [ retryToken, setRetryToken ] = useState( 0 );
	const [ resolution, setResolution ] = useState( () => ( {
		isResolving: !! key,
		hasResolved: false,
		data: null,
		error: null,
	} ) );

	useEffect( () => {
		if ( ! key ) {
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

		fetch( key )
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
	}, [ key, fetch, field, retryToken ] );

	const retry = useCallback( () => {
		setRetryToken( ( n ) => n + 1 );
	}, [] );

	return { ...resolution, retry };
}
