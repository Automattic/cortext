/**
 * Tests for `src/hooks/useDropLanding.js`.
 */
import { act, renderHook } from '@testing-library/react';

import useDropLanding from '../../../src/hooks/useDropLanding';

function deferred() {
	let resolve;
	const promise = new Promise( ( done ) => {
		resolve = done;
	} );
	return { promise, resolve };
}

describe( 'useDropLanding', () => {
	const originalAnimate = window.Element.prototype.animate;
	const originalMatchMedia = window.matchMedia;
	let steps;

	beforeEach( () => {
		steps = [];
		window.matchMedia = () => ( { matches: false } );
		window.Element.prototype.animate = jest.fn( function ( keyframes ) {
			const completion = deferred();
			steps.push( { target: this, keyframes, ...completion } );
			return { finished: completion.promise, cancel: jest.fn() };
		} );
	} );

	afterEach( () => {
		window.matchMedia = originalMatchMedia;
		if ( originalAnimate ) {
			window.Element.prototype.animate = originalAnimate;
		} else {
			delete window.Element.prototype.animate;
		}
	} );

	it( 'lands at once without motion', () => {
		window.matchMedia = () => ( { matches: true } );
		const { result } = renderHook( () => useDropLanding() );
		const onLand = jest.fn();

		act( () => result.current.prepareLanding( onLand ) );

		expect( onLand ).toHaveBeenCalledTimes( 1 );
		expect( window.Element.prototype.animate ).not.toHaveBeenCalled();
	} );

	it( 'keeps what holds the focus in the item rendered while the copy lands', async () => {
		const { result } = renderHook( () => useDropLanding() );
		const overlay = document.createElement( 'div' );
		overlay.getBoundingClientRect = () => ( { left: 0, top: 0 } );
		const item = document.createElement( 'div' );
		item.getBoundingClientRect = () => ( { left: 0, top: 0 } );
		const handle = document.createElement( 'button' );
		item.appendChild( handle );
		document.body.append( overlay, item );
		handle.focus();

		act( () => result.current.prepareLanding( jest.fn() ) );
		act( () => {
			result.current.dropAnimation( {
				active: { node: item },
				dragOverlay: { node: overlay },
			} );
		} );

		expect( item.style.visibility ).toBe( 'hidden' );
		expect( handle.style.visibility ).toBe( 'visible' );
		expect( handle.style.opacity ).toBe( '0' );

		await act( async () => {
			steps.forEach( ( step ) => step.resolve() );
			await new Promise( ( done ) => setTimeout( done, 120 ) );
		} );

		expect( item.style.visibility ).toBe( '' );
		expect( handle.style.visibility ).toBe( '' );
		expect( handle.style.opacity ).toBe( '' );
		overlay.remove();
		item.remove();
	} );

	it( 'slides the copy onto the item, then shows the item and fades the lift', async () => {
		const { result } = renderHook( () => useDropLanding() );
		const onLand = jest.fn();
		const overlay = document.createElement( 'div' );
		const lift = document.createElement( 'div' );
		lift.className = 'cortext-drag-lift';
		overlay.appendChild( lift );
		overlay.getBoundingClientRect = () => ( { left: 50, top: 100 } );
		const item = document.createElement( 'div' );
		item.getBoundingClientRect = () => ( { left: 10, top: 40 } );
		document.body.append( overlay, item );

		act( () => result.current.prepareLanding( onLand ) );
		let landing;
		act( () => {
			landing = result.current.dropAnimation( {
				active: { node: item },
				dragOverlay: { node: overlay },
				transform: { x: 5, y: 5 },
			} );
		} );

		// The item waits out of sight while the copy moves onto it and
		// straightens.
		expect( item.style.visibility ).toBe( 'hidden' );
		expect( steps[ 0 ].target ).toBe( overlay );
		expect( steps[ 0 ].keyframes[ 1 ].transform ).toBe(
			'translate3d(-35px, -55px, 0) scaleX(1) scaleY(1)'
		);
		expect( steps[ 1 ].target ).toBe( lift );
		expect( steps[ 1 ].keyframes ).toEqual( [
			{ rotate: '0deg', translate: '0px 0px' },
		] );
		expect( onLand ).not.toHaveBeenCalled();

		await act( async () => {
			steps[ 0 ].resolve();
			steps[ 1 ].resolve();
			await Promise.resolve();
		} );
		await act( async () => {
			await new Promise( ( done ) => setTimeout( done, 120 ) );
		} );

		expect( onLand ).toHaveBeenCalledTimes( 1 );
		expect( item.style.visibility ).toBe( '' );
		expect( steps[ 2 ].target ).toBe( lift );
		expect( steps[ 2 ].keyframes ).toEqual( [
			{ opacity: 1 },
			{ opacity: 0 },
		] );

		await act( async () => {
			steps[ 2 ].resolve();
			await landing;
		} );
		overlay.remove();
		item.remove();
	} );

	it( 'lands on the place the item keeps, not where it is sliding through', () => {
		const { result } = renderHook( () => useDropLanding() );
		const box = { width: 100, height: 20 };
		const overlay = document.createElement( 'div' );
		overlay.getBoundingClientRect = () => ( {
			...box,
			left: 50,
			top: 100,
		} );
		// The item is still shifted 30px down while it slides home.
		const item = document.createElement( 'div' );
		item.style.transform = 'matrix(1, 0, 0, 1, 0, 30)';
		item.style.transformOrigin = '0px 0px';
		item.getBoundingClientRect = () => ( { ...box, left: 10, top: 70 } );
		document.body.append( overlay, item );

		act( () => result.current.prepareLanding( jest.fn() ) );
		act( () => {
			result.current.dropAnimation( {
				active: { node: item },
				dragOverlay: { node: overlay },
			} );
		} );

		expect( steps[ 0 ].keyframes[ 1 ].transform ).toBe(
			'translate3d(-40px, -60px, 0) scaleX(1) scaleY(1)'
		);
		overlay.remove();
		item.remove();
	} );
} );
