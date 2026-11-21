import { fireEvent, render, screen } from '@testing-library/react';

import MediaPicker, { getHostWp } from '../../../src/components/MediaPicker';

describe( 'getHostWp', () => {
	it( 'uses media from the current window first', () => {
		const currentWp = { media: jest.fn() };
		const parentWp = { media: jest.fn() };
		const parentWindow = { wp: parentWp };
		parentWindow.parent = parentWindow;

		const currentWindow = {
			wp: currentWp,
			parent: parentWindow,
		};

		expect( getHostWp( currentWindow ) ).toBe( currentWp );
	} );

	it( 'falls back to the parent window', () => {
		const parentWp = { media: jest.fn() };
		const parentWindow = { wp: parentWp };
		parentWindow.parent = parentWindow;

		const currentWindow = {
			wp: {},
			parent: parentWindow,
		};

		expect( getHostWp( currentWindow ) ).toBe( parentWp );
	} );

	it( 'does not crash on cross-origin parents', () => {
		const currentWindow = {
			wp: {},
			get parent() {
				throw new Error( 'Cross-origin parent' );
			},
		};

		expect( getHostWp( currentWindow ) ).toBeNull();
	} );
} );

describe( 'MediaPicker', () => {
	afterEach( () => {
		delete window.wp;
	} );

	function mockMediaFrame( selected ) {
		const handlers = {};
		const frame = {
			on: ( event, handler ) => {
				handlers[ event ] = handler;
			},
			open: () => handlers.select?.(),
			state: () => ( {
				get: () => ( {
					toJSON: () => selected,
					first: () => ( { toJSON: () => selected[ 0 ] } ),
				} ),
			} ),
		};
		const media = jest.fn( () => frame );
		window.wp = { media };
		return media;
	}

	it( 'opens a multi-select frame for any type and returns every pick', () => {
		const media = mockMediaFrame( [ { id: 1 }, { id: 2 } ] );
		const onSelect = jest.fn();
		render(
			<MediaPicker
				allowedTypes={ null }
				multiple
				onSelect={ onSelect }
				render={ ( { open } ) => (
					<button type="button" onClick={ open }>
						Pick
					</button>
				) }
			/>
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'Pick' } ) );

		expect( media ).toHaveBeenCalledWith(
			expect.objectContaining( {
				library: { cortext_media: 'cortext' },
				multiple: 'add',
			} )
		);
		expect( onSelect ).toHaveBeenCalledWith( [ { id: 1 }, { id: 2 } ] );
	} );

	it( 'keeps single-select image picks by default', () => {
		const media = mockMediaFrame( [ { id: 3 } ] );
		const onSelect = jest.fn();
		render(
			<MediaPicker
				onSelect={ onSelect }
				render={ ( { open } ) => (
					<button type="button" onClick={ open }>
						Pick
					</button>
				) }
			/>
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'Pick' } ) );

		expect( media ).toHaveBeenCalledWith(
			expect.objectContaining( {
				library: { type: [ 'image' ], cortext_media: 'cortext' },
				multiple: false,
			} )
		);
		expect( onSelect ).toHaveBeenCalledWith( { id: 3 } );
	} );
} );
