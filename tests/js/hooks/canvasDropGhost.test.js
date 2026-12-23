/**
 * Tests for `src/hooks/canvasDropGhost.js`: the copy of dragged blocks shown
 * in the canvas where they will land.
 */

import {
	DROP_GHOST_CLASS,
	cloneBlockForGhost,
	createDropGhost,
} from '../../../src/hooks/canvasDropGhost';

// A canvas with three blocks at the root, the middle one a Columns block whose
// wrapper holds its columns, and a Group with its children in an inner list.
function canvas() {
	document.head.innerHTML = '';
	document.body.innerHTML = `
		<div class="is-root-container block-editor-block-list__layout">
			<p id="block-first" data-block="first" class="block-editor-block-list__block">First</p>
			<div id="block-columns" data-block="columns" class="block-editor-block-list__block block-editor-block-list__layout">
				<div id="block-column" data-block="column" class="block-editor-block-list__block">Column</div>
			</div>
			<div id="block-group" data-block="group" class="block-editor-block-list__block">
				<div class="block-editor-block-list__layout">
					<p id="block-inside" data-block="inside" class="block-editor-block-list__block">Inside</p>
					<div class="block-list-appender"></div>
				</div>
			</div>
			<p id="block-moved" data-block="moved" class="block-editor-block-list__block is-selected is-dragging" contenteditable="true" tabindex="0" draggable="true">Moved <strong id="inner">text</strong></p>
		</div>`;
	return document;
}

const ghostIn = ( doc ) => doc.querySelector( `.${ DROP_GHOST_CLASS }` );

describe( 'cloneBlockForGhost', () => {
	it( 'copies a block the editor won’t take for one', () => {
		const copy = cloneBlockForGhost(
			canvas().getElementById( 'block-moved' )
		);

		expect( copy.textContent ).toBe( 'Moved text' );
		expect( copy.querySelectorAll( '[id], [data-block]' ) ).toHaveLength(
			0
		);
		expect( copy.id ).toBe( '' );
		expect( copy.hasAttribute( 'contenteditable' ) ).toBe( false );
		expect( copy.hasAttribute( 'tabindex' ) ).toBe( false );
		expect( copy.hasAttribute( 'draggable' ) ).toBe( false );
		expect( copy.classList.contains( 'is-selected' ) ).toBe( false );
		expect( copy.classList.contains( 'is-dragging' ) ).toBe( false );
	} );

	it( 'swaps players, embeds and frames for an empty box of their size', () => {
		const block = document.createElement( 'figure' );
		block.innerHTML = `
			<iframe src="https://www.youtube.com/embed/x"></iframe>
			<video src="clip.mp4"></video>
			<audio src="song.mp3"></audio>
			<object data="file.pdf"></object>
			<embed src="file.swf">
			<img src="photo.jpg" alt="Photo">`;
		block
			.querySelectorAll( 'iframe, video, audio, object, embed' )
			.forEach( ( media, index ) => {
				media.getBoundingClientRect = () => ( {
					width: 100 + index,
					height: 50 + index,
				} );
			} );

		const copy = cloneBlockForGhost( block );

		expect(
			copy.querySelectorAll( 'iframe, video, audio, object, embed' )
		).toHaveLength( 0 );
		const boxes = copy.querySelectorAll( `.${ DROP_GHOST_CLASS }__media` );
		expect( boxes ).toHaveLength( 5 );
		expect( boxes[ 0 ].style.width ).toBe( '100px' );
		expect( boxes[ 4 ].style.height ).toBe( '54px' );
		// Images come from the browser's cache, so they stay.
		expect( copy.querySelector( 'img' ).getAttribute( 'src' ) ).toBe(
			'photo.jpg'
		);
	} );
} );

describe( 'cloneBlockForGhost and the original', () => {
	it( 'leaves the original’s radio button checked', () => {
		document.body.innerHTML =
			'<div id="block-choice"><input type="radio" name="choice" checked></div>';
		const original = document.querySelector( 'input' );

		document.body.appendChild(
			cloneBlockForGhost( document.getElementById( 'block-choice' ) )
		);

		expect( original.checked ).toBe( true );
	} );
} );

describe( 'createDropGhost', () => {
	it( 'gives nothing when the blocks aren’t in the canvas', () => {
		expect( createDropGhost( canvas(), [ 'missing' ] ) ).toBe( null );
	} );

	it.each( [
		[ [ 'alignleft' ], 'alignleft' ],
		[ [ 'alignwide', '' ], 'alignwide' ],
		[ [ 'alignwide', 'alignfull' ], 'alignfull' ],
		// Next to other blocks a float would take them all to its side.
		[ [ 'alignleft', '' ], '' ],
	] )(
		'aligns the copy of blocks aligned %j as %j',
		( aligned, expected ) => {
			const doc = canvas();
			const ids = [ 'moved', 'first' ].slice( 0, aligned.length );
			ids.forEach( ( id, index ) => {
				doc.getElementById( `block-${ id }` ).className =
					aligned[ index ];
			} );

			createDropGhost( doc, ids ).place( {
				rootClientId: '',
				index: 1,
				order: [ 'first', 'columns', 'group', 'moved' ],
			} );

			expect( ghostIn( doc ).className ).toBe(
				`${ DROP_GHOST_CLASS } ${ expected }`.trim()
			);
		}
	);

	it( 'takes the widths and spacing of the parent it’s in', () => {
		const doc = canvas();
		doc.querySelector( '.is-root-container' ).classList.add(
			'is-layout-constrained'
		);
		doc.querySelector( '#block-group > div' ).classList.add(
			'is-layout-constrained',
			'wp-container-group-1'
		);
		const ghost = createDropGhost( doc, [ 'moved' ] );
		const content = () => ghostIn( doc ).firstChild.className;

		ghost.place( { rootClientId: 'group', index: 0, order: [ 'inside' ] } );
		expect( content() ).toBe(
			`${ DROP_GHOST_CLASS }__content is-layout-constrained wp-container-group-1`
		);

		ghost.place( {
			rootClientId: '',
			index: 0,
			order: [ 'first', 'columns', 'group', 'moved' ],
		} );
		expect( content() ).toBe(
			`${ DROP_GHOST_CLASS }__content is-layout-constrained`
		);
	} );

	it( 'shows the copy before the block it lands in front of, hidden from assistive technology', () => {
		const doc = canvas();
		const ghost = createDropGhost( doc, [ 'moved' ] );

		expect(
			ghost.place( {
				rootClientId: '',
				index: 1,
				order: [ 'first', 'columns', 'group', 'moved' ],
			} )
		).toBe( true );

		const copy = ghostIn( doc );
		expect( copy.nextElementSibling.id ).toBe( 'block-columns' );
		expect( copy.previousElementSibling.id ).toBe( 'block-first' );
		expect( copy.getAttribute( 'aria-hidden' ) ).toBe( 'true' );
		expect( copy.inert ).toBe( true );
		expect( copy.textContent ).toBe( 'Moved text' );
	} );

	it( 'hides the dragged blocks with a stylesheet while the copy shows', () => {
		const doc = canvas();
		const ghost = createDropGhost( doc, [ 'moved' ] );
		ghost.place( {
			rootClientId: '',
			index: 0,
			order: [ 'first', 'moved' ],
		} );

		const styles = doc.head.querySelector( 'style' ).textContent;
		expect( styles ).toContain( '#block-moved{' );
		expect( styles ).not.toContain( '#block-first' );
	} );

	it( 'hides an empty paragraph the drop replaces', () => {
		const doc = canvas();
		createDropGhost( doc, [ 'moved' ] ).place( {
			rootClientId: '',
			index: 0,
			order: [ 'first', 'moved' ],
			replacedClientId: 'first',
		} );

		expect( doc.head.querySelector( 'style' ).textContent ).toContain(
			'#block-first{'
		);
	} );

	it( 'copies a block that floats under the pointer as it was before the drag', () => {
		const doc = canvas();
		// The editor's own drag: the block loses its id to an empty stand-in
		// that keeps its styles.
		const block = doc.getElementById( 'block-moved' );
		const standIn = block.cloneNode();
		standIn.style.display = 'none';
		block.id = 'null';
		block.style.transform = 'scale(0.5)';
		block.after( standIn );

		createDropGhost( doc, [ 'moved' ] ).place( {
			rootClientId: '',
			index: 0,
			order: [ 'first', 'moved' ],
		} );

		const copy = ghostIn( doc ).querySelector( 'p' );
		expect( copy.textContent ).toBe( 'Moved text' );
		expect( copy.style.transform ).toBe( '' );
		expect( copy.style.display ).toBe( '' );
	} );

	it( 'lands inside a block that holds its children in its own wrapper', () => {
		const doc = canvas();
		createDropGhost( doc, [ 'moved' ] ).place( {
			rootClientId: 'columns',
			index: 1,
			order: [ 'column' ],
		} );

		expect( ghostIn( doc ).parentElement.id ).toBe( 'block-columns' );
		expect( ghostIn( doc ).previousElementSibling.id ).toBe(
			'block-column'
		);
	} );

	it( 'goes before the appender at the end of a nested list', () => {
		const doc = canvas();
		createDropGhost( doc, [ 'moved' ] ).place( {
			rootClientId: 'group',
			index: 1,
			order: [ 'inside' ],
		} );

		expect( ghostIn( doc ).previousElementSibling.id ).toBe(
			'block-inside'
		);
		expect(
			ghostIn( doc ).nextElementSibling.classList.contains(
				'block-list-appender'
			)
		).toBe( true );
	} );

	it( 'shows nothing, and the blocks again, when the spot isn’t in the canvas', () => {
		const doc = canvas();
		const ghost = createDropGhost( doc, [ 'moved' ] );
		ghost.place( {
			rootClientId: '',
			index: 0,
			order: [ 'first', 'moved' ],
		} );

		expect(
			ghost.place( { rootClientId: 'missing', index: 0, order: [] } )
		).toBe( false );
		expect( ghostIn( doc ) ).toBe( null );
		expect( doc.head.querySelector( 'style' ).textContent ).not.toContain(
			'#block-moved{'
		);
	} );

	it( 'keeps the blocks undimmed in their place while there’s no spot', () => {
		const doc = canvas();
		createDropGhost( doc, [ 'moved' ] ).rest();

		expect( ghostIn( doc ) ).toBe( null );
		expect( doc.head.querySelector( 'style' ).textContent ).toContain(
			'[data-block="moved"]{opacity:1!important'
		);
	} );

	it( 'leaves the canvas as it was once removed', () => {
		const doc = canvas();
		const before = doc.body.innerHTML;
		const ghost = createDropGhost( doc, [ 'moved' ] );
		ghost.place( {
			rootClientId: '',
			index: 0,
			order: [ 'first', 'moved' ],
		} );
		ghost.remove();

		expect( doc.body.innerHTML ).toBe( before );
		expect( doc.head.innerHTML ).toBe( '' );
	} );

	describe( 'beside a block', () => {
		const order = [ 'first', 'columns', 'group', 'moved' ];
		const beside = ( doc ) =>
			doc.querySelector( `.${ DROP_GHOST_CLASS }-beside` );
		const texts = ( doc ) =>
			Array.from( beside( doc ).children, ( item ) =>
				item.textContent.trim()
			);

		it.each( [
			[ 'left', [ 'Moved text', 'First' ] ],
			[ 'right', [ 'First', 'Moved text' ] ],
		] )( 'shows the block and the copy, on its %s', ( side, expected ) => {
			const doc = canvas();
			const spot = { rootClientId: '', index: 0, order, side };

			expect(
				createDropGhost( doc, [ 'moved' ] ).placeBeside( spot, null )
			).toBe( true );
			expect( texts( doc ) ).toEqual( expected );
			expect( beside( doc ).previousElementSibling.id ).toBe(
				'block-first'
			);
			expect( beside( doc ).inert ).toBe( true );
			const styles = doc.head.querySelector( 'style' ).textContent;
			expect( styles ).toContain( '#block-moved{' );
			expect( styles ).toContain( '#block-first{position:absolute' );
		} );

		it( 'looks like the block the drop makes', () => {
			const doc = canvas();
			const ghost = createDropGhost( doc, [ 'moved' ] );
			const spot = { rootClientId: '', index: 0, order, side: 'left' };

			ghost.placeBeside( { ...spot, isGallery: true }, null );
			expect( beside( doc ).matches( '.wp-block-gallery' ) ).toBe( true );
			ghost.placeBeside( { ...spot, isGallery: false }, null );
			expect( beside( doc ).matches( '.wp-block-group.is-nowrap' ) ).toBe(
				true
			);
		} );

		it( 'stands a box for a file that isn’t in the document yet', () => {
			const doc = canvas();
			createDropGhost( doc, [], [ { name: 'core/image' } ] ).placeBeside(
				{ rootClientId: '', index: 0, order, side: 'right' },
				null
			);

			expect(
				beside( doc ).lastChild.matches( 'figure.wp-block-image' )
			).toBe( true );
		} );

		it( 'gives way to a spot between blocks, and leaves nothing', () => {
			const doc = canvas();
			const before = doc.body.innerHTML;
			const ghost = createDropGhost( doc, [ 'moved' ] );
			ghost.placeBeside(
				{ rootClientId: '', index: 0, order, side: 'left' },
				null
			);
			ghost.place( { rootClientId: '', index: 2, order } );
			expect( beside( doc ) ).toBe( null );
			expect( ghostIn( doc ).nextElementSibling.id ).toBe(
				'block-group'
			);

			ghost.remove();
			expect( doc.body.innerHTML ).toBe( before );
		} );

		it( 'stays open over the half it opened, and no further', () => {
			const doc = canvas();
			const ghost = createDropGhost( doc, [ 'moved' ] );
			expect( ghost.isOverBeside( { x: 0, y: 0 } ) ).toBe( false );
			ghost.placeBeside(
				{ rootClientId: '', index: 0, order, side: 'right' },
				null
			);
			beside( doc ).getBoundingClientRect = () => ( {
				left: 100,
				width: 600,
				top: 50,
				bottom: 150,
			} );

			expect( ghost.isOverBeside( { x: 690, y: 100 } ) ).toBe( true );
			expect( ghost.isOverBeside( { x: 410, y: 145 } ) ).toBe( true );
			expect( ghost.isOverBeside( { x: 300, y: 100 } ) ).toBe( false );
			expect( ghost.isOverBeside( { x: 690, y: 170 } ) ).toBe( false );
		} );
	} );

	describe( 'motion', () => {
		const originalMatchMedia = window.matchMedia;
		const originalAnimate = window.Element.prototype.animate;
		const originalRect = window.Element.prototype.getBoundingClientRect;
		afterEach( () => {
			window.matchMedia = originalMatchMedia;
			window.Element.prototype.animate = originalAnimate;
			window.Element.prototype.getBoundingClientRect = originalRect;
		} );

		const placeWith = ( reduce ) => {
			window.matchMedia = () => ( { matches: reduce } );
			window.Element.prototype.animate = jest.fn();
			const doc = canvas();
			// Each block or copy 10px under the one before.
			window.Element.prototype.getBoundingClientRect = function () {
				const top =
					10 *
					Array.from(
						doc.querySelectorAll(
							`[data-block], .${ DROP_GHOST_CLASS }`
						)
					).indexOf( this );
				return { left: 0, width: 10, top, bottom: top + 10 };
			};
			createDropGhost( doc, [ 'moved' ] ).place( {
				rootClientId: '',
				index: 0,
				order: [ 'first', 'moved' ],
			} );
			return window.Element.prototype.animate;
		};

		it( 'slides the copy from the block’s place, never see-through', () => {
			const { calls, contexts } = placeWith( false ).mock;
			const [ keyframes ] =
				calls[ contexts.indexOf( ghostIn( document ) ) ];

			// The block was the sixth, and the copy is the first.
			expect( keyframes[ 0 ].transform ).toBe( 'translate(0px, 50px)' );
			calls.forEach( ( [ frames ] ) =>
				frames.forEach( ( frame ) =>
					expect( frame ).not.toHaveProperty( 'opacity' )
				)
			);
		} );

		it( 'shows it at once when motion is reduced', () => {
			expect( placeWith( true ) ).not.toHaveBeenCalled();
		} );
	} );
} );
