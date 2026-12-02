/**
 * Tests for `src/components/notionImport.js`: the start, tick and finish
 * loop that drives a Notion import.
 */

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { runImport } from '../../src/components/notionImport';

function job( overrides ) {
	return {
		job_id: 'job-1',
		collection_id: 7,
		processed: 0,
		phase: 'rows',
		content_done: 0,
		status: 'running',
		has_more: true,
		message: null,
		...overrides,
	};
}

beforeEach( () => {
	apiFetch.mockReset();
} );

describe( 'runImport', () => {
	it( 'rejects with the server message when a tick stops the job', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.endsWith( '/start' ) ) {
				return Promise.resolve( job() );
			}
			if ( path.endsWith( '/tick' ) ) {
				return Promise.resolve(
					job( {
						processed: 50,
						status: 'error',
						has_more: false,
						message:
							'The collection was archived, so the import stopped.',
					} )
				);
			}
			return Promise.resolve( { finished: true } );
		} );
		const onProgress = jest.fn();

		await expect( runImport( 'key', 'ds-1', onProgress ) ).rejects.toThrow(
			'The collection was archived, so the import stopped.'
		);

		expect( onProgress ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch.mock.calls.at( -1 )[ 0 ].path ).toBe(
			'/cortext/v1/notion/import/job-1/finish'
		);
	} );

	it( 'resolves with the final state when the import completes', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.endsWith( '/start' ) ) {
				return Promise.resolve( job() );
			}
			if ( path.endsWith( '/tick' ) ) {
				return Promise.resolve(
					job( { processed: 3, status: 'done', has_more: false } )
				);
			}
			return Promise.resolve( { finished: true } );
		} );

		await expect( runImport( 'key', 'ds-1' ) ).resolves.toMatchObject( {
			status: 'done',
			processed: 3,
		} );
	} );

	it( 'keeps ticking while one long page takes several content ticks', async () => {
		let ticks = 0;
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.endsWith( '/start' ) ) {
				return Promise.resolve( job() );
			}
			if ( path.endsWith( '/tick' ) ) {
				ticks += 1;
				return Promise.resolve(
					ticks < 4
						? job( { processed: 1, phase: 'content' } )
						: job( {
								processed: 1,
								phase: 'content',
								content_done: 1,
								status: 'done',
								has_more: false,
						  } )
				);
			}
			return Promise.resolve( { finished: true } );
		} );

		await expect( runImport( 'key', 'ds-1' ) ).resolves.toMatchObject( {
			status: 'done',
			content_done: 1,
		} );
		expect( ticks ).toBe( 4 );
	} );

	it( 'rejects when row ticks stop making progress', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.endsWith( '/start' ) ) {
				return Promise.resolve( job() );
			}
			return Promise.resolve( job() );
		} );

		await expect( runImport( 'key', 'ds-1' ) ).rejects.toThrow(
			'Import stalled'
		);
	} );

	describe( 'when a tick fails on the way', () => {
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

		function failTicks( times, error ) {
			let ticks = 0;
			apiFetch.mockImplementation( ( { path } ) => {
				if ( path.endsWith( '/start' ) ) {
					return Promise.resolve( job() );
				}
				if ( path.endsWith( '/tick' ) ) {
					ticks += 1;
					return ticks <= times
						? Promise.reject( error )
						: Promise.resolve(
								job( {
									processed: 1,
									status: 'done',
									has_more: false,
								} )
						  );
				}
				return Promise.resolve( { finished: true } );
			} );
		}

		it( 'retries server errors and dropped connections', async () => {
			failTicks( 2, { code: 'fetch_error' } );
			await expect( runImport( 'key', 'ds-1' ) ).resolves.toMatchObject( {
				status: 'done',
			} );

			failTicks( 5, { data: { status: 503 } } );
			await expect( runImport( 'key', 'ds-1' ) ).resolves.toMatchObject( {
				status: 'done',
			} );
		} );

		it( 'gives up after five failures in a row', async () => {
			failTicks( 6, { data: { status: 502 }, message: 'Bad gateway' } );
			await expect( runImport( 'key', 'ds-1' ) ).rejects.toMatchObject( {
				message: 'Bad gateway',
			} );
		} );

		it( 'tells the server it gave up, with why, before rejecting', async () => {
			failTicks( 6, { data: { status: 502 }, message: 'Bad gateway' } );
			await expect( runImport( 'key', 'ds-1' ) ).rejects.toMatchObject( {
				message: 'Bad gateway',
			} );

			expect( apiFetch.mock.calls.at( -1 )[ 0 ] ).toMatchObject( {
				path: '/cortext/v1/notion/import/job-1/finish',
				data: { message: 'Bad gateway' },
			} );
		} );

		it( 'waits for a tick the server is still running before giving up', async () => {
			let finishes = 0;
			apiFetch.mockImplementation( ( { path } ) => {
				if ( path.endsWith( '/start' ) ) {
					return Promise.resolve( job() );
				}
				if ( path.endsWith( '/tick' ) ) {
					return Promise.reject( {
						data: { status: 400 },
						message: 'Notion said no.',
					} );
				}
				finishes += 1;
				return finishes === 1
					? Promise.reject( {
							data: { status: 429, retry_after: 2 },
					  } )
					: Promise.resolve( { finished: true } );
			} );

			await expect( runImport( 'key', 'ds-1' ) ).rejects.toMatchObject( {
				message: 'Notion said no.',
			} );
			expect( finishes ).toBe( 2 );
		} );

		it( 'does not retry errors that would fail again', async () => {
			failTicks( 1, {
				data: { status: 400 },
				message: 'Missing Notion connection token.',
			} );
			await expect( runImport( 'key', 'ds-1' ) ).rejects.toMatchObject( {
				message: 'Missing Notion connection token.',
			} );
		} );
	} );
} );
