/**
 * Tests for `src/hooks/useNotifications.js`.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { doAction } from '@wordpress/hooks';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import {
	NotificationsProvider,
	useNotifications,
} from '../../../src/hooks/useNotifications';

function wrapper( { children } ) {
	return <NotificationsProvider>{ children }</NotificationsProvider>;
}

function notification( id, read = false ) {
	return {
		id,
		type: 'mention',
		read,
		created: '2026-12-08T10:00:00+00:00',
		actor: { id: 2, name: 'Jane', avatar: '' },
		document: { id: 7, title: 'Plan', path: 'plan-7' },
	};
}

beforeEach( () => {
	apiFetch.mockReset();
} );

describe( 'useNotifications', () => {
	it( 'loads the notifications on mount and counts the unread ones', async () => {
		apiFetch.mockResolvedValueOnce( {
			notifications: [ notification( 'a' ), notification( 'b', true ) ],
			unread_count: 1,
		} );

		const { result } = renderHook( () => useNotifications(), { wrapper } );

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/notifications',
		} );
		expect( result.current.unreadCount ).toBe( 1 );
	} );

	it( 'marks one read before the server answers', async () => {
		apiFetch.mockResolvedValueOnce( {
			notifications: [ notification( 'a' ) ],
			unread_count: 1,
		} );
		const { result } = renderHook( () => useNotifications(), { wrapper } );
		await waitFor( () => expect( result.current.unreadCount ).toBe( 1 ) );

		apiFetch.mockReturnValueOnce( new Promise( () => {} ) );
		act( () => {
			void result.current.markRead( 'a' );
		} );

		expect( result.current.unreadCount ).toBe( 0 );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/notifications/a/read',
			method: 'POST',
		} );
	} );

	it( 'reloads the notifications when marking one read fails', async () => {
		apiFetch.mockResolvedValueOnce( {
			notifications: [ notification( 'a' ) ],
			unread_count: 1,
		} );
		const { result } = renderHook( () => useNotifications(), { wrapper } );
		await waitFor( () => expect( result.current.unreadCount ).toBe( 1 ) );

		apiFetch.mockRejectedValueOnce( new Error( 'offline' ) );
		apiFetch.mockResolvedValueOnce( {
			notifications: [ notification( 'a' ) ],
			unread_count: 1,
		} );
		await act( () => result.current.markRead( 'a' ) );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/notifications',
		} );
		expect( result.current.unreadCount ).toBe( 1 );
	} );

	it( 'reloads the notifications each time it opens', async () => {
		apiFetch.mockResolvedValue( { notifications: [], unread_count: 0 } );
		const { result } = renderHook( () => useNotifications(), { wrapper } );
		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);

		await act( async () => result.current.setIsOpen( true ) );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'asks the heartbeat for the count and reloads when it changes', async () => {
		apiFetch.mockResolvedValueOnce( {
			notifications: [],
			unread_count: 0,
		} );
		const { result } = renderHook( () => useNotifications(), { wrapper } );
		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);

		const data = {};
		doAction( 'heartbeat.send', data );
		expect( data.cortext_notifications ).toBe( true );

		doAction( 'heartbeat.tick', {
			cortext_notifications: { unread_count: 0 },
		} );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		apiFetch.mockResolvedValueOnce( {
			notifications: [ notification( 'a' ) ],
			unread_count: 1,
		} );
		await act( async () => {
			doAction( 'heartbeat.tick', {
				cortext_notifications: { unread_count: 1 },
			} );
		} );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( result.current.unreadCount ).toBe( 1 );
	} );
} );
