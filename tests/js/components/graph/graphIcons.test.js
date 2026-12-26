jest.mock( '@wordpress/core-data', () => ( { useEntityRecord: jest.fn() } ) );
jest.mock( '../../../../src/components/DocumentIconWp', () => ( {
	__esModule: true,
	default: ( { name } ) =>
		name === 'unknown' ? null : (
			<svg viewBox="0 0 24 24">
				<path d={ `glyph-${ name }` } />
			</svg>
		),
} ) );

import {
	drawIcon,
	isIconDrawable,
	parseNodeIcon,
} from '../../../../src/components/graph/graphIcons';

function fakeContext() {
	return {
		fillText: jest.fn(),
		drawImage: jest.fn(),
		save: jest.fn(),
		restore: jest.fn(),
		translate: jest.fn(),
		scale: jest.fn(),
		beginPath: jest.fn(),
		arc: jest.fn(),
		clip: jest.fn(),
	};
}

describe( 'graphIcons', () => {
	const RealImage = window.Image;
	let images;

	beforeEach( () => {
		images = [];
		window.Image = class {
			constructor() {
				this.complete = false;
				this.naturalWidth = 200;
				this.naturalHeight = 100;
				this.listeners = [];
				images.push( this );
			}
			addEventListener( type, listener ) {
				this.listeners.push( listener );
			}
			finish() {
				this.complete = true;
				this.listeners.forEach( ( listener ) => listener() );
			}
		};
	} );

	afterEach( () => {
		window.Image = RealImage;
	} );

	const icon = ( value, rest = {} ) =>
		parseNodeIcon( { icon: JSON.stringify( value ), ...rest } );
	const draw = ( context, parsed, onLoad = jest.fn(), color = '#111' ) =>
		drawIcon( context, parsed, { x: 50, y: 50, size: 20, color, onLoad } );

	it( 'has nothing to draw without an icon or an upload it can reach', () => {
		expect( parseNodeIcon( {} ) ).toBeNull();
		expect( icon( { type: 'image', id: 3 } ) ).toBeNull();
	} );

	it( 'draws an emoji as text', () => {
		const context = fakeContext();
		expect( draw( context, icon( { type: 'emoji', value: '📘' } ) ) ).toBe(
			true
		);
		expect( context.fillText.mock.calls[ 0 ][ 0 ] ).toBe( '📘' );
	} );

	it( 'draws an upload once it loads, cropped from its middle', () => {
		const context = fakeContext();
		const onLoad = jest.fn();
		const upload = icon(
			{ type: 'image', id: 3 },
			{ icon_url: 'https://example.test/upload.png' }
		);

		expect( draw( context, upload, onLoad ) ).toBe( false );
		images[ 0 ].finish();
		expect( onLoad ).toHaveBeenCalled();
		expect( draw( context, upload, onLoad ) ).toBe( true );
		expect( context.drawImage ).toHaveBeenCalledWith(
			images[ 0 ],
			50,
			0,
			100,
			100,
			40,
			40,
			20,
			20
		);
	} );

	it( 'knows an upload can be drawn until it fails', () => {
		const onLoad = jest.fn();
		const options = { color: '#111', onLoad };
		const upload = icon(
			{ type: 'image', id: 4 },
			{ icon_url: 'https://example.test/broken.png' }
		);

		expect( isIconDrawable( upload, options ) ).toBe( true );
		images[ 0 ].naturalWidth = 0;
		images[ 0 ].finish();
		expect( onLoad ).toHaveBeenCalled();
		expect( isIconDrawable( upload, options ) ).toBe( false );
		expect(
			isIconDrawable( icon( { type: 'emoji', value: '📘' } ), options )
		).toBe( true );
	} );

	it( 'draws an SVG in its own color, or in the color given', () => {
		const svg = {
			type: 'svg',
			viewBox: '0 0 20 20',
			paths: [ { d: 'M0 0h20v20z' } ],
		};
		draw( fakeContext(), icon( { ...svg, color: 'blue' } ) );
		draw( fakeContext(), icon( svg ) );

		const [ blue, plain ] = images.map( ( image ) =>
			decodeURIComponent( image.src )
		);
		expect( blue ).toContain( 'fill="#3b82f6"' );
		expect( plain ).toContain( 'fill="#111"' );
		expect( plain ).toContain( 'd="M0 0h20v20z"' );
	} );

	it( 'draws a library glyph once the library loads', async () => {
		const home = icon( { type: 'wp', name: 'home' } );
		await new Promise( ( resolve ) => {
			expect( draw( fakeContext(), home, resolve ) ).toBe( false );
		} );

		draw( fakeContext(), home );
		expect( decodeURIComponent( images[ 0 ].src ) ).toContain(
			'glyph-home'
		);
		images[ 0 ].finish();
		expect( draw( fakeContext(), home ) ).toBe( true );
		const unknown = icon( { type: 'wp', name: 'unknown' } );
		expect( draw( fakeContext(), unknown ) ).toBe( false );
		expect( isIconDrawable( unknown, { color: '#111' } ) ).toBe( false );
	} );
} );
