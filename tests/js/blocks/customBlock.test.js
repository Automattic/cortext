/**
 * Covers how a custom block's properties pair with a collection's, and the
 * page its code runs in.
 */
import {
	matchProperties,
	missingProperties,
} from '../../../src/blocks/custom-block/matches';
import {
	FRAME_POLICY,
	buildFrameDocument,
} from '../../../src/blocks/custom-block/frameDocument';

const status = { key: 'status', types: [ 'select' ], required: true };
const group = { key: 'group', types: [ 'select' ], required: false };

describe( 'matchProperties', () => {
	it( 'picks a Status before other selects', () => {
		const fields = [
			{ id: 1, type: 'select' },
			{ id: 2, type: 'select', isStatus: true },
		];
		expect( matchProperties( [ status ], fields ) ).toEqual( {
			status: 2,
		} );
	} );

	it( 'leaves optional properties for the person to pick', () => {
		const fields = [
			{ id: 1, type: 'select' },
			{ id: 2, type: 'select' },
		];
		expect( matchProperties( [ status, group ], fields ) ).toEqual( {
			status: 1,
		} );
	} );

	it( 'does not use one property twice', () => {
		const second = { key: 'other', types: [ 'select' ], required: true };
		const matches = matchProperties(
			[ status, second ],
			[ { id: 1, type: 'select' } ]
		);
		expect( matches ).toEqual( { status: 1 } );
		expect( missingProperties( [ status, second ], matches ) ).toEqual( [
			second,
		] );
	} );
} );

describe( 'buildFrameDocument', () => {
	const parse = ( html ) =>
		new window.DOMParser().parseFromString( html, 'text/html' );

	it( 'keeps the policy outside the block’s reach', () => {
		const outer = parse(
			buildFrameDocument( '"></iframe><script>escaped()</script>' )
		);
		expect( outer.querySelectorAll( 'script' ) ).toHaveLength( 0 );
		expect( outer.querySelector( 'meta[http-equiv]' ).content ).toBe(
			FRAME_POLICY
		);
		expect( FRAME_POLICY ).toContain( "default-src 'none'" );
		expect( FRAME_POLICY ).toContain( "frame-src 'none'" );

		const frame = outer.querySelector( 'iframe' );
		expect( frame.getAttribute( 'sandbox' ) ).toBe( 'allow-scripts' );
		expect( frame.getAttribute( 'srcdoc' ) ).toContain( 'escaped()' );
	} );

	it( 'runs the bridge before the block', () => {
		const inner = parse(
			parse( buildFrameDocument( '<script>block()</script>' ) )
				.querySelector( 'iframe' )
				.getAttribute( 'srcdoc' )
		);
		const scripts = [ ...inner.querySelectorAll( 'script' ) ];
		expect( scripts ).toHaveLength( 2 );
		expect( scripts[ 0 ].textContent ).toContain( 'onUpdate' );
		expect( scripts[ 1 ].textContent ).toBe( 'block()' );
	} );
} );
