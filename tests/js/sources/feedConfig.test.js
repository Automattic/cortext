/**
 * Tests for `src/sources/configs/feed.js`: the settings step of a synced
 * collection of an RSS or Atom feed.
 */

import { fireEvent, render, screen } from '@testing-library/react';

import {
	FEED_SOURCE,
	FeedConfig,
	looksLikeAddress,
} from '../../../src/sources/configs/feed';
import { getSourceConfig } from '../../../src/sources/registry';

describe( 'looksLikeAddress', () => {
	it.each( [
		[ 'https://example.com/feed', true ],
		[ 'http://example.com', true ],
		[ 'example.com', true ],
		[ 'example', false ],
		[ 'not an address.com', false ],
		[ '', false ],
		[ undefined, false ],
	] )( '%s → %s', ( text, expected ) => {
		expect( looksLikeAddress( text ) ).toBe( expected );
	} );
} );

describe( 'feed settings step', () => {
	it( 'is ready once there’s an address', () => {
		const step = getSourceConfig( FEED_SOURCE );

		expect( step.isReady( { url: 'https://example.com/feed' } ) ).toBe(
			true
		);
		expect( step.isReady( {} ) ).toBe( false );
		expect( step.Reconnect ).toBeNull();
	} );

	it( 'asks for the address and says a site’s address works', () => {
		const onChange = jest.fn();
		render( <FeedConfig config={ { other: 1 } } onChange={ onChange } /> );

		expect(
			screen.getByText(
				'An RSS or Atom feed. A site’s address works too.'
			)
		).toBeInTheDocument();
		fireEvent.change( screen.getByLabelText( 'Feed address' ), {
			target: { value: 'https://example.com' },
		} );

		expect( onChange ).toHaveBeenCalledWith( {
			other: 1,
			url: 'https://example.com',
		} );
	} );
} );
