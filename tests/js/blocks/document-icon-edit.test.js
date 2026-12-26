import { render, screen } from '@testing-library/react';

let mockIdentity;
jest.mock( '../../../src/hooks/useRevisions', () => ( {
	useRevisionedDocumentIdentity: () => mockIdentity,
} ) );
jest.mock( '@wordpress/block-editor', () => ( {
	BlockControls: () => null,
	InspectorControls: () => null,
	store: {},
	useBlockProps: ( props ) => props,
} ) );
jest.mock( '@wordpress/core-data', () => ( {
	store: {},
	useEntityProp: () => [ {} ],
} ) );
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( {} ),
	useSelect: () => undefined,
} ) );
jest.mock( '../../../src/components/DocumentIcon', () => ( { icon } ) => (
	<span>{ icon }</span>
) );
jest.mock(
	'../../../src/components/DocumentIdentityControls',
	() =>
		( { renderToggle } ) =>
			renderToggle( { onToggle: () => {} } )
);

import Edit from '../../../src/blocks/document-icon/edit';

function renderIcon( identity ) {
	mockIdentity = { iconChanged: false, ...identity };
	return render(
		<Edit context={ { postId: 7, postType: 'crtxt_document' } } />
	);
}

describe( 'Document icon in the editor', () => {
	it( 'offers to add one in a document but not in a version', () => {
		const { unmount } = renderIcon( { iconMeta: '' } );
		expect(
			screen.getByRole( 'button', { name: 'Add icon' } )
		).toBeVisible();
		unmount();

		renderIcon( { iconMeta: '', isRevisionsMode: true } );
		expect( screen.queryByRole( 'button' ) ).toBeNull();
	} );

	it( 'shows the icon of a version without the button to change it', () => {
		renderIcon( { iconMeta: 'star', isRevisionsMode: true } );
		expect( screen.getByText( 'star' ) ).toBeVisible();
		expect( screen.queryByRole( 'button' ) ).toBeNull();
	} );
} );
