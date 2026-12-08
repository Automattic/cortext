/**
 * Tests for `src/utils/tickLoop.js`: the retries and the tick loop imports
 * and synced collection syncs share.
 */

import { retryWait, tickUntilDone } from '../../../src/utils/tickLoop';

describe( 'retryWait', () => {
	it( 'waits as long as a rate limit asks, within a minute', () => {
		expect(
			retryWait( { data: { status: 429, retry_after: 3 } }, 0 )
		).toBe( 3 );
		expect(
			retryWait( { data: { status: 429, retry_after: 600 } }, 0 )
		).toBe( 60 );
		expect( retryWait( { data: { status: 429 } }, 0 ) ).toBe( 1 );
	} );

	it( 'backs off on server errors and dropped connections', () => {
		expect( retryWait( { data: { status: 503 } }, 0 ) ).toBe( 2 );
		expect( retryWait( { data: { status: 502 } }, 2 ) ).toBe( 8 );
		expect( retryWait( { code: 'fetch_error' }, 4 ) ).toBe( 32 );
	} );

	it( 'gives up after five failures in a row, or on errors that would fail again', () => {
		expect( retryWait( { data: { status: 500 } }, 5 ) ).toBeNull();
		expect( retryWait( { data: { status: 400 } }, 0 ) ).toBeNull();
		expect( retryWait( { data: { status: 409 } }, 0 ) ).toBeNull();
	} );
} );

describe( 'tickUntilDone', () => {
	beforeEach( () => {
		// Skip the waits between retries.
		jest.spyOn( global, 'setTimeout' ).mockImplementation( ( fn ) => {
			fn();
			return 0;
		} );
	} );

	afterEach( () => {
		global.setTimeout.mockRestore();
	} );

	const isDone = ( state ) => state.done;

	it( 'ticks until the state says it is done', async () => {
		const tick = jest
			.fn()
			.mockResolvedValueOnce( { done: false, n: 1 } )
			.mockResolvedValueOnce( { done: true, n: 2 } );
		const onTick = jest.fn();

		await expect(
			tickUntilDone( { done: false, n: 0 }, { tick, isDone, onTick } )
		).resolves.toEqual( { done: true, n: 2 } );
		expect( tick ).toHaveBeenCalledTimes( 2 );
		expect( onTick ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'waits out a rate limit without counting it as a failure', async () => {
		const tick = jest.fn();
		for ( let i = 0; i < 7; i++ ) {
			tick.mockRejectedValueOnce( {
				data: { status: 429, retry_after: 2 },
			} );
		}
		tick.mockResolvedValueOnce( { done: true } );
		const onWait = jest.fn();

		await expect(
			tickUntilDone( { done: false }, { tick, isDone, onWait } )
		).resolves.toEqual( { done: true } );
		expect( onWait ).toHaveBeenCalledWith( 2, { done: false } );
		expect( onWait ).toHaveBeenCalledWith( 0, { done: false } );
	} );

	it( 'backs off on server errors and gives up after five in a row', async () => {
		const tick = jest
			.fn()
			.mockRejectedValue( { data: { status: 502 }, message: 'Bad' } );
		const onWait = jest.fn();

		await expect(
			tickUntilDone( { done: false }, { tick, isDone, onWait } )
		).rejects.toMatchObject( { message: 'Bad' } );
		expect( tick ).toHaveBeenCalledTimes( 6 );
		expect(
			onWait.mock.calls
				.map( ( [ wait ] ) => wait )
				.filter( ( wait ) => wait > 0 )
		).toEqual( [ 2, 4, 8, 16, 32 ] );
	} );

	it( 'fails right away on errors that would fail again', async () => {
		const tick = jest
			.fn()
			.mockRejectedValue( { data: { status: 409 }, message: 'Gone' } );

		await expect(
			tickUntilDone( { done: false }, { tick, isDone } )
		).rejects.toMatchObject( { message: 'Gone' } );
		expect( tick ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'fails when ticks stop making progress twice in a row', async () => {
		const tick = jest.fn().mockResolvedValue( { done: false, n: 1 } );

		await expect(
			tickUntilDone(
				{ done: false, n: 1 },
				{
					tick,
					isDone,
					isStalled: ( next, previous ) => next.n === previous.n,
					stallMessage: 'Stuck',
				}
			)
		).rejects.toThrow( 'Stuck' );
		expect( tick ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'forgives one tick without progress', async () => {
		const tick = jest
			.fn()
			.mockResolvedValueOnce( { done: false, n: 1 } )
			.mockResolvedValueOnce( { done: false, n: 2 } )
			.mockResolvedValueOnce( { done: false, n: 2 } )
			.mockResolvedValueOnce( { done: true, n: 3 } );

		await expect(
			tickUntilDone(
				{ done: false, n: 1 },
				{
					tick,
					isDone,
					isStalled: ( next, previous ) => next.n === previous.n,
				}
			)
		).resolves.toEqual( { done: true, n: 3 } );
	} );

	it( 'stops on an answer `check` rejects, without retrying it', async () => {
		const tick = jest
			.fn()
			.mockResolvedValue( { done: false, error: 'Archived' } );

		await expect(
			tickUntilDone(
				{ done: false },
				{
					tick,
					isDone,
					check: ( next ) => {
						if ( next.error ) {
							throw new Error( next.error );
						}
					},
				}
			)
		).rejects.toThrow( 'Archived' );
		expect( tick ).toHaveBeenCalledTimes( 1 );
	} );
} );
