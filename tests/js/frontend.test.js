/**
 * Tests for `src/frontend.js`.
 */
import { act } from '@testing-library/react';

const mockViews = jest.fn( () => null );

jest.mock( '../../src/components/PublicDataView', () => ( {
	PublicDataViews: ( props ) => mockViews( props ),
	PublicDataViewErrorBoundary: ( { children } ) => children,
	PublicDataViewErrorFallback: () => null,
} ) );

describe( 'published collection views', () => {
	afterEach( () => {
		document.body.innerHTML = '';
	} );

	it( "read their settings only from the block's own script", async () => {
		document.body.innerHTML = `
			<div data-cortext-data-view><pre class="cortext-dv-init">{"views":["text"]}</pre></div>
			<div data-cortext-data-view>
				<div data-cortext-data-view><script type="application/json" class="cortext-dv-init">{"views":["block"]}</script></div>
			</div>`;

		await act( async () => {
			require( '../../src/frontend' );
		} );

		expect( mockViews ).toHaveBeenCalled();
		mockViews.mock.calls.forEach( ( [ { init } ] ) =>
			expect( init ).toEqual( { views: [ 'block' ] } )
		);
		expect( document.querySelector( 'pre' ) ).not.toBeNull();
	} );
} );
