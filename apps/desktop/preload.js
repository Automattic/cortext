const { contextBridge, ipcRenderer } = require( 'electron' );

// Bridge the renderer (the Cortext admin running in the window) to the sync
// plumbing in the main process. The Application Password never crosses this
// boundary on the way out: `getPairing` reports only whether one is stored.
contextBridge.exposeInMainWorld( 'cortextDesktop', {
	isDesktop: true,
	getPairing: () => ipcRenderer.invoke( 'cortext-sync:get-pairing' ),
	clearPairing: () => ipcRenderer.invoke( 'cortext-sync:clear-pairing' ),
	runSync: () => ipcRenderer.invoke( 'cortext-sync:run' ),
	connect: ( remoteUrl ) =>
		ipcRenderer.invoke( 'cortext-sync:connect', remoteUrl ),
	saveManualPairing: ( pairing ) =>
		ipcRenderer.invoke( 'cortext-sync:save-manual-pairing', pairing ),
	getStatus: () => ipcRenderer.invoke( 'cortext-sync:get-status' ),
	openLiveDocument: ( postId ) =>
		ipcRenderer.invoke( 'cortext-live:open', postId ),
	closeLiveDocument: ( postId ) =>
		ipcRenderer.invoke( 'cortext-live:close', postId ),
	setAutoSync: ( enabled ) =>
		ipcRenderer.invoke( 'cortext-sync:set-auto-sync', enabled ),
	onSyncOutcome: ( callback ) => {
		const listener = ( event, outcome ) => callback( outcome );
		ipcRenderer.on( 'cortext-sync:outcome', listener );
		return () =>
			ipcRenderer.removeListener( 'cortext-sync:outcome', listener );
	},
} );
