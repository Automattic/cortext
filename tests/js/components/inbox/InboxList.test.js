/**
 * Tests for `src/components/inbox/InboxList.js`.
 */

import { fireEvent, render, screen } from '@testing-library/react';

const mockNavigate = jest.fn();
const mockMarkRead = jest.fn();
const mockMarkAllRead = jest.fn();
let mockInbox = {};

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '../../../../src/hooks/useInbox', () => ( {
	useInbox: () => mockInbox,
} ) );

import InboxList from '../../../../src/components/inbox/InboxList';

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
	mockInbox = {
		notifications: [],
		unreadCount: 0,
		hasResolved: true,
		error: null,
		markRead: mockMarkRead,
		markAllRead: mockMarkAllRead,
	};
} );

describe( 'InboxList', () => {
	it( 'says so when there are no mentions yet', () => {
		render( <InboxList /> );

		expect( screen.getByText( 'No mentions yet.' ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Mark all as read' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'opens the document and marks the notification read', () => {
		const onNavigate = jest.fn();
		mockInbox.notifications = [ notification() ];
		mockInbox.unreadCount = 1;

		render( <InboxList onNavigate={ onNavigate } /> );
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
		mockInbox.notifications = [
			notification( {
				document: { id: 8, title: 'Array<T> notes', path: 'a-8' },
			} ),
		];

		render( <InboxList /> );

		expect(
			screen.getByRole( 'button', {
				name: /Jane Doe mentioned you in Array<T> notes/,
			} )
		).toBeInTheDocument();
	} );

	it( 'does not mark a read notification again', () => {
		mockInbox.notifications = [ notification( { read: true } ) ];

		render( <InboxList /> );
		fireEvent.click(
			screen.getByRole( 'button', { name: /mentioned you/ } )
		);

		expect( mockMarkRead ).not.toHaveBeenCalled();
		expect( mockNavigate ).toHaveBeenCalled();
	} );

	it( 'marks everything read', () => {
		mockInbox.notifications = [ notification() ];
		mockInbox.unreadCount = 1;

		render( <InboxList /> );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Mark all as read' } )
		);

		expect( mockMarkAllRead ).toHaveBeenCalled();
	} );
} );
