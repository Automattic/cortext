import { useEffect } from '@wordpress/element';

import { desktopBridge } from '../desktopBridge';

// How many editors in this window have each document open. The canvas and a
// row peek can show the same document; live editing stops with the last one.
const openCounts = new Map();

/**
 * Asks the desktop app to share this document's edits live with the paired
 * site while an editor shows it. Does nothing on the web.
 *
 * @param {number|null} postId Document shown in the editor.
 */
export default function useLiveDocument( postId ) {
	useEffect( () => {
		const bridge = desktopBridge();
		if ( ! postId || ! bridge?.openLiveDocument ) {
			return undefined;
		}
		const count = ( openCounts.get( postId ) ?? 0 ) + 1;
		openCounts.set( postId, count );
		if ( count === 1 ) {
			bridge.openLiveDocument( postId ).catch( () => {} );
		}
		return () => {
			const remaining = ( openCounts.get( postId ) ?? 1 ) - 1;
			if ( remaining > 0 ) {
				openCounts.set( postId, remaining );
				return;
			}
			openCounts.delete( postId );
			bridge.closeLiveDocument( postId ).catch( () => {} );
		};
	}, [ postId ] );
}
