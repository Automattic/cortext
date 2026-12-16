import { updateAppearanceState } from '../../theming/appearanceStore';

// Nothing previews on hover, so crossing the list on the way somewhere else
// doesn't flash the app. What shows is context: while you use the controls
// of a side, light or dark, pressing one or reaching it with the keyboard,
// the app shows that side in the palette in use, so picking a dark palette
// while the app is light shows what you picked. Leaving waits a moment, so
// moving from one control of the side to the next doesn't flash it back.
const UNPEEK_DELAY = 200;

const peek = { leave: null, byPointer: false };

// Shows a side, or the one the mode picks for null.
export const previewSide = ( scheme ) =>
	updateAppearanceState( { previewScheme: scheme } );

export const stopPeeking = () => {
	clearTimeout( peek.leave );
	peek.byPointer = false;
};

const show = ( scheme, byPointer ) => {
	clearTimeout( peek.leave );
	peek.byPointer = byPointer;
	previewSide( scheme );
};

const leave = () => {
	clearTimeout( peek.leave );
	peek.byPointer = false;
	peek.leave = setTimeout( () => previewSide( null ), UNPEEK_DELAY );
};

// The handlers for the controls of a side.
export const peekAt = ( scheme ) => ( {
	onPointerDown: () => show( scheme, true ),
	// Only a press shows the side for the pointer, so only leaving after one
	// hides it again; keyboard focus elsewhere keeps its own side.
	onPointerLeave: () => {
		if ( peek.byPointer ) {
			leave();
		}
	},
	onFocus: ( event ) => {
		// A click focuses too, after its press already showed the side.
		if ( event.target.matches( ':focus-visible' ) ) {
			show( scheme, false );
		}
	},
	onBlur: ( event ) => {
		if (
			! peek.byPointer &&
			! event.currentTarget.contains( event.relatedTarget )
		) {
			leave();
		}
	},
} );
