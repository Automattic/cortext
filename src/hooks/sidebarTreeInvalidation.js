export const SIDEBAR_TREE_CHANGED_EVENT = 'cortext:sidebar-tree-changed';

export function notifySidebarTreeChanged( detail = {} ) {
	if ( typeof window === 'undefined' ) {
		return;
	}
	window.dispatchEvent(
		new CustomEvent( SIDEBAR_TREE_CHANGED_EVENT, { detail } )
	);
}

/**
 * Reveals a document restored from Trash in the sidebar tree, under the
 * parent the restore reports.
 *
 * @param {number} id       Restored document ID.
 * @param {Object} response Restore response, with the restored `post`.
 */
export function revealRestoredDocument( id, response ) {
	notifySidebarTreeChanged( {
		parentId: Number( response?.post?.parent ?? 0 ),
		revealId: Number( id ),
	} );
}
