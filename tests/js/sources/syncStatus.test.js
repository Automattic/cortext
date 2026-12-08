/**
 * Tests for `src/sources/syncStatus.js`: what a synced collection says about
 * its sync.
 */

import { syncStatus } from '../../../src/sources/syncStatus';

const NOW = new Date( '2026-12-08T12:00:00Z' );

describe( 'syncStatus', () => {
	it( 'says how long ago the last sync was', () => {
		expect(
			syncStatus(
				{ syncedAt: '2026-12-08T11:57:00Z', canSync: true },
				NOW
			).label
		).toBe( 'Synced 3 minutes ago' );
	} );

	it( 'never says a sync is in the future when the clocks differ', () => {
		expect(
			syncStatus(
				{ syncedAt: '2026-12-08T12:00:02Z', canSync: true },
				NOW
			).label
		).not.toMatch( /from now/ );
	} );

	it( 'says when it is syncing, never synced, or disconnected', () => {
		expect(
			syncStatus( { isSyncing: true, canSync: true }, NOW ).label
		).toBe( 'Syncing…' );
		expect( syncStatus( { syncedAt: '', canSync: true }, NOW ).label ).toBe(
			'Not synced yet'
		);
		expect(
			syncStatus( { isSyncing: true, canSync: false }, NOW ).label
		).toBe( 'Disconnected' );
	} );
} );
