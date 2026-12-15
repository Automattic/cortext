import apiFetch from '@wordpress/api-fetch';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve() ),
} ) );

describe( 'countFeature', () => {
	let countFeature;

	beforeEach( () => {
		jest.isolateModules( () => {
			( { countFeature } = require( '../../src/usageStats' ) );
		} );
		apiFetch.mockClear();
	} );

	afterEach( () => {
		delete window.cortextSettings;
	} );

	it( 'sends nothing while sharing is off', () => {
		window.cortextSettings = { usageStats: { enabled: false } };
		countFeature( 'board' );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'skips features the server already counted today', () => {
		window.cortextSettings = {
			usageStats: { enabled: true, featuresToday: [ 'board' ] },
		};
		jest.isolateModules( () => {
			( { countFeature } = require( '../../src/usageStats' ) );
		} );

		countFeature( 'board' );
		countFeature( 'table' );

		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			feature: 'table',
		} );
	} );

	it( 'sends each feature once per page load', () => {
		window.cortextSettings = { usageStats: { enabled: true } };
		countFeature( 'board' );
		countFeature( 'board' );
		countFeature( 'formula' );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/usage-stats/count',
			method: 'POST',
			data: { feature: 'board' },
			keepalive: true,
		} );
	} );
} );
