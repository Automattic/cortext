import { resolveAnchor } from '../../../src/tour/anchors';

function place( element, { left, top, width, height } ) {
	element.getBoundingClientRect = () => ( {
		left,
		top,
		right: left + width,
		bottom: top + height,
		width,
		height,
	} );
}

beforeEach( () => {
	document.body.innerHTML = `
		<button class="type" data-type="relation">Relation</button>
		<button class="type" data-type="rollup">Rollup</button>
		<div inert><button class="hidden-away">Away</button></div>
	`;
	const [ relation, rollup ] = document.querySelectorAll( '.type' );
	place( relation, { left: 10, top: 100, width: 80, height: 30 } );
	place( rollup, { left: 100, top: 100, width: 80, height: 30 } );
	place( document.querySelector( '.hidden-away' ), {
		left: 0,
		top: 0,
		width: 10,
		height: 10,
	} );
} );

it( 'points at the first match on screen', () => {
	const anchor = resolveAnchor( [ { selector: '.type' } ] );

	expect( anchor.element.dataset.type ).toBe( 'relation' );
	expect( anchor.rect ).toEqual( {
		left: 10,
		top: 100,
		right: 90,
		bottom: 130,
	} );
} );

it( 'lights every match together when asked to', () => {
	const anchor = resolveAnchor( [ { selector: '.type', all: true } ] );

	expect( anchor.elements ).toHaveLength( 2 );
	expect( anchor.rect ).toEqual( {
		left: 10,
		top: 100,
		right: 180,
		bottom: 130,
	} );
} );

it( 'skips targets that are inert or missing and tries the next candidate', () => {
	expect( resolveAnchor( [ { selector: '.hidden-away' } ] ) ).toBeNull();
	expect(
		resolveAnchor( [ { selector: '.missing' }, { selector: '.type' } ] )
			.element.dataset.type
	).toBe( 'relation' );
} );
