import { changedWords } from '../../../src/utils/changedWords';

describe( 'changedWords', () => {
	it.each( [
		[
			'words added at the end',
			[ 'Lemon tart', 'Lemon tart for Sunday' ],
			{ start: 'Lemon tart', removed: '', added: ' for Sunday', end: '' },
		],
		[
			'a word replaced in the middle',
			[ 'My lemon tart', 'My apple tart' ],
			{ start: 'My ', removed: 'lemon', added: 'apple', end: ' tart' },
		],
		[
			'a repeated word removed',
			[ 'very very good', 'very good' ],
			{ start: 'very ', removed: 'very ', added: '', end: 'good' },
		],
		[
			'a first title',
			[ '', 'Lemon tart' ],
			{ start: '', removed: '', added: 'Lemon tart', end: '' },
		],
	] )( 'finds %s', ( name, [ before, after ], parts ) => {
		expect( changedWords( before, after ) ).toEqual( parts );
	} );
} );
