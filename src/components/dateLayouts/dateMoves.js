// The values a calendar writes when a card moves to another day or a row is
// created on one.
import { joinDateRange, parseDateRange } from '../../utils/dateRange';
import { addDays, partsToValue, siteParts } from '../../utils/siteDay';

// A row moves on the calendar by changing its date, so the date has to be
// one people can edit: not Created or Last edited, a formula or a rollup.
export function canMoveOnCalendar( field ) {
	return Boolean( field ) && field.editable !== false;
}

// `value` moved by `days`. A range moves whole and keeps its length; a
// datetime keeps its time on the site's clock.
export function shiftDateValue( value, type, days ) {
	const range = parseDateRange( value );
	const shift = ( end ) => {
		const parts = siteParts( end, type );
		return parts
			? partsToValue( addDays( parts.day, days ), parts.time, type )
			: end;
	};
	if ( ! range ) {
		return value;
	}
	return joinDateRange(
		shift( range.start ),
		range.end ? shift( range.end ) : null
	);
}

// The value a row without a date takes when it lands on `day`, or that a
// row created on `day` starts with. A datetime starts at midnight on the
// site's clock.
export function dateValueForDay( day, type ) {
	return partsToValue( day, null, type );
}
