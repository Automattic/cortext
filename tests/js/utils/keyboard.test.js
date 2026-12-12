import { isComposingEvent } from '../../../src/utils/keyboard';

describe( 'isComposingEvent', () => {
	it( 'is true for a DOM key press during a composition', () => {
		const event = new KeyboardEvent( 'keydown', {
			key: 'Enter',
			isComposing: true,
		} );

		expect( isComposingEvent( event ) ).toBe( true );
	} );

	it( 'reads the native event behind a React event', () => {
		expect(
			isComposingEvent( {
				key: 'Enter',
				nativeEvent: { isComposing: true },
			} )
		).toBe( true );
	} );

	it( 'is true for the keyCode 229 that ends a composition in Safari', () => {
		expect(
			isComposingEvent( {
				key: 'Enter',
				keyCode: 229,
				nativeEvent: { isComposing: false },
			} )
		).toBe( true );
	} );

	it( 'is false for a plain Enter', () => {
		const event = new KeyboardEvent( 'keydown', { key: 'Enter' } );

		expect( isComposingEvent( event ) ).toBe( false );
		expect(
			isComposingEvent( {
				key: 'Enter',
				keyCode: 13,
				nativeEvent: event,
			} )
		).toBe( false );
	} );
} );
