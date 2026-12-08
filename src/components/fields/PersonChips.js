import './PersonChips.scss';

// Rows carry person values as `{ id, name, avatar }`. Anything else (a stale
// save, a bare ID) is dropped rather than shown as a number.
export function peopleFromValue( value ) {
	return ( Array.isArray( value ) ? value : [ value ] ).filter(
		( person ) => person && typeof person === 'object' && person.id
	);
}

export function PersonChip( { person } ) {
	return (
		<span className="cortext-person-chip">
			{ person.avatar ? (
				<img
					className="cortext-person-chip__avatar"
					src={ person.avatar }
					alt=""
				/>
			) : (
				<span
					className="cortext-person-chip__avatar"
					aria-hidden="true"
				/>
			) }
			<span className="cortext-person-chip__name">{ person.name }</span>
		</span>
	);
}

export default function PersonChips( { people } ) {
	return (
		<span className="cortext-chips cortext-person-chips">
			{ people.map( ( person ) => (
				<PersonChip key={ person.id } person={ person } />
			) ) }
		</span>
	);
}
