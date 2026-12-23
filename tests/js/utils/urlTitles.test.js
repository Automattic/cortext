import apiFetch from '@wordpress/api-fetch';

import {
	loadUrlTitle,
	readUrlTitle,
	subscribeToUrlTitles,
} from '../../../src/utils/urlTitles';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const URL = 'https://example.com/post';
const ANSWER = { url: URL, title: 'A post', icon: '', loaded: true };

describe( 'url titles', () => {
	it( 'reads the title of one link and tells what shows it', async () => {
		const listener = jest.fn();
		const unsubscribe = subscribeToUrlTitles( listener );
		apiFetch.mockResolvedValueOnce( ANSWER );

		await expect( loadUrlTitle( 1, 'field-7' ) ).resolves.toBe( true );
		unsubscribe();

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/url-titles',
			method: 'POST',
			data: { row: 1, field: 7 },
		} );
		expect( listener ).toHaveBeenCalledTimes( 1 );
		expect( readUrlTitle( 1, 'field-7', URL ).title ).toBe( 'A post' );
		expect(
			readUrlTitle( 1, 'field-7', 'https://example.com/other' )
		).toBeNull();
	} );

	it( 'keeps the title when the page gives none or the request fails', async () => {
		apiFetch.mockResolvedValueOnce( ANSWER );
		await loadUrlTitle( 2, 'field-7' );

		apiFetch.mockResolvedValueOnce( {
			...ANSWER,
			title: '',
			loaded: false,
		} );
		await expect( loadUrlTitle( 2, 'field-7' ) ).resolves.toBe( false );
		apiFetch.mockRejectedValueOnce( new Error( 'offline' ) );
		await expect( loadUrlTitle( 2, 'field-7' ) ).resolves.toBe( false );

		expect( readUrlTitle( 2, 'field-7', URL ).title ).toBe( 'A post' );
	} );
} );
