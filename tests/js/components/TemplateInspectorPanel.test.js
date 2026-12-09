import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( template, value ) => template.replace( '%s', value ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ children }
		</button>
	),
	Notice: ( { children } ) => <div role="alert">{ children }</div>,
	PanelBody: ( { children } ) => <div>{ children }</div>,
	ToggleControl: ( { label, checked, onChange, disabled } ) => (
		<input
			type="checkbox"
			aria-label={ label }
			checked={ checked }
			disabled={ disabled }
			onChange={ ( event ) => onChange( event.target.checked ) }
		/>
	),
	__experimentalConfirmDialog: ( { children, onConfirm } ) => (
		<div role="dialog">
			{ children }
			<button type="button" onClick={ onConfirm }>
				Confirm
			</button>
		</div>
	),
	__experimentalHStack: ( { children } ) => <div>{ children }</div>,
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
	useEntityRecord: jest.fn(),
} ) );

const mockClearEdits = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { clearEntityRecordEdits: mockClearEdits } ),
} ) );

const mockFlush = jest.fn();
jest.mock( '../../../src/components/ActiveEditorContext', () => ( {
	useActiveEditor: () => ( { flushActiveEditor: mockFlush } ),
} ) );

const mockOpenTemplate = jest.fn();
const mockOpenTemplatesList = jest.fn();
jest.mock( '../../../src/templates/actions', () => ( {
	...jest.requireActual( '../../../src/templates/constants' ),
	deleteTemplate: jest.fn(),
	duplicateTemplate: jest.fn(),
	setTemplateDefault: jest.fn(),
} ) );
jest.mock( '../../../src/templates', () => ( {
	...jest.requireActual( '../../../src/templates/constants' ),
	setTemplateDefault: jest.requireMock( '../../../src/templates/actions' )
		.setTemplateDefault,
	useOpenTemplate: () => mockOpenTemplate,
	useOpenTemplatesList: () => mockOpenTemplatesList,
	useTemplates: jest.fn( () => ( { templates: [] } ) ),
} ) );

import { useEntityRecord } from '@wordpress/core-data';
import TemplateInspectorPanel from '../../../src/components/TemplateInspectorPanel';
import {
	deleteTemplate,
	duplicateTemplate,
	setTemplateDefault,
} from '../../../src/templates/actions';
import { useTemplates } from '../../../src/templates';

const collection = { id: 210, slug: 'tasks', title: { raw: 'Tasks' } };
const template = {
	id: 318,
	title: { raw: 'Bug report' },
	cortext_is_default: false,
	meta: {
		cortext_template_kind: 'row',
		cortext_template_collection_id: 210,
	},
};

beforeEach( () => {
	jest.clearAllMocks();
	useTemplates.mockReturnValue( { templates: [] } );
	useEntityRecord.mockImplementation( ( _kind, name ) => ( {
		record: name === 'crtxt_template' ? template : collection,
	} ) );
	mockFlush.mockResolvedValue( true );
} );

function renderPanel() {
	render( <TemplateInspectorPanel templateId={ 318 } isLocked={ false } /> );
}

describe( 'TemplateInspectorPanel', () => {
	it( "makes the template the collection's default", async () => {
		setTemplateDefault.mockResolvedValueOnce( {} );
		renderPanel();

		const toggle = screen.getByRole( 'checkbox', {
			name: 'Use for new documents in Tasks',
		} );
		expect( toggle ).not.toBeChecked();
		await act( async () => fireEvent.click( toggle ) );

		expect( setTemplateDefault ).toHaveBeenCalledWith( 318, true );
		expect( toggle ).toBeChecked();
	} );

	it( "reads the default from the collection's list, which reloads when it moves", () => {
		useTemplates.mockReturnValue( {
			templates: [ { id: 318, is_default: true } ],
		} );
		renderPanel();

		expect( useTemplates ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 210,
			enabled: true,
		} );
		expect( screen.getByRole( 'checkbox' ) ).toBeChecked();
	} );

	it( "says so when the default can't change", async () => {
		setTemplateDefault.mockRejectedValueOnce( new Error( 'Forbidden' ) );
		renderPanel();

		await act( async () =>
			fireEvent.click( screen.getByRole( 'checkbox' ) )
		);

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't change the default template."
		);
		expect( screen.getByRole( 'checkbox' ) ).not.toBeChecked();
	} );

	it( 'saves, duplicates and opens the copy', async () => {
		duplicateTemplate.mockResolvedValueOnce( { id: 400 } );
		renderPanel();

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Duplicate' } )
			)
		);

		expect( mockFlush ).toHaveBeenCalled();
		expect( duplicateTemplate ).toHaveBeenCalledWith( 318 );
		expect( mockOpenTemplate ).toHaveBeenCalledWith( 400 );
	} );

	it( "doesn't duplicate when saving fails", async () => {
		mockFlush.mockResolvedValueOnce( false );
		renderPanel();

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Duplicate' } )
			)
		);

		expect( duplicateTemplate ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't duplicate the template."
		);
	} );

	it( 'deletes after confirming, drops the edits and goes to the list', async () => {
		deleteTemplate.mockResolvedValueOnce();
		renderPanel();

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			'Delete “Bug report”?'
		);
		expect( deleteTemplate ).not.toHaveBeenCalled();
		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: 'Confirm' } ) )
		);

		expect( deleteTemplate ).toHaveBeenCalledWith( 318 );
		expect( mockClearEdits ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			318
		);
		expect( mockOpenTemplatesList ).toHaveBeenCalledWith( collection );
	} );

	it( 'stays with an error when deleting fails', async () => {
		deleteTemplate.mockRejectedValueOnce( new Error( 'Nope' ) );
		renderPanel();

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: 'Confirm' } ) )
		);

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't delete the template."
		);
		expect( mockOpenTemplatesList ).not.toHaveBeenCalled();
	} );
} );
