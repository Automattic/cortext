/**
 * What an import's status line says while a tick waits to be tried again:
 * only an import through Notion's API waits on Notion.
 */

import { render, screen } from '@testing-library/react';

import { ImportJobLine } from '../../../src/components/ImportJobStatus';

const waiting = ( source ) => ( {
	status: 'running',
	source,
	processed: 0,
	retryAfter: 5,
} );

describe( 'ImportJobLine', () => {
	it( 'says it waits for Notion on an import through Notion’s API', () => {
		render( <ImportJobLine job={ waiting( 'notion' ) } /> );

		expect( screen.getByText( 'Waiting for Notion: 5 s…' ) ).toBeVisible();
	} );

	it.each( [ 'scf', 'notion-export' ] )(
		'says it tries again on a %s import',
		( source ) => {
			render( <ImportJobLine job={ waiting( source ) } /> );

			expect( screen.getByText( 'Trying again in 5 s…' ) ).toBeVisible();
			expect(
				screen.queryByText( /Waiting for Notion/ )
			).not.toBeInTheDocument();
		}
	);
} );
