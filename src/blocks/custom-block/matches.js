// Pairs the properties a block asks for with the ones a collection has, so it
// shows something right away. Only the required ones: the rest are extra
// information to hand over, so the person picks them.
export function matchProperties( properties, fields ) {
	const taken = new Set();
	const matches = {};
	properties.forEach( ( { key, types, required } ) => {
		const candidates = fields.filter(
			( field ) => types.includes( field.type ) && ! taken.has( field.id )
		);
		const field =
			candidates.find( ( { isStatus } ) => isStatus ) ?? candidates[ 0 ];
		if ( required && field ) {
			taken.add( field.id );
			matches[ key ] = field.id;
		}
	} );
	return matches;
}

export const missingProperties = ( properties, matches ) =>
	properties.filter( ( { key, required } ) => required && ! matches[ key ] );
