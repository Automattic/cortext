import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
} ) );

jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	createTemplate: jest.fn(),
	notifyTemplatesChanged: jest.fn(),
	TEMPLATE_KIND_ROW: 'row',
} ) );

jest.mock( '../../../src/components/TemplatesManagerModal', () => ( {
	__esModule: true,
	default: ( { children, onCreate, onEdit, onClose } ) => (
		<div data-testid="manager">
			<button type="button" onClick={ onCreate }>
				New template
			</button>
			<button type="button" onClick={ () => onEdit( 5 ) }>
				Edit 5
			</button>
			<button type="button" onClick={ onClose }>
				Close list
			</button>
			{ children }
		</div>
	),
} ) );

jest.mock( '../../../src/components/TemplateEditorModal', () => ( {
	__esModule: true,
	default: ( { templateId, onBack, onClose } ) => (
		<div data-testid="editor">
			{ templateId }
			<button type="button" onClick={ onBack }>
				Back
			</button>
			<button type="button" onClick={ onClose }>
				Close editor
			</button>
		</div>
	),
} ) );

import RowTemplatesManager from '../../../src/components/RowTemplatesManager';
import { createTemplate, notifyTemplatesChanged } from '../../../src/templates';

function renderManager() {
	const onClose = jest.fn();
	render(
		<RowTemplatesManager
			collectionId={ 7 }
			fields={ [] }
			onClose={ onClose }
		/>
	);
	return onClose;
}

beforeEach( () => {
	createTemplate.mockReset();
	notifyTemplatesChanged.mockReset();
} );

describe( 'RowTemplatesManager', () => {
	it( 'opens a template on top of the list and goes back to it', async () => {
		renderManager();

		fireEvent.click( screen.getByText( 'Edit 5' ) );
		expect( await screen.findByTestId( 'editor' ) ).toHaveTextContent(
			'5'
		);

		fireEvent.click( screen.getByText( 'Back' ) );
		expect( screen.queryByTestId( 'editor' ) ).toBeNull();
		expect( screen.getByTestId( 'manager' ) ).toBeInTheDocument();
	} );

	it( 'closes the list from the editor', async () => {
		const onClose = renderManager();

		fireEvent.click( screen.getByText( 'Edit 5' ) );
		fireEvent.click( await screen.findByText( 'Close editor' ) );

		expect( onClose ).toHaveBeenCalled();
	} );

	it( 'creates a template for the collection and opens it', async () => {
		createTemplate.mockResolvedValueOnce( { id: 9 } );
		renderManager();

		await act( async () => {
			fireEvent.click( screen.getByText( 'New template' ) );
		} );

		expect( createTemplate ).toHaveBeenCalledWith( {
			kind: 'row',
			collection_id: 7,
			title: 'Untitled template',
		} );
		expect( notifyTemplatesChanged ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
		expect( await screen.findByTestId( 'editor' ) ).toHaveTextContent(
			'9'
		);
	} );
} );
