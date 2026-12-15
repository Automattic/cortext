import { __ } from '@wordpress/i18n';
import { drawerRight, fullscreen, square } from '@wordpress/icons';

export const ROW_DETAIL_MODES = [ 'side', 'modal', 'full' ];
export const DEFAULT_ROW_DETAIL_MODE = 'side';

// Kept here, away from RowDetailView, because modules inside the editor
// chunk's import cycle read them while loading.
export const ROW_DETAIL_MODE_ICONS = {
	side: drawerRight,
	modal: square,
	full: fullscreen,
};

export const ROW_DETAIL_MODE_LABELS = {
	side: __( 'Side peek', 'cortext' ),
	modal: __( 'Center peek', 'cortext' ),
	full: __( 'Full screen', 'cortext' ),
};

export const ROW_DETAIL_MODE_OPEN_LABELS = {
	side: __( 'Open in side peek', 'cortext' ),
	modal: __( 'Open in center peek', 'cortext' ),
	full: __( 'Open full screen', 'cortext' ),
};

// Opening a peek full screen grows the panel into the page in two view
// transition snapshots. The stage on :root tells the CSS which element carries
// the shared name: 'leaving' names the peek, 'entering' names the workspace.
export function setPeekToFullStage( stage ) {
	const root = document.documentElement;
	if ( stage ) {
		root.dataset.cortextPeekToFull = stage;
		return;
	}
	delete root.dataset.cortextPeekToFull;
}

export function getPeekToFullStage() {
	return typeof document === 'undefined'
		? undefined
		: document.documentElement.dataset.cortextPeekToFull;
}

export function normalizeRowDetailMode( mode ) {
	return ROW_DETAIL_MODES.includes( mode ) ? mode : DEFAULT_ROW_DETAIL_MODE;
}

export function getRowDetailMode( view ) {
	return normalizeRowDetailMode( view?.rowDetailMode );
}

export function withRowDetailMode( view, mode ) {
	const nextMode = normalizeRowDetailMode( mode );
	if ( view?.rowDetailMode === nextMode ) {
		return view;
	}
	return { ...( view ?? {} ), rowDetailMode: nextMode };
}

export function adjacentRowId( rows, currentRowId, direction ) {
	if ( ! Array.isArray( rows ) || ! rows.length ) {
		return null;
	}
	const current = String( currentRowId );
	const index = rows.findIndex( ( row ) => String( row?.id ) === current );
	if ( index < 0 ) {
		return null;
	}
	const next = rows[ index + direction ];
	return next?.id ?? null;
}

export function rowDetailFieldType( field ) {
	if ( field.id === 'title' ) {
		return 'text';
	}
	return field.cortextFieldType ?? field.type ?? 'text';
}

// Types whose display value comes from `cortext_hydrated_meta` (objects),
// while saves send IDs.
const HYDRATED_VALUE_TYPES = new Set( [ 'relation', 'files', 'person' ] );

export function usesHydratedValue( field ) {
	return HYDRATED_VALUE_TYPES.has( rowDetailFieldType( field ) );
}

export function relationTargetCollectionId( field ) {
	const rawTarget =
		field.relation?.targetCollectionId ??
		field.relatedCollectionId ??
		field.meta?.related_collection_id;
	const targetCollectionId = Number( rawTarget );
	return Number.isFinite( targetCollectionId ) && targetCollectionId > 0
		? targetCollectionId
		: null;
}

function hasRelationEditContext( field, context = {} ) {
	const targetCollectionId = relationTargetCollectionId( field );
	return Boolean(
		context.collectionId && context.rowId && targetCollectionId
	);
}

export function isRowDetailFieldEditable( field, context = {} ) {
	const type = rowDetailFieldType( field );
	if ( type === 'relation' ) {
		return Boolean(
			field.editable &&
				field.id?.startsWith?.( 'field-' ) &&
				hasRelationEditContext( field, context )
		);
	}

	return (
		field.id === 'title' ||
		( field.editable && field.id?.startsWith?.( 'field-' ) )
	);
}

export function rowDetailDisplayFieldType( field ) {
	const type = rowDetailFieldType( field );
	if (
		type === 'rollup' &&
		( field.rollupAggregator ?? field.cortextFormat?.rollup_aggregator ) ===
			'date_range'
	) {
		return 'rollup-date-range';
	}
	// A rollup that gives one number or date shows like one, in its format.
	if (
		type === 'rollup' &&
		[ 'number', 'date', 'datetime' ].includes( field.type )
	) {
		return field.type;
	}
	return type;
}

export function valueForField( field, data ) {
	if ( field.id === 'title' ) {
		return data.title ?? '';
	}
	if ( field.id?.startsWith?.( 'field-' ) ) {
		if (
			usesHydratedValue( field ) &&
			Object.prototype.hasOwnProperty.call(
				data.hydratedMeta ?? {},
				field.id
			)
		) {
			return data.hydratedMeta[ field.id ] ?? null;
		}
		if (
			! isRowDetailFieldEditable( field, data.editContext ) &&
			Object.prototype.hasOwnProperty.call(
				data.hydratedMeta ?? {},
				field.id
			)
		) {
			return data.hydratedMeta[ field.id ] ?? null;
		}
		return data.meta?.[ field.id ] ?? null;
	}
	return field.getValue?.( { item: data.row } ) ?? null;
}

export function splitPropertyPatch( patch ) {
	const next = {
		title: undefined,
		meta: null,
	};
	const metaPatch = {};

	for ( const [ key, value ] of Object.entries( patch ?? {} ) ) {
		if ( key === 'title' ) {
			next.title = value ?? '';
		} else {
			metaPatch[ key ] = value;
		}
	}

	// Only the changed keys go through editPost. Merging the full
	// current meta would mark every key edited and round-trip values
	// (including hydrated relations / rollups) back into REST on save,
	// where they'd be rejected against their `string`-typed registration.
	if ( Object.keys( metaPatch ).length > 0 ) {
		next.meta = metaPatch;
	}

	return next;
}

const NUMBER_DRAFT_PATTERN = /^[+-]?\d*(?:\.\d*)?$/;
const NUMBER_COMPLETE_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function isValidNumberDraft( value ) {
	return NUMBER_DRAFT_PATTERN.test( String( value ?? '' ) );
}

export function parseNumberPropertyValue( value ) {
	const text = String( value ?? '' );
	if ( text === '' ) {
		return { valid: true, complete: true, value: null };
	}
	if ( ! isValidNumberDraft( text ) ) {
		return { valid: false, complete: false, value: null };
	}
	if ( ! NUMBER_COMPLETE_PATTERN.test( text ) ) {
		return { valid: true, complete: false, value: null };
	}
	const number = Number( text );
	return Number.isFinite( number )
		? { valid: true, complete: true, value: number }
		: { valid: false, complete: false, value: null };
}
