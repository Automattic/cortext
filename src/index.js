import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { resolveSelect } from '@wordpress/data';
import { createRoot } from '@wordpress/element';

import './index.scss';
import './components/registerBlocks';
import './components/dataViewsFieldTerms';

import { registerFileRevisionMiddleware } from './folder/fileRevision';
import { router, RouterProvider } from './router';
import { leaveOutPropertyValues } from './utils/leaveOutPropertyValues';
import { parseRawNonceError } from './utils/parseRawNonceError';
import { trackPendingWrites } from './utils/pendingWrites';
import { sendVisitCount } from './settings';

const root = document.getElementById( 'cortext-root' );
if ( root ) {
	apiFetch.use( leaveOutPropertyValues );
	apiFetch.use( parseRawNonceError );
	apiFetch.use( trackPendingWrites );
	registerFileRevisionMiddleware();
	window.cortextRouter = router;
	// The sidebar tree waits for the post types. Asking for them now has them
	// ready by then, and Favorites finds its documents in the tree instead of
	// loading each one.
	resolveSelect( coreStore ).getEntitiesConfig( 'postType' );
	createRoot( root ).render( <RouterProvider router={ router } /> );
	sendVisitCount();

	// Warm the editor chunk in the background once the shell has painted.
	// Both Canvas and RowEditor resolve to the same `editor` chunk, so one
	// dynamic import primes both. Without it, the first document open or
	// row click on a fresh session pays the fetch cost and briefly shows
	// the Suspense fallback; with it, most navigations find the chunk
	// already in memory. requestIdleCallback yields to anything the user
	// initiates; the setTimeout fallback covers browsers without it. A
	// rejected import here only fails the idle job, and the real lazy
	// import on first navigation will retry on its own.
	const warmEditor = () =>
		import( /* webpackChunkName: "editor" */ './components/Canvas' );
	if ( typeof window.requestIdleCallback === 'function' ) {
		window.requestIdleCallback( warmEditor, { timeout: 4000 } );
	} else {
		window.setTimeout( warmEditor, 200 );
	}
}
