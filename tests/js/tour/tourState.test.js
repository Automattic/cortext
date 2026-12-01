import {
	completeStep,
	eligibleSteps,
	normalizeTour,
	pickStep,
	previousIntroStep,
	reopenStep,
} from '../../../src/tour/tourState';

const always = () => true;
const steps = [
	{ id: 'welcome', intro: true, when: always },
	{ id: 'demo', intro: true, when: ( { screen } ) => screen === 'empty' },
	{ id: 'look', intro: true, when: always },
	{ id: 'traits', when: ( { screen } ) => screen === 'traits' },
];
const fresh = { off: false, done: [] };
const here = { screen: 'document', navigations: 0, hiddenAt: null };

function pick( tour, context = here, isAvailable = always ) {
	return pickStep( steps, tour, context, isAvailable )?.id ?? null;
}

describe( 'pickStep', () => {
	it( 'starts with the welcome', () => {
		expect( pick( fresh ) ).toBe( 'welcome' );
	} );

	it( 'follows the registry order and skips steps for other screens', () => {
		expect( pick( { off: false, done: [ 'welcome' ] } ) ).toBe( 'look' );
		expect(
			pick(
				{ off: false, done: [ 'welcome' ] },
				{ ...here, screen: 'empty' }
			)
		).toBe( 'demo' );
	} );

	it( 'keeps contextual steps back until the welcome is done', () => {
		const onTraits = { ...here, screen: 'traits' };
		const unavailableIntro = ( step ) => ! step.intro;

		expect( pick( fresh, onTraits, unavailableIntro ) ).toBeNull();
		expect(
			pick( { off: false, done: [ 'welcome', 'look' ] }, onTraits )
		).toBe( 'traits' );
	} );

	it( 'skips a step whose target is not on screen', () => {
		expect(
			pick(
				{ off: false, done: [ 'welcome' ] },
				{ ...here, screen: 'traits' },
				( step ) => step.id !== 'look'
			)
		).toBe( 'traits' );
	} );

	it( 'shows nothing once every step for this screen is done', () => {
		expect(
			pick( { off: false, done: [ 'welcome', 'look' ] } )
		).toBeNull();
	} );

	it( 'shows nothing while the tour is off', () => {
		expect( pick( { off: true, done: [] } ) ).toBeNull();
	} );

	it( 'stays hidden on the screen it was hidden on and returns on the next', () => {
		expect(
			pick( fresh, { ...here, navigations: 2, hiddenAt: 2 } )
		).toBeNull();
		expect( pick( fresh, { ...here, navigations: 3, hiddenAt: 2 } ) ).toBe(
			'welcome'
		);
	} );
} );

describe( 'previousIntroStep', () => {
	it( 'goes back to the closest intro step that is done', () => {
		const tour = { off: false, done: [ 'welcome' ] };

		expect( previousIntroStep( steps, tour, steps[ 2 ] ) ).toBe(
			steps[ 0 ]
		);
	} );

	it( 'has nothing before the first step or for contextual steps', () => {
		const tour = { off: false, done: [ 'welcome', 'look' ] };

		expect( previousIntroStep( steps, fresh, steps[ 0 ] ) ).toBeNull();
		expect( previousIntroStep( steps, tour, steps[ 3 ] ) ).toBeNull();
	} );
} );

describe( 'progress', () => {
	it( 'completes a step once', () => {
		const tour = completeStep( fresh, 'welcome' );

		expect( tour.done ).toEqual( [ 'welcome' ] );
		expect( completeStep( tour, 'welcome' ) ).toBe( tour );
	} );

	it( 'reopens a step', () => {
		expect(
			reopenStep( { off: false, done: [ 'welcome', 'look' ] }, 'welcome' )
				.done
		).toEqual( [ 'look' ] );
	} );

	it( 'reads missing or malformed progress as a fresh tour', () => {
		expect( normalizeTour( undefined ) ).toEqual( fresh );
		expect( normalizeTour( { off: 'yes', done: 'welcome' } ) ).toEqual(
			fresh
		);
		expect( normalizeTour( { off: true, done: [ 'welcome' ] } ) ).toEqual( {
			off: true,
			done: [ 'welcome' ],
		} );
	} );
} );

describe( 'the last step', () => {
	const withEnd = [
		...steps,
		{ id: 'import', when: always, optional: true },
		{ id: 'end', last: true, when: always },
	];
	const pickEnd = ( done ) =>
		pickStep( withEnd, { off: false, done }, here, always )?.id ?? null;

	it( 'waits for every step that is not optional', () => {
		// Traits belongs to another screen, but it still holds the end back.
		expect( pickEnd( [ 'welcome', 'demo', 'look', 'import' ] ) ).toBeNull();
		expect(
			pickEnd( [ 'welcome', 'demo', 'look', 'import', 'traits' ] )
		).toBe( 'end' );
	} );

	it( 'shows without the optional steps', () => {
		expect(
			pickStep(
				withEnd,
				{ off: false, done: [ 'welcome', 'demo', 'look', 'traits' ] },
				here,
				( step ) => step.id !== 'import'
			)?.id
		).toBe( 'end' );
	} );
} );

describe( 'eligibleSteps', () => {
	it( 'lists only the steps that belong on this screen', () => {
		const ids = ( tour, context ) =>
			eligibleSteps( steps, tour, context ).map( ( step ) => step.id );

		expect( ids( { off: false, done: [ 'welcome' ] }, here ) ).toEqual( [
			'look',
		] );
		expect(
			ids( { off: false, done: [ 'welcome', 'look' ] }, here )
		).toEqual( [] );
		expect(
			ids(
				{ off: false, done: [ 'welcome', 'look' ] },
				{ ...here, screen: 'traits' }
			)
		).toEqual( [ 'traits' ] );
	} );

	it( 'has nothing while the tour is off or hidden on this screen', () => {
		expect( eligibleSteps( steps, { off: true, done: [] }, here ) ).toEqual(
			[]
		);
		expect(
			eligibleSteps( steps, fresh, { ...here, hiddenAt: 0 } )
		).toEqual( [] );
	} );
} );
