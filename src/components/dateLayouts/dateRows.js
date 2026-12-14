// Where a row sits in time on a calendar or a timeline: the days its date
// property covers on the site's clock.
import { parseDateRange } from '../../utils/dateRange';
import { addDays, siteParts } from '../../utils/siteDay';

// The types a layout can place rows in time by.
const DATE_TYPES = [ 'date', 'datetime' ];

export function isDateField( field ) {
	return DATE_TYPES.includes( field?.type );
}

// Whether a date property holds days or moments. Published pages give both
// kinds the DataViews type `datetime`, so the property's own type decides.
export function dateFieldType( field ) {
	return DATE_TYPES.includes( field?.cortextFieldType )
		? field.cortextFieldType
		: field?.type;
}

// The view's date property, or the first one that can be edited, or the
// first one at all (Created is always there).
export function resolveDateField( fields, dateFieldId ) {
	const dateFields = fields.filter( isDateField );
	return (
		dateFields.find( ( field ) => field.id === dateFieldId ) ??
		dateFields.find( ( field ) => field.editable !== false ) ??
		dateFields[ 0 ] ??
		null
	);
}

// The days a row covers, `{ start, end, time, endTime, hasEnd }`, or null
// without a date. `time` is the start's time on the site's clock, for
// datetimes, `endTime` the end's when it's on the same day, and `hasEnd`
// whether the date has an end at all. With
// `endField`, the range ends on that property's date, or its own end when
// it has one; otherwise it ends on `field`'s own end. An end before the
// start counts as the start.
export function rowDays( row, field, endField = null ) {
	const type = dateFieldType( field );
	const range = parseDateRange( field.getValue?.( { item: row } ) );
	const start = siteParts( range?.start, type );
	if ( ! start ) {
		return null;
	}
	let end = siteParts( range.end, type );
	if ( endField ) {
		const endRange = parseDateRange( endField.getValue?.( { item: row } ) );
		end = siteParts(
			endRange?.end ?? endRange?.start,
			dateFieldType( endField )
		);
	}
	// A range that ends at midnight ends on the day before, unless it starts
	// at midnight too: that's how whole days are written on a Date and time
	// property, and they keep their last day.
	if (
		end?.time === '00:00' &&
		start.time !== '00:00' &&
		end.day > start.day
	) {
		end = { day: addDays( end.day, -1 ), time: '24:00' };
	}
	const endsLater = end && end.day > start.day;
	// Midnight with no end is a day without a time, which is how a row
	// starts when it's created on a day.
	const isWholeDay = ! end && start.time === '00:00';
	return {
		start: start.day,
		end: endsLater ? end.day : start.day,
		time: isWholeDay ? null : start.time,
		// The end's time, when it ends on the start's day.
		endTime: end?.day === start.day ? end.time : null,
		hasEnd: Boolean( end ),
	};
}

// The view's end property for a timeline, when it has one other than its
// date property.
export function resolveEndField( fields, endFieldId, dateField ) {
	if ( ! endFieldId || endFieldId === dateField?.id ) {
		return null;
	}
	return (
		fields.find(
			( field ) => field.id === endFieldId && isDateField( field )
		) ?? null
	);
}
