// What a card's value becomes when it moves to another column, or `undefined`
// when the move changes nothing or the column takes no cards.
//
// - Select: the column's option, or no value in the "No <property>" column.
// - Status grouped by workflow group: the first option of the group.
// - Multi-select: the card leaves the column it came from and joins the
//   other one; its other values stay.
//
// A column for a value that is no longer an option takes no cards.
export function nextValueForMove( { field, elements = [], row, from, to } ) {
	if (
		! field ||
		! to ||
		from?.id === to.id ||
		! canDropInColumn( to, elements )
	) {
		return undefined;
	}

	if ( field.cortextFieldType === 'multiselect' ) {
		const current = field.getValue
			? field.getValue( { item: row } )
			: row?.meta?.[ field.id ];
		const values = ( Array.isArray( current ) ? current : [] ).filter(
			( value ) => value !== from?.value
		);
		if ( to.value !== null && ! values.includes( to.value ) ) {
			values.push( to.value );
		}
		return values;
	}

	if ( to.kind === 'group' ) {
		return firstOptionInGroup( elements, to.value );
	}
	return to.value;
}

function firstOptionInGroup( elements, group ) {
	return elements.find( ( option ) => option.group === group )?.value;
}

export function canDropInColumn( column, elements = [] ) {
	if ( column.kind === 'unknown' ) {
		return false;
	}
	if ( column.kind === 'group' ) {
		return firstOptionInGroup( elements, column.value ) !== undefined;
	}
	return true;
}
