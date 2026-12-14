import { updateAppearanceState } from '../../theming/appearanceStore';

// While you choose colors, what you rest on shows in the whole app: a
// palette, one of its versions or accents, or a side of a mix. The preview
// waits for the pointer to rest, so crossing the list on the way somewhere
// else doesn't flash the app; once previewing, the next thing previews at
// once, and leaving waits a moment, so moving across the gap to the next
// one doesn't flash it back either. Focus previews at once. The preview
// goes back to what's in use when you leave, whether you picked or not.
const PEEK_DELAY = 300;
const UNPEEK_DELAY = 200;

const peek = { isOn: false, enter: null, leave: null };

// Shows a side, with a palette in place of the one in use, or nothing
// in place of either.
export const previewSide = ( scheme, palette ) =>
	updateAppearanceState( {
		previewScheme: scheme,
		previewPalettes: palette ? { [ scheme ]: palette } : {},
	} );

const clearTimers = () => {
	clearTimeout( peek.enter );
	clearTimeout( peek.leave );
};

export const stopPeeking = () => {
	clearTimers();
	peek.isOn = false;
};

const showPeek = ( scheme, palette ) => {
	clearTimers();
	peek.isOn = true;
	previewSide( scheme, palette );
};

export const enterPeek = ( scheme, palette ) => {
	if ( peek.isOn ) {
		showPeek( scheme, palette );
		return;
	}
	clearTimers();
	peek.enter = setTimeout( () => showPeek( scheme, palette ), PEEK_DELAY );
};

export const leavePeek = () => {
	clearTimers();
	peek.leave = setTimeout( () => {
		peek.isOn = false;
		previewSide( null );
	}, UNPEEK_DELAY );
};

export const focusPeek = showPeek;

// The handlers for something that previews a palette on a side.
export const peekAt = ( scheme, palette ) => ( {
	onMouseEnter: () => enterPeek( scheme, palette ),
	onMouseLeave: leavePeek,
	onFocus: () => focusPeek( scheme, palette ),
	onBlur: ( event ) => {
		if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
			leavePeek();
		}
	},
} );
