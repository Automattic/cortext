import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { Button, VisuallyHidden } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { __, sprintf } from '@wordpress/i18n';
import { chevronRight } from '@wordpress/icons';

import EditableCell from './EditableCell';
import DocumentIcon from './DocumentIcon';
import FrozenBadge from './FrozenBadge';
import RowAction from './RowAction';
import { ROW_DETAIL_MODE_ICONS } from './rowDetailUtils';
import { COVER_FIELD_ID, TITLE_FIELD_ID } from './dataViewColumns';
import { dataViewsFilterByForType } from '../hooks/fieldMapping';
import { toRecordId } from '../hooks/fieldIds';
import CollectionFieldsContext from './collectionFieldsContextObject';
import RollupInvalidHint from './fields/RollupInvalidHint';
import { filesPreviewField } from './fields/FilesPreview';
import { canEditRow } from '../documents/readOnly';

export const TITLE_LABEL = __( 'Title', 'cortext' );
const TITLE_FILTER_OPERATORS = [
	'is',
	'isNot',
	'contains',
	'notContains',
	'startsWith',
	'endsWith',
	'isEmpty',
	'isNotEmpty',
];

export const OpenRowActionContext = createContext( {
	enabled: false,
	icon: ROW_DETAIL_MODE_ICONS.side,
	openRowId: null,
	requestOpenRow: null,
	showInlineOpen: true,
	// Set while a table shows sub-items under their parent: each row's
	// depth, which rows are open, and how to open or close one.
	subItems: null,
} );

// The peek panel cannot render until the editor is ready. On slower loads a
// row click can feel like nothing happened, so pointerdown applies a short
// "opening" state immediately.
const OPENING_FEEDBACK_TIMEOUT_MS = 600;

function TitleCell( { item } ) {
	const {
		enabled,
		icon,
		openRowId,
		requestOpenRow,
		showInlineOpen,
		subItems,
	} = useContext( OpenRowActionContext );
	// Opening a row loads it for editing, which needs edit access.
	const canOpenRow = Boolean(
		enabled && requestOpenRow && canEditRow( item )
	);
	const isOpenRow = canOpenRow && String( item?.id ) === String( openRowId );
	const isExpanded = subItems?.expandedIds.has( item?.id ) ?? false;
	const levelId = useInstanceId( TitleCell, 'cortext-title-cell-level' );
	const depth = subItems?.depths.get( item?.id ) ?? 0;
	const documentIcon = item?.meta?.cortext_document_icon ?? '';
	const [ isOpening, setIsOpening ] = useState( false );
	const openingTimeoutRef = useRef( null );

	const clearOpeningTimeout = useCallback( () => {
		if ( openingTimeoutRef.current ) {
			clearTimeout( openingTimeoutRef.current );
			openingTimeoutRef.current = null;
		}
	}, [] );

	useEffect( () => clearOpeningTimeout, [ clearOpeningTimeout ] );

	// Once this row owns the open peek, --is-open handles the visual state.
	// Drop the short-lived opening state so it cannot linger after a quick close.
	useEffect( () => {
		if ( isOpenRow && isOpening ) {
			clearOpeningTimeout();
			setIsOpening( false );
		}
	}, [ clearOpeningTimeout, isOpening, isOpenRow ] );

	const openRow = useCallback(
		( event ) => {
			event.preventDefault();
			event.stopPropagation();
			requestOpenRow?.( item );
		},
		[ item, requestOpenRow ]
	);
	const handleOpenPointerDown = useCallback(
		( event ) => {
			event.stopPropagation();
			if ( ! canOpenRow || isOpenRow ) {
				return;
			}
			setIsOpening( true );
			clearOpeningTimeout();
			openingTimeoutRef.current = setTimeout( () => {
				openingTimeoutRef.current = null;
				setIsOpening( false );
			}, OPENING_FEEDBACK_TIMEOUT_MS );
		},
		[ canOpenRow, clearOpeningTimeout, isOpenRow ]
	);
	const stopPropagation = useCallback( ( event ) => {
		event.stopPropagation();
	}, [] );

	let subItemsToggle = null;
	if ( subItems && item?.child_count > 0 ) {
		const title = item.title?.raw?.trim() || __( '(untitled)', 'cortext' );
		subItemsToggle = (
			<Button
				className={
					'cortext-title-cell__sub-items-toggle' +
					( isExpanded ? ' is-expanded' : '' )
				}
				icon={ chevronRight }
				size="small"
				label={
					isExpanded
						? sprintf(
								/* translators: %s: title of the document that shows its sub-items */
								__( 'Collapse %s', 'cortext' ),
								title
						  )
						: sprintf(
								/* translators: %s: title of the document whose sub-items are hidden */
								__( 'Expand %s', 'cortext' ),
								title
						  )
				}
				aria-expanded={ isExpanded }
				onClick={ ( event ) => {
					event.stopPropagation();
					subItems.toggleRow( item.id );
				} }
				onMouseDown={ stopPropagation }
				onPointerDown={ stopPropagation }
			/>
		);
	} else if ( subItems ) {
		subItemsToggle = (
			<span
				className="cortext-title-cell__sub-items-toggle cortext-title-cell__sub-items-toggle--placeholder"
				aria-hidden="true"
			/>
		);
	}

	return (
		<div
			className={
				'cortext-title-cell' +
				( canOpenRow && showInlineOpen
					? ' cortext-title-cell--with-open-action'
					: '' ) +
				( isOpenRow ? ' cortext-title-cell--is-open' : '' ) +
				( isOpening && ! isOpenRow
					? ' cortext-title-cell--is-opening'
					: '' ) +
				( subItems ? ' cortext-title-cell--nested' : '' )
			}
			style={
				subItems
					? {
							'--cortext-sub-item-depth': depth,
					  }
					: undefined
			}
		>
			{ depth > 0 ? (
				<VisuallyHidden as="span" id={ levelId }>
					{ sprintf(
						/* translators: %d: how deep a sub-item sits; the top level is 1 */
						__( 'Hierarchy level %d', 'cortext' ),
						depth + 1
					) }
				</VisuallyHidden>
			) : null }
			{ subItemsToggle }
			{ documentIcon ? (
				<span className="cortext-title-cell__icon" aria-hidden="true">
					<DocumentIcon icon={ documentIcon } />
				</span>
			) : null }
			<EditableCell
				item={ item }
				fieldId="title"
				fieldType="title"
				label={ TITLE_LABEL }
				readOnly={ ! showInlineOpen }
				describedBy={ depth > 0 ? levelId : undefined }
				getValue={ ( ctx ) =>
					ctx.item?.title?.raw ?? ctx.item?.title?.rendered ?? ''
				}
			/>
			{ item?.cortext_frozen ? (
				<FrozenBadge frozen={ item.cortext_frozen } />
			) : null }
			{ canOpenRow && showInlineOpen ? (
				<RowAction
					className="cortext-title-cell__open"
					icon={ icon }
					label={ __( 'Open', 'cortext' ) }
					onClick={ openRow }
					onMouseDown={ stopPropagation }
					onPointerDown={ handleOpenPointerDown }
				>
					{ __( 'Open', 'cortext' ) }
				</RowAction>
			) : null }
		</div>
	);
}

export const TITLE_FIELD = {
	id: TITLE_FIELD_ID,
	type: 'text',
	label: TITLE_LABEL,
	// The marker lets `ColumnHeaderActions` replace DataViews' column menu
	// with Cortext's (tech-debt.md#td-dataviews-header-extension-slots).
	header: (
		<span className="cortext-column-header-label">
			<span
				className="cortext-column-header-marker"
				data-cortext-field-marker={ TITLE_FIELD_ID }
				aria-hidden="true"
			/>
			{ TITLE_LABEL }
		</span>
	),
	// Prefer `title.raw` over `title.rendered` so sort comparisons use
	// the unfiltered string (the_title encodes `&` as `&#038;`, which
	// would otherwise sort under that literal entity). Same reason as
	// `mapField`'s label fallback in `src/hooks/fieldMapping.js`.
	getValue: ( { item } ) => {
		const title = item?.title;
		return typeof title === 'string'
			? title
			: title?.raw ?? title?.rendered ?? '';
	},
	render: ( { item } ) => <TitleCell item={ item } />,
	// Cards show the icon alone for documents without a title.
	rendersIcon: true,
	editable: true,
	cortextType: 'title',
	sortable: true,
	filterable: true,
	operators: TITLE_FILTER_OPERATORS,
	filterBy: dataViewsFilterByForType( 'text', TITLE_FILTER_OPERATORS ),
	enableGlobalSearch: true,
	// The title column can't be hidden (it's the row identity), but it
	// reorders and resizes like any other column. `normalizeView` re-adds
	// the id to `view.fields` if something corrupts the saved state.
	enableHiding: false,
};

export const COVER_FIELD = {
	id: COVER_FIELD_ID,
	type: 'media',
	label: __( 'Cover', 'cortext' ),
	header: <span>{ __( 'Cover', 'cortext' ) }</span>,
	enableSorting: false,
	enableGlobalSearch: false,
	editable: false,
	getValue: ( { item } ) => item?.cover?.url ?? '',
	render: ( { item } ) => {
		const cover = item?.cover;
		if ( ! cover?.url ) {
			return null;
		}
		return (
			<img
				className="cortext-data-view__cover-image"
				src={ cover.url }
				alt={ cover.alt ?? '' }
				loading="lazy"
				decoding="async"
			/>
		);
	},
};

// A flagged rollup's cell. DataViews renders `field.render` as a component
// and drops our own field props, so this lives at module level (a new render
// function on each field-list refresh would remount the cell and close the
// editor it opened) and reads the reason from the collection's fields.
function RollupInvalidCell( { field } ) {
	const recordId = toRecordId( field.id );
	const fieldsByRecordId = useContext(
		CollectionFieldsContext
	)?.fieldsByRecordId;
	return (
		<RollupInvalidHint
			recordId={ recordId }
			reason={ fieldsByRecordId?.get( recordId )?.cortextRollupInvalid }
		/>
	);
}

// Swaps the value renderer of rollups the server flagged for a hint that
// opens the rollup editor. Kept out of the field mapping, which the public
// data view also uses and which must not load the editor.
export function withRollupInvalidCells( fields ) {
	return fields.map( ( field ) =>
		field.cortextRollupInvalid
			? { ...field, render: RollupInvalidCell }
			: field
	);
}

// Every field a collection view can show or point at: the title, the cover,
// a card preview for each Files & media property, and the properties.
export function collectionViewFields( fields ) {
	return [
		TITLE_FIELD,
		COVER_FIELD,
		...fields
			.filter( ( field ) => field.cortextFieldType === 'files' )
			.map( filesPreviewField ),
		...withRollupInvalidCells( fields ),
	];
}
