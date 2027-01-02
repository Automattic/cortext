import { act, fireEvent, renderHook, screen } from '@testing-library/react';
import { dispatch, select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import {
	SurfaceFocusProvider,
	useSurfaceFocusIntent,
} from '../../../src/components/SurfaceFocusContext';

function wrapper( { children } ) {
	return <SurfaceFocusProvider>{ children }</SurfaceFocusProvider>;
}

function activation( originElement, detail = 0 ) {
	return { currentTarget: originElement, detail };
}

describe( 'SurfaceFocusProvider', () => {
	it( 'creates a keyboard request and replaces the previous one', () => {
		const firstOrigin = document.createElement( 'button' );
		const secondOrigin = document.createElement( 'button' );
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		let firstToken;
		act( () => {
			firstToken = result.current.requestFromActivation(
				activation( firstOrigin ),
				41
			);
		} );
		expect( result.current.request ).toEqual( {
			token: firstToken,
			documentId: 41,
			originElement: firstOrigin,
		} );

		let secondToken;
		act( () => {
			secondToken = result.current.requestFromActivation(
				activation( secondOrigin ),
				42
			);
		} );
		expect( secondToken ).toBeGreaterThan( firstToken );
		expect( result.current.request ).toEqual( {
			token: secondToken,
			documentId: 42,
			originElement: secondOrigin,
		} );
	} );

	it( 'creates a request from code that focus moves do not cancel', () => {
		const elsewhere = document.createElement( 'button' );
		document.body.append( elsewhere );
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		let token;
		act( () => {
			token = result.current.requestForDocument( 43 );
		} );
		act( () => {
			elsewhere.focus();
		} );
		expect( result.current.request ).toEqual( {
			token,
			documentId: 43,
			originElement: null,
		} );

		act( () => {
			document.dispatchEvent( new Event( 'pointerdown' ) );
		} );
		expect( result.current.request ).toBeNull();
		elsewhere.remove();
	} );

	it( 'cancels a pending request on pointer activation', () => {
		const origin = document.createElement( 'button' );
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		act( () => {
			result.current.requestFromActivation( activation( origin ), 41 );
		} );
		act( () => {
			result.current.requestFromActivation( activation( origin, 1 ), 41 );
		} );

		expect( result.current.request ).toBeNull();
	} );

	it( 'consumes only the request with the current token', () => {
		const origin = document.createElement( 'button' );
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );
		let firstToken;
		let secondToken;
		const onConsume = jest.fn();

		act( () => {
			firstToken = result.current.requestFromActivation(
				activation( origin ),
				41
			);
			secondToken = result.current.requestFromActivation(
				activation( origin ),
				42
			);
		} );

		act( () => {
			expect( result.current.consume( firstToken, onConsume ) ).toBe(
				false
			);
		} );
		expect( onConsume ).not.toHaveBeenCalled();
		expect( result.current.request?.token ).toBe( secondToken );

		act( () => {
			expect( result.current.consume( secondToken, onConsume ) ).toBe(
				true
			);
			expect( result.current.consume( secondToken, onConsume ) ).toBe(
				false
			);
		} );
		expect( onConsume ).toHaveBeenCalledTimes( 1 );
		expect( result.current.request ).toBeNull();
	} );

	it( 'cancels when focus leaves the activating control', () => {
		const origin = document.createElement( 'button' );
		const next = document.createElement( 'button' );
		document.body.append( origin, next );
		origin.focus();
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		act( () => {
			result.current.requestFromActivation( activation( origin ), 41 );
		} );
		act( () => next.focus() );

		expect( result.current.request ).toBeNull();
		origin.remove();
		next.remove();
	} );

	it( 'cancels on pointer input even if focus stays put', () => {
		const origin = document.createElement( 'button' );
		const nonFocusableTarget = document.createElement( 'div' );
		document.body.append( origin, nonFocusableTarget );
		origin.focus();
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		act( () => {
			result.current.requestFromActivation( activation( origin ), 41 );
		} );
		act( () => {
			nonFocusableTarget.dispatchEvent(
				new window.MouseEvent( 'pointerdown', { bubbles: true } )
			);
		} );

		expect( document.activeElement ).toBe( origin );
		expect( result.current.request ).toBeNull();
		origin.remove();
		nonFocusableTarget.remove();
	} );

	it( 'cancels on back or forward navigation', () => {
		const origin = document.createElement( 'button' );
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		act( () => {
			result.current.requestFromActivation( activation( origin ), 41 );
		} );
		act( () =>
			window.dispatchEvent( new window.PopStateEvent( 'popstate' ) )
		);

		expect( result.current.request ).toBeNull();
	} );

	it( 'cancels when focus leaves the browser window', () => {
		const origin = document.createElement( 'button' );
		document.body.appendChild( origin );
		origin.focus();
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );

		act( () => {
			result.current.requestFromActivation( activation( origin ), 41 );
		} );
		act( () => window.dispatchEvent( new window.FocusEvent( 'blur' ) ) );

		expect( document.activeElement ).toBe( origin );
		expect( result.current.request ).toBeNull();
		origin.remove();
	} );
} );

describe( 'the field for what is typed while a document opens', () => {
	const field = () => screen.queryByRole( 'textbox' );
	const notices = () => select( noticesStore ).getNotices();
	const type = ( value ) =>
		fireEvent.change( field(), { target: { value } } );

	function open( documentId, title ) {
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );
		act( () => {
			result.current.requestForDocument( documentId, title );
		} );
		return result;
	}

	afterEach( () => {
		notices().forEach( ( { id } ) =>
			dispatch( noticesStore ).removeNotice( id )
		);
	} );

	it( 'takes the cursor and says what it is for', () => {
		const result = open( 41, 'Trip to Lisbon' );

		expect( field() ).toHaveFocus();
		expect( field() ).toHaveAccessibleName( 'Text for “Trip to Lisbon”' );

		act( () => {
			result.current.requestForDocument( 42 );
		} );
		expect( field() ).toHaveFocus();
		expect( field() ).toHaveAccessibleName( 'Text for the new document' );
	} );

	it( 'does not open for a document opened from the keyboard', () => {
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );
		act( () => {
			result.current.requestFromActivation(
				activation( document.createElement( 'button' ) ),
				41
			);
		} );

		expect( field() ).toBeNull();
	} );

	it( 'gives the document everything typed until the cursor leaves it', () => {
		const result = open( 41, 'Trip to Lisbon' );
		const take = jest.fn( () => true );
		let seen;
		type( 'Book the' );

		act( () => {
			result.current.consume( result.current.request.token, ( input ) => {
				seen = input.value;
				return take;
			} );
		} );
		expect( seen ).toBe( 'Book the' );
		expect( take ).not.toHaveBeenCalled();

		type( 'Book the flights' );
		act( () => field().blur() );

		expect( take ).toHaveBeenCalledTimes( 1 );
		expect( take ).toHaveBeenCalledWith( 'Book the flights' );
		expect( field() ).toBeNull();
		expect( notices() ).toHaveLength( 0 );
	} );

	it( 'keeps the text for its document after a click elsewhere', () => {
		const result = open( 41, 'Trip to Lisbon' );
		type( 'Book the flights' );

		act( () => {
			document.dispatchEvent( new Event( 'pointerdown' ) );
		} );

		expect( result.current.request ).toMatchObject( {
			documentId: 41,
			leavesCursor: true,
		} );
		expect( field() ).toHaveValue( 'Book the flights' );
	} );

	it( 'waits for a half-typed character', () => {
		const result = open( 41, 'Trip to Lisbon' );

		fireEvent.compositionStart( field() );
		expect( result.current.request.isComposing ).toBe( true );

		fireEvent.compositionEnd( field() );
		expect( result.current.request.isComposing ).toBe( false );
	} );

	it.each( [
		[ 'its document is left', ( current ) => current.leave( 41 ) ],
		[
			'another document is created',
			( current ) => current.requestForDocument( 42, 'Trip to Porto' ),
		],
		[
			'the document cannot take it',
			( current ) => current.consume( current.request.token ),
		],
	] )( 'offers the text to copy when %s', async ( _, happen ) => {
		const writeText = jest.fn( () => Promise.resolve() );
		Object.defineProperty( window.navigator, 'clipboard', {
			configurable: true,
			value: { writeText },
		} );
		const result = open( 41, 'Trip to Lisbon' );
		type( 'Book the flights' );

		act( () => {
			happen( result.current );
		} );

		expect( notices() ).toHaveLength( 1 );
		expect( notices()[ 0 ].content ).toBe(
			"What you typed wasn't added to “Trip to Lisbon”."
		);
		await act( () => notices()[ 0 ].actions[ 0 ].onClick() );
		expect( writeText ).toHaveBeenCalledWith( 'Book the flights' );
		delete window.navigator.clipboard;
	} );

	it( 'takes what is typed while the document is being created', async () => {
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );
		let finish;
		let created;
		act( () => {
			created = result.current.requestForCreation(
				() => new Promise( ( resolve ) => ( finish = resolve ) ),
				'Trip to Lisbon'
			);
		} );
		expect( field() ).toHaveFocus();
		expect( result.current.request.documentId ).toBeNull();
		type( 'Book the flights' );
		act( () => result.current.leave( 7 ) );

		await act( async () => {
			finish( { id: 41 } );
			expect( await created ).toEqual( { id: 41 } );
		} );

		expect( result.current.request.documentId ).toBe( 41 );
		expect( field() ).toHaveValue( 'Book the flights' );
	} );

	it( 'offers the text to copy when the document is not created', async () => {
		const { result } = renderHook( () => useSurfaceFocusIntent(), {
			wrapper,
		} );
		let fail;
		let created;
		act( () => {
			created = result.current.requestForCreation(
				() => new Promise( ( _, reject ) => ( fail = reject ) ),
				'Trip to Lisbon'
			);
		} );
		type( 'Book the flights' );

		await act( async () => {
			fail( new Error( 'Nope' ) );
			await expect( created ).rejects.toThrow( 'Nope' );
		} );

		expect( field() ).toBeNull();
		expect( result.current.request ).toBeNull();
		expect( notices() ).toHaveLength( 1 );
	} );

	it( 'goes away quietly when nothing was typed', () => {
		const result = open( 41, 'Trip to Lisbon' );

		act( () => result.current.leave( 7 ) );
		expect( field() ).not.toBeNull();

		act( () => result.current.leave( 41 ) );
		expect( field() ).toBeNull();
		expect( result.current.request ).toBeNull();
		expect( notices() ).toHaveLength( 0 );
	} );
} );
