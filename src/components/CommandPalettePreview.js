/**
 * Renders a read-only preview of the highlighted document beside the command
 * list.
 */

import {
	BlockContextProvider,
	BlockPreview,
	privateApis as blockEditorPrivateApis,
} from '@wordpress/block-editor';
import { parse } from '@wordpress/blocks';
import { store as coreStore, useEntityRecord } from '@wordpress/core-data';
import { useRegistry, useSelect } from '@wordpress/data';
import { dateI18n, getSettings as getDateSettings } from '@wordpress/date';
import { useEffect, useMemo, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { collectionHint, documentTitle, listIconForRecord } from '../documents';
import { preloadPreviewRows } from '../hooks/usePreviewRows';
import {
	PreviewProperties,
	PreviewTable,
	blockView,
	previewPropertiesArgs,
	previewTableArgs,
} from './CommandPalettePreviewData';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';
import useStampPreviewFrame from '../hooks/useStampPreviewFrame';
import { unlock } from '../lock-unlock';
import { POST_TYPE } from './page-queries';
import { SkeletonLine } from './Skeleton';

// The public provider removes the theme and layout settings that the preview
// needs to match the canvas.
const { ExperimentalBlockEditorProvider } = unlock( blockEditorPrivateApis );

const PREVIEW_ICON_SIZE = 24;
// BlockPreview scales this viewport to fit the pane while preserving wide and
// multi-column layouts.
const PREVIEW_VIEWPORT_WIDTH = 640;
// Show only enough blocks to identify the document.
const MAX_PREVIEW_BLOCKS = 40;
// The pane shows little more than this, and every stretch of text is an
// iframe of its own.
const MAX_PREVIEW_TABLES = 2;
const MAX_PREVIEW_SEGMENTS = 3;
const DATA_VIEW_BLOCK = 'cortext/data-view';
const SKELETON_DELAY_MS = 120;
const SKELETON_LINE_WIDTHS = [ '92%', '84%', '96%', '61%', '88%', '73%' ];
const EMPTY_BLOCKS = [];
const EMPTY_DOCUMENTS = [];
// Only the fields the pane reads. Asking for `content.raw` alone also spares
// the server from rendering the content.
const PREVIEW_RECORD_QUERY = {
	_fields: 'id,content.raw,featured_media,modified',
};
// The search and recents endpoints list documents in these statuses.
const PREFETCH_STATUSES = [ 'draft', 'private', 'publish' ];
const PREFETCH_IDLE_TIMEOUT_MS = 500;
// How long the highlight stays on a result before the next one's rows are
// asked for, so arrowing quickly past results asks for nothing.
const PRELOAD_SETTLE_MS = 300;

// The preview header and its properties list replace these blocks.
const EXCLUDED_PREVIEW_BLOCKS = [
	'core/post-title',
	'cortext/document-cover',
	'cortext/document-icon',
	'cortext/document-properties',
];

let editorModulePromise = null;

function loadEditorModule() {
	if ( ! editorModulePromise ) {
		editorModulePromise = import(
			/* webpackChunkName: "editor" */ './initEditor'
		);
	}
	return editorModulePromise;
}

/**
 * Loads the editor before parsing so custom blocks and editor settings are
 * available.
 *
 * @return {{module: ?Object, error: ?unknown}} Loaded module or load failure.
 */
function useEditorModule() {
	const [ state, setState ] = useState( { module: null, error: null } );

	useEffect( () => {
		let cancelled = false;
		loadEditorModule().then(
			( loaded ) => {
				if ( ! cancelled ) {
					setState( { module: loaded, error: null } );
				}
			},
			( error ) => {
				if ( ! cancelled ) {
					setState( { module: null, error } );
				}
			}
		);
		return () => {
			cancelled = true;
		};
	}, [] );

	return state;
}

/**
 * Removes blocks that should not appear in the preview, including nested
 * blocks. A table nested in another block goes too: only tables at the top
 * show, as their own stretch of the preview.
 *
 * @param {Object[]} blocks Parsed blocks.
 * @param {boolean}  nested Whether these blocks sit inside another block.
 * @return {Object[]} Filtered blocks.
 */
export function stripPreviewBlocks( blocks, nested = false ) {
	return blocks
		.filter(
			( block ) =>
				! EXCLUDED_PREVIEW_BLOCKS.includes( block.name ) &&
				! ( nested && block.name === DATA_VIEW_BLOCK )
		)
		.map( ( block ) =>
			block.innerBlocks?.length
				? {
						...block,
						innerBlocks: stripPreviewBlocks(
							block.innerBlocks,
							true
						),
				  }
				: block
		);
}

/**
 * Splits the blocks into what the preview shows in turn: stretches of
 * blocks, and the tables between them.
 *
 * @param {Object[]} blocks Filtered top-level blocks.
 * @return {Object[]} `{ type: 'blocks', blocks }` and
 *                    `{ type: 'table', collectionId, attributes }` entries.
 */
export function previewSegments( blocks ) {
	const segments = [];
	let tables = 0;
	for ( const block of blocks ) {
		const last = segments[ segments.length - 1 ];
		if ( block.name === DATA_VIEW_BLOCK ) {
			const collectionId = Number( block.attributes?.collectionId ) || 0;
			if ( ! collectionId || tables === MAX_PREVIEW_TABLES ) {
				continue;
			}
			if ( segments.length === MAX_PREVIEW_SEGMENTS ) {
				break;
			}
			tables++;
			segments.push( {
				type: 'table',
				collectionId,
				attributes: block.attributes,
			} );
		} else if ( last?.type === 'blocks' ) {
			last.blocks.push( block );
		} else {
			if ( segments.length === MAX_PREVIEW_SEGMENTS ) {
				break;
			}
			segments.push( { type: 'blocks', blocks: [ block ] } );
		}
	}
	return segments;
}

/**
 * The top-level blocks a document's preview goes through.
 *
 * @param {string} content Saved content.
 * @return {Object[]} Blocks.
 */
function previewBlocks( content ) {
	return stripPreviewBlocks( parse( content ) ).slice(
		0,
		MAX_PREVIEW_BLOCKS
	);
}

/**
 * The rows a document's preview asks for: its properties, when it is a row,
 * and the tables its content holds.
 *
 * @param {Object}  doc     Listed document.
 * @param {?string} content Saved content, when it is loaded.
 * @return {Object[]} Rows endpoint arguments.
 */
export function previewRowsRequests( doc, content ) {
	const requests = [];
	if ( doc.collection?.id > 0 ) {
		requests.push( previewPropertiesArgs( doc.collection.id, doc.id ) );
	}
	if ( typeof content === 'string' ) {
		for ( const segment of previewSegments( previewBlocks( content ) ) ) {
			if ( segment.type === 'table' ) {
				requests.push(
					previewTableArgs(
						segment.collectionId,
						segment.collectionId === doc.id
							? null
							: blockView( segment.attributes )
					)
				);
			}
		}
	}
	return requests;
}

/**
 * Once the highlight settles, asks for the rows of the result after it, so
 * moving down shows them at once. Its content comes from the prefetch; a
 * result whose content isn't in yet gets only its properties.
 *
 * @param {?Object}  doc           Highlighted document.
 * @param {Object[]} documents     Documents the palette lists.
 * @param {boolean}  isEditorReady Whether blocks can be read.
 */
function usePreloadNextPreview( doc, documents, isEditorReady ) {
	const registry = useRegistry();

	useEffect( () => {
		const index = doc
			? documents.findIndex( ( listed ) => listed.id === doc.id )
			: -1;
		const next = index >= 0 ? documents[ index + 1 ] : null;
		if ( ! next || ! isEditorReady ) {
			return undefined;
		}

		const timer = window.setTimeout( () => {
			const args = [
				'postType',
				POST_TYPE,
				next.id,
				PREVIEW_RECORD_QUERY,
			];
			const { getEntityRecord, hasEntityRecord } =
				registry.select( coreStore );
			const content = hasEntityRecord( ...args )
				? getEntityRecord( ...args )?.content?.raw
				: null;
			previewRowsRequests( next, content ).forEach( preloadPreviewRows );
		}, PRELOAD_SETTLE_MS );
		return () => window.clearTimeout( timer );
	}, [ doc, documents, isEditorReady, registry ] );
}

/**
 * Loads the preview fields of the listed documents in one request once the
 * browser is idle, so moving the highlight paints without waiting. Documents
 * the store already has are skipped.
 *
 * @param {Object[]} documents Documents listed in the palette.
 */
function usePrefetchPreviews( documents ) {
	const registry = useRegistry();

	useEffect( () => {
		const { hasEntityRecord } = registry.select( coreStore );
		const ids = documents
			.map( ( doc ) => doc.id )
			.filter(
				( id ) =>
					id > 0 &&
					! hasEntityRecord(
						'postType',
						POST_TYPE,
						id,
						PREVIEW_RECORD_QUERY
					)
			);
		if ( ids.length === 0 ) {
			return undefined;
		}

		// A failed prefetch only means each preview fetches its own record.
		const prefetch = () =>
			registry
				.resolveSelect( coreStore )
				.getEntityRecords( 'postType', POST_TYPE, {
					...PREVIEW_RECORD_QUERY,
					include: ids,
					per_page: ids.length,
					status: PREFETCH_STATUSES,
				} )
				.catch( () => {} );

		if ( typeof window.requestIdleCallback === 'function' ) {
			const handle = window.requestIdleCallback( prefetch, {
				timeout: PREFETCH_IDLE_TIMEOUT_MS,
			} );
			return () => window.cancelIdleCallback( handle );
		}
		const handle = window.setTimeout( prefetch, 0 );
		return () => window.clearTimeout( handle );
	}, [ registry, documents ] );
}

function editedLabel( record ) {
	const modified = record?.modified ?? record?.modified_gmt ?? '';
	if ( ! modified ) {
		return '';
	}
	return sprintf(
		/* translators: %s: date the document was last edited */
		__( 'Edited %s', 'cortext' ),
		dateI18n( getDateSettings().formats.date, modified )
	);
}

// Pages and collections expose covers through `featured_media`; the `cover`
// REST field is available only on rows.
function PreviewCover( { mediaId } ) {
	const { record } = useEntityRecord( 'root', 'media', mediaId );
	const url =
		record?.media_details?.sizes?.large?.source_url ??
		record?.source_url ??
		'';

	if ( ! url ) {
		return null;
	}

	return (
		<img
			className="cortext-command-palette__preview-cover"
			src={ url }
			alt=""
		/>
	);
}

function PreviewSkeleton() {
	return (
		<div className="cortext-command-palette__preview-skeleton">
			{ SKELETON_LINE_WIDTHS.map( ( width, index ) => (
				<SkeletonLine key={ index } width={ width } />
			) ) }
		</div>
	);
}

function PreviewBody( { content, postId, editorModule } ) {
	const { getEditorSettings } = editorModule;
	const registry = useRegistry();
	const parsed = useMemo( () => previewBlocks( content ), [ content ] );
	// The saved text of a property reference can be out of date, for example
	// after a change from a table. Show the row's current values, as the
	// editor does. Rows without references load nothing more.
	const signature = useSelect(
		( select ) =>
			editorModule.propertySnapshotsSignature(
				editorModule.selectRowPropertySnapshots(
					select,
					parsed,
					postId
				)
			),
		[ editorModule, parsed, postId ]
	);
	const blocks = useMemo(
		() =>
			signature
				? editorModule.withPropertySnapshots(
						parsed,
						editorModule.selectRowPropertySnapshots(
							registry.select,
							parsed,
							postId
						)
				  )
				: parsed,
		[ editorModule, parsed, postId, registry, signature ]
	);
	// Memoize settings because the provider reapplies them when the object
	// changes. Preview mode disables editor shortcuts.
	const settings = useMemo(
		() => ( { ...getEditorSettings(), isPreviewMode: true } ),
		[ getEditorSettings ]
	);
	const segments = useMemo( () => previewSegments( blocks ), [ blocks ] );

	if ( segments.length === 0 ) {
		return null;
	}

	// Pass the document context through the preview iframe for post-aware
	// blocks. Tables render out here, in the app's own document.
	return (
		<ExperimentalBlockEditorProvider
			value={ EMPTY_BLOCKS }
			settings={ settings }
		>
			<BlockContextProvider value={ { postId, postType: POST_TYPE } }>
				{ segments.map( ( segment, index ) =>
					segment.type === 'table' ? (
						<PreviewTable
							key={ index }
							collectionId={ segment.collectionId }
							// A collection's own table keeps its views with
							// the collection, not in the block.
							attributes={
								segment.collectionId === postId
									? null
									: segment.attributes
							}
						/>
					) : (
						<BlockPreview
							key={ index }
							blocks={ segment.blocks }
							viewportWidth={ PREVIEW_VIEWPORT_WIDTH }
						/>
					)
				) }
			</BlockContextProvider>
		</ExperimentalBlockEditorProvider>
	);
}

// `doc` is null when the selected command has no document preview. The outer
// pane remains mounted. `documents` are the documents the palette lists.
export default function CommandPalettePreview( {
	doc,
	documents = EMPTY_DOCUMENTS,
} ) {
	const docId = doc?.id ?? 0;
	const { module: editorModule, error: editorError } = useEditorModule();
	usePrefetchPreviews( documents );
	usePreloadNextPreview( doc, documents, Boolean( editorModule ) );
	const contentRef = useStampPreviewFrame();
	// The shell lists carry only a few fields, so fetch the preview fields when
	// a document is highlighted. Core-data skips the request when the store
	// already has them, for example for a document open in the canvas.
	const { currentRecord, hasResolved } = useSelect(
		( select ) => {
			if ( ! docId ) {
				return { currentRecord: null, hasResolved: false };
			}
			const args = [ 'postType', POST_TYPE, docId, PREVIEW_RECORD_QUERY ];
			const { getEntityRecord, hasFinishedResolution } =
				select( coreStore );
			return {
				currentRecord: getEntityRecord( ...args ) ?? null,
				hasResolved: hasFinishedResolution( 'getEntityRecord', args ),
			};
		},
		[ docId ]
	);
	const hasContent = typeof currentRecord?.content?.raw === 'string';
	const canRenderBody = Boolean( editorModule ) && hasContent;
	const hasFailed = Boolean( editorError ) || ( hasResolved && ! hasContent );
	const isLoading = Boolean( doc ) && ! canRenderBody && ! hasFailed;
	const showSkeleton = useDelayedFlag(
		isLoading,
		SKELETON_DELAY_MS,
		SKELETON_MIN_VISIBLE_MS
	);

	if ( ! doc ) {
		return null;
	}

	const hint = collectionHint( doc );
	const edited = editedLabel( currentRecord );
	const coverId = currentRecord?.featured_media ?? 0;
	const excerpt = doc.excerpt?.trim?.() ?? '';

	return (
		<div className="cortext-command-palette__preview-inner">
			{ coverId > 0 && <PreviewCover mediaId={ coverId } /> }
			<div className="cortext-command-palette__preview-header">
				{ /* Match the icon used in the result list. */ }
				{ listIconForRecord( doc, PREVIEW_ICON_SIZE ) }
				<span className="cortext-command-palette__preview-title">
					{ documentTitle( doc ) }
				</span>
			</div>
			{ ( hint || edited ) && (
				<div className="cortext-command-palette__preview-meta">
					{ hint && <span>{ hint }</span> }
					{ edited && <span>{ edited }</span> }
				</div>
			) }
			{ /* Asked for alongside the content, not after it. */ }
			{ doc.collection?.id > 0 && (
				<PreviewProperties
					collectionId={ doc.collection.id }
					rowId={ doc.id }
				/>
			) }
			<div
				ref={ contentRef }
				className="cortext-command-palette__preview-content"
			>
				{ canRenderBody && (
					<PreviewBody
						content={ currentRecord.content.raw }
						postId={ currentRecord.id }
						editorModule={ editorModule }
					/>
				) }
				{ hasFailed && excerpt && (
					<p className="cortext-command-palette__preview-excerpt">
						{ excerpt }
					</p>
				) }
				{ /* Do not let the minimum skeleton duration cover loaded
					     content. */ }
				{ isLoading && showSkeleton && <PreviewSkeleton /> }
			</div>
		</div>
	);
}
