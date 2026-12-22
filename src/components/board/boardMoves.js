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

// The neighbors a card takes when it lands at `index` among a column's
// cards, in the shape the reorder endpoint expects: `after_id` is the card
// above it, `before_id` the card below. `index` counts the column's cards as
// they are shown, the moving card included when it is already there. Returns
// null when the card would stay where it is or the column has no other cards.
export function neighborsForDrop( columnRows, rowId, index ) {
	const currentIndex = columnRows.findIndex( ( row ) => row.id === rowId );
	if (
		currentIndex !== -1 &&
		( index === currentIndex || index === currentIndex + 1 )
	) {
		return null;
	}

	const others = columnRows.filter( ( row ) => row.id !== rowId );
	const position = Math.min(
		others.length,
		currentIndex !== -1 && index > currentIndex ? index - 1 : index
	);
	const above = others[ position - 1 ];
	const below = others[ position ];
	if ( ! above && ! below ) {
		return null;
	}
	return {
		after_id: above ? above.id : null,
		before_id: below ? below.id : null,
	};
}

// Where the dragged card would end up: the column, and its index among the
// column's other cards. With no landing, or one that leaves the card where it
// is, that is the card's own place. On a sorted board the card keeps its
// place in the view's order, so its index comes from `rows`.
export function cardPlacement( {
	activeCard,
	landing,
	rows,
	canPlaceByHand,
	elements,
} ) {
	const { row, column: from } = activeCard;
	const own = {
		columnId: from.id,
		index: from.rows.findIndex( ( item ) => item.id === row.id ),
	};
	const to = landing?.column;
	if ( ! to || ! canDropInColumn( to, elements ) ) {
		return own;
	}
	if ( canPlaceByHand ) {
		if (
			to.id === from.id &&
			! neighborsForDrop( to.rows, row.id, landing.index )
		) {
			return own;
		}
		// Only the dragged card is hidden. A multi-select row's copy in
		// another column stays, so it still counts there.
		if ( to.id !== from.id ) {
			return { columnId: to.id, index: landing.index };
		}
		return {
			columnId: to.id,
			index:
				landing.index > own.index ? landing.index - 1 : landing.index,
		};
	}
	if ( to.id === from.id ) {
		return own;
	}
	const order = new Map( rows.map( ( item, index ) => [ item.id, index ] ) );
	const rank = order.get( row.id );
	return {
		columnId: to.id,
		index: to.rows.filter(
			( item ) => item.id !== row.id && order.get( item.id ) < rank
		).length,
	};
}

// Moves a row next to its new neighbors in a list of rows, the way the
// reorder endpoint moves it in the collection's manual order.
export function placeRow(
	rows,
	rowId,
	{ before_id: beforeId, after_id: afterId }
) {
	const row = rows.find( ( item ) => item.id === rowId );
	if ( ! row ) {
		return rows;
	}
	const others = rows.filter( ( item ) => item.id !== rowId );
	let index = others.findIndex( ( item ) => item.id === beforeId );
	if ( index === -1 ) {
		const afterIndex = others.findIndex( ( item ) => item.id === afterId );
		index = afterIndex === -1 ? others.length : afterIndex + 1;
	}
	return [ ...others.slice( 0, index ), row, ...others.slice( index ) ];
}

// The value a row created in a column starts with, or `undefined` when the
// column gives it none.
export function valueForNewRow( { field, elements, column } ) {
	const value = nextValueForMove( {
		field,
		elements,
		row: {},
		from: null,
		to: column,
	} );
	if ( value === null || ( Array.isArray( value ) && value.length === 0 ) ) {
		return undefined;
	}
	return value;
}
