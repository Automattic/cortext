import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { useInstanceId } from '@wordpress/compose';
import { __ } from '@wordpress/i18n';

import EditableCell from './EditableCell';
import DocumentIcon from './DocumentIcon';
import FrozenBadge from './FrozenBadge';
import RowAction from './RowAction';
import SubItemsToggle, { SubItemsLevel } from './SubItemsToggle';
import { ROW_DETAIL_MODE_ICONS } from './rowDetailUtils';
import { COVER_FIELD_ID, TITLE_FIELD_ID } from './dataViewColumns';
import { dataViewsFilterByForType } from '../hooks/fieldMapping';
import { toRecordId } from '../hooks/fieldIds';
import CollectionFieldsContext from './collectionFieldsContextObject';
import RollupInvalidHint from './fields/RollupInvalidHint';
import { filesPreviewField } from './fields/FilesPreview';
import { canEditRow } from '../documents/readOnly';
import { titlePropertyLabel } from '../documents/titleProperty';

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
	showOpenLabel: true,
} );

// The peek panel cannot render until the editor is ready. On slower loads a
// row click can feel like nothing happened, so pointerdown applies a short
// "opening" state immediately.
const OPENING_FEEDBACK_TIMEOUT_MS = 600;

function TitleCell( { item, label } ) {
	const {
		enabled,
		icon,
		openRowId,
		requestOpenRow,
		showInlineOpen,
		subItems,
		showOpenLabel,
	} = useContext( OpenRowActionContext );
	// Opening a row loads it for editing, which needs edit access.
	const canOpenRow = Boolean(
		enabled && requestOpenRow && canEditRow( item )
	);
	const isOpenRow = canOpenRow && String( item?.id ) === String( openRowId );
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
			data-sub-item-depth={ subItems ? depth : undefined }
		>
			{ subItems ? (
				<SubItemsToggle item={ item } subItems={ subItems } />
			) : null }
			{ documentIcon ? (
				<span className="cortext-title-cell__icon" aria-hidden="true">
					<DocumentIcon icon={ documentIcon } />
				</span>
			) : null }
			<EditableCell
				item={ item }
				fieldId="title"
				fieldType="title"
				label={ label }
				readOnly={ ! showInlineOpen }
				describedBy={ depth > 0 ? levelId : undefined }
				getValue={ ( ctx ) =>
					ctx.item?.title?.raw ?? ctx.item?.title?.rendered ?? ''
				}
			/>
			<SubItemsLevel id={ levelId } depth={ depth } />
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
					{ showOpenLabel ? __( 'Open', 'cortext' ) : null }
				</RowAction>
			) : null }
		</div>
	);
}

const TITLE_FIELD = {
	id: TITLE_FIELD_ID,
	type: 'text',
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
	render: ( { item, field } ) => (
		<TitleCell item={ item } label={ field.label } />
	),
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

// The title's field, named as the collection calls it. `render` stays the same
// for every name, so a rename doesn't remount the cells.
export function titleField( name ) {
	const label = titlePropertyLabel( name );
	return {
		...TITLE_FIELD,
		label,
		// The marker lets `ColumnHeaderActions` replace DataViews' column menu
		// with Cortext's (tech-debt.md#td-dataviews-header-extension-slots).
		header: (
			<span className="cortext-column-header-label">
				<span
					className="cortext-column-header-marker"
					data-cortext-field-marker={ TITLE_FIELD_ID }
					aria-hidden="true"
				/>
				{ label }
			</span>
		),
	};
}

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
// `titleName` is what the collection calls the title.
export function collectionViewFields( fields, titleName ) {
	return [
		titleField( titleName ),
		COVER_FIELD,
		...fields
			.filter( ( field ) => field.cortextFieldType === 'files' )
			.map( filesPreviewField ),
		...withRollupInvalidCells( fields ),
	];
}
