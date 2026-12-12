jest.mock( '@wordpress/date', () => ( {
	...jest.requireActual( '@wordpress/date' ),
	humanTimeDiff: () => '2 hours ago',
} ) );

import { deletionLabel } from '../../../../src/components/lifecycle/lifecycleItems';

const DAY_IN_MS = 86400000;

function trashed( purgeInDays ) {
	return {
		trashed_at: '2026-11-18T10:00:00+00:00',
		purge_at:
			purgeInDays === null
				? null
				: new Date(
						Date.now() + purgeInDays * DAY_IN_MS
				  ).toISOString(),
	};
}

describe( 'deletionLabel', () => {
	it.each( [
		[
			'by someone, days before it goes',
			trashed( 27.5 ),
			'maria',
			'Moved to Trash 2 hours ago by maria, deleted for good in 28 days',
		],
		[
			'by someone, one day before it goes',
			trashed( 0.5 ),
			'maria',
			'Moved to Trash 2 hours ago by maria, deleted for good in 1 day',
		],
		[
			'by someone, past its purge date',
			trashed( -1 ),
			'maria',
			'Moved to Trash 2 hours ago by maria, deleted for good within a day',
		],
		[
			'by someone, with no purge date',
			trashed( null ),
			'maria',
			'Moved to Trash 2 hours ago by maria',
		],
		[
			'days before it goes',
			trashed( 27.5 ),
			'',
			'Moved to Trash 2 hours ago, deleted for good in 28 days',
		],
		[
			'past its purge date',
			trashed( -1 ),
			'',
			'Moved to Trash 2 hours ago, deleted for good within a day',
		],
		[
			'with no purge date',
			trashed( null ),
			'',
			'Moved to Trash 2 hours ago',
		],
	] )( 'says when it was moved to Trash %s', ( _label, record, by, text ) => {
		expect( deletionLabel( record, by ) ).toBe( text );
	} );

	it( 'says nothing when the time it was trashed is unknown', () => {
		expect( deletionLabel( {}, 'maria' ) ).toBe( '' );
	} );
} );
