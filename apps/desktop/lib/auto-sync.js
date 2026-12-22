// Syncs in the background whenever either site changed since the last sync.
// Both sites keep a cheap change marker, so an idle pair costs two small
// requests per interval instead of a full snapshot exchange.
const AUTO_SYNC_INTERVAL_MS = 60_000;

function createAutoSync( {
	isEnabled,
	readMarkers,
	runSync,
	onResult,
	intervalMs = AUTO_SYNC_INTERVAL_MS,
} ) {
	let synced = null;
	let running = false;
	let timer = null;

	async function tick() {
		if ( running || ! isEnabled() ) {
			return;
		}
		running = true;
		try {
			const markers = await readMarkers();
			if (
				! markers ||
				( synced &&
					markers.local === synced.local &&
					markers.remote === synced.remote )
			) {
				return;
			}
			const result = await runSync();
			// Read again: the sync's own writes move both markers.
			synced = await readMarkers();
			onResult( { result } );
		} catch ( error ) {
			onResult( { error } );
		} finally {
			running = false;
		}
	}

	return {
		tick,
		start() {
			if ( ! timer ) {
				timer = setInterval( tick, intervalMs );
				timer.unref?.();
			}
		},
		stop() {
			clearInterval( timer );
			timer = null;
		},
	};
}

module.exports = { createAutoSync, AUTO_SYNC_INTERVAL_MS };
