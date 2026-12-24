import { __ } from '@wordpress/i18n';

import { formatDateValue, formatNumberValue } from './EditableCell';

export const CALCULATION_NONE = 'none';

export const CALCULATION_LABELS = {
	count: __( 'Count all', 'cortext' ),
	countValues: __( 'Count values', 'cortext' ),
	countUnique: __( 'Count unique values', 'cortext' ),
	empty: __( 'Count empty', 'cortext' ),
	notEmpty: __( 'Count not empty', 'cortext' ),
	percentEmpty: __( 'Percent empty', 'cortext' ),
	percentNotEmpty: __( 'Percent not empty', 'cortext' ),
	sum: __( 'Sum', 'cortext' ),
	average: __( 'Average', 'cortext' ),
	median: __( 'Median', 'cortext' ),
	min: __( 'Min', 'cortext' ),
	max: __( 'Max', 'cortext' ),
	range: __( 'Range', 'cortext' ),
};

export const CALCULATION_GROUP_LABELS = {
	count: __( 'Count', 'cortext' ),
	percent: __( 'Percent', 'cortext' ),
	math: __( 'Math', 'cortext' ),
};

const COUNT_CALCULATIONS = [
	'count',
	'countValues',
	'countUnique',
	'empty',
	'notEmpty',
];
const PRESENCE_COUNT_CALCULATIONS = [ 'count', 'empty', 'notEmpty' ];
const BOOLEAN_COUNT_CALCULATIONS = [ 'count' ];
const PERCENT_CALCULATIONS = [ 'percentEmpty', 'percentNotEmpty' ];
const NUMBER_CALCULATIONS = [
	'sum',
	'average',
	'median',
	'min',
	'max',
	'range',
];
const NUMBER_TYPES = new Set( [ 'number', 'integer' ] );
const DATE_TYPES = new Set( [ 'date', 'datetime' ] );
const BOOLEAN_TYPES = new Set( [ 'boolean', 'checkbox' ] );
const MULTI_VALUE_TYPES = new Set( [ 'array', 'multiselect' ] );
const SCALAR_COUNT_TYPES = new Set( [
	'title',
	'text',
	'email',
	'phone',
	'url',
	'place',
	'select',
	'person',
	...NUMBER_TYPES,
	...DATE_TYPES,
] );

function fieldCalculationType( field ) {
	// A Person property can hold several people, so it counts like a
	// multi-select. The built-in Created by and Last edited by hold one.
	if ( field?.cortextType === 'person' && field?.recordId ) {
		return 'array';
	}
	// A formula calculates like its result, as the server does.
	if ( field?.cortextType === 'formula' ) {
		return field.cortextQueryType ?? 'text';
	}
	return field?.cortextType ?? field?.type ?? 'text';
}

function uniqueOptions( options ) {
	return options.filter(
		( option, index ) => options.indexOf( option ) === index
	);
}

export function isEmptyValue( value ) {
	return (
		value === null ||
		value === undefined ||
		value === '' ||
		( Array.isArray( value ) && value.length === 0 )
	);
}

export function calculationOptionsForField( field ) {
	return calculationGroupsForField( field ).flatMap(
		( group ) => group.options
	);
}

export function calculationGroupsForField( field ) {
	if ( ! field ) {
		return [];
	}
	const type = fieldCalculationType( field );
	let countOptions = PRESENCE_COUNT_CALCULATIONS;
	if ( BOOLEAN_TYPES.has( type ) ) {
		countOptions = BOOLEAN_COUNT_CALCULATIONS;
	} else if ( SCALAR_COUNT_TYPES.has( type ) ) {
		countOptions = COUNT_CALCULATIONS;
	} else if ( MULTI_VALUE_TYPES.has( type ) ) {
		countOptions = PRESENCE_COUNT_CALCULATIONS;
	}

	const groups = [];
	if ( countOptions.length > 0 ) {
		groups.push( {
			id: 'count',
			label: CALCULATION_GROUP_LABELS.count,
			options: countOptions,
		} );
	}
	if (
		countOptions.includes( 'empty' ) &&
		countOptions.includes( 'notEmpty' )
	) {
		groups.push( {
			id: 'percent',
			label: CALCULATION_GROUP_LABELS.percent,
			options: PERCENT_CALCULATIONS,
		} );
	}
	const moreOptions = [];
	if ( NUMBER_TYPES.has( type ) ) {
		moreOptions.push( ...NUMBER_CALCULATIONS );
	} else if ( DATE_TYPES.has( type ) ) {
		moreOptions.push( 'min', 'max' );
	}

	if ( moreOptions.length > 0 ) {
		groups.push( {
			id: 'math',
			label: CALCULATION_GROUP_LABELS.math,
			options: uniqueOptions( moreOptions ),
		} );
	}

	return groups;
}

export function isCalculationAvailable( field, calculation ) {
	return calculationOptionsForField( field ).includes( calculation );
}

export function sanitizeCalculations( calculations, fields = [] ) {
	if (
		! calculations ||
		typeof calculations !== 'object' ||
		Array.isArray( calculations )
	) {
		return {};
	}

	const fieldsById = new Map(
		fields.map( ( field ) => [ field.id, field ] )
	);
	const next = {};
	for ( const [ fieldId, calculation ] of Object.entries( calculations ) ) {
		const field = fieldsById.get( fieldId );
		if ( field && isCalculationAvailable( field, calculation ) ) {
			next[ fieldId ] = calculation;
		}
	}
	return next;
}

export function withColumnCalculation( view, fieldId, calculation ) {
	const current = view?.calculations ?? {};
	const next = { ...current };
	if ( calculation ) {
		next[ fieldId ] = calculation;
	} else {
		delete next[ fieldId ];
	}

	const nextView = { ...view };
	if ( Object.keys( next ).length > 0 ) {
		nextView.calculations = next;
	} else {
		delete nextView.calculations;
	}
	return nextView;
}

function formatPercentRatio( ratio ) {
	if ( ratio === null || ratio === undefined ) {
		return '';
	}
	const number = Number( ratio );
	if ( ! Number.isFinite( number ) ) {
		return '';
	}
	return new Intl.NumberFormat( undefined, {
		style: 'percent',
		maximumFractionDigits: 0,
	} ).format( number );
}

function formatSelectValue( value, field ) {
	const element = field.elements?.find( ( item ) => item.value === value );
	return element?.label ?? String( value );
}

function formatResultValue( value, field ) {
	if ( isEmptyValue( value ) ) {
		return '';
	}

	const type = fieldCalculationType( field );
	if ( NUMBER_TYPES.has( type ) ) {
		return formatNumberValue( value, field.cortextFormat );
	}

	if ( DATE_TYPES.has( type ) ) {
		return formatDateValue( value, type, field.cortextFormat );
	}

	if ( field.elements ) {
		return formatSelectValue( value, field );
	}

	return String( value );
}

export function formatCalculationValue( value, field, calculation ) {
	if ( ! isCalculationAvailable( field, calculation ) ) {
		return '';
	}

	switch ( calculation ) {
		case 'count':
		case 'countValues':
		case 'countUnique':
		case 'empty':
		case 'notEmpty':
			return value === null || value === undefined ? '' : String( value );
		case 'percentEmpty':
		case 'percentNotEmpty':
			return formatPercentRatio( value );
		case 'sum':
		case 'average':
		case 'median':
		case 'range':
		case 'min':
		case 'max':
			return formatResultValue( value, field );
		default:
			return '';
	}
}
