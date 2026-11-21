import { CALLOUT_VARIATIONS } from '../../../src/blocks/callout/variations';

const byName = ( name ) =>
	CALLOUT_VARIATIONS.find( ( variation ) => variation.name === name );

describe( 'callout presets', () => {
	it( 'offers note, tip and warning', () => {
		expect( CALLOUT_VARIATIONS.map( ( { name } ) => name ) ).toEqual( [
			'note',
			'tip',
			'warning',
		] );
	} );

	it( 'matches a callout only while it keeps the preset icon and color', () => {
		const tip = byName( 'tip' );

		expect( tip.isActive( tip.attributes, tip.attributes ) ).toBe( true );
		expect(
			tip.isActive( { ...tip.attributes, color: 'red' }, tip.attributes )
		).toBe( false );
		expect(
			tip.isActive(
				{ ...tip.attributes, icon: { type: 'emoji', value: '🔥' } },
				tip.attributes
			)
		).toBe( false );
		expect(
			tip.isActive( { ...tip.attributes, icon: null }, tip.attributes )
		).toBe( false );
	} );
} );
