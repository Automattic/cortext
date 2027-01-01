export const SIDEBAR_TREE_CHANGED_EVENT = 'cortext:sidebar-tree-changed';

/**
 * Refreshes the sidebar's tree.
 *
 * @param {Object}   detail
 * @param {number}   [detail.parentId] Only branch that changed; without it,
 *                                     every loaded one refreshes.
 * @param {number}   [detail.revealId] Document to open the tree down to.
 * @param {number}   [detail.expandId] Document whose own branch opens.
 * @param {Function} [detail.onReveal] Called once the tree has opened.
 */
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
