import { act, render } from '@testing-library/react';

let mockIsOpen = false;

jest.mock( '../../../../src/hooks/useNotifications', () => ( {
	useNotifications: () => ( {
		unreadCount: 0,
		isOpen: mockIsOpen,
		setIsOpen: jest.fn(),
	} ),
} ) );
jest.mock(
	'../../../../src/components/notifications/NotificationsList',
	() => ( {
		__esModule: true,
		default: () => null,
	} )
);

import NotificationsButton from '../../../../src/components/notifications/NotificationsButton';

describe( 'NotificationsButton', () => {
	it.each( [
		[ 'opens the drawer with the notifications', true, true, 1 ],
		[ 'leaves the drawer closed until then', false, true, 0 ],
		[ 'does nothing without a drawer', true, false, 0 ],
	] )( '%s', async ( name, isOpen, isDrawer, times ) => {
		mockIsOpen = isOpen;
		const open = jest.fn();

		render(
			<NotificationsButton
				collapsed={ false }
				drawer={ { isDrawer, open } }
			/>
		);

		// The popover finds its place a moment after opening.
		await act( async () => {} );

		expect( open ).toHaveBeenCalledTimes( times );
	} );
} );
