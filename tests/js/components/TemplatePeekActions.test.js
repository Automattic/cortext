import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( template, value ) => template.replace( '%s', value ),
} ) );
jest.mock( '@wordpress/icons', () => ( { copy: 'copy', trash: 'trash' } ) );
jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { label, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ label }
		</button>
	),
	__experimentalConfirmDialog: ( { children, onConfirm } ) => (
		<div role="dialog">
			{ children }
			<button type="button" onClick={ onConfirm }>
				Confirm
			</button>
		</div>
	),
} ) );

const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );
jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );

const mockOpenDocument = jest.fn();
const mockCloseDocument = jest.fn();
jest.mock( '../../../src/components/DocumentPeekProvider', () => ( {
	useDocumentPeekActions: () => ( {
		openDocument: mockOpenDocument,
		closeDocument: mockCloseDocument,
	} ),
} ) );

const mockActions = {};
jest.mock( '../../../src/templates/useTemplateActions', () =>
	jest.fn( ( id, callbacks ) => {
		Object.assign( mockActions, callbacks );
		return {
			duplicate: () => callbacks.onDuplicated( { id: 400 } ),
			remove: () => callbacks.onDeleted(),
			isBusy: false,
			error: mockActions.error ?? null,
			dismissError: jest.fn(),
		};
	} )
);

import TemplatePeekActions from '../../../src/components/TemplatePeekActions';

const template = { id: 318, title: { raw: 'Bug report' } };

beforeEach( () => {
	jest.clearAllMocks();
	mockActions.error = null;
} );

describe( 'TemplatePeekActions', () => {
	it( 'opens the copy in the peek', () => {
		render(
			<TemplatePeekActions template={ template } collectionId={ 7 } />
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Duplicate template' } )
		);

		expect( mockOpenDocument ).toHaveBeenCalledWith( {
			id: 400,
			postType: 'crtxt_template',
			collectionId: 7,
			over: true,
		} );
	} );

	it( 'closes the peek once the template is deleted, after asking', async () => {
		render(
			<TemplatePeekActions template={ template } collectionId={ 7 } />
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Delete template' } )
		);
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			'Delete “Bug report”?'
		);
		expect( mockCloseDocument ).not.toHaveBeenCalled();
		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: 'Confirm' } ) )
		);

		expect( mockCloseDocument ).toHaveBeenCalled();
	} );

	it( 'reports a failure as a snackbar', () => {
		mockActions.error = "Couldn't delete the template.";
		render(
			<TemplatePeekActions template={ template } collectionId={ 7 } />
		);

		expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
			"Couldn't delete the template.",
			{ id: 'cortext-template-action', type: 'snackbar' }
		);
	} );
} );
