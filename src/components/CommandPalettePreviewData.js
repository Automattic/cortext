/**
 * The collection data a command palette preview shows: a few rows of a
 * collection's view, and the properties of a row.
 */

import { useMemo } from '@wordpress/element';

import { rememberedViewSlug } from '../hooks/useActiveViewSlug';
import { normalizeDetailLayout } from '../hooks/detailLayout';
import { buildPublicFields } from '../hooks/publicFieldMapping';
import usePreviewRows from '../hooks/usePreviewRows';
import { stateFromBody } from '../hooks/usePublicRows';
import { getActiveView, normalizeViewConfig } from './collectionViewConfig';
import { ReadOnlyDataView, normalizePublicView } from './PublicDataView';
import { FieldTypeIcon } from './fields/fieldTypes';
import { RelationChips } from './relations/RelationEditor';
import { SkeletonLine } from './Skeleton';
import { titleText } from '../documents/title';

const PREVIEW_ROWS = 8;
const MAX_PREVIEW_PROPERTIES = 6;
// Asks the rows endpoint for a collection's first view; no saved view can
// have this slug, while `default` may have been moved down the tabs.
const FIRST_VIEW = '*';
const SKELETON_ROW_WIDTHS = [ '100%', '86%', '94%' ];

function noop() {}

function isEmptyValue( value ) {
	return (
		value === undefined ||
		value === null ||
		value === '' ||
		value === false ||
		( Array.isArray( value ) && value.length === 0 )
	);
}

/**
 * The view a table block opens on.
 *
 * @param {Object} attributes Data view block attributes.
 * @return {Object} The view.
 */
export function blockView( attributes ) {
	return getActiveView(
		normalizeViewConfig(
			{
				default_view: attributes.default_view,
				default_layouts: attributes.default_layouts,
				view_list: attributes.view_list,
			},
			{ legacyView: attributes.view }
		)
	);
}

function relatedDocuments( value ) {
	return ( Array.isArray( value ) ? value : [ value ] ).filter(
		( ref ) => ref?.id
	);
}

/**
 * What the rows endpoint is asked for to show a table.
 *
 * @param {number}  collectionId Collection document ID.
 * @param {?Object} view         A view kept in a block, or null for the
 *                               collection's own view.
 * @return {Object} Rows endpoint arguments.
 */
export function previewTableArgs( collectionId, view ) {
	return {
		trait: collectionId,
		per_page: PREVIEW_ROWS,
		// The server applies the order and filters, and sends a saved view
		// along, so the rows come in one request.
		view: view
			? {
					sort: view.sort ?? null,
					groupBy: view.groupBy ?? null,
					filters: view.filters ?? [],
			  }
			: rememberedViewSlug( collectionId ) ?? FIRST_VIEW,
	};
}

/**
 * What the rows endpoint is asked for to show a row's properties.
 *
 * @param {number} collectionId The row's collection.
 * @param {number} rowId        Row document ID.
 * @return {Object} Rows endpoint arguments.
 */
export function previewPropertiesArgs( collectionId, rowId ) {
	return { trait: collectionId, include: [ rowId ] };
}

function TableSkeleton() {
	return (
		<div className="cortext-command-palette__preview-skeleton">
			{ SKELETON_ROW_WIDTHS.map( ( width, index ) => (
				<SkeletonLine key={ index } width={ width } />
			) ) }
		</div>
	);
}

/**
 * The first rows of a collection, laid out as its view lays them out.
 *
 * @param {Object}  props
 * @param {number}  props.collectionId Collection document ID.
 * @param {?Object} props.attributes   The table block's attributes, when it
 *                                     shows a collection on another page; it
 *                                     keeps its views and gets a name. Null
 *                                     shows the collection's own view: the
 *                                     one this browser last showed, or the
 *                                     first.
 */
export function PreviewTable( { collectionId, attributes } ) {
	const view = useMemo(
		() => ( attributes ? blockView( attributes ) : null ),
		[ attributes ]
	);
	const args = useMemo(
		() => previewTableArgs( collectionId, view ),
		[ collectionId, view ]
	);
	const { body, error } = usePreviewRows( args );
	const shownView = view ?? body?.view?.view;
	const safeView = useMemo(
		() =>
			normalizePublicView( {
				...shownView,
				page: 1,
				perPage: PREVIEW_ROWS,
			} ),
		[ shownView ]
	);

	if ( error ) {
		return null;
	}
	if ( ! body ) {
		return <TableSkeleton />;
	}

	const { data, fields, paginationInfo } = stateFromBody( body );
	const title = attributes ? titleText( body.collection?.title ) : '';
	return (
		<div className="cortext-command-palette__preview-table">
			{ title && (
				<div className="cortext-command-palette__preview-table-title">
					{ title }
				</div>
			) }
			<ReadOnlyDataView
				view={ safeView }
				fieldDefs={ fields }
				data={ data }
				paginationInfo={ paginationInfo }
				isServerPaginated
				isLoading={ false }
				onChangeView={ noop }
				showPagination={ false }
			/>
		</div>
	);
}

/**
 * The properties of a row that have a value, in the order its page shows
 * them, leaving out the ones its page hides.
 *
 * @param {Object} props
 * @param {number} props.collectionId The row's collection.
 * @param {number} props.rowId        Row document ID.
 */
export function PreviewProperties( { collectionId, rowId } ) {
	const args = useMemo(
		() => previewPropertiesArgs( collectionId, rowId ),
		[ collectionId, rowId ]
	);
	const { body } = usePreviewRows( args );
	const fields = useMemo(
		() =>
			normalizeDetailLayout(
				buildPublicFields( body?.fields ?? [] ).filter(
					( field ) =>
						field.id.startsWith( 'field-' ) &&
						field.type !== 'media'
				),
				body?.collection?.detail_layout
			).fields,
		[ body ]
	);
	const row = body?.rows?.[ 0 ];
	if ( ! row ) {
		return null;
	}

	const shown = fields
		.filter(
			( field ) => ! isEmptyValue( field.getValue( { item: row } ) )
		)
		.slice( 0, MAX_PREVIEW_PROPERTIES );
	if ( shown.length === 0 ) {
		return null;
	}

	// The same rows the document shows its properties in, read only.
	return (
		<div className="cortext-row-detail cortext-command-palette__preview-properties">
			{ shown.map( ( field ) => (
				<div key={ field.id } className="cortext-row-detail__property">
					<div className="cortext-row-detail__property-label">
						<span className="cortext-row-detail__property-label-icon-slot">
							<FieldTypeIcon
								type={ field.cortextFieldType }
								className="cortext-row-detail__property-type-icon"
							/>
						</span>
						<span className="cortext-row-detail__property-label-content">
							<span className="cortext-row-detail__property-label-text">
								{ field.label }
							</span>
						</span>
					</div>
					<div className="cortext-row-detail__property-value">
						<div className="cortext-row-detail__readonly">
							{ field.cortextFieldType === 'relation' ? (
								<RelationChips
									refs={ relatedDocuments(
										row.meta?.[ field.id ]
									) }
								/>
							) : (
								<field.render item={ row } field={ field } />
							) }
						</div>
					</div>
				</div>
			) ) }
		</div>
	);
}
