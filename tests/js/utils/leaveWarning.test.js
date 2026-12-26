/**
 * Tests for `src/utils/leaveWarning.js`.
 */
import { warnBeforeLeaving } from '../../../src/utils/leaveWarning';

const leavingWarns = () => {
	const event = new window.Event( 'beforeunload', { cancelable: true } );
	window.dispatchEvent( event );
	return event.defaultPrevented;
};

it( 'warns until everything that asked for it is done', () => {
	expect( leavingWarns() ).toBe( false );

	const firstDone = warnBeforeLeaving();
	const secondDone = warnBeforeLeaving();
	expect( leavingWarns() ).toBe( true );

	firstDone();
	firstDone();
	expect( leavingWarns() ).toBe( true );

	secondDone();
	expect( leavingWarns() ).toBe( false );
} );
