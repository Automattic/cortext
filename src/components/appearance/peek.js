import { updateAppearanceState } from '../../theming/appearanceStore';

// Nothing previews on hover: picking applies at once, and picking again
// undoes it. What shows is context: while the keyboard is on the controls
// of a side, light or dark, the app shows that side, in the palette in use,
// so tabbing through them shows what each one changes. Leaving waits a
// moment, so moving from one control of the side to the next doesn't flash
// the app back.
const UNPEEK_DELAY = 200;

const peek = { leave: null };

// Shows a side, or the one the mode picks for null.
export const previewSide = ( scheme ) =>
	updateAppearanceState( { previewScheme: scheme } );

export const stopPeeking = () => {
	clearTimeout( peek.leave );
};

// The handlers for the controls of a side.
export const peekAt = ( scheme ) => ( {
	onFocus: ( event ) => {
		// A click focuses too; only the keyboard shows the side.
		if ( ! event.target.matches( ':focus-visible' ) ) {
			return;
		}
		clearTimeout( peek.leave );
		previewSide( scheme );
	},
	onBlur: ( event ) => {
		if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
			clearTimeout( peek.leave );
			peek.leave = setTimeout( () => previewSide( null ), UNPEEK_DELAY );
		}
	},
} );
