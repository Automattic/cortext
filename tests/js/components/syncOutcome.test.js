/**
 * Tests for the desktop SyncPanel pure helpers.
 */
import {
	buildPairingUpdate,
	hasUnsavedPairingChanges,
	isPairingComplete,
	tallySyncResult,
	describeSyncOutcome,
} from '../../../src/components/syncOutcome';

describe( 'hasUnsavedPairingChanges', () => {
	const saved = {
		remoteUrl: 'https://x.test',
		username: 'editor',
		hasPassword: true,
	};

	it( 'recognizes the public pairing returned after save', () => {
		expect( hasUnsavedPairingChanges( saved, '', saved ) ).toBe( false );
	} );

	it( 'flags field edits and password replacements', () => {
		expect(
			hasUnsavedPairingChanges(
				{ ...saved, remoteUrl: 'https://other.test' },
				'',
				saved
			)
		).toBe( true );
		expect( hasUnsavedPairingChanges( saved, 'new-secret', saved ) ).toBe(
			true
		);
	} );
} );

describe( 'buildPairingUpdate', () => {
	it( 'omits a blank password so the saved secret is preserved', () => {
		expect(
			buildPairingUpdate(
				{ remoteUrl: 'https://x.test', username: 'editor' },
				''
			)
		).toEqual( { remoteUrl: 'https://x.test', username: 'editor' } );
	} );

	it( 'distinguishes replacement from an explicit clear', () => {
		expect(
			buildPairingUpdate( { remoteUrl: 'https://x.test' }, 'new-secret' )
		).toMatchObject( { applicationPassword: 'new-secret' } );
		expect(
			buildPairingUpdate( { remoteUrl: 'https://x.test' }, '', true )
		).toMatchObject( { clearApplicationPassword: true } );
	} );
} );

describe( 'isPairingComplete', () => {
	it( 'needs a URL, username, and password', () => {
		expect( isPairingComplete( {} ) ).toBe( false );
		expect( isPairingComplete( { remoteUrl: 'https://x.test' } ) ).toBe(
			false
		);
		expect(
			isPairingComplete( {
				remoteUrl: 'https://x.test',
				hasPassword: true,
			} )
		).toBe( false );
		expect(
			isPairingComplete( {
				remoteUrl: 'https://x.test',
				username: 'editor',
				hasPassword: true,
			} )
		).toBe( true );
	} );

	it( 'accepts a freshly typed password', () => {
		expect(
			isPairingComplete( {
				remoteUrl: 'https://x.test',
				username: 'editor',
				applicationPassword: 'abcd',
			} )
		).toBe( true );
	} );

	it( 'treats whitespace-only values as missing', () => {
		expect(
			isPairingComplete( {
				remoteUrl: '   ',
				username: 'editor',
				hasPassword: true,
			} )
		).toBe( false );
	} );
} );

describe( 'tallySyncResult', () => {
	it( 'sums both apply directions', () => {
		const totals = tallySyncResult( {
			local_apply: {
				result: {
					applied: 2,
					skipped: 1,
					deleted: 0,
					conflicts: [ {} ],
				},
			},
			remote_apply: {
				result: { applied: 3, skipped: 0, deleted: 1, conflicts: [] },
			},
		} );
		expect( totals ).toEqual( {
			applied: 5,
			skipped: 1,
			deleted: 1,
			conflicts: 1,
		} );
	} );

	it( 'tolerates missing summaries', () => {
		expect( tallySyncResult( {} ) ).toEqual( {
			applied: 0,
			skipped: 0,
			deleted: 0,
			conflicts: 0,
		} );
	} );

	it( 'deduplicates conflicts by UUID across both directions', () => {
		const conflict = { uuid: 'document-1', action: 'conflict_copy' };
		expect(
			tallySyncResult( {
				local_apply: { result: { conflicts: [ conflict ] } },
				remote_apply: { result: { conflicts: [ conflict ] } },
			} ).conflicts
		).toBe( 1 );
	} );

	it( 'does not count a successfully merged CRDT conflict', () => {
		const conflict = { uuid: 'document-1', action: 'merge_pending' };
		expect(
			tallySyncResult( {
				local_apply: { result: { conflicts: [ conflict ] } },
				remote_apply: { result: { conflicts: [ conflict ] } },
				crdt_merges: 1,
				crdt_merged_uuids: [ 'document-1' ],
			} ).conflicts
		).toBe( 0 );
	} );

	it( 'counts CRDT merges and restores as applied changes', () => {
		expect(
			tallySyncResult( {
				local_apply: { result: { applied: 1, restored: 2 } },
				remote_apply: { result: { applied: 3, restored: 4 } },
				crdt_merges: 1,
			} ).applied
		).toBe( 11 );
	} );
} );

describe( 'describeSyncOutcome', () => {
	it( 'flags conflicts', () => {
		const text = describeSyncOutcome( {
			remote_apply: { result: { applied: 1, conflicts: [ {}, {} ] } },
		} );
		expect( text ).toMatch( /conflict/i );
	} );

	it( 'reports an up-to-date sync', () => {
		expect( describeSyncOutcome( {} ) ).toMatch( /up to date/i );
	} );

	it( 'reports applied and deleted counts', () => {
		const text = describeSyncOutcome( {
			local_apply: { result: { applied: 4, deleted: 2, conflicts: [] } },
		} );
		expect( text ).toMatch( /4/ );
		expect( text ).toMatch( /2/ );
	} );

	it( 'reports a CRDT merge as a change', () => {
		expect( describeSyncOutcome( { crdt_merges: 1 } ) ).toBe(
			'Synced 1 change.'
		);
	} );

	it( 'reports restores from both peers as changes', () => {
		expect(
			describeSyncOutcome( {
				local_apply: { result: { restored: 1 } },
				remote_apply: { result: { restored: 2 } },
			} )
		).toBe( 'Synced 3 changes.' );
	} );

	it( 'uses natural singular and plural status text', () => {
		expect(
			describeSyncOutcome( {
				local_apply: {
					result: { applied: 1, deleted: 1, conflicts: [ {} ] },
				},
			} )
		).toBe( 'Synced 1 change and 1 deletion. 1 conflict needs review.' );
		expect(
			describeSyncOutcome( {
				local_apply: {
					result: {
						applied: 2,
						deleted: 2,
						conflicts: [ {}, {} ],
					},
				},
			} )
		).toBe( 'Synced 2 changes and 2 deletions. 2 conflicts need review.' );
	} );
} );
