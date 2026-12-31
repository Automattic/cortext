/**
 * Tests for `src/components/notifications/NotificationsList.js`.
 */

import { fireEvent, render, screen } from '@testing-library/react';

const mockNavigate = jest.fn();
const mockMarkRead = jest.fn();
const mockMarkAllRead = jest.fn();
let mockNotifications = {};

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '../../../../src/hooks/useNotifications', () => ( {
	useNotifications: () => mockNotifications,
} ) );

import NotificationsList from '../../../../src/components/notifications/NotificationsList';

function notification( overrides = {} ) {
	return {
		id: 'a',
		type: 'mention',
		read: false,
		created: new Date().toISOString(),
		actor: { id: 2, name: 'Jane Doe', avatar: '' },
		document: { id: 7, title: 'Launch plan', path: 'launch-plan-7' },
		...overrides,
	};
}

beforeEach( () => {
	mockNavigate.mockReset();
	mockMarkRead.mockReset();
	mockMarkAllRead.mockReset();
	mockNotifications = {
		notifications: [],
		unreadCount: 0,
		hasResolved: true,
		error: null,
		markRead: mockMarkRead,
		markAllRead: mockMarkAllRead,
	};
} );

describe( 'NotificationsList', () => {
	it( 'says so when there are no mentions yet', () => {
		render( <NotificationsList /> );

		expect( screen.getByText( 'No mentions yet.' ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Mark all as read' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'opens the document and marks the notification read', () => {
		const onNavigate = jest.fn();
		mockNotifications.notifications = [ notification() ];
		mockNotifications.unreadCount = 1;

		render( <NotificationsList onNavigate={ onNavigate } /> );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: /Jane Doe mentioned you in Launch plan/,
			} )
		);

		expect( mockMarkRead ).toHaveBeenCalledWith( 'a' );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'launch-plan-7' },
		} );
		expect( onNavigate ).toHaveBeenCalled();
	} );

	it( 'keeps angle brackets in a title as text', () => {
		mockNotifications.notifications = [
			notification( {
				document: { id: 8, title: 'Array<T> notes', path: 'a-8' },
			} ),
		];

		render( <NotificationsList /> );

		expect(
			screen.getByRole( 'button', {
				name: /Jane Doe mentioned you in Array<T> notes/,
			} )
		).toBeInTheDocument();
	} );

	it( 'does not mark a read notification again', () => {
		mockNotifications.notifications = [ notification( { read: true } ) ];

		render( <NotificationsList /> );
		fireEvent.click(
			screen.getByRole( 'button', { name: /mentioned you/ } )
		);

		expect( mockMarkRead ).not.toHaveBeenCalled();
		expect( mockNavigate ).toHaveBeenCalled();
	} );

	it( 'marks everything read', () => {
		mockNotifications.notifications = [ notification() ];
		mockNotifications.unreadCount = 1;

		render( <NotificationsList /> );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Mark all as read' } )
		);

		expect( mockMarkAllRead ).toHaveBeenCalled();
	} );
} );
