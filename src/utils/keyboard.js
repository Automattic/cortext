// Whether a key press belongs to an IME composition (Japanese, Chinese,
// Korean input), like the Enter that accepts a conversion. Those keys are
// for the input method, so handlers should ignore them. Takes a React or a
// DOM event; React's keyboard events don't carry `isComposing`. Safari
// ends a composition before its keydown, which then reports keyCode 229.
export function isComposingEvent( event ) {
	return (
		Boolean( ( event.nativeEvent ?? event ).isComposing ) ||
		event.keyCode === 229
	);
}
