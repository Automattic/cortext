import { act, render, screen } from '@testing-library/react';
import { dispatch } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import CortextSnackbars from '../../../src/components/CortextSnackbars';

const snackbar = { type: 'snackbar' };

describe( 'CortextSnackbars', () => {
	it( 'shows upload errors from core blocks and hides other core notices', () => {
		render( <CortextSnackbars /> );
		act( () => {
			const { createErrorNotice, createSuccessNotice } =
				dispatch( noticesStore );
			createErrorNotice( 'The upload failed.', snackbar );
			createSuccessNotice( 'Post updated.', snackbar );
			createSuccessNotice( 'Moved to Trash.', {
				...snackbar,
				id: 'cortext-trash',
			} );
		} );

		const shown = ( text ) =>
			screen.queryAllByText( text, {
				selector: '.components-snackbar__content',
			} );
		expect( shown( 'The upload failed.' ) ).toHaveLength( 1 );
		expect( shown( 'Moved to Trash.' ) ).toHaveLength( 1 );
		expect( shown( 'Post updated.' ) ).toHaveLength( 0 );
	} );
} );
