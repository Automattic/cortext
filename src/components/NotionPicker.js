import { __, _n, sprintf } from '@wordpress/i18n';
import { useMemo, useState } from '@wordpress/element';
import {
	Button,
	CheckboxControl,
	SearchControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';
import { chevronDown, chevronRight } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import ImportPreview from './ImportPreview';
import { listIconForRecord } from '../documents';
import { computeDocumentUri } from '../router/useResolveEntity';

/**
 * The pages and collections as one tree: each sits under the page that
 * holds it when that page is in the list too, and at the top otherwise.
 *
 * @param {Array} pages       `{ id, title, parent_id, document_id? }`.
 * @param {Array} collections Same, plus `relation_targets`.
 * @return {{nodes: Map, childrenOf: Map}} Items by id, and the ids under
 *                                          each page id ('' for the top).
 */
export function buildTree( pages, collections ) {
	const nodes = new Map();
	for ( const page of pages ) {
		nodes.set( page.id, { ...page, kind: 'page' } );
	}
	for ( const collection of collections ) {
		nodes.set( collection.id, { ...collection, kind: 'collection' } );
	}
	const childrenOf = new Map();
	for ( const node of nodes.values() ) {
		const parent =
			nodes.get( node.parent_id )?.kind === 'page' ? node.parent_id : '';
		node.parent = parent;
		childrenOf.set( parent, [
			...( childrenOf.get( parent ) ?? [] ),
			node.id,
		] );
	}
	return { nodes, childrenOf };
}

function ancestorsOf( nodes, id ) {
	const ancestors = [];
	for (
		let parent = nodes.get( id )?.parent;
		parent;
		parent = nodes.get( parent ).parent
	) {
		ancestors.push( parent );
	}
	return ancestors;
}

/**
 * What a pick imports: the picked items that no picked page already holds,
 * since importing a page brings everything inside it.
 *
 * @param {Map} nodes  Items by id.
 * @param {Set} picked Picked ids.
 * @return {Array} The items, in the order they were picked.
 */
export function toImport( nodes, picked ) {
	return [ ...picked ]
		.filter( ( id ) => nodes.has( id ) )
		.filter(
			( id ) =>
				! ancestorsOf( nodes, id ).some( ( parent ) =>
					picked.has( parent )
				)
		)
		.map( ( id ) => nodes.get( id ) );
}

/**
 * Links between collections that the import would lose. A link forms within
 * a job, or with a collection that exists by the time the linking one
 * imports, so a target imported before, imported or queued since, or
 * brought by a job that runs first is fine. Jobs run one after another: each
 * picked page, with everything inside it, in the order picked, then the
 * collections picked on their own. A two-way relation also forms from the
 * target's own import when that comes later. Each entry says where `from`
 * comes in (`within`, the picked page that brings it, or null when it was
 * picked on its own, in which case `to` isn't imported at all), and
 * whether `to` is imported, only later (`later`). One entry per target
 * collection.
 *
 * @param {Map}      nodes    Items by id.
 * @param {Array}    items    What the pick imports.
 * @param {Function} imported Whether a collection id exists, or will before
 *                            this pick imports. Defaults to the lists'
 *                            `document_id`.
 * @return {Array<{from: Object, to: Object, within: ?Object, later: boolean}>} Suggestions.
 */
export function missingRelations(
	nodes,
	items,
	imported = ( id ) => Boolean( nodes.get( id )?.document_id )
) {
	const picked = new Set( items.map( ( item ) => item.id ) );
	const pageJobs = items
		.filter( ( item ) => item.kind === 'page' )
		.map( ( item ) => item.id );
	// The picked page an item comes in with, '' for a collection picked on
	// its own, or null when it isn't imported.
	const jobOf = ( id ) => {
		if ( picked.has( id ) ) {
			return nodes.get( id ).kind === 'page' ? id : '';
		}
		return (
			ancestorsOf( nodes, id ).find( ( parent ) =>
				picked.has( parent )
			) ?? null
		);
	};
	// When a job runs: the collections picked on their own go last.
	const turnOf = ( job ) =>
		job === '' ? pageJobs.length : pageJobs.indexOf( job );

	const suggestions = new Map();
	for ( const from of nodes.values() ) {
		const job = from.kind === 'collection' ? jobOf( from.id ) : null;
		if ( job === null ) {
			continue;
		}
		for ( const target of from.relation_targets ?? [] ) {
			const to = nodes.get( target );
			if ( ! to || suggestions.has( target ) || imported( target ) ) {
				continue;
			}
			const other = jobOf( target );
			if (
				other === job ||
				( other !== null &&
					( turnOf( other ) < turnOf( job ) ||
						to.relation_targets?.includes( from.id ) ) )
			) {
				continue;
			}
			suggestions.set( target, {
				from,
				to,
				within: job ? nodes.get( job ) : null,
				later: other !== null,
			} );
		}
	}
	return [ ...suggestions.values() ];
}

const titleOrUntitled = ( node ) => node.title || __( '(untitled)', 'cortext' );

/**
 * The Notion pages and collections to pick from, with a bar to import the
 * pick.
 *
 * @param {Object}   props
 * @param {Array}    props.pages               Pages the connection sees.
 * @param {Array}    props.collections         Collections it sees.
 * @param {Object}   props.importJobs          Progress by Notion id.
 * @param {Function} props.onImportPages       Imports one page.
 * @param {Function} props.onImportCollections Imports collection ids
 *                                             together.
 * @param {Function} [props.onPreview]         `( pick, retry )`: previews
 *                                             importing the collections
 *                                             picked on their own; see
 *                                             `previewImport()`.
 */
export default function NotionPicker( {
	pages,
	collections,
	importJobs,
	onImportPages,
	onImportCollections,
	onPreview,
} ) {
	const { nodes, childrenOf } = useMemo(
		() => buildTree( pages, collections ),
		[ pages, collections ]
	);
	const [ picked, setPicked ] = useState( () => new Set() );
	const [ expanded, setExpanded ] = useState( {} );
	const [ query, setQuery ] = useState( '' );
	const [ previewing, setPreviewing ] = useState( false );

	// An item imported here since the lists loaded opens what it became.
	const current = ( node ) => {
		const job = importJobs?.[ node.id ];
		return job?.document_id
			? {
					...node,
					document_id: job.document_id,
					document_slug: job.document_slug,
			  }
			: node;
	};
	const items = toImport( nodes, picked ).map( current );
	const included = new Set(
		[ ...nodes.keys() ].filter( ( id ) =>
			ancestorsOf( nodes, id ).some( ( parent ) => picked.has( parent ) )
		)
	);
	// Jobs run one after another, so a collection imported or queued here,
	// or inside a page that was, comes in before this pick.
	const startedHere = ( id ) =>
		[ id, ...ancestorsOf( nodes, id ) ].some(
			( item ) =>
				!! importJobs?.[ item ] && importJobs[ item ].status !== 'error'
		);
	const suggestions = missingRelations(
		nodes,
		items,
		( id ) => Boolean( nodes.get( id )?.document_id ) || startedHere( id )
	);
	// The collections picked on their own, which import together as one
	// job, after the picked pages. A page's collections import with it,
	// under the page's rules, so the preview only counts on the ones they
	// link to, like the ones started here.
	const previewIds = items
		.filter( ( item ) => item.kind === 'collection' )
		.map( ( item ) => item.id );
	const arrivingIds = [
		...new Set(
			previewIds.flatMap(
				( id ) => nodes.get( id )?.relation_targets ?? []
			)
		),
	].filter(
		( id ) =>
			! previewIds.includes( id ) &&
			nodes.get( id )?.kind === 'collection' &&
			( included.has( id ) || startedHere( id ) )
	);

	// While searching, the matches show with the pages that hold them.
	const needle = query.trim().toLowerCase();
	let visible = null;
	if ( needle ) {
		visible = new Set();
		for ( const node of nodes.values() ) {
			if ( titleOrUntitled( node ).toLowerCase().includes( needle ) ) {
				visible.add( node.id );
				ancestorsOf( nodes, node.id ).forEach( ( id ) =>
					visible.add( id )
				);
			}
		}
	}

	const setPick = ( id, isPicked ) =>
		setPicked( ( prev ) => {
			const next = new Set( prev );
			if ( isPicked ) {
				next.add( id );
			} else {
				next.delete( id );
			}
			return next;
		} );

	const handleImport = () => {
		const pagesToImport = items.filter( ( item ) => item.kind === 'page' );
		const collectionIds = items
			.filter( ( item ) => item.kind === 'collection' )
			.map( ( item ) => item.id );
		pagesToImport.forEach( ( page ) =>
			onImportPages( {
				id: page.id,
				title: titleOrUntitled( page ),
				source: { page_id: page.id },
			} )
		);
		if ( collectionIds.length ) {
			onImportCollections(
				collectionIds,
				collectionIds
					.map( ( id ) => titleOrUntitled( nodes.get( id ) ) )
					.join( ', ' )
			);
		}
		setPicked( new Set() );
	};

	const renderLevel = ( parentId, depth ) => {
		const ids = ( childrenOf.get( parentId ) ?? [] ).filter(
			( id ) => ! visible || visible.has( id )
		);
		if ( ! ids.length ) {
			return null;
		}
		return (
			<ul
				className="cortext-import-tree"
				role={ depth ? 'group' : undefined }
			>
				{ ids.map( ( id ) => {
					const hasChildren = childrenOf.has( id );
					const isExpanded = !! visible || !! expanded[ id ];
					return (
						<PickerRow
							key={ id }
							node={ current( nodes.get( id ) ) }
							depth={ depth }
							job={ importJobs?.[ id ] }
							isPicked={ picked.has( id ) }
							isIncluded={ included.has( id ) }
							onPick={ ( isPicked ) => setPick( id, isPicked ) }
							toggle={
								hasChildren ? (
									<Button
										size="small"
										icon={
											isExpanded
												? chevronDown
												: chevronRight
										}
										label={
											isExpanded
												? __(
														'Hide what’s inside',
														'cortext'
												  )
												: __(
														'Show what’s inside',
														'cortext'
												  )
										}
										aria-expanded={ isExpanded }
										disabled={ !! visible }
										accessibleWhenDisabled
										onClick={ () =>
											setExpanded( ( prev ) => ( {
												...prev,
												[ id ]: ! prev[ id ],
											} ) )
										}
									/>
								) : (
									<span className="cortext-import-tree__spacer" />
								)
							}
						>
							{ hasChildren &&
								isExpanded &&
								renderLevel( id, depth + 1 ) }
						</PickerRow>
					);
				} ) }
			</ul>
		);
	};

	return (
		<div className="cortext-import-picker">
			<SearchControl
				__nextHasNoMarginBottom
				value={ query }
				onChange={ setQuery }
				placeholder={ __( 'Search pages and collections', 'cortext' ) }
			/>
			{ suggestions.map( ( { from, to, within, later } ) => (
				<HStack
					key={ to.id }
					className="cortext-import-picker__hint"
					spacing={ 3 }
				>
					<Text>{ relationHint( from, to, within, later ) }</Text>
					{ ! within && (
						<Button
							variant="secondary"
							size="compact"
							onClick={ () => setPick( to.id, true ) }
						>
							{ sprintf(
								/* translators: %s: collection name */
								__( 'Add “%s”', 'cortext' ),
								titleOrUntitled( to )
							) }
						</Button>
					) }
				</HStack>
			) ) }
			{ renderLevel( '', 0 ) ??
				( needle && (
					<Text variant="muted">
						{ __( 'Nothing matches that search.', 'cortext' ) }
					</Text>
				) ) }
			{ items.length > 0 && (
				<PickerBar
					items={ items }
					onImport={ handleImport }
					onCheck={
						onPreview && previewIds.length
							? () => setPreviewing( true )
							: null
					}
				/>
			) }
			{ previewing && (
				<ImportPreview
					check={ ( retry ) =>
						onPreview(
							{ dataSourceIds: previewIds, arrivingIds },
							retry
						)
					}
					importLabel={ importLabel( items ) }
					onImport={ handleImport }
					onClose={ () => setPreviewing( false ) }
				/>
			) }
		</div>
	);
}

// What a link that won't be kept says, for each way it can happen.
function relationHint( from, to, within, later ) {
	if ( later ) {
		return sprintf(
			/* translators: 1: collection, 2: collection it links to, 3: picked page that brings the first one */
			__(
				'“%1$s” is imported with “%3$s” and links to “%2$s”, which is imported after it, so those links will be left out. Import “%2$s” first to keep them.',
				'cortext'
			),
			titleOrUntitled( from ),
			titleOrUntitled( to ),
			titleOrUntitled( within )
		);
	}
	if ( within ) {
		return sprintf(
			/* translators: 1: collection, 2: collection it links to, 3: picked page that brings the first one */
			__(
				'“%1$s” is imported with “%3$s” and links to “%2$s”, which isn’t part of that import, so those links will be left out.',
				'cortext'
			),
			titleOrUntitled( from ),
			titleOrUntitled( to ),
			titleOrUntitled( within )
		);
	}
	return sprintf(
		/* translators: 1: collection picked for import, 2: collection it links to */
		__(
			'“%1$s” links to “%2$s”. Add “%2$s” too to keep those links.',
			'cortext'
		),
		titleOrUntitled( from ),
		titleOrUntitled( to )
	);
}

function PickerRow( {
	node,
	depth,
	job,
	isPicked,
	isIncluded,
	onPick,
	toggle,
	children,
} ) {
	const navigate = useNavigate();
	// Importing, or waiting for the imports before it.
	const isRunning = job?.status === 'running' || job?.status === 'queued';
	const isFailed = job?.status === 'error';
	const documentId = node.document_id;

	return (
		<li className="cortext-import-tree__item">
			<div
				className="cortext-import-tree__row"
				style={ { '--cortext-import-depth': depth } }
				data-included={ isIncluded || undefined }
			>
				{ toggle }
				<CheckboxControl
					__nextHasNoMarginBottom
					className="cortext-import-tree__check"
					label={
						<span className="cortext-import-tree__title">
							<span
								className="cortext-import-tree__icon"
								aria-hidden="true"
							>
								{ listIconForRecord( {
									cortext_defines_trait:
										node.kind === 'collection',
									cortext_in_tree: true,
								} ) }
							</span>
							{ titleOrUntitled( node ) }
						</span>
					}
					checked={ isPicked || isIncluded }
					disabled={ isIncluded || isRunning }
					onChange={ onPick }
				/>
				<HStack
					className="cortext-import-tree__meta"
					justify="flex-end"
					expanded={ false }
				>
					{ isIncluded && (
						<Text variant="muted">
							{ __( 'Included', 'cortext' ) }
						</Text>
					) }
					{ isRunning && (
						<span className="cortext-import-pane__badge">
							{ job.status === 'queued'
								? __( 'Waiting…', 'cortext' )
								: __( 'Importing…', 'cortext' ) }
						</span>
					) }
					{ isFailed && (
						<span className="cortext-import-pane__badge is-error">
							{ documentId
								? __( 'Couldn’t update', 'cortext' )
								: __( 'Couldn’t import', 'cortext' ) }
						</span>
					) }
					{ ! isRunning && ! isFailed && documentId && (
						<span className="cortext-import-pane__badge is-done">
							{ __( 'Imported', 'cortext' ) }
						</span>
					) }
					{ documentId && ! isRunning && (
						<Button
							variant="tertiary"
							size="compact"
							onClick={ () =>
								navigate( {
									to: '/$',
									params: {
										_splat: computeDocumentUri( {
											id: documentId,
											slug: node.document_slug,
										} ),
									},
								} )
							}
						>
							{ __( 'Open', 'cortext' ) }
						</Button>
					) }
				</HStack>
			</div>
			{ children }
		</li>
	);
}

// The import button's label: Update when every item was imported before.
function importLabel( items ) {
	return items.every( ( item ) => item.document_id )
		? sprintf(
				/* translators: %d: number of items to update from Notion */
				__( 'Update %d', 'cortext' ),
				items.length
		  )
		: sprintf(
				/* translators: %d: number of items to import from Notion */
				__( 'Import %d', 'cortext' ),
				items.length
		  );
}

function PickerBar( { items, onImport, onCheck } ) {
	const pageCount = items.filter( ( item ) => item.kind === 'page' ).length;
	const collectionCount = items.length - pageCount;
	const updates = items.filter( ( item ) => item.document_id ).length;

	const parts = [];
	if ( pageCount ) {
		parts.push(
			sprintf(
				/* translators: %d: number of pages picked for import */
				_n( '%d page', '%d pages', pageCount, 'cortext' ),
				pageCount
			)
		);
	}
	if ( collectionCount ) {
		parts.push(
			sprintf(
				/* translators: %d: number of collections picked for import */
				_n(
					'%d collection',
					'%d collections',
					collectionCount,
					'cortext'
				),
				collectionCount
			)
		);
	}

	let note = null;
	if ( updates === items.length ) {
		note = _n(
			'Imported before, so it gets updated.',
			'Imported before, so they get updated.',
			updates,
			'cortext'
		);
	} else if ( updates ) {
		note = sprintf(
			/* translators: %d: number of picked items imported before */
			_n(
				'%d was imported before and gets updated.',
				'%d were imported before and get updated.',
				updates,
				'cortext'
			),
			updates
		);
	}

	return (
		<div className="cortext-import-picker__bar">
			<HStack>
				<Text>
					<strong>{ parts.join( ', ' ) }</strong>
					{ note && (
						<Text variant="muted">
							{ ' · ' }
							{ note }
						</Text>
					) }
				</Text>
				<HStack justify="flex-end" expanded={ false }>
					{ onCheck && (
						<Button variant="secondary" onClick={ onCheck }>
							{ __( 'Check first', 'cortext' ) }
						</Button>
					) }
					<Button variant="primary" onClick={ onImport }>
						{ importLabel( items ) }
					</Button>
				</HStack>
			</HStack>
		</div>
	);
}
