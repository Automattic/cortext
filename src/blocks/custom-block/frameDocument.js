// Builds the page a custom block runs in. Its code comes from outside Cortext,
// so it gets no origin, no network and no way to read the document around it.
//
// There are two frames. The block's own frame could still leave for another
// address and carry data along in the URL: `sandbox` allows that, and the
// policy inside a page doesn't cover where that page goes next. The policy of
// the frame around it does, so the outer one exists only to refuse every
// address. Policies pass down to `srcdoc` frames, so the block can't drop it.
export const FRAME_POLICY = [
	"default-src 'none'",
	"script-src 'unsafe-inline'",
	"style-src 'unsafe-inline'",
	'img-src data: blob:',
	'font-src data:',
	'media-src data: blob:',
	"frame-src 'none'",
	"form-action 'none'",
	"base-uri 'none'",
].join( '; ' );

export const READY_MESSAGE = 'cortext-block-ready';

// Runs inside the block's frame, before its code. It's serialized with
// `toString()`, so it can't use anything from this module.
/* istanbul ignore next */
function bridge( readyMessage ) {
	// No policy that browsers support covers WebRTC, so take it away.
	// FIXME: a block written to do harm can still get it back from a frame of
	// its own in Chromium, and open a bare connection with a `preconnect` link
	// in WebKit. Closing both probably needs response headers, so the frame
	// would load from an address instead of `srcdoc`.
	delete window.RTCPeerConnection;
	delete window.webkitRTCPeerConnection;

	const listeners = new Set();
	const { port1, port2 } = new window.MessageChannel();
	let current = null;

	port1.onmessage = ( { data } ) => {
		current = data;
		const root = document.documentElement;
		root.style.setProperty(
			'--cortext-scheme',
			data.theme.isDark ? 'dark' : 'light'
		);
		Object.entries( data.theme.colors ).forEach( ( [ name, value ] ) =>
			root.style.setProperty( `--cortext-${ name }`, value )
		);
		listeners.forEach( ( listener ) => listener( current ) );
	};

	window.cortext = Object.freeze( {
		onUpdate( listener ) {
			listeners.add( listener );
			if ( current ) {
				listener( current );
			}
			return () => listeners.delete( listener );
		},
	} );

	new window.ResizeObserver( () =>
		port1.postMessage( {
			height: document.documentElement.getBoundingClientRect().height,
		} )
	).observe( document.documentElement );

	window.parent.parent.postMessage( readyMessage, '*', [ port2 ] );
}

// The scheme goes on `body`: a root that doesn't match the page around the
// frame makes browsers paint the frame's background.
const BASE_STYLE =
	'body{margin:0;color-scheme:var(--cortext-scheme);color:var(--cortext-text);font:15px/1.5 system-ui,sans-serif}';

const escapeAttribute = ( value ) =>
	value.replace( /&/g, '&amp;' ).replace( /"/g, '&quot;' );

export function buildFrameDocument( code ) {
	const block = [
		'<!doctype html><meta charset="utf-8">',
		`<style>${ BASE_STYLE }</style>`,
		`<script>(${ bridge.toString() })(${ JSON.stringify(
			READY_MESSAGE
		) })</script>`,
		code,
	].join( '' );

	return [
		'<!doctype html><meta charset="utf-8">',
		`<meta http-equiv="Content-Security-Policy" content="${ FRAME_POLICY }">`,
		'<style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style>',
		`<iframe sandbox="allow-scripts" srcdoc="${ escapeAttribute(
			block
		) }"></iframe>`,
	].join( '' );
}
