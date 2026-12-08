// Pure tour logic: which step shows, and how progress changes.

export const EMPTY_TOUR = { off: false, done: [] };

export function normalizeTour( raw ) {
	return {
		off: raw?.off === true,
		done: Array.isArray( raw?.done ) ? raw.done : [],
	};
}

/**
 * Picks the step to show: the first one in registry order that isn't done,
 * belongs on the current screen and has its target on screen.
 *
 * Contextual steps wait for the welcome, the last step waits for every step
 * that isn't optional, and nothing shows while the tour is off or was hidden
 * on this screen.
 *
 * @param {Array}    steps       Step registry.
 * @param {Object}   tour        Saved progress, `{ off, done }`.
 * @param {Object}   context     Where the user is.
 * @param {Function} isAvailable Whether a step's target is on screen.
 * @return {Object|null} The step to show.
 */
export function pickStep( steps, tour, context, isAvailable ) {
	return (
		eligibleSteps( steps, tour, context ).find( ( step ) =>
			isAvailable( step )
		) ?? null
	);
}

/**
 * The steps that could show on this screen, in order, before looking for
 * their targets. With none, there's nothing to watch for here.
 *
 * @param {Array}  steps   Step registry.
 * @param {Object} tour    Saved progress, `{ off, done }`.
 * @param {Object} context Where the user is.
 * @return {Array} Steps that belong here and aren't done.
 */
export function eligibleSteps( steps, tour, context ) {
	if ( tour.off || context.hiddenAt === context.navigations ) {
		return [];
	}
	const welcomed = tour.done.includes( steps[ 0 ].id );
	const isPending = ( step ) => ! tour.done.includes( step.id );
	const restDone = ! steps.some(
		( step ) => ! step.last && ! step.optional && isPending( step )
	);
	return steps.filter(
		( step ) =>
			isPending( step ) &&
			( step.intro || welcomed ) &&
			( ! step.last || restDone ) &&
			step.when( context )
	);
}

// The intro step to go back to: the closest earlier intro step that is done.
export function previousIntroStep( steps, tour, step ) {
	if ( ! step?.intro ) {
		return null;
	}
	const earlier = steps.slice( 0, steps.indexOf( step ) ).reverse();
	return (
		earlier.find(
			( candidate ) =>
				candidate.intro && tour.done.includes( candidate.id )
		) ?? null
	);
}

export function completeStep( tour, id ) {
	return tour.done.includes( id )
		? tour
		: { ...tour, done: [ ...tour.done, id ] };
}

export function reopenStep( tour, id ) {
	return { ...tour, done: tour.done.filter( ( done ) => done !== id ) };
}
