import { toRecordId } from '../hooks/fieldIds';

// People without an account on the site (guests) sit next to a person
// property's user IDs in the row's meta, under `person-guests-<id>`, as a
// JSON list of `{ name, email? }`.
export function personGuestsKey( fieldId ) {
	return `person-guests-${ toRecordId( fieldId ) }`;
}

// A person value picked in the editor carries users and guests together
// until it's saved, so both are written in one request.
export function isPersonValue( value ) {
	return (
		value !== null &&
		typeof value === 'object' &&
		! Array.isArray( value ) &&
		Array.isArray( value.users ) &&
		Array.isArray( value.guests )
	);
}

export function personMeta( fieldId, value ) {
	return {
		[ fieldId ]: value.users,
		// `null` deletes the meta, so rows without guests keep no empty value.
		[ personGuestsKey( fieldId ) ]:
			value.guests.length > 0 ? JSON.stringify( value.guests ) : null,
	};
}
