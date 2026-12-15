import { updateAppearanceState } from '../../theming/appearanceStore';

// Nothing previews on hover: picking applies at once, and picking again
// undoes it. What shows is context: while you use the controls of a side,
// light or dark, the app shows that side, in the palette in use. It waits
// for the pointer to rest, so crossing the list on the way somewhere else
// doesn't flash the app; once showing, the next side shows at once, and
// leaving waits a moment, so moving across the gap doesn't flash it back
// either. Focus shows the side at once.
const PEEK_DELAY = 300;
const UNPEEK_DELAY = 200;

const peek = { isOn: false, enter: null, leave: null };

// Shows a side, or the one the mode picks for null.
export const previewSide = ( scheme ) =>
	updateAppearanceState( { previewScheme: scheme } );

const clearTimers = () => {
	clearTimeout( peek.enter );
	clearTimeout( peek.leave );
};

export const stopPeeking = () => {
	clearTimers();
	peek.isOn = false;
};

const showPeek = ( scheme ) => {
	clearTimers();
	peek.isOn = true;
	previewSide( scheme );
};

const enterPeek = ( scheme ) => {
	if ( peek.isOn ) {
		showPeek( scheme );
		return;
	}
	clearTimers();
	peek.enter = setTimeout( () => showPeek( scheme ), PEEK_DELAY );
};

const leavePeek = () => {
	clearTimers();
	peek.leave = setTimeout( () => {
		peek.isOn = false;
		previewSide( null );
	}, UNPEEK_DELAY );
};

// The handlers for the controls of a side.
export const peekAt = ( scheme ) => ( {
	onMouseEnter: () => enterPeek( scheme ),
	onMouseLeave: leavePeek,
	onFocus: () => showPeek( scheme ),
	onBlur: ( event ) => {
		if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
			leavePeek();
		}
	},
} );
