import './PersonChips.scss';

// Rows carry person values as `{ id, name, avatar }`, and people without an
// account on the site (guests) as `{ id: 0, guest: true, name }`. Anything
// else (a stale save, a bare ID) is dropped rather than shown as a number.
export function peopleFromValue( value ) {
	return ( Array.isArray( value ) ? value : [ value ] ).filter(
		( person ) =>
			person &&
			typeof person === 'object' &&
			( person.id || ( person.guest && person.name ) )
	);
}

// Guests have no ID, so their key is their place in the list and name.
export function personKey( person, index ) {
	return person.guest ? `guest-${ index }-${ person.name }` : person.id;
}

// "Rosa Ortega" → "RO". Guests have no avatar, so their initials stand in.
export function initials( name ) {
	return String( name ?? '' )
		.trim()
		.split( /\s+/ )
		.slice( 0, 2 )
		.map( ( word ) => Array.from( word )[ 0 ] ?? '' )
		.join( '' )
		.toLocaleUpperCase();
}

export function InitialsAvatar( { name } ) {
	return (
		<span
			className="cortext-person-chip__avatar cortext-person-chip__avatar--initials"
			aria-hidden="true"
		>
			{ initials( name ) }
		</span>
	);
}

function Avatar( { person } ) {
	if ( person.avatar ) {
		return (
			<img
				className="cortext-person-chip__avatar"
				src={ person.avatar }
				alt=""
			/>
		);
	}
	if ( person.guest ) {
		return <InitialsAvatar name={ person.name } />;
	}
	return <span className="cortext-person-chip__avatar" aria-hidden="true" />;
}

export function PersonChip( { person } ) {
	return (
		<span className="cortext-person-chip">
			<Avatar person={ person } />
			<span className="cortext-person-chip__name">{ person.name }</span>
		</span>
	);
}

export default function PersonChips( { people } ) {
	return (
		<span className="cortext-chips cortext-person-chips">
			{ people.map( ( person, index ) => (
				<PersonChip
					key={ personKey( person, index ) }
					person={ person }
				/>
			) ) }
		</span>
	);
}
