import { __ } from '@wordpress/i18n';

// What each kind of property can be asked, in the order the filter panel
// lists it. The server decides which of these a property takes.
const TEXT = {
	contains: __( 'contains', 'cortext' ),
	notContains: __( "doesn't contain", 'cortext' ),
	is: __( 'is', 'cortext' ),
	isNot: __( 'is not', 'cortext' ),
	startsWith: __( 'starts with', 'cortext' ),
	endsWith: __( 'ends with', 'cortext' ),
};
const NUMBER = {
	is: __( 'is', 'cortext' ),
	isNot: __( 'is not', 'cortext' ),
	greaterThan: __( 'is greater than', 'cortext' ),
	greaterThanOrEqual: __( 'is at least', 'cortext' ),
	lessThan: __( 'is less than', 'cortext' ),
	lessThanOrEqual: __( 'is at most', 'cortext' ),
	between: __( 'is between', 'cortext' ),
};
const DATE = {
	on: __( 'is', 'cortext' ),
	before: __( 'is before', 'cortext' ),
	after: __( 'is after', 'cortext' ),
	beforeInc: __( 'is on or before', 'cortext' ),
	afterInc: __( 'is on or after', 'cortext' ),
	between: __( 'is between', 'cortext' ),
};
const LIST = {
	isAny: __( 'is any of', 'cortext' ),
	isNone: __( 'is none of', 'cortext' ),
};
const CHECKBOX = {
	isChecked: __( 'is checked', 'cortext' ),
	isUnchecked: __( 'is unchecked', 'cortext' ),
};
const EMPTY = {
	isEmpty: __( 'is empty', 'cortext' ),
	isNotEmpty: __( 'is not empty', 'cortext' ),
};

const LABELS = {
	number: NUMBER,
	date: DATE,
	datetime: DATE,
	select: LIST,
	multiselect: LIST,
	person: LIST,
	relation: LIST,
	files: {},
	checkbox: CHECKBOX,
};

const VALUELESS = [ 'isEmpty', 'isNotEmpty', 'isChecked', 'isUnchecked' ];

// Whether a filter has all it needs to leave rows out. One just added, or
// cleared, has no value yet.
export function hasUsableFilterValue( filter ) {
	const operator = filter?.operator;
	if ( VALUELESS.includes( operator ) ) {
		return true;
	}
	if ( operator === 'between' ) {
		return (
			Array.isArray( filter.value ) &&
			filter.value.length === 2 &&
			filter.value.every(
				( bound ) => bound !== undefined && bound !== null
			)
		);
	}
	if ( operator === 'isAny' || operator === 'isNone' ) {
		// Older views save a single choice without its list.
		return [ filter.value ?? [] ].flat().length > 0;
	}
	const [ value, ...more ] = [ filter?.value ].flat();
	return value !== undefined && value !== null && more.length === 0;
}

export function filterFieldType( field ) {
	return (
		field?.cortextFilterType ??
		field?.cortextQueryType ??
		field?.cortextFieldType ??
		field?.cortextType ??
		field?.type
	);
}

export function isFilterableField( field ) {
	return field.filterable === true && conditionOperators( field ).length > 0;
}

/**
 * The questions a property takes, as `{ value, label }`.
 *
 * @param {Object} field Field as DataViews takes it.
 * @return {{value:string,label:string}[]} Operators, the first one the default.
 */
export function conditionOperators( field ) {
	const labels = {
		...( LABELS[ filterFieldType( field ) ] ?? TEXT ),
		...EMPTY,
	};
	return Object.entries( labels )
		.filter( ( [ operator ] ) => field.operators?.includes( operator ) )
		.map( ( [ value, label ] ) => ( { value, label } ) );
}

/**
 * How a condition's value is picked.
 *
 * @param {Object} field    Field as DataViews takes it.
 * @param {string} operator Operator.
 * @return {?string} `text`, `number`, `date`, `options` or `documents`; null when it needs none.
 */
export function conditionValueKind( field, operator ) {
	if ( VALUELESS.includes( operator ) ) {
		return null;
	}
	const type = filterFieldType( field );
	if ( operator === 'isAny' || operator === 'isNone' ) {
		return type === 'relation' ? 'documents' : 'options';
	}
	if ( type === 'date' || type === 'datetime' ) {
		return 'date';
	}
	return type === 'number' ? 'number' : 'text';
}

// The filter bar and older views save some conditions under another name.
const SAME_AS = {
	select: { is: 'isAny', isNot: 'isNone' },
	person: { is: 'isAny', isNot: 'isNone' },
	multiselect: { contains: 'isAny', notContains: 'isNone' },
	date: { is: 'on' },
	datetime: { is: 'on' },
};

/**
 * A condition as the panel shows it.
 *
 * @param {Object} filter Saved condition.
 * @param {Object} field  Field as DataViews takes it.
 * @return {Object} The same condition, with an operator the panel lists.
 */
export function shownCondition( filter, field ) {
	const operator = SAME_AS[ filterFieldType( field ) ]?.[ filter.operator ];
	if ( ! operator ) {
		return filter;
	}
	return {
		...filter,
		operator,
		value:
			operator === 'on' || filter.value === undefined
				? filter.value
				: [ filter.value ].flat(),
	};
}

export function newCondition( field ) {
	return {
		field: field.id,
		operator: conditionOperators( field )[ 0 ].value,
		value: undefined,
	};
}

// A value that means the same under the next operator stays.
export function withOperator( filter, field, operator ) {
	const isSameKind =
		conditionValueKind( field, filter.operator ) ===
			conditionValueKind( field, operator ) &&
		( filter.operator === 'between' ) === ( operator === 'between' );
	return {
		...filter,
		operator,
		value: isSameKind ? filter.value : undefined,
	};
}
