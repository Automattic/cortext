/**
 * Tests for `src/components/timeline/TimelineArrows.js`.
 */
import { arrowPath } from '../../../../src/components/timeline/TimelineArrows';

describe( 'arrowPath', () => {
	it( 'runs out of the first bar, down to the other row and into its start', () => {
		expect( arrowPath( { x: 100, y: 18 }, { x: 160, y: 90 }, 36 ) ).toBe(
			'M 100 18 H 108 V 90 H 160'
		);
	} );

	it( 'turns back along the line between rows when the bar starts too soon', () => {
		expect( arrowPath( { x: 100, y: 18 }, { x: 60, y: 90 }, 36 ) ).toBe(
			'M 100 18 H 108 V 72 H 52 V 90 H 60'
		);
		// Going up, the line between rows is below the other row.
		expect( arrowPath( { x: 100, y: 90 }, { x: 60, y: 18 }, 36 ) ).toBe(
			'M 100 90 H 108 V 36 H 52 V 18 H 60'
		);
	} );
} );
