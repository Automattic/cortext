import {
	fitText,
	placeTitle,
} from '../../../../src/components/graph/graphLabels';

const size = { width: 240, height: 260 };
const node = { x: 120, y: 130, radius: 5 };
const under = { x: 120, y: 145, radius: 4 };
const over = { x: 120, y: 115, radius: 4 };
const place = ( options ) =>
	placeTitle( { node, width: 80, height: 14, size, others: [], ...options } );

describe( 'placeTitle', () => {
	it( 'goes right under its document, centered', () => {
		expect( place() ).toMatchObject( {
			side: 'under',
			left: 80,
			top: 137,
		} );
	} );

	it( 'goes right over it when that covers fewer documents', () => {
		expect( place( { others: [ under ] } ) ).toMatchObject( {
			side: 'over',
			left: 80,
			bottom: 123,
		} );
		expect(
			place( { others: [ under, over, { ...over, x: 140 } ] } ).side
		).toBe( 'under' );
	} );

	it( 'covers other documents before the open one', () => {
		expect(
			place( {
				others: [
					{ ...over, isOpen: true },
					under,
					{ ...under, x: 140 },
				],
			} ).side
		).toBe( 'under' );
	} );

	it( 'stays on its side when both cover the same', () => {
		expect( place( { previous: 'over' } ).side ).toBe( 'over' );
		expect( place( { previous: 'over', others: [ over ] } ).side ).toBe(
			'under'
		);
	} );

	it( 'moves only as much as the edges of the map need', () => {
		expect( place( { node: { ...node, x: 230 } } ) ).toMatchObject( {
			right: 236,
			top: 137,
		} );
		expect( place( { node: { ...node, y: 250 } } ).side ).toBe( 'over' );
	} );

	it( 'centers the icon and the title together', () => {
		expect( place( { iconRoom: 18 } ) ).toMatchObject( {
			left: 71,
			textLeft: 89,
			right: 169,
		} );
		expect( place() ).toMatchObject( { left: 80, textLeft: 80 } );
	} );

	it( 'counts the icon when choosing the side', () => {
		// Only the icon reaches this one.
		const others = [ { ...under, x: 74 } ];
		expect( place( { others } ).side ).toBe( 'under' );
		expect( place( { others, iconRoom: 18 } ).side ).toBe( 'over' );
	} );

	it( 'keeps the icon and the title inside the map', () => {
		expect(
			place( { node: { ...node, x: 5 }, iconRoom: 18 } )
		).toMatchObject( { left: 4, textLeft: 22, right: 102 } );
		expect(
			place( { node: { ...node, x: 235 }, iconRoom: 18 } )
		).toMatchObject( { left: 138, textLeft: 156, right: 236 } );
	} );

	it( 'leaves the map with its document', () => {
		expect( place( { node: { ...node, x: -10 } } ) ).toBeNull();
		expect( place( { node: { ...node, y: 300 } } ) ).toBeNull();
	} );
} );

describe( 'fitText', () => {
	const measure = ( text ) => text.length * 10;

	it( 'cuts only what does not fit', () => {
		expect( fitText( 'Short', 50, measure ) ).toBe( 'Short' );
		expect( fitText( 'Public beta kickoff', 80, measure ) ).toBe(
			'Public…'
		);
	} );
} );
