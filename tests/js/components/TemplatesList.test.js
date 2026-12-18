import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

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

jest.mock( '../../../src/hooks/useCollectionFields', () => ( {
	__esModule: true,
	default: jest.fn( () => ( {
		fields: [
			{ id: 'field-9', label: 'Era' },
			{ id: 'field-10', label: 'Status' },
			{ id: 'field-11', label: 'Tags' },
		],
	} ) ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, label, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ children ?? label }
		</button>
	),
	Notice: ( { children, onRemove } ) => (
		<div role="alert">
			{ children }
			<button type="button" onClick={ onRemove }>
				Dismiss
			</button>
		</div>
	),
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
										{ `${
											typeof action.label === 'function'
												? action.label( [ item ] )
												: action.label
										} ${ item.id }` }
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

// Dragging rows has its own tests; this one moves the last listed template
// to the top, as a drop would.
jest.mock( '../../../src/components/DataViewRowReorder', () => ( props ) => (
	<button
		type="button"
		onClick={ () => {
			const last = props.rows[ props.rows.length - 1 ];
			props.onReorder( [
				last,
				...props.data.filter( ( item ) => item !== last ),
			] );
		} }
	>
		{ `Drag ${ props.rows.map( ( row ) => row.id ).join( ',' ) }` }
	</button>
) );

const mockReorderTemplates = jest.fn();
jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	TEMPLATE_KIND_ROW: 'row',
	deleteTemplate: jest.fn(),
	duplicateTemplate: jest.fn(),
	setTemplateDefault: jest.fn(),
	sortMenuTemplates: jest.requireActual(
		'../../../src/templates/menuTemplates'
	).sortMenuTemplates,
	reorderTemplates: ( ...args ) => mockReorderTemplates( ...args ),
	useTemplates: jest.fn(),
} ) );

import TemplatesList from '../../../src/components/TemplatesList';
import useCollectionFields from '../../../src/hooks/useCollectionFields';
import {
	deleteTemplate,
	duplicateTemplate,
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

function renderList( props = {} ) {
	const handlers = {
		onEdit: jest.fn(),
		onUse: jest.fn(),
		onDismissError: jest.fn(),
	};
	render(
		<TemplatesList
			kind="row"
			collectionId={ 7 }
			{ ...handlers }
			{ ...props }
		/>
	);
	return handlers;
}

beforeEach( () => {
	mockReorderTemplates.mockReset();
	deleteTemplate.mockReset();
	duplicateTemplate.mockReset();
	setTemplateDefault.mockReset();
	useTemplates.mockReturnValue( { templates, isResolving: false } );
} );

describe( 'TemplatesList', () => {
	it( 'lists the templates with the properties they set', () => {
		renderList();

		expect( useTemplates ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
		expect( useCollectionFields ).toHaveBeenCalledWith( 7 );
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
		const { onEdit } = renderList();

		fireEvent.click( screen.getByRole( 'button', { name: 'Brief' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Edit 2' } ) );

		expect( onEdit ).toHaveBeenNthCalledWith( 1, 1 );
		expect( onEdit ).toHaveBeenNthCalledWith( 2, 2 );
	} );

	it( 'creates from a template with its title or Create from when picking one', async () => {
		const { onEdit, onUse } = renderList( { isPicking: true } );

		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: 'Brief' } ) )
		);
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Create from “Untitled template” 2',
				} )
			)
		);

		expect( onUse ).toHaveBeenNthCalledWith( 1, templates[ 0 ] );
		expect( onUse ).toHaveBeenNthCalledWith( 2, templates[ 1 ] );
		expect( onEdit ).not.toHaveBeenCalled();
		expect(
			screen.getByRole( 'button', { name: 'Edit 1' } )
		).toBeInTheDocument();
	} );

	it( 'offers to create from a template when managing them too', async () => {
		const { onEdit, onUse } = renderList();

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Create from “Brief” 1' } )
			)
		);
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Create blank document blank',
				} )
			)
		);

		expect( onUse ).toHaveBeenNthCalledWith( 1, templates[ 0 ] );
		expect( onUse ).toHaveBeenNthCalledWith( 2, null );
		expect( onEdit ).not.toHaveBeenCalled();
		// Only picking creates from the blank document's title.
		expect(
			screen.queryByRole( 'button', { name: 'Blank document' } )
		).not.toBeInTheDocument();
	} );

	it( 'duplicates a template', async () => {
		duplicateTemplate.mockResolvedValueOnce( { id: 3 } );
		renderList();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Duplicate 1' } )
			);
		} );

		expect( duplicateTemplate ).toHaveBeenCalledWith( 1 );
	} );

	it( 'deletes a template only after confirming', async () => {
		deleteTemplate.mockResolvedValueOnce();
		renderList();

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete 1' } ) );
		expect( screen.getByText( /Delete “Brief”\?/ ) ).toBeInTheDocument();
		expect( deleteTemplate ).not.toHaveBeenCalled();

		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		} );

		expect( deleteTemplate ).toHaveBeenCalledWith( 1 );
	} );

	it( "shows the caller's error and lets it be dismissed", () => {
		const { onDismissError } = renderList( { error: 'Nope' } );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Dismiss' } ) );
		expect( onDismissError ).toHaveBeenCalled();
	} );

	it( "doesn't load properties for the sidebar's templates", () => {
		renderList( { kind: 'page', collectionId: null } );

		expect( useCollectionFields ).toHaveBeenLastCalledWith( null );
	} );

	it( 'shows an error when deleting fails', async () => {
		deleteTemplate.mockRejectedValueOnce( new Error( 'Nope' ) );
		renderList();

		fireEvent.click( screen.getByRole( 'button', { name: 'Delete 1' } ) );
		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't delete the template."
		);
	} );

	it( 'lists the blank document last, as the default when no template is', () => {
		useTemplates.mockReturnValue( { templates: [], isResolving: false } );
		renderList();

		expect( screen.getByTestId( 'row-blank' ) ).toHaveTextContent(
			'Blank document'
		);
		expect( screen.getByTestId( 'row-blank' ) ).toHaveTextContent(
			'Default'
		);
		// It can't be opened, copied or removed.
		expect(
			screen.queryByRole( 'button', { name: 'Blank document' } )
		).not.toBeInTheDocument();
		for ( const label of [ 'Edit', 'Duplicate', 'Delete' ] ) {
			expect(
				screen.queryByRole( 'button', { name: `${ label } blank` } )
			).not.toBeInTheDocument();
		}
	} );

	it( 'makes the blank document the default again', async () => {
		setTemplateDefault.mockResolvedValue( {} );
		renderList();

		expect( screen.getByTestId( 'row-blank' ) ).not.toHaveTextContent(
			'Default'
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Use as default blank' } )
			);
		} );

		expect( setTemplateDefault ).toHaveBeenCalledWith( 2, false );
	} );

	it( 'creates one document per click while the first is on its way', async () => {
		let finish;
		const onUse = jest.fn(
			() => new Promise( ( resolve ) => ( finish = resolve ) )
		);
		renderList( { onUse, isPicking: true } );

		fireEvent.click( screen.getByRole( 'button', { name: 'Brief' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Brief' } ) );
		expect( onUse ).toHaveBeenCalledTimes( 1 );

		await act( async () => finish() );
		fireEvent.click( screen.getByRole( 'button', { name: 'Brief' } ) );
		expect( onUse ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'creates a blank document when picking the blank one', async () => {
		const { onUse } = renderList( { isPicking: true } );

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Blank document' } )
			)
		);
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Create blank document blank',
				} )
			)
		);

		expect( onUse ).toHaveBeenNthCalledWith( 1, null );
		expect( onUse ).toHaveBeenNthCalledWith( 2, null );
	} );

	it( 'marks the default template and offers to switch it', async () => {
		setTemplateDefault.mockResolvedValue( {} );
		renderList();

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
	} );

	it( 'lists the templates in menu order and saves a drop', async () => {
		useTemplates.mockReturnValue( {
			templates: [
				{ id: 1, title: 'One', menu_order: 1 },
				{ id: 2, title: 'Two', menu_order: 2, is_default: true },
				{ id: 3, title: 'Three', menu_order: 0 },
			],
			isResolving: false,
		} );
		mockReorderTemplates.mockResolvedValue( [] );
		renderList();

		// The default moves like any template; the blank document stays
		// last and can't be dragged.
		expect(
			screen
				.getAllByTestId( /^row-/ )
				.map( ( row ) => row.dataset.testid )
		).toEqual( [ 'row-3', 'row-1', 'row-2', 'row-blank' ] );
		fireEvent.click( screen.getByRole( 'button', { name: 'Drag 3,1,2' } ) );

		await waitFor( () =>
			expect( mockReorderTemplates ).toHaveBeenCalledWith( [
				expect.objectContaining( { id: 2 } ),
				expect.objectContaining( { id: 3 } ),
				expect.objectContaining( { id: 1 } ),
			] )
		);
	} );
} );
