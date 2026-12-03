import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( template, value ) => template.replace( '%s', value ),
} ) );

jest.mock( '@wordpress/icons', () => ( {
	copy: 'copy',
	pencil: 'pencil',
	plus: 'plus',
	trash: 'trash',
} ) );

jest.mock( '@wordpress/date', () => ( {
	humanTimeDiff: () => '2 hours ago',
} ) );

jest.mock( '../../../src/components/ShellStyleProvider', () => ( {
	__esModule: true,
	default: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, label, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ children ?? label }
		</button>
	),
	Modal: ( { children, title, headerActions } ) => (
		<div role="dialog" aria-label={ title }>
			{ headerActions }
			{ children }
		</div>
	),
	Notice: ( { children } ) => <div role="alert">{ children }</div>,
	Spinner: () => <div>Loading</div>,
	__experimentalHStack: ( { children } ) => <div>{ children }</div>,
	__experimentalText: ( { children } ) => <p>{ children }</p>,
	__experimentalVStack: ( { children } ) => <div>{ children }</div>,
} ) );

// Renders each row's fields and every action as a button, and opens an
// action's modal in place.
jest.mock( '@wordpress/dataviews/wp', () => {
	const React = require( 'react' );
	return {
		filterSortAndPaginate: ( data ) => ( {
			data,
			paginationInfo: { totalItems: data.length, totalPages: 1 },
		} ),
		DataViews: ( { data, fields, actions, empty } ) => {
			const [ modal, setModal ] = React.useState( null );
			if ( ! data.length ) {
				return empty;
			}
			return (
				<div>
					{ data.map( ( item ) => (
						<div key={ item.id } data-testid={ `row-${ item.id }` }>
							{ fields.map( ( field ) => (
								<span key={ field.id }>
									{ field.render
										? field.render( { item } )
										: field.getValue( { item } ) }
								</span>
							) ) }
							{ actions
								.filter(
									( action ) =>
										! action.isEligible ||
										action.isEligible( item )
								)
								.map( ( action ) => (
									<button
										key={ action.id }
										type="button"
										onClick={ () =>
											action.RenderModal
												? setModal( { action, item } )
												: action.callback( [ item ] )
										}
									>
										{ `${ action.label } ${ item.id }` }
									</button>
								) ) }
						</div>
					) ) }
					{ modal ? (
						<modal.action.RenderModal
							items={ [ modal.item ] }
							closeModal={ () => setModal( null ) }
						/>
					) : null }
				</div>
			);
		},
	};
} );

jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	TEMPLATE_KIND_ROW: 'row',
	deleteTemplate: jest.fn(),
	duplicateTemplate: jest.fn(),
	notifyTemplatesChanged: jest.fn(),
	setTemplateDefault: jest.fn(),
	useTemplates: jest.fn(),
} ) );

import TemplatesManagerModal from '../../../src/components/TemplatesManagerModal';
import {
	deleteTemplate,
	duplicateTemplate,
	notifyTemplatesChanged,
	setTemplateDefault,
	useTemplates,
} from '../../../src/templates';

const templates = [
	{
		id: 1,
		title: 'Brief',
		field_values: {
			'field-9': 'Modernist',
			'field-10': '',
			'field-11': [],
		},
		modified: '2026-12-01 10:00:00',
	},
	{
		id: 2,
		title: '',
		field_values: {},
		is_default: true,
		modified: '2026-12-01 09:00:00',
	},
];

function renderModal( props = {} ) {
	const handlers = {
		onEdit: jest.fn(),
		onCreate: jest.fn(),
		onClose: jest.fn(),
	};
	render(
		<TemplatesManagerModal
			kind="row"
			collectionId={ 7 }
			fields={ [
				{ id: 'field-9', label: 'Era' },
				{ id: 'field-10', label: 'Status' },
				{ id: 'field-11', label: 'Tags' },
			] }
			{ ...handlers }
			{ ...props }
		/>
	);
	return handlers;
}

beforeEach( () => {
	deleteTemplate.mockReset();
	duplicateTemplate.mockReset();
	notifyTemplatesChanged.mockReset();
	setTemplateDefault.mockReset();
	useTemplates.mockReturnValue( { templates, isResolving: false } );
} );

describe( 'TemplatesManagerModal', () => {
	it( 'lists the templates with the properties they set', () => {
		renderModal();

		expect( useTemplates ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
		expect( screen.getByTestId( 'row-1' ) ).toHaveTextContent( 'Brief' );
		expect( screen.getByTestId( 'row-1' ) ).toHaveTextContent( 'Era' );
		// Cleared defaults keep their keys but aren't set.
		expect( screen.getByTestId( 'row-1' ) ).not.toHaveTextContent(
			'Status'
		);
		expect( screen.getByTestId( 'row-1' ) ).not.toHaveTextContent( 'Tags' );
		expect( screen.getByTestId( 'row-2' ) ).toHaveTextContent(
			'Untitled template'
		);
	} );

	it( 'opens a template from its title and from Edit', () => {
		const { onEdit } = renderModal();

		fireEvent.click( screen.getByRole( 'button', { name: 'Brief' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Edit 2' } ) );

		expect( onEdit ).toHaveBeenNthCalledWith( 1, 1 );
		expect( onEdit ).toHaveBeenNthCalledWith( 2, 2 );
	} );

	it( 'starts a new template from the header', () => {
		const { onCreate } = renderModal();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'New template' } )
		);

		expect( onCreate ).toHaveBeenCalled();
	} );

	it( 'duplicates a template and refreshes the lists', async () => {
		duplicateTemplate.mockResolvedValueOnce( { id: 3 } );
		renderModal();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Duplicate 1' } )
			);
		} );

		expect( duplicateTemplate ).toHaveBeenCalledWith( 1 );
		expect( notifyTemplatesChanged ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
	} );

	it( 'deletes a template only after confirming', async () => {
		deleteTemplate.mockResolvedValueOnce();
		renderModal();

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete 1' } ) );
		expect( screen.getByText( /Delete “Brief”\?/ ) ).toBeInTheDocument();
		expect( deleteTemplate ).not.toHaveBeenCalled();

		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		} );

		expect( deleteTemplate ).toHaveBeenCalledWith( 1 );
		expect( notifyTemplatesChanged ).toHaveBeenCalled();
	} );

	it( 'shows an error when a new template cannot be created', async () => {
		renderModal( {
			onCreate: jest.fn().mockRejectedValue( new Error( 'Nope' ) ),
		} );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New template' } )
			);
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope' );
	} );

	it( 'shows an error when deleting fails', async () => {
		deleteTemplate.mockRejectedValueOnce( new Error( 'Nope' ) );
		renderModal();

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete 1' } ) );
		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't delete the template."
		);
		expect( notifyTemplatesChanged ).not.toHaveBeenCalled();
	} );

	it( 'says when there are no templates yet', () => {
		useTemplates.mockReturnValue( { templates: [], isResolving: false } );
		renderModal();

		expect(
			screen.getByText( 'No templates yet. Start one with New template.' )
		).toBeInTheDocument();
	} );

	it( 'marks the default template and offers to switch it', async () => {
		setTemplateDefault.mockResolvedValue( {} );
		renderModal();

		expect( screen.getByTestId( 'row-2' ) ).toHaveTextContent( 'Default' );
		expect( screen.getByTestId( 'row-1' ) ).not.toHaveTextContent(
			'Default'
		);
		expect(
			screen.queryByRole( 'button', { name: 'Use as default 2' } )
		).not.toBeInTheDocument();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Use as default 1' } )
			);
		} );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Stop using as default 2',
				} )
			);
		} );

		expect( setTemplateDefault ).toHaveBeenNthCalledWith( 1, 1, true );
		expect( setTemplateDefault ).toHaveBeenNthCalledWith( 2, 2, false );
		expect( notifyTemplatesChanged ).toHaveBeenCalledTimes( 2 );
	} );
} );
