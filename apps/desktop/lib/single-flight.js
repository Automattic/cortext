function createSingleFlight( task ) {
	let inFlight = null;

	return ( ...args ) => {
		if ( inFlight ) {
			return inFlight;
		}

		const current = Promise.resolve().then( () => task( ...args ) );
		inFlight = current;
		const clear = () => {
			if ( inFlight === current ) {
				inFlight = null;
			}
		};
		current.then( clear, clear );
		return current;
	};
}

module.exports = { createSingleFlight };
