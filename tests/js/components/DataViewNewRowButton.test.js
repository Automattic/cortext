import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockCreateRowDocument = jest.fn();
const mockCreateRowFromTemplate = jest.fn();
jest.mock( '../../../src/documents/actions', () => ( {
	useCreateRowDocument: () => mockCreateRowDocument,
	useCreateRowFromTemplate: () => mockCreateRowFromTemplate,
} ) );

const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );
jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( template, value ) => template.replace( '%s', value ),
} ) );

jest.mock( '@wordpress/icons', () => ( {
	chevronDown: 'chevronDown',
	cog: 'cog',
	layout: 'layout',
	page: 'page',
	plus: 'plus',
} ) );

jest.mock( '@wordpress/components', () => {
	const React = require( 'react' );
	return {
		__esModule: true,
		Button: ( {
			children,
			className,
			label,
			onClick,
			disabled,
			isBusy,
			variant,
		} ) => (
			<button
				type="button"
				aria-label={ label }
				className={ className }
				data-variant={ variant }
				onClick={ onClick }
				disabled={ disabled || isBusy }
			>
				{ children || label }
			</button>
		),
		Dropdown: ( { renderToggle, renderContent } ) => {
			const [ isOpen, setIsOpen ] = React.useState( false );
			return (
				<div>
					{ renderToggle( {
						isOpen,
						onToggle: () => setIsOpen( ( current ) => ! current ),
					} ) }
					{ isOpen ? (
						<div role="menu">
							{ renderContent( {
								onClose: () => setIsOpen( false ),
							} ) }
						</div>
					) : null }
				</div>
			);
		},
		MenuGroup: ( { children } ) => <div>{ children }</div>,
		MenuItem: ( { children, onClick } ) => (
			<button type="button" role="menuitem" onClick={ onClick }>
				{ children }
			</button>
		),
		Notice: ( { children } ) => <div role="alert">{ children }</div>,
	};
} );

const mockCreateTemplate = jest.fn();
jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	menuTemplates: jest.requireActual( '../../../src/templates/menuTemplates' )
		.menuTemplates,
	refreshTemplateLists: jest.fn(),
	TEMPLATE_KIND_ROW: 'row',
	useCreateTemplate: () => mockCreateTemplate,
	useTemplates: jest.fn(),
} ) );

jest.mock( '../../../src/components/TemplatesManagerModal', () => ( props ) => (
	<div data-testid="templates-manager">
		{ props.kind } { props.collectionId }
	</div>
) );

// Dragging has its own tests. Here the menu only needs the items, in order.
jest.mock(
	'../../../src/components/SortableTemplateItems',
	() =>
		( { templates, renderItem } ) =>
			templates.map( renderItem )
);

import DataViewNewRowButton from '../../../src/components/DataViewNewRowButton';
import { refreshTemplateLists, useTemplates } from '../../../src/templates';

const fields = [
	{ id: 'field-1', editable: true, cortextType: 'text' },
	{ id: 'field-2', editable: false, cortextType: 'text' },
	{ id: 'field-3', editable: true, cortextType: 'rollup' },
	{ id: 'title', editable: true, cortextType: 'title' },
];

beforeEach( () => {
	mockCreateRowDocument.mockReset();
	mockCreateTemplate.mockReset();
	mockCreateRowFromTemplate.mockReset();
	refreshTemplateLists.mockReset();
	useTemplates.mockReset();
	useTemplates.mockReturnValue( { templates: [] } );
} );

function renderButton( props = {} ) {
	return render(
		<DataViewNewRowButton
			collectionId={ 7 }
			view={ { filters: [] } }
			fields={ fields }
			onCreated={ jest.fn() }
			{ ...props }
		/>
	);
}

describe( 'DataViewNewRowButton', () => {
	it( 'sets preset values over the filter prefill', async () => {
		mockCreateRowDocument.mockResolvedValue( { id: 45 } );

		renderButton( {
			view: {
				filters: [
					{ field: 'status', operator: 'is', value: 'Todo' },
					{ field: 'priority', operator: 'is', value: 'High' },
				],
			},
			fields: [ { id: 'status' }, { id: 'priority' } ],
			presetMeta: { status: 'Done' },
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
				collectionId: 7,
				meta: { status: 'Done', priority: 'High' },
			} )
		);
	} );

	it( 'passes eligible filter values when creating a row', async () => {
		const created = { id: 44, title: { raw: '' } };
		const onCreated = jest.fn();
		mockCreateRowDocument.mockResolvedValue( created );

		renderButton( {
			view: {
				filters: [
					{ field: 'priority', operator: 'is', value: 'high' },
					{ field: 'readonly', operator: 'is', value: 'ignored' },
					{ field: 'rollup', operator: 'is', value: 10 },
					{ field: 'priority', operator: 'isAny', value: 'ignored' },
					{ field: 'title', operator: 'is', value: 'ignored' },
				],
			},
			fields: [
				{ id: 'priority' },
				{ id: 'readonly', editable: false },
				{ id: 'rollup', cortextType: 'rollup' },
			],
			onCreated,
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
				collectionId: 7,
				meta: { priority: 'high' },
			} )
		);
		await waitFor( () =>
			expect( onCreated ).toHaveBeenCalledWith( created )
		);
	} );

	it( 'omits meta when no active filter can prefill the row', async () => {
		mockCreateRowDocument.mockResolvedValue( { id: 45 } );

		renderButton();
		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
				collectionId: 7,
				meta: {},
			} )
		);
	} );

	it( 'shows the save error and does not report the row as created', async () => {
		const onCreated = jest.fn();
		mockCreateRowDocument.mockRejectedValue(
			new Error( 'The row could not be saved.' )
		);

		renderButton( { onCreated } );
		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		expect(
			( await screen.findAllByText( 'The row could not be saved.' ) )
				.length
		).toBeGreaterThan( 0 );
		expect( onCreated ).not.toHaveBeenCalled();
	} );
} );

describe( 'DataViewNewRowButton templates', () => {
	it( 'creates a blank row while row templates are still loading', async () => {
		useTemplates.mockReturnValue( {
			templates: [],
			isResolving: true,
		} );
		mockCreateRowDocument.mockResolvedValueOnce( { id: 99 } );

		renderButton();

		const primaryButton = screen.getByRole( 'button', { name: 'New' } );
		const optionsButton = screen.getByRole( 'button', {
			name: 'Choose how to create a document',
		} );

		expect( primaryButton ).toBeEnabled();
		expect( optionsButton ).toBeDisabled();

		fireEvent.click( primaryButton );

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledTimes( 1 )
		);
		expect( mockCreateRowFromTemplate ).not.toHaveBeenCalled();
	} );

	it( 'creates from a selected template in the options menu', async () => {
		useTemplates.mockReturnValue( {
			templates: [
				{ id: 10, title: 'Alpha' },
				{ id: 11, title: 'Beta' },
			],
		} );
		mockCreateRowFromTemplate.mockResolvedValueOnce( { id: 100 } );

		renderButton();

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', {
				name: 'Create from “Alpha”',
			} )
		);

		await waitFor( () =>
			expect( mockCreateRowFromTemplate ).toHaveBeenCalledWith( 10, {
				field_values: {},
			} )
		);
	} );

	it( 'creates a blank row when the picker blank action is selected', async () => {
		const onCreated = jest.fn();
		useTemplates.mockReturnValue( {
			templates: [
				{ id: 10, title: 'Alpha' },
				{ id: 11, title: 'Beta' },
			],
		} );
		mockCreateRowDocument.mockResolvedValueOnce( { id: 101 } );

		renderButton( { onCreated } );

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', {
				name: 'Blank document',
			} )
		);

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
				collectionId: 7,
				meta: {},
			} )
		);
		expect( onCreated ).toHaveBeenCalledWith( { id: 101 } );
	} );

	it( 'creates a blank row when only one template is available', async () => {
		const template = { id: 22, title: 'Only template' };
		useTemplates.mockReturnValue( { templates: [ template ] } );
		mockCreateRowDocument.mockResolvedValueOnce( { id: 102 } );

		renderButton();

		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledTimes( 1 )
		);
		expect( mockCreateRowFromTemplate ).not.toHaveBeenCalled();
	} );

	it( 'creates a template and opens it', async () => {
		mockCreateTemplate.mockResolvedValueOnce( { id: 123 } );

		renderButton();

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', {
				name: 'New template',
			} )
		);

		await waitFor( () =>
			expect( mockCreateTemplate ).toHaveBeenCalledWith( {
				kind: 'row',
				collectionId: 7,
			} )
		);
	} );

	it( "says so when a template can't be created", async () => {
		mockCreateTemplate.mockRejectedValueOnce(
			new Error( "Couldn't create the template." )
		);

		renderButton();
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'New template' } )
		);

		expect(
			await screen.findByText( "Couldn't create the template." )
		).toBeInTheDocument();
	} );

	it( 'shows errors in the view bar as a snackbar', async () => {
		mockCreateTemplate.mockRejectedValueOnce(
			new Error( "Couldn't create the template." )
		);

		renderButton( { presentation: 'toolbar' } );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'New template' } )
		);

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't create the template.",
				{ type: 'snackbar' }
			)
		);
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'opens the template list from Manage templates', () => {
		renderButton();

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Manage templates…' } )
		);

		expect( screen.getByTestId( 'templates-manager' ) ).toHaveTextContent(
			'row 7'
		);
	} );

	it( 'lists every template in menu order, then the blank document', () => {
		useTemplates.mockReturnValue( {
			templates: [
				{ id: 10, title: 'Alpha', menu_order: 2 },
				{ id: 11, title: 'Beta', menu_order: 0 },
				{ id: 12, title: 'Gamma', menu_order: 1 },
				{ id: 13, title: 'Delta', menu_order: 3, is_default: true },
			],
		} );
		renderButton();

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);

		expect(
			screen
				.getAllByRole( 'menuitem' )
				.map( ( item ) => item.textContent )
				.filter( ( text ) => text.startsWith( 'Create from' ) )
		).toEqual( [
			'Create from “Beta”',
			'Create from “Gamma”',
			'Create from “Alpha”',
			'Create from “Delta”',
		] );
		expect(
			screen
				.getAllByRole( 'menuitem' )
				.map( ( item ) => item.textContent )
				.slice( 4, 5 )
		).toEqual( [ 'Blank document' ] );
		expect(
			screen.queryByRole( 'menuitem', { name: 'More templates…' } )
		).not.toBeInTheDocument();
	} );

	it( 'makes the view bar New a primary split button', () => {
		const { container } = renderButton( { presentation: 'toolbar' } );

		expect(
			container.querySelector( '.cortext-data-view__toolbar-new' )
		).toHaveAttribute( 'data-variant', 'primary' );
		expect(
			container.querySelector( '.cortext-data-view__toolbar-new-menu' )
		).toHaveAttribute( 'data-variant', 'primary' );
		expect(
			container.querySelector( '.cortext-data-view__new-row' )
		).toBeNull();
	} );

	it( 'creates from the default template with New', async () => {
		useTemplates.mockReturnValue( {
			templates: [
				{ id: 10, title: 'Alpha' },
				{ id: 11, title: 'Beta', is_default: true },
			],
		} );
		mockCreateRowFromTemplate.mockResolvedValueOnce( { id: 100 } );

		renderButton();
		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		await waitFor( () =>
			expect( mockCreateRowFromTemplate ).toHaveBeenCalledWith( 11, {
				field_values: {},
			} )
		);
		expect( mockCreateRowDocument ).not.toHaveBeenCalled();
	} );

	it( 'starts blank when the default template was deleted elsewhere', async () => {
		const onCreated = jest.fn();
		useTemplates.mockReturnValue( {
			templates: [ { id: 11, title: 'Beta', is_default: true } ],
		} );
		mockCreateRowFromTemplate.mockRejectedValue( {
			code: 'cortext_template_not_found',
			message: "Couldn't find that template.",
		} );
		mockCreateRowDocument.mockResolvedValueOnce( { id: 102 } );

		renderButton( { onCreated } );
		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );

		await waitFor( () =>
			expect( onCreated ).toHaveBeenCalledWith( { id: 102 } )
		);
		expect( refreshTemplateLists ).toHaveBeenCalled();
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'reports a deleted template picked from the menu', async () => {
		useTemplates.mockReturnValue( {
			templates: [ { id: 11, title: 'Beta', is_default: true } ],
		} );
		mockCreateRowFromTemplate.mockRejectedValue( {
			code: 'cortext_template_not_found',
			message: "Couldn't find that template.",
		} );

		renderButton();
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Choose how to create a document',
			} )
		);
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Create from “Beta”' } )
		);

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't find that template."
		);
		expect( mockCreateRowDocument ).not.toHaveBeenCalled();
	} );
} );
