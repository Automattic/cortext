import apiFetch from '@wordpress/api-fetch';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import { getTourProgress } from '../settings';
import STEPS from './steps';
import { completeStep, EMPTY_TOUR, reopenStep } from './tourState';

const noop = () => {};

const TourContext = createContext( {
	tour: { ...EMPTY_TOUR, off: true },
	round: 0,
	complete: noop,
	reopen: noop,
	skip: noop,
	restart: noop,
} );

export function useTour() {
	return useContext( TourContext );
}

// Holds the tour progress of the current user. It starts from the progress
// sent with the page and saves every change to the account.
export function TourProvider( { children } ) {
	const [ tour, setTour ] = useState( getTourProgress );
	const tourRef = useRef( tour );
	const writeChainRef = useRef( Promise.resolve() );

	const update = useCallback( ( change ) => {
		const next = change( tourRef.current );
		if ( next === tourRef.current ) {
			return;
		}
		tourRef.current = next;
		setTour( next );
		// `keepalive` lets the save finish when the page is left right after,
		// as it is when demo content reloads it.
		const write = () =>
			apiFetch( {
				path: '/cortext/v1/tour',
				method: 'PUT',
				data: next,
				keepalive: true,
			} );
		// Progress the server missed is shown again on the next visit, so a
		// failed save needs no error of its own.
		writeChainRef.current = writeChainRef.current
			.then( write )
			.catch( noop );
	}, [] );

	const complete = useCallback(
		( id ) => update( ( current ) => completeStep( current, id ) ),
		[ update ]
	);
	const reopen = useCallback(
		( id ) => update( ( current ) => reopenStep( current, id ) ),
		[ update ]
	);
	const skip = useCallback(
		() => update( ( current ) => ( { ...current, off: true } ) ),
		[ update ]
	);
	// Counts the times the tour starts over, so anything hidden for the
	// current screen shows again too.
	const [ round, setRound ] = useState( 0 );
	const restart = useCallback( () => {
		update( () => ( { ...EMPTY_TOUR } ) );
		setRound( ( count ) => count + 1 );
	}, [ update ] );

	// Doing what a step points at finishes it, whether or not it is showing.
	useEffect( () => {
		if ( tour.off ) {
			return undefined;
		}
		const pending = STEPS.filter(
			( step ) => step.completeOn && ! tour.done.includes( step.id )
		);
		const listeners = pending.map( ( step ) => {
			const listener = () => complete( step.id );
			window.addEventListener( step.completeOn, listener );
			return [ step.completeOn, listener ];
		} );
		return () =>
			listeners.forEach( ( [ name, listener ] ) =>
				window.removeEventListener( name, listener )
			);
	}, [ tour, complete ] );

	const value = useMemo(
		() => ( { tour, round, complete, reopen, skip, restart } ),
		[ tour, round, complete, reopen, skip, restart ]
	);

	return (
		<TourContext.Provider value={ value }>
			{ children }
		</TourContext.Provider>
	);
}
