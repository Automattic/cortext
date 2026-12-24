// Space marks a button as `:active` while it's held, but Enter doesn't, so
// this marks it for the press effect in styles/global/_press.scss. Returns a
// function that stops it.
export function pressOnEnter( doc ) {
	let pressed = null;
	const release = () => {
		pressed?.removeAttribute( 'data-cortext-pressed' );
		pressed = null;
	};
	const press = ( event ) => {
		if ( event.key !== 'Enter' || event.repeat ) {
			return;
		}
		release();
		pressed = event.target.closest?.( 'button' ) ?? null;
		pressed?.setAttribute( 'data-cortext-pressed', '' );
	};
	doc.addEventListener( 'keydown', press, true );
	doc.addEventListener( 'keyup', release, true );
	doc.addEventListener( 'focusout', release, true );
	return () => {
		release();
		doc.removeEventListener( 'keydown', press, true );
		doc.removeEventListener( 'keyup', release, true );
		doc.removeEventListener( 'focusout', release, true );
	};
}
