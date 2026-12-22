const { contextBridge, ipcRenderer } = require( 'electron' );

// Bridge the renderer (the Cortext admin running in the window) to the sync
// plumbing in the main process. The Application Password never crosses this
// boundary on the way out: `getPairing` reports only whether one is stored.
contextBridge.exposeInMainWorld( 'cortextDesktop', {
	isDesktop: true,
	getPairing: () => ipcRenderer.invoke( 'cortext-sync:get-pairing' ),
	savePairing: ( pairing ) =>
		ipcRenderer.invoke( 'cortext-sync:save-pairing', pairing ),
	clearPairing: () => ipcRenderer.invoke( 'cortext-sync:clear-pairing' ),
	runSync: () => ipcRenderer.invoke( 'cortext-sync:run' ),
} );
