/**
 * Helpers for the DataView block's table column interactions: resize and
 * reorder. The shape used to persist widths is the one `@wordpress/dataviews`
 * already reads at render time — `view.layout.styles[fieldId] = { width,
 * minWidth, maxWidth }` — so the library applies the values without any
 * custom render path. Order persists on `view.fields`, also library-native.
 */

import { sanitizeCalculations } from './tableCalculations';
import { isGroupableField } from '../utils/groupBuckets';
import { sortFromList, sortList } from '../utils/viewSorts';
import { hasSystemFieldIcon } from './fields/systemFieldIconIds';
import {
	DISPLAY_FIELD_KEYS,
	INFINITE_SCROLL_KEYS,
	sanitizeDisplayFieldKeys,
	sanitizeFieldsByType,
	sanitizeLayoutByType,
	sanitizeLayoutForFields,
} from './dataViewViewState';

export const TITLE_FIELD_ID = 'title';
export const COVER_FIELD_ID = 'cover';
export const MANUAL_SORT_ID = 'manual';
export const MAX_COLUMN_WIDTH = 1200;

// A 32px minimum fits checkbox-sized controls and still lets autofit shrink
// columns around short values such as single-digit numbers. The title needs
// more room for the row identity and inline Open action; dates need to fit a
// typical formatted value.
export const MIN_WIDTHS = {
	title: 160,
	date: 64,
	datetime: 64,
};
export const DEFAULT_MIN_WIDTH = 32;
export const FIELD_HEADER_ICON_WIDTH = 16;
export const FIELD_HEADER_ICON_GAP = 4;
export const FIELD_HEADER_ICON_CHROME =
	FIELD_HEADER_ICON_WIDTH + FIELD_HEADER_ICON_GAP;

// Default view seeding should show user-created collection fields even
// when a field is read-only, as with rollups. System fields stay hidden
// because they have no backing `crtxt_field` record.
export function isDefaultVisibleField( field ) {
	return Boolean( field?.editable || field?.recordId );
}

export function hasFieldHeaderIcon( fieldId ) {
	return (
		( typeof fieldId === 'string' && fieldId.startsWith( 'field-' ) ) ||
		hasSystemFieldIcon( fieldId )
	);
}

export function getMinWidth( fieldType, fieldId ) {
	const baseMinWidth = MIN_WIDTHS[ fieldType ] ?? DEFAULT_MIN_WIDTH;
	return hasFieldHeaderIcon( fieldId )
		? baseMinWidth + FIELD_HEADER_ICON_CHROME
		: baseMinWidth;
}

// Clamp a width into the per-type [min, max] range used at write time
// (resize drag). Falls back to the per-type min for non-finite input.
export function clampWidth( width, fieldType, fieldId ) {
	const min = getMinWidth( fieldType, fieldId );
	const value = Number( width );
	if ( ! Number.isFinite( value ) ) {
		return min;
	}
	return Math.max( min, Math.min( MAX_COLUMN_WIDTH, Math.round( value ) ) );
}

function sameShallowObject( a, b ) {
	const aKeys = Object.keys( a );
	const bKeys = Object.keys( b );
	return (
		aKeys.length === bKeys.length &&
		aKeys.every( ( key ) => a[ key ] === b[ key ] )
	);
}

function pruneFilterNodeForFields( filter, validSet ) {
	if ( ! filter || typeof filter !== 'object' ) {
		return null;
	}

	const isGroup = Boolean( filter.relation || filter.filters );
	if ( ! isGroup ) {
		return filter.field && validSet.has( filter.field ) ? filter : null;
	}

	const currentChildren = Array.isArray( filter.filters )
		? filter.filters
		: [];
	const nextChildren = pruneFiltersForFields( currentChildren, validSet );
	if ( nextChildren.length === 0 ) {
		return null;
	}
	return nextChildren === currentChildren
		? filter
		: { ...filter, filters: nextChildren };
}

export function pruneFiltersForFields( filters, validIds ) {
	if ( ! Array.isArray( filters ) ) {
		return [];
	}

	const validSet =
		validIds instanceof Set ? validIds : new Set( validIds ?? [] );
	let changed = false;
	const next = [];
	for ( const filter of filters ) {
		const pruned = pruneFilterNodeForFields( filter, validSet );
		if ( ! pruned ) {
			changed = true;
			continue;
		}
		if ( pruned !== filter ) {
			changed = true;
		}
		next.push( pruned );
	}
	return changed ? next : filters;
}

// Keeps a saved sort only while its field exists and can still be sorted, so
// a property that stops sorting (deleted, or a rollup that now lists what it
// finds) doesn't leave the table marked as sorted by it.
function sortForFields( sort, validSet, fields ) {
	if ( ! sort || typeof sort !== 'object' ) {
		return sort ?? null;
	}
	if ( sort.field === MANUAL_SORT_ID ) {
		return sort;
	}
	const sorts = sortList( sort );
	const kept = sorts.filter(
		( entry ) =>
			validSet.has( entry.field ) &&
			( ! Array.isArray( fields ) ||
				fields.find( ( candidate ) => candidate.id === entry.field )
					?.enableSorting !== false )
	);
	return kept.length === sorts.length ? sort : sortFromList( kept );
}

// Saved views can outlive their fields. Clean stale references here so a
// deleted field cannot break rendering or disable view interactions: fields,
// sort, filters, grouping, layout styles, and calculations.
export function normalizeView( view, validIds, options = {} ) {
	const titleId = options.titleId ?? TITLE_FIELD_ID;
	const validSet =
		validIds instanceof Set ? validIds : new Set( validIds ?? [] );

	const currentFields = Array.isArray( view?.fields ) ? view.fields : [];
	let nextFields = currentFields.filter( ( id ) => validSet.has( id ) );
	if (
		options.ensureTitle !== false &&
		validSet.has( titleId ) &&
		! nextFields.includes( titleId )
	) {
		nextFields = [ titleId, ...nextFields ];
	}

	const layout = view?.layout ?? {};
	const layoutResult = sanitizeLayoutForFields( layout, validSet, {
		maxColumnWidth: MAX_COLUMN_WIDTH,
	} );
	const layoutByTypeResult = sanitizeLayoutByType(
		view?.layoutByType,
		validSet,
		{ maxColumnWidth: MAX_COLUMN_WIDTH }
	);
	const fieldsByTypeResult = sanitizeFieldsByType(
		view?.fieldsByType,
		validSet,
		{ titleId: TITLE_FIELD_ID }
	);
	const displayFieldResult = sanitizeDisplayFieldKeys( view, validSet );

	const fieldsChanged =
		currentFields.length !== nextFields.length ||
		currentFields.some( ( id, i ) => id !== nextFields[ i ] );
	const currentSort = view?.sort ?? null;
	const nextSort = sortForFields( currentSort, validSet, options.fields );
	const sortChanged = nextSort !== currentSort;
	const currentFilters = Array.isArray( view?.filters ) ? view.filters : [];
	const nextFilters = pruneFiltersForFields( currentFilters, validSet );
	const filtersChanged = nextFilters !== currentFilters;
	const nextGroupByField =
		view?.groupByField && validSet.has( view.groupByField )
			? view.groupByField
			: undefined;
	const groupByFieldChanged = view?.groupByField !== nextGroupByField;
	const currentGroupBy =
		view?.groupBy && typeof view.groupBy === 'object'
			? view.groupBy
			: undefined;
	const groupField = currentGroupBy?.field;
	const nextGroupBy =
		groupField &&
		( ! validSet.has( groupField ) ||
			( Array.isArray( options.fields ) &&
				! isGroupableField(
					options.fields.find( ( { id } ) => id === groupField )
				) ) )
			? undefined
			: currentGroupBy;
	const groupByChanged = currentGroupBy !== nextGroupBy;
	const rawCalculations = view?.calculations;
	const hasCalculationObject =
		rawCalculations &&
		typeof rawCalculations === 'object' &&
		! Array.isArray( rawCalculations );
	const currentCalculations = hasCalculationObject ? rawCalculations : {};
	const nextCalculations = Array.isArray( options.fields )
		? sanitizeCalculations(
				currentCalculations,
				options.fields.filter( ( field ) => validSet.has( field.id ) )
		  )
		: Object.fromEntries(
				Object.entries( currentCalculations ).filter( ( [ id ] ) =>
					validSet.has( id )
				)
		  );
	const calculationsChanged =
		( rawCalculations !== undefined && ! hasCalculationObject ) ||
		! sameShallowObject( currentCalculations, nextCalculations );
	const visibilityChanged =
		view?.type !== 'table' &&
		Object.prototype.hasOwnProperty.call( view ?? {}, 'showTitle' );
	const unsupportedViewStateChanged = INFINITE_SCROLL_KEYS.some( ( key ) =>
		Object.prototype.hasOwnProperty.call( view ?? {}, key )
	);
	const layoutChanged =
		layoutResult.changed ||
		layoutByTypeResult.changed ||
		fieldsByTypeResult.changed ||
		displayFieldResult.changed ||
		visibilityChanged ||
		unsupportedViewStateChanged;

	if (
		! fieldsChanged &&
		! layoutChanged &&
		! sortChanged &&
		! filtersChanged &&
		! groupByFieldChanged &&
		! groupByChanged &&
		! calculationsChanged
	) {
		return view;
	}

	const nextView = {
		...view,
		fields: nextFields,
		sort: nextSort,
		filters: nextFilters,
		layout: layoutResult.layout,
	};
	for ( const key of DISPLAY_FIELD_KEYS ) {
		if (
			Object.prototype.hasOwnProperty.call(
				displayFieldResult.values,
				key
			)
		) {
			nextView[ key ] = displayFieldResult.values[ key ];
		} else {
			delete nextView[ key ];
		}
	}
	if ( visibilityChanged ) {
		delete nextView.showTitle;
	}
	for ( const key of INFINITE_SCROLL_KEYS ) {
		delete nextView[ key ];
	}
	if ( layoutByTypeResult.layoutByType !== undefined ) {
		nextView.layoutByType = layoutByTypeResult.layoutByType;
	} else {
		delete nextView.layoutByType;
	}
	if ( fieldsByTypeResult.fieldsByType !== undefined ) {
		nextView.fieldsByType = fieldsByTypeResult.fieldsByType;
	} else {
		delete nextView.fieldsByType;
	}
	if ( nextGroupByField ) {
		nextView.groupByField = nextGroupByField;
	} else {
		delete nextView.groupByField;
	}
	if ( nextGroupBy ) {
		nextView.groupBy = nextGroupBy;
	} else {
		delete nextView.groupBy;
	}
	if ( Object.keys( nextCalculations ).length > 0 ) {
		nextView.calculations = nextCalculations;
	} else {
		delete nextView.calculations;
	}

	return nextView;
}

// Adds fields that just appeared in the schema to the saved column order.
// Add field flows can push the new column to the end. Everything else keeps
// the old placement rule, so duplicated fields still stay near their source.
export function withNewlyVisibleFields(
	view,
	availableFields,
	previouslyKnown,
	explicitAppendFieldId = null
) {
	const currentFields = Array.isArray( view?.fields ) ? view.fields : [];
	if ( ! previouslyKnown || currentFields.length === 0 ) {
		return view;
	}

	const next = currentFields.slice();
	let inserted = false;
	const appendId =
		typeof explicitAppendFieldId === 'string'
			? explicitAppendFieldId
			: null;

	for ( let schemaIdx = 0; schemaIdx < availableFields.length; schemaIdx++ ) {
		const field = availableFields[ schemaIdx ];
		if (
			! isDefaultVisibleField( field ) ||
			previouslyKnown.has( field.id ) ||
			next.includes( field.id )
		) {
			continue;
		}
		if ( field.id === appendId ) {
			next.push( field.id );
			inserted = true;
			continue;
		}

		let insertAt = next.length;
		for ( let i = schemaIdx - 1; i >= 0; i-- ) {
			const idx = next.indexOf( availableFields[ i ].id );
			if ( idx >= 0 ) {
				insertAt = idx + 1;
				break;
			}
		}
		next.splice( insertAt, 0, field.id );
		inserted = true;
	}

	return inserted ? { ...view, fields: next } : view;
}

// Keep widths in the layout shape DataViews expects. `width` stores the user's
// choice, while `maxWidth` stays at the global limit so later drags can make
// the column wider.
export function withColumnWidth( view, fieldId, width, fieldType ) {
	const clamped = clampWidth( width, fieldType, fieldId );
	const layout = view?.layout ?? {};
	const styles = layout.styles ?? {};
	const previous = styles[ fieldId ] ?? {};
	const nextEntry = {
		...previous,
		width: clamped,
		minWidth: getMinWidth( fieldType, fieldId ),
		maxWidth: MAX_COLUMN_WIDTH,
	};
	return {
		...view,
		layout: {
			...layout,
			styles: { ...styles, [ fieldId ]: nextEntry },
		},
	};
}

// Moves a column from one index to another in `view.fields`. Every column
// (including the title) reorders freely — the title's only constraint is
// visibility, enforced via `enableHiding: false` on the field and the
// `normalizeView` re-prepend if it ever drops out of `view.fields`.
export function withColumnOrder( view, fromIndex, toIndex ) {
	const fields = Array.isArray( view?.fields ) ? view.fields.slice() : [];
	if (
		fromIndex < 0 ||
		fromIndex >= fields.length ||
		toIndex < 0 ||
		toIndex >= fields.length ||
		fromIndex === toIndex
	) {
		return view;
	}
	const [ movingId ] = fields.splice( fromIndex, 1 );
	fields.splice( toIndex, 0, movingId );
	return { ...view, fields };
}
