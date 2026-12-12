/**
 * What a collection property is, without how a table draws it: its type,
 * format, options and value, read from a `crtxt_field` record. The table
 * columns in `hooks/fieldMapping` build on these, and code that only needs
 * the property, such as block bindings and property references, reads them
 * from here so it doesn't load the table's cells.
 */
import { __ } from '@wordpress/i18n';

import { parseDefaultConfig } from '../hooks/fieldDefaults';
import { elementsFromOptions } from '../hooks/optionElements';
import { STATUS_GROUPS } from '../hooks/statusGroups';

// Parses stored format meta (number_format / date_format) into a plain
// object. Same forgiving contract as `elementsFromOptions`: malformed
// JSON, non-objects, and empty values all return `undefined` so callers
// fall through to type-level defaults.
export function parseFormat( raw ) {
	if ( ! raw ) {
		return undefined;
	}
	let parsed;
	try {
		parsed = typeof raw === 'string' ? JSON.parse( raw ) : raw;
	} catch {
		return undefined;
	}
	if ( ! parsed || typeof parsed !== 'object' || Array.isArray( parsed ) ) {
		return undefined;
	}
	return parsed;
}

// Cortext field types that this client knows how to edit inline. Anything
// outside this set (formula, rollup, …) renders read-only; see
// `EditableCell`'s `readOnly` branch.
export const EDITABLE_TYPES = new Set( [
	'text',
	'number',
	'email',
	'phone',
	'url',
	'place',
	'select',
	'multiselect',
	'date',
	'datetime',
	'checkbox',
	'relation',
	'files',
	'person',
] );

const SEARCHABLE_TYPES = new Set( [
	'text',
	'email',
	'phone',
	'url',
	'place',
] );
const DATAVIEWS_TEXT_FILTER_OPERATORS = [
	'is',
	'isNot',
	'contains',
	'notContains',
	'startsWith',
];
const DATAVIEWS_NUMBER_FILTER_OPERATORS = [
	'is',
	'greaterThan',
	'lessThan',
	'between',
];
const DATAVIEWS_DATE_FILTER_OPERATORS = [ 'on', 'before', 'after', 'between' ];
const DATAVIEWS_DATETIME_FILTER_OPERATORS = [ 'on', 'before', 'after' ];
const DATAVIEWS_OPTION_FILTER_OPERATORS = [ 'isAny', 'isNone' ];
const ROLLUP_VALUE_AGGREGATORS = new Set( [ 'show_original', 'show_unique' ] );
export const ROLLUP_NUMERIC_AGGREGATORS = new Set( [
	'count',
	'count_values',
	'count_unique',
	'empty',
	'not_empty',
	'percent_empty',
	'percent_not_empty',
	'checked',
	'unchecked',
	'percent_checked',
	'percent_unchecked',
	'sum',
	'avg',
	'median',
	'min',
	'max',
	'range',
] );
export const ROLLUP_SCALAR_DATE_AGGREGATORS = new Set( [
	'earliest',
	'latest',
] );
const ROLLUP_PERCENT_AGGREGATORS = new Set( [
	'percent_empty',
	'percent_not_empty',
	'percent_checked',
	'percent_unchecked',
] );
const FORMULA_RESULT_TYPES = new Set( [
	'text',
	'number',
	'date',
	'datetime',
	'checkbox',
] );

function parseBooleanMeta( raw, fallback = false ) {
	if ( raw === undefined || raw === null || raw === '' ) {
		return fallback;
	}
	if ( typeof raw === 'boolean' ) {
		return raw;
	}
	return [ '1', 'true', 'yes', 'on' ].includes(
		String( raw ).trim().toLowerCase()
	);
}

export function rollupDisplayType( meta ) {
	const aggregator = meta?.rollup_aggregator ?? 'count';
	if ( aggregator === 'date_range' ) {
		return 'rollup-date-range';
	}
	if ( ROLLUP_VALUE_AGGREGATORS.has( aggregator ) ) {
		const targetType = meta?.rollup_target_type ?? 'text';
		// Titles read as text.
		if ( targetType === 'title' ) {
			return 'text';
		}
		if ( targetType === 'select' ) {
			return 'multiselect';
		}
		// A list of places reads as text: one map link can't hold them all.
		return targetType === 'place' ? 'text' : targetType;
	}
	if ( ! ROLLUP_SCALAR_DATE_AGGREGATORS.has( aggregator ) ) {
		return 'number';
	}
	// Preserve the target field's date/datetime distinction so
	// `formatDateValue` can take its timezone-safe `date` path on
	// `YYYY-MM-DD` values. Defaults to `date` when unknown, since that's the
	// branch that won't shift west of UTC.
	return meta?.rollup_target_type === 'datetime' ? 'datetime' : 'date';
}

function rollupTargetFormat( meta ) {
	if ( meta?.rollup_target_type === 'number' ) {
		return parseFormat( meta?.rollup_target_number_format );
	}
	if (
		meta?.rollup_target_type === 'date' ||
		meta?.rollup_target_type === 'datetime'
	) {
		return parseFormat( meta?.rollup_target_date_format );
	}
	return undefined;
}

function fieldRelationConfig( field, type, rollupTargetType ) {
	if ( type === 'relation' ) {
		return {
			targetCollectionId: Number( field.meta?.related_collection_id ),
			multiple: parseBooleanMeta( field.meta?.relation_multiple, true ),
		};
	}
	if ( type === 'rollup' && rollupTargetType === 'relation' ) {
		return {
			targetCollectionId: Number(
				field.meta?.rollup_target_related_collection_id
			),
			multiple: parseBooleanMeta(
				field.meta?.rollup_target_relation_multiple,
				true
			),
		};
	}
	return undefined;
}

function supportedDataViewsOperators( operators, candidates ) {
	return candidates.filter( ( operator ) => operators.includes( operator ) );
}

export function dataViewsFilterByForType( type, operators ) {
	let supported = [];
	switch ( type ) {
		case 'text':
		case 'email':
		case 'phone':
		case 'url':
		case 'place':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_TEXT_FILTER_OPERATORS
			);
			break;
		case 'number':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_NUMBER_FILTER_OPERATORS
			);
			break;
		case 'date':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_DATE_FILTER_OPERATORS
			);
			break;
		case 'datetime':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_DATETIME_FILTER_OPERATORS
			);
			break;
		case 'select':
		case 'multiselect':
		case 'person':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_OPTION_FILTER_OPERATORS
			);
			break;
		default:
			return undefined;
	}
	return supported.length > 0 ? { operators: supported } : undefined;
}

export function fieldValue( item, id ) {
	if ( item && Object.prototype.hasOwnProperty.call( item, id ) ) {
		return item[ id ];
	}
	return item?.meta?.[ id ] ?? null;
}

export function checkboxFieldValue( item, id ) {
	return parseBooleanMeta( fieldValue( item, id ), false );
}

// The server's operators for the built-in properties. See
// `RowsSystemFields` in `includes/Rest/RowsSystemFields.php`.
const SYSTEM_DATE_OPERATORS = [ 'is', 'on', 'before', 'after', 'between' ];
const SYSTEM_PERSON_OPERATORS = [ 'is', 'isNot', 'isAny', 'isNone' ];

export function personElements( people ) {
	return ( people ?? [] ).map( ( person ) => ( {
		value: person.id,
		label: person.name,
	} ) );
}

/**
 * A property as code outside the table reads it.
 *
 * @param {Object} field `crtxt_field` record.
 * @return {Object} Property.
 */
export function propertyField( field ) {
	const id = `field-${ field.id }`;
	// Prefer `title.raw` over `title.rendered`: the latter has the
	// `the_title` filter applied (wptexturize, entity encoding), which
	// turns `&` into `&#038;`. We render the label as a JSX text child
	// (auto-escaped by React), so the entity layer is unwanted noise.
	const label = field.title?.raw || field.title?.rendered || `#${ field.id }`;
	const type = field.meta?.type ?? 'text';
	const formulaMeta = field.cortext_formula ?? {};
	let formulaResultType = null;
	if ( type === 'formula' ) {
		const rawFormulaResultType =
			formulaMeta.result_type ?? field.meta?.formula_result_type;
		formulaResultType = FORMULA_RESULT_TYPES.has( rawFormulaResultType )
			? rawFormulaResultType
			: 'text';
	}
	let queryType = type;
	if ( type === 'formula' ) {
		queryType = formulaResultType;
	} else if ( type === 'unique_id' ) {
		// IDs are stored and queried as plain numbers.
		queryType = 'number';
	}
	const rollupTargetType = field.meta?.rollup_target_type;
	const elements = elementsFromOptions(
		type === 'rollup'
			? field.meta?.rollup_target_options
			: field.meta?.options
	);
	const optionGroups =
		type === 'select' && field.meta?.status_groups ? STATUS_GROUPS : [];
	const description = field.meta?.description ?? '';
	const defaultConfig = parseDefaultConfig(
		field.meta?.default_value,
		type,
		elements
	);
	let format;
	if ( type === 'number' ) {
		format = parseFormat( field.meta?.number_format );
	} else if ( type === 'unique_id' ) {
		format = { id_prefix: field.meta?.id_prefix ?? '' };
	} else if ( type === 'person' ) {
		format = { person_single: Boolean( field.meta?.person_single ) };
	} else if ( type === 'date' || type === 'datetime' ) {
		format = parseFormat( field.meta?.date_format );
	} else if ( type === 'rollup' ) {
		const aggregator = field.meta?.rollup_aggregator ?? 'count';
		format = {
			...( rollupTargetFormat( field.meta ) ?? {} ),
			rollup_aggregator: aggregator,
			rollup_target_type: rollupTargetType,
		};
		if ( ROLLUP_PERCENT_AGGREGATORS.has( aggregator ) ) {
			format.style = 'percent';
			format.decimals = format.decimals ?? 0;
		}
	}
	const relation = fieldRelationConfig( field, type, rollupTargetType );
	// The reason the server flagged this rollup, or '' when it computes.
	const rollupInvalid =
		type === 'rollup' ? String( field.meta?.rollup_invalid ?? '' ) : '';
	const capabilities = field.cortext_capabilities ?? {};
	const operators = Array.isArray( capabilities.operators )
		? capabilities.operators
		: [];
	return {
		id,
		label,
		description,
		recordId: field.id,
		cortextType: type,
		cortextQueryType: queryType,
		sortable: capabilities.sortable === true,
		filterable: capabilities.filterable === true,
		operators,
		filterBy: dataViewsFilterByForType( queryType, operators ),
		relatedCollectionId: relation?.targetCollectionId,
		relationMultiple: relation?.multiple,
		rollupAggregator: field.meta?.rollup_aggregator,
		rollupRelationFieldId: Number( field.meta?.rollup_relation_field_id ),
		// `title` when the rollup reads the related documents' titles.
		rollupTargetFieldId:
			! Number( field.meta?.rollup_target_field_id ) &&
			field.meta?.rollup_target_type === 'title'
				? 'title'
				: Number( field.meta?.rollup_target_field_id ),
		formulaExpression:
			formulaMeta.expression ?? field.meta?.expression ?? '',
		formulaResultType,
		formulaDepFieldIds: Array.isArray( formulaMeta.dep_field_ids )
			? formulaMeta.dep_field_ids.map( Number ).filter( Boolean )
			: [],
		getValue: ( { item } ) => fieldValue( item, id ),
		editable: EDITABLE_TYPES.has( type ),
		enableGlobalSearch: SEARCHABLE_TYPES.has( queryType ),
		cortextFieldType: type,
		// A select with option groups is a Status property: same storage,
		// its own icon.
		cortextIconType: optionGroups.length > 0 ? 'status' : type,
		cortextOptionGroups: optionGroups,
		cortextElements: elements,
		cortextFormat: format,
		cortextDefaultConfig: defaultConfig,
		cortextRollupInvalid: rollupInvalid,
		cortextRecordId: field.id,
	};
}

function systemDateProperty( id, label ) {
	return {
		id,
		label,
		type: 'datetime',
		cortextType: 'datetime',
		cortextFieldType: 'datetime',
		sortable: true,
		filterable: true,
		operators: SYSTEM_DATE_OPERATORS,
		filterBy: dataViewsFilterByForType( 'datetime', SYSTEM_DATE_OPERATORS ),
		editable: false,
		enableSorting: true,
		getValue: ( { item } ) => item?.[ id ] ?? null,
	};
}

// Person values are user IDs so filters can match them. The row also
// carries the display name, which cells show and sorting compares.
function systemPersonProperty( id, label, elements ) {
	const nameOf = ( item ) => String( item?.[ id ] ?? '' );
	return {
		id,
		label,
		type: 'integer',
		cortextType: 'person',
		cortextQueryType: 'person',
		cortextFieldType: 'person',
		cortextElements: elements,
		elements,
		sortable: true,
		filterable: true,
		operators: SYSTEM_PERSON_OPERATORS,
		filterBy: dataViewsFilterByForType( 'person', SYSTEM_PERSON_OPERATORS ),
		editable: false,
		enableSorting: true,
		getValue: ( { item } ) => item?.[ `${ id }_id` ] ?? null,
		getValueFormatted: ( { item } ) => nameOf( item ),
		sort: ( a, b, direction ) => {
			const diff = nameOf( a ).localeCompare( nameOf( b ) );
			return direction === 'asc' ? diff : -diff;
		},
	};
}

/**
 * The four read-only built-in properties every row has: created at, last
 * edited at, created by, last edited by. The values come straight off the
 * row payload (`format_row` in the REST controller). `people` are the
 * choices for the person filters: the collection's `cortext_people` plus
 * the current user.
 *
 * `editable: false` and no `recordId` keeps them out of the default
 * `view.fields` seed, so they start hidden and can be shown from the view
 * options' Properties list.
 *
 * @param {Object[]} [people] Choices for the person filters.
 * @return {Object[]} Properties.
 */
export function systemPropertyFields( people ) {
	const elements = personElements( people );
	return [
		systemDateProperty( 'created_at', __( 'Created', 'cortext' ) ),
		systemPersonProperty(
			'created_by',
			__( 'Created by', 'cortext' ),
			elements
		),
		systemDateProperty( 'modified_at', __( 'Last edited', 'cortext' ) ),
		systemPersonProperty(
			'modified_by',
			__( 'Last edited by', 'cortext' ),
			elements
		),
	];
}
