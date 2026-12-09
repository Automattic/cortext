import { act, render, screen } from '@testing-library/react';

jest.mock( '../../src/components/DocumentVisibilityModal', () => ( props ) => (
	<div role="dialog">{ `Visibility of ${ props.postId }` }</div>
) );

import DocumentVisibilityHost, {
	openDocumentVisibility,
} from '../../src/components/DocumentVisibilityHost';

describe( 'DocumentVisibilityHost', () => {
	it( 'opens the modal for the document it is asked about', () => {
		render( <DocumentVisibilityHost /> );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();

		act( () => openDocumentVisibility( 42 ) );

		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			'Visibility of 42'
		);
	} );

	it( 'ignores a request without a document', () => {
		render( <DocumentVisibilityHost /> );

		act( () => openDocumentVisibility( undefined ) );

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );
} );
