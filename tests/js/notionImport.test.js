/**
 * Tests for `src/components/notionImport.js`: the start, tick and finish
 * loop that drives a Notion import.
 */

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import {
	extractCollections,
	extractPages,
	runImport,
} from '../../src/components/notionImport';

function job( overrides ) {
	return {
		job_id: 'job-1',
		document_id: 7,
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

		await expect(
			runImport( { data_source_ids: [ 'ds-1' ] }, onProgress )
		).rejects.toThrow(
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

		await expect(
			runImport( { data_source_ids: [ 'ds-1' ] } )
		).resolves.toMatchObject( {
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

		await expect(
			runImport( { data_source_ids: [ 'ds-1' ] } )
		).resolves.toMatchObject( {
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

		await expect(
			runImport( { data_source_ids: [ 'ds-1' ] } )
		).rejects.toThrow( 'Import stalled' );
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

		// The abandon request runs after the rejection, so let it finish.
		async function waitForCall( fn ) {
			for ( let i = 0; i < 200 && ! fn.mock.calls.length; i++ ) {
				await Promise.resolve();
			}
			expect( fn ).toHaveBeenCalled();
		}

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

		it( 'retries a start Notion rate-limits', async () => {
			let starts = 0;
			apiFetch.mockImplementation( ( { path } ) => {
				if ( path.endsWith( '/start' ) ) {
					starts += 1;
					return starts === 1
						? Promise.reject( {
								data: { status: 429, retry_after: 3 },
						  } )
						: Promise.resolve(
								job( { status: 'done', has_more: false } )
						  );
				}
				return Promise.resolve( { finished: true } );
			} );
			const onProgress = jest.fn();

			await expect(
				runImport( { data_source_ids: [ 'ds-1', 'ds-2' ] }, onProgress )
			).resolves.toMatchObject( { status: 'done' } );
			expect( starts ).toBe( 2 );
			expect( onProgress ).toHaveBeenCalledWith( { retryAfter: 3 } );
			expect( apiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
				data_source_ids: [ 'ds-1', 'ds-2' ],
			} );
		} );

		it( 'retries server errors and dropped connections', async () => {
			failTicks( 2, { code: 'fetch_error' } );
			await expect(
				runImport( { data_source_ids: [ 'ds-1' ] } )
			).resolves.toMatchObject( {
				status: 'done',
			} );

			failTicks( 5, { data: { status: 503 } } );
			await expect(
				runImport( { data_source_ids: [ 'ds-1' ] } )
			).resolves.toMatchObject( {
				status: 'done',
			} );
		} );

		it( 'gives up after five failures in a row', async () => {
			failTicks( 6, { data: { status: 502 }, message: 'Bad gateway' } );
			await expect(
				runImport( { data_source_ids: [ 'ds-1' ] } )
			).rejects.toMatchObject( {
				message: 'Bad gateway',
			} );
		} );

		it( 'tells the server it gave up, with why, and says when it has it', async () => {
			failTicks( 6, { data: { status: 502 }, message: 'Bad gateway' } );
			const onStopped = jest.fn();
			await expect(
				runImport( { data_source_id: 'ds-1' }, undefined, onStopped )
			).rejects.toMatchObject( { message: 'Bad gateway' } );

			await waitForCall( onStopped );
			expect( apiFetch.mock.calls.at( -1 )[ 0 ] ).toMatchObject( {
				path: '/cortext/v1/notion/import/job-1/finish',
				data: { message: 'Bad gateway' },
			} );
		} );

		it( 'waits out the lock of a tick that died before telling the server', async () => {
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
				// The lock holds for 60 s, answered every 2 s.
				return finishes <= 30
					? Promise.reject( {
							data: { status: 429, retry_after: 2 },
					  } )
					: Promise.resolve( { finished: true } );
			} );
			const onStopped = jest.fn();

			await expect(
				runImport( { data_source_id: 'ds-1' }, undefined, onStopped )
			).rejects.toMatchObject( { message: 'Notion said no.' } );

			await waitForCall( onStopped );
			expect( finishes ).toBe( 31 );
		} );

		it( 'does not retry errors that would fail again', async () => {
			failTicks( 1, {
				data: { status: 400 },
				message: 'Missing Notion connection token.',
			} );
			await expect(
				runImport( { data_source_ids: [ 'ds-1' ] } )
			).rejects.toMatchObject( {
				message: 'Missing Notion connection token.',
			} );
		} );
	} );
} );

describe( 'runImport for a page', () => {
	it( 'starts with the page id and keeps ticking through the pages phase', async () => {
		let ticks = 0;
		let startBody;
		apiFetch.mockImplementation( ( { path, data } ) => {
			if ( path.endsWith( '/start' ) ) {
				startBody = data;
				return Promise.resolve(
					job( { processed: 1, phase: 'pages' } )
				);
			}
			if ( path.endsWith( '/tick' ) ) {
				ticks += 1;
				// The pages phase can spend several ticks on one page
				// without creating anything new.
				return Promise.resolve(
					ticks < 4
						? job( { processed: 1, phase: 'pages' } )
						: job( {
								processed: 4,
								phase: 'content',
								content_done: 4,
								status: 'done',
								has_more: false,
						  } )
				);
			}
			return Promise.resolve( { finished: true } );
		} );

		await expect(
			runImport( { page_id: 'page-1' } )
		).resolves.toMatchObject( { status: 'done', processed: 4 } );
		expect( ticks ).toBe( 4 );
		expect( startBody ).toEqual( { page_id: 'page-1' } );
	} );
} );

describe( 'extractPages', () => {
	it( 'asks for the next batch until there is none', async () => {
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				path.includes( 'cursor=c2' )
					? { pages: [ { id: 'b' } ], next_cursor: null }
					: { pages: [ { id: 'a' } ], next_cursor: 'c2' }
			)
		);

		const onBatch = jest.fn();

		await expect( extractPages( onBatch ) ).resolves.toEqual( {
			pages: [ { id: 'a' }, { id: 'b' } ],
		} );
		// Every batch but the last shows what's in so far.
		expect( onBatch.mock.calls ).toEqual( [
			[ { pages: [ { id: 'a' } ] } ],
		] );
		expect( apiFetch.mock.calls.map( ( [ { path } ] ) => path ) ).toEqual( [
			'/cortext/v1/notion/pages',
			'/cortext/v1/notion/pages?cursor=c2',
		] );
	} );

	it( 'tries a failed batch again, also the first one', async () => {
		jest.useFakeTimers();
		let calls = 0;
		apiFetch.mockImplementation( ( { path } ) => {
			calls += 1;
			if ( calls === 1 ) {
				return Promise.reject( { data: { status: 502 } } );
			}
			if ( calls === 3 ) {
				return Promise.reject( {
					data: { status: 429, retry_after: 3 },
				} );
			}
			return Promise.resolve(
				path.includes( 'cursor=c2' )
					? { pages: [ { id: 'b' } ], next_cursor: null }
					: { pages: [ { id: 'a' } ], next_cursor: 'c2' }
			);
		} );

		const result = extractPages();
		await jest.runAllTimersAsync();

		await expect( result ).resolves.toEqual( {
			pages: [ { id: 'a' }, { id: 'b' } ],
		} );
		expect( calls ).toBe( 4 );
		jest.useRealTimers();
	} );

	it( 'gives up on errors that would fail again', async () => {
		apiFetch.mockRejectedValue( {
			data: { status: 401 },
			message: 'API token is invalid.',
		} );

		await expect( extractPages() ).rejects.toMatchObject( {
			message: 'API token is invalid.',
		} );
	} );
} );

describe( 'extractCollections', () => {
	it( 'tries again when Notion rate-limits the list', async () => {
		jest.useFakeTimers();
		apiFetch
			.mockRejectedValueOnce( { data: { status: 429, retry_after: 2 } } )
			.mockResolvedValueOnce( { collections: [ { id: 'tasks' } ] } );

		const result = extractCollections();
		await jest.runAllTimersAsync();

		await expect( result ).resolves.toEqual( {
			collections: [ { id: 'tasks' } ],
		} );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		jest.useRealTimers();
	} );
} );
