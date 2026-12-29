import {
	collectRevisionStops,
	isStopInView,
	scrollToStop,
} from '../../../src/components/revisionStops';

const NOTHING = {
	titleChanged: false,
	titleLabel: 'Recipe',
	iconChanged: false,
	coverChanged: false,
};

function stopsIn( html, changed = {} ) {
	document.body.innerHTML = html;
	return collectRevisionStops( document, { ...NOTHING, ...changed } );
}

const labels = ( stops ) => stops.map( ( { label } ) => label );
const heading = ( text, className = '' ) =>
	`<h2 data-type="core/heading" class="${ className }">${ text }</h2>`;
const paragraph = ( className = '' ) =>
	`<p data-type="core/paragraph" data-title="Paragraph" class="${ className }">Words</p>`;

describe( 'collectRevisionStops', () => {
	beforeEach( () => {
		// jsdom lays nothing out: only what's marked as empty has no box.
		jest.spyOn(
			window.Element.prototype,
			'getClientRects'
		).mockImplementation( function () {
			return this.closest( '[data-empty]' ) ? [] : [ {} ];
		} );
	} );

	afterEach( () => jest.restoreAllMocks() );

	it( 'names a change in the text after the heading above it', () => {
		expect(
			labels(
				stopsIn(
					paragraph( 'is-revision-modified' ) +
						'<figure data-type="core/image" data-title="Image" class="is-revision-added"></figure>' +
						heading( 'Day 1' ) +
						paragraph() +
						heading( 'Day 2' ) +
						paragraph( 'is-revision-modified' )
				)
			)
		).toEqual( [ 'Text', 'Image', 'Day 2' ] );
	} );

	it( 'reads blocks added or removed in a row as one change', () => {
		const stops = stopsIn(
			heading( 'Day 1' ) +
				paragraph( 'is-revision-removed' ) +
				paragraph( 'is-revision-removed' ) +
				paragraph( 'is-revision-modified' ) +
				paragraph( 'is-revision-modified' ) +
				heading( 'Notes', 'is-revision-added' ) +
				paragraph( 'is-revision-added' )
		);
		expect( labels( stops ) ).toEqual( [
			'Day 1',
			'Day 1',
			'Day 1',
			'Notes',
		] );
		expect( stops.map( ( { elements } ) => elements.length ) ).toEqual( [
			2, 1, 1, 2,
		] );
	} );

	it( 'names a changed heading as it reads now, and a removed one only itself', () => {
		expect(
			labels(
				stopsIn(
					heading(
						'<del class="revision-diff-removed">Dya</del>Day 1',
						'is-revision-modified'
					) +
						heading( 'Day 2', 'is-revision-removed' ) +
						paragraph( 'is-revision-modified' )
				)
			)
		).toEqual( [ 'Day 1', 'Day 2', 'Day 1' ] );
	} );

	it( 'counts the title, icon and cover only when they changed', () => {
		const html =
			'<div data-type="cortext/document-cover" class="is-revision-added"></div>' +
			'<div data-type="cortext/document-icon" class="is-revision-added"></div>' +
			'<h1 data-type="core/post-title" class="is-revision-modified">Trip</h1>';
		expect( stopsIn( html ) ).toEqual( [] );
		expect(
			labels(
				stopsIn( html, {
					titleChanged: true,
					iconChanged: true,
					coverChanged: true,
				} )
			)
		).toEqual( [ 'Cover', 'Icon', 'Recipe' ] );
	} );

	it( 'counts each changed property, not the block they are in', () => {
		const property = ( name, className ) =>
			`<div class="cortext-row-detail__property ${ className }"><div class="cortext-row-detail__property-label">${ name }</div></div>`;
		expect(
			labels(
				stopsIn(
					'<div data-type="cortext/document-properties" class="is-revision-added">' +
						property( 'Status', '' ) +
						property( 'Due', 'is-revision-modified' ) +
						property( 'Effort', 'is-revision-modified' ) +
						'</div>'
				)
			)
		).toEqual( [ 'Due', 'Effort' ] );
	} );

	it( 'leaves out what is inside a changed block or shows nothing, but not what a toggle hides', () => {
		expect(
			labels(
				stopsIn(
					`<div data-type="core/group" data-title="Group" class="is-revision-added">${ paragraph(
						'is-revision-added'
					) }</div>` +
						'<div data-empty data-title="Empty" class="is-revision-modified"></div>' +
						`<details data-empty>${ paragraph(
							'is-revision-modified'
						) }</details>`
				)
			)
		).toEqual( [ 'Group', 'Text' ] );
	} );
} );

describe( 'scrollToStop', () => {
	function scrollTopFor( { top, bottom } ) {
		const win = { innerHeight: 600, scrollY: 1000, scrollTo: jest.fn() };
		document.body.innerHTML = '<details><p></p></details>';
		const element = document.querySelector( 'p' );
		element.getBoundingClientRect = () => ( { top, bottom } );
		scrollToStop(
			win,
			{ elements: [ element ] },
			{ covered: 60, behavior: 'smooth' }
		);
		expect( document.querySelector( 'details' ).open ).toBe( true );
		return win.scrollTo.mock.calls[ 0 ][ 0 ].top;
	}

	it( 'puts a change near the middle of the room that is left', () => {
		expect( scrollTopFor( { top: 500, bottom: 560 } ) ).toBe( 1300 );
	} );

	it( 'puts the start of a change taller than the room at the top', () => {
		expect( scrollTopFor( { top: 500, bottom: 1500 } ) ).toBe( 1476 );
	} );
} );

describe( 'isStopInView', () => {
	const isInView = ( top, bottom ) =>
		isStopInView(
			{ innerHeight: 600 },
			{
				elements: [
					{ getBoundingClientRect: () => ( { top, bottom } ) },
				],
			},
			100
		);

	it.each( [
		[ 'on screen', 200, 240, true ],
		[ 'taller than the screen', -900, 900, true ],
		[ 'shorter than a line', 200, 210, true ],
		[ 'above', -80, -40, false ],
		[ 'behind the bar', 510, 550, false ],
		[ 'peeking out from behind the bar', 495, 560, false ],
	] )( 'tells a change %s', ( name, top, bottom, expected ) => {
		expect( isInView( top, bottom ) ).toBe( expected );
	} );
} );
