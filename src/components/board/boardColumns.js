import { __, sprintf } from '@wordpress/i18n';

import { STATUS_GROUPS, statusIconFor } from '../../hooks/statusGroups';

export const NO_VALUE_COLUMN_ID = '__no_value';

const GROUP_FIELD_TYPES = [ 'select', 'multiselect' ];

export function isBoardGroupField( field ) {
	return GROUP_FIELD_TYPES.includes( field?.cortextFieldType );
}

export function isStatusField( field ) {
	return (
		field?.cortextFieldType === 'select' &&
		( field.cortextOptionGroups?.length ?? 0 ) > 0
	);
}

// A board groups by its saved property while that property can group cards.
// Otherwise it groups by the first Status, then the first select, then the
// first multiselect.
export function resolveBoardGroupField( fields, groupFieldId ) {
	const groupFields = fields.filter( isBoardGroupField );
	const saved = groupFields.find( ( field ) => field.id === groupFieldId );
	if ( saved ) {
		return saved;
	}
	return (
		groupFields.find( isStatusField ) ??
		groupFields.find( ( field ) => field.cortextFieldType === 'select' ) ??
		groupFields[ 0 ] ??
		null
	);
}

function rowValues( row, field ) {
	const value = field.getValue
		? field.getValue( { item: row } )
		: row?.meta?.[ field.id ];
	const values = Array.isArray( value ) ? value : [ value ];
	return values.filter(
		( entry ) => entry !== null && entry !== undefined && entry !== ''
	);
}

function optionColumn( option, kind = 'option' ) {
	return {
		id: `${ kind }:${ option.value }`,
		kind,
		value: option.value,
		label: option.label || option.value,
		color: option.color,
		group: option.group,
		statusIcon: option.group
			? statusIconFor( option.group, option.icon )
			: undefined,
		rows: [],
	};
}

function groupColumn( group ) {
	return {
		id: `group:${ group.id }`,
		kind: 'group',
		value: group.id,
		label: group.label,
		color: group.color,
		group: group.id,
		statusIcon: statusIconFor( group.id ),
		rows: [],
	};
}

// Splits rows into the board's columns, in the order the property lists its
// options. Every option gets a column even when no row has it. Rows without a
// value go to a "No <property>" column, shown only when it has rows. A value
// that is no longer an option keeps a column of its own, so no row drops off
// the board. A multiselect row shows up in the column of each of its values.
//
// `statusColumns: 'groups'` gives a Status one column per workflow group
// (To-do, In progress, Done) instead of one per option. `reverseColumns` goes
// from the last option to the first; "No <property>" stays ahead either way.
// `hideEmptyColumns` leaves out the ones without rows, unless that leaves none.
export function boardColumns(
	rows,
	field,
	{
		elements = field?.cortextElements ?? field?.elements ?? [],
		statusColumns = 'options',
		reverseColumns = false,
		hideEmptyColumns = false,
	} = {}
) {
	if ( ! field ) {
		return [];
	}

	const byGroup = statusColumns === 'groups' && isStatusField( field );
	const columns = byGroup
		? STATUS_GROUPS.map( groupColumn )
		: elements.map( ( option ) => optionColumn( option ) );
	const columnByValue = new Map();
	if ( byGroup ) {
		const groupColumns = new Map(
			columns.map( ( column ) => [ column.value, column ] )
		);
		for ( const option of elements ) {
			columnByValue.set(
				option.value,
				groupColumns.get( option.group ) ?? columns[ 0 ]
			);
		}
	} else {
		columns.forEach( ( column ) =>
			columnByValue.set( column.value, column )
		);
	}

	const noValue = {
		id: NO_VALUE_COLUMN_ID,
		kind: 'none',
		value: null,
		label: sprintf(
			/* translators: %s: property name, for example "Status". */
			__( 'No %s', 'cortext' ),
			field.label
		),
		rows: [],
	};
	const unknownColumns = [];

	for ( const row of rows ) {
		const values = rowValues( row, field );
		if ( values.length === 0 ) {
			noValue.rows.push( row );
			continue;
		}
		const placed = new Set();
		for ( const value of values ) {
			let column = columnByValue.get( value );
			if ( ! column ) {
				column = optionColumn( { value: String( value ) }, 'unknown' );
				columnByValue.set( value, column );
				unknownColumns.push( column );
			}
			if ( ! placed.has( column ) ) {
				placed.add( column );
				column.rows.push( row );
			}
		}
	}

	const valueColumns = [ ...columns, ...unknownColumns ];
	if ( reverseColumns ) {
		valueColumns.reverse();
	}
	const allColumns = [
		...( noValue.rows.length > 0 ? [ noValue ] : [] ),
		...valueColumns,
	];
	return hideEmptyColumns && rows.length > 0
		? allColumns.filter( ( column ) => column.rows.length > 0 )
		: allColumns;
}
