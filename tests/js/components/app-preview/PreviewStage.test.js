import { act, render, screen } from '@testing-library/react';

import PreviewStage from '../../../../src/components/app-preview/PreviewStage';
import { updateAppearanceState } from '../../../../src/theming/appearanceStore';

jest.mock( '../../../../src/components/appearance/SamplePage', () => ( {
	__esModule: true,
	default: () => <p>Sample page</p>,
} ) );

afterEach( () =>
	act( () =>
		updateAppearanceState( {
			isPreviewing: false,
			hasNothingToPreview: false,
			previewTarget: 'page',
		} )
	)
);

it( 'covers the document with the sample only when the preview asks for it', async () => {
	render( <PreviewStage /> );
	expect( screen.queryByText( 'Sample page' ) ).toBeNull();

	act( () => updateAppearanceState( { isPreviewing: true } ) );
	expect( screen.queryByText( 'Sample page' ) ).toBeNull();

	act( () => updateAppearanceState( { previewTarget: 'sample' } ) );
	expect( await screen.findByText( 'Sample page' ) ).toBeVisible();

	act( () => updateAppearanceState( { isPreviewing: false } ) );
	expect( screen.queryByText( 'Sample page' ) ).toBeNull();
} );

it( 'shows the sample in an empty workspace', async () => {
	updateAppearanceState( { isPreviewing: true, hasNothingToPreview: true } );
	render( <PreviewStage /> );
	expect( await screen.findByText( 'Sample page' ) ).toBeVisible();
} );
