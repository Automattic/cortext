import { edgeScrollSpeed } from '../../../src/hooks/useEdgeScroll';

describe( 'edgeScrollSpeed', () => {
	const box = { top: 100, bottom: 700 };

	it( 'stays still away from the edges', () => {
		expect( edgeScrollSpeed( 400, box ) ).toBe( 0 );
		expect( edgeScrollSpeed( 170, box ) ).toBe( 0 );
		expect( edgeScrollSpeed( 630, box ) ).toBe( 0 );
	} );

	it( 'goes faster closer to an edge, and no faster past it', () => {
		const near = edgeScrollSpeed( 660, box );
		const edge = edgeScrollSpeed( 700, box );
		expect( near ).toBeGreaterThan( 0 );
		expect( edge ).toBeGreaterThan( near );
		expect( edgeScrollSpeed( 900, box ) ).toBe( edge );
		expect( edgeScrollSpeed( 100, box ) ).toBe( -edge );
	} );

	it( 'leaves room to stay still in a short box', () => {
		expect( edgeScrollSpeed( 50, { top: 0, bottom: 100 } ) ).toBe( 0 );
	} );
} );
