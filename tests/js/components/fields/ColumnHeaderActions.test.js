import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import { DataViewsContext } from '@wordpress/dataviews/wp';

const mockDeleteFieldRun = jest.fn();
const mockDuplicateFieldRun = jest.fn();
const mockFieldDependentsRun = jest.fn();
const mockFlushFieldRecord = jest.fn();
const mockUpdateFieldOptionsRun = jest.fn();
const mockUpdateFormulaRun = jest.fn();
const mockChangeFieldTypeRun = jest.fn();
const mockSaveEntityRecord = jest.fn();

jest.mock( '@wordpress/components', () => {
	const {
		createElement,
		forwardRef,
		useState,
	} = require( '@wordpress/element' );

	const Button = forwardRef(
		(
			{
				children,
				icon,
				isBusy,
				isPressed,
				label,
				onClick,
				size,
				variant,
				__next40pxDefaultSize,
				...rest
			},
			ref
		) =>
			createElement(
				'button',
				{
					...rest,
					ref,
					type: 'button',
					'aria-label': label,
					'aria-pressed': isPressed ? 'true' : 'false',
					onClick,
				},
				children ?? label
			)
	);
	Button.displayName = 'Button';

	const Dropdown = ( { renderToggle, renderContent } ) => {
		const [ isOpen, setIsOpen ] = useState( false );
		const onClose = () => setIsOpen( false );
		const onToggle = () => setIsOpen( ( current ) => ! current );

		return createElement(
			'div',
			null,
			renderToggle( { isOpen, onClose, onToggle } ),
			isOpen
				? createElement(
						'div',
						{ role: 'dialog' },
						renderContent( { onClose } )
				  )
				: null
		);
	};

	const Passthrough = ( { children } ) =>
		createElement( 'div', null, children );
	const TextControl = ( { label, value = '', onBlur, onChange } ) =>
		createElement(
			'label',
			null,
			label,
			createElement( 'input', {
				'aria-label': label,
				value,
				onChange: ( event ) => onChange?.( event.target.value ),
				onBlur,
			} )
		);
	const TextareaControl = ( { label, value = '', onBlur, onChange } ) =>
		createElement(
			'label',
			null,
			label,
			createElement( 'textarea', {
				'aria-label': label,
				value,
				onChange: ( event ) => onChange?.( event.target.value ),
				onBlur,
			} )
		);
	const SelectControl = ( { label, value = '', options = [], onChange } ) =>
		createElement(
			'label',
			null,
			label,
			createElement(
				'select',
				{
					'aria-label': label,
					value,
					onChange: ( event ) => onChange?.( event.target.value ),
				},
				options.map( ( option ) =>
					createElement(
						'option',
						{ key: option.value, value: option.value },
						option.label
					)
				)
			)
		);
	const CheckboxControl = ( { label, checked = false, onChange } ) =>
		createElement(
			'label',
			null,
			createElement( 'input', {
				type: 'checkbox',
				checked,
				onChange: ( event ) => onChange?.( event.target.checked ),
			} ),
			label
		);

	return {
		__esModule: true,
		Button,
		CheckboxControl,
		Dropdown,
		Icon: () => null,
		Notice: Passthrough,
		Popover: Passthrough,
		SelectControl,
		TextControl,
		TextareaControl,
		VisuallyHidden: ( { children } ) =>
			createElement( 'span', null, children ),
		privateApis: {},
		Modal: Passthrough,
		__experimentalHStack: Passthrough,
		__experimentalConfirmDialog: ( {
			children,
			confirmButtonText,
			onConfirm,
		} ) =>
			createElement(
				'div',
				null,
				children,
				createElement(
					Button,
					{ onClick: onConfirm },
					confirmButtonText
				)
			),
		__experimentalNumberControl: TextControl,
	};
} );

jest.mock( '@wordpress/core-data', () => ( {
	useEntityRecord: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { saveEntityRecord: mockSaveEntityRecord } ),
} ) );

jest.mock( '@wordpress/i18n', () => ( {
	...jest.requireActual( '@wordpress/i18n' ),
	isRTL: jest.fn( () => false ),
} ) );

jest.mock( '@wordpress/dataviews/wp', () => {
	const { createContext } = require( '@wordpress/element' );
	return {
		DataViewsContext: createContext( {
			fields: [],
			view: {},
			onChangeView: () => {},
			setOpenedFilter: () => {},
			setIsShowingFilter: () => {},
		} ),
	};
} );

jest.mock( '@wordpress/ui', () => {
	const {
		createContext,
		createElement,
		forwardRef,
		useContext,
	} = require( '@wordpress/element' );
	const RadioGroupContext = createContext( {} );
	const passThrough = ( { children } ) =>
		createElement( 'div', null, children );
	const Item = forwardRef( ( { children, disabled, onClick, prefix }, ref ) =>
		createElement( 'button', { ref, disabled, onClick }, prefix, children )
	);
	Item.displayName = 'MenuItem';
	const RadioGroup = ( { children, onValueChange, value } ) =>
		createElement(
			RadioGroupContext.Provider,
			{ value: { onValueChange, value } },
			children
		);
	const RadioItem = ( { children, value } ) => {
		const group = useContext( RadioGroupContext );
		return createElement(
			'button',
			{
				'aria-checked': group.value === value ? 'true' : 'false',
				onClick: () => group.onValueChange?.( value ),
				role: 'menuitemradio',
			},
			children
		);
	};

	return {
		Menu: {
			Root: passThrough,
			Trigger: ( { children } ) =>
				createElement( 'button', null, children ),
			Popup: forwardRef( ( { children }, ref ) =>
				createElement( 'div', { ref }, children )
			),
			Group: passThrough,
			Item,
			ItemLabel: ( { children } ) =>
				createElement( 'span', null, children ),
			PrefixIcon: ( { icon } ) =>
				createElement( 'span', { 'data-prefix-icon': true }, icon ),
			RadioGroup,
			RadioItem,
			Separator: () => createElement( 'hr' ),
			SubmenuRoot: passThrough,
			SubmenuTrigger: ( { children } ) =>
				createElement( 'button', { role: 'menuitem' }, children ),
		},
	};
} );

jest.mock( '../../../../src/hooks/useFieldMutations', () => ( {
	useChangeFieldType: () => ( {
		run: mockChangeFieldTypeRun,
		isBusy: false,
		error: null,
	} ),
	useDeleteField: () => ( { run: mockDeleteFieldRun } ),
	useDuplicateField: () => ( { run: mockDuplicateFieldRun } ),
	useFieldDependents: () => ( { run: mockFieldDependentsRun } ),
	useFlushFieldRecord: () => mockFlushFieldRecord,
	useOptionUsage: () => ( { run: jest.fn().mockResolvedValue( 0 ) } ),
	useUpdateFieldOptions: () => ( {
		run: mockUpdateFieldOptionsRun,
		isBusy: false,
		error: null,
	} ),
	useUpdateFormulaExpression: () => ( {
		run: mockUpdateFormulaRun,
		isBusy: false,
		error: null,
	} ),
} ) );

jest.mock( '../../../../src/components/CollectionFieldsContext', () => {
	const useCollectionFieldsContext = jest.fn();
	return {
		useCollectionFieldsContext,
		// Mirrors the real hook: look up a record id in the bulk-loaded fields
		// the provider exposes. Tests configure the field list via
		// `useCollectionFieldsContext.mockReturnValue` and this helper resolves
		// from the same data.
		useMappedField: ( recordId ) => {
			const { fields = [] } = useCollectionFieldsContext() ?? {};
			return fields.find( ( f ) => f.recordId === recordId ) ?? null;
		},
	};
} );

jest.mock( '../../../../src/components/fields/AddFieldPopover', () => ( {
	__esModule: true,
	default: ( { collectionId, onCreate } ) => (
		<div>
			<div>{ `Add field for collection ${ collectionId }` }</div>
			<button type="button" onClick={ () => onCreate?.( { id: 123 } ) }>
				Create mock field
			</button>
			<button
				type="button"
				onClick={ () => onCreate?.( { id: 124, type: 'rollup' } ) }
			>
				Create mock rollup
			</button>
		</div>
	),
} ) );

jest.mock( '../../../../src/components/fields/FieldFormatPopover', () => ( {
	__esModule: true,
	default: ( { onSaved } ) => (
		<button type="button" onClick={ () => onSaved?.( { style: 'comma' } ) }>
			Save mock format
		</button>
	),
} ) );

jest.mock( '../../../../src/components/TableCalculationMenu', () => ( {
	TableCalculationPopover: () => <div data-testid="calculation-popover" />,
} ) );

jest.mock( '../../../../src/components/EditableCell', () => {
	const { createContext } = require( '@wordpress/element' );

	return {
		__esModule: true,
		RowMutationContext: createContext( { formatOverrides: {} } ),
	};
} );

import ColumnHeaderActions from '../../../../src/components/fields/ColumnHeaderActions';
import { useEntityRecord } from '@wordpress/core-data';
import { useCollectionFieldsContext } from '../../../../src/components/CollectionFieldsContext';

function Harness( {
	collectionId,
	fields,
	onChangeView = jest.fn(),
	recordId,
	view,
	onFieldCreated = jest.fn(),
	onFieldFormatSaved = jest.fn(),
	onRowsChanged = jest.fn(),
	hiddenLabelCopy = false,
} ) {
	return (
		<div className="cortext-data-view">
			<table>
				<thead>
					<tr>
						{ recordId ? (
							<th>
								{ hiddenLabelCopy ? (
									<span
										data-cortext-field-marker={ recordId }
									/>
								) : null }
								<span data-cortext-field-marker={ recordId } />
							</th>
						) : null }
						<th className="dataviews-view-table__actions-column" />
					</tr>
				</thead>
			</table>
			<ColumnHeaderActions
				collectionId={ collectionId }
				fields={ fields }
				view={ view ?? { fields: [] } }
				onChangeView={ onChangeView }
				onFieldCreated={ onFieldCreated }
				onFieldFormatSaved={ onFieldFormatSaved }
				onRowsChanged={ onRowsChanged }
			/>
		</div>
	);
}

describe( 'ColumnHeaderActions', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		require( '@wordpress/i18n' ).isRTL.mockReturnValue( false );
		mockDuplicateFieldRun.mockResolvedValue( { id: 88, type: 'text' } );
		mockSaveEntityRecord.mockResolvedValue( { id: 77 } );
		mockUpdateFieldOptionsRun.mockResolvedValue( { options: [] } );
		useCollectionFieldsContext.mockReturnValue( { fields: [] } );
		useEntityRecord.mockReturnValue( {
			record: {
				id: 77,
				title: { raw: 'Invoices', rendered: 'Invoices' },
				meta: { type: 'relation' },
			},
		} );
	} );

	it( 'closes the add-field dropdown when the collection changes', async () => {
		const { rerender } = render( <Harness collectionId={ 5 } /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add property' } )
		);

		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			'Add field for collection 5'
		);

		rerender( <Harness collectionId={ 6 } /> );

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
	} );

	it( 'clears checked sort items when the view sort is cleared', async () => {
		const { rerender } = render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ {
					fields: [ 'field-77' ],
					sort: { field: 'field-77', direction: 'asc' },
				} }
			/>
		);

		expect(
			await screen.findByRole( 'menuitemradio', {
				name: 'Sort ascending',
			} )
		).toHaveAttribute( 'aria-checked', 'true' );

		rerender(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ {
					fields: [ 'field-77' ],
					sort: null,
				} }
			/>
		);

		expect(
			await screen.findByRole( 'menuitemradio', {
				name: 'Sort ascending',
			} )
		).toHaveAttribute( 'aria-checked', 'false' );
		expect(
			screen.getByRole( 'menuitemradio', {
				name: 'Sort descending',
			} )
		).toHaveAttribute( 'aria-checked', 'false' );
	} );

	it( 'mounts one set of actions per header when the label renders twice', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Amount',
					cortextType: 'number',
				},
			],
		} );

		const { container } = render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
				hiddenLabelCopy
			/>
		);

		expect(
			await screen.findByRole( 'button', { name: 'Amount' } )
		).toBeInTheDocument();
		expect(
			container.querySelectorAll(
				'th .cortext-column-header-actions:not(.cortext-column-header-actions--add)'
			)
		).toHaveLength( 1 );
	} );

	it( 'hides sort actions when the field cannot be sorted', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Attachments',
					cortextType: 'files',
					enableSorting: false,
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
			/>
		);

		await screen.findByRole( 'button', { name: 'Rename' } );
		expect(
			screen.queryByRole( 'menuitemradio', { name: 'Sort ascending' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'menuitemradio', { name: 'Sort descending' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the field type icon in custom column headers', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Amount',
					cortextType: 'number',
				},
			],
		} );

		const { container } = render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
			/>
		);

		expect(
			await screen.findByRole( 'button', { name: 'Amount' } )
		).toBeInTheDocument();
		expect(
			container.querySelector(
				'.cortext-column-header-type-icon[data-cortext-field-type="number"]'
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Format' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Edit field' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows field descriptions in custom column headers', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Amount',
					description: 'Expected invoice total.',
					cortextType: 'number',
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
			/>
		);

		expect(
			await screen.findByRole( 'button', {
				name: 'About Amount',
			} )
		).toBeInTheDocument();
	} );

	it( 'saves field descriptions and defaults from field settings', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Status',
					description: '',
					cortextType: 'text',
					cortextDefaultConfig: null,
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
			/>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Property settings…' } )
		);
		fireEvent.change( screen.getByLabelText( 'Description' ), {
			target: { value: 'How editors should fill this field.' },
		} );
		fireEvent.blur( screen.getByLabelText( 'Description' ) );

		await waitFor( () =>
			expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_field',
				{
					id: 77,
					meta: {
						description: 'How editors should fill this field.',
					},
				}
			)
		);

		expect(
			screen.queryByRole( 'button', { name: 'Clear default' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Cancel' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'No default' } )
		).toHaveAttribute( 'aria-pressed', 'true' );

		const defaultInput = screen.getByLabelText( 'Default value' );
		fireEvent.change( defaultInput, {
			target: { value: 'Draft' },
		} );
		expect(
			screen.getByRole( 'button', { name: 'No default' } )
		).toHaveAttribute( 'aria-pressed', 'false' );
		fireEvent.blur( defaultInput );

		await waitFor( () =>
			expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_field',
				{
					id: 77,
					meta: {
						default_value: '{"mode":"value","value":"Draft"}',
					},
				}
			)
		);
	} );

	it( 'uses the option picker for select defaults', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Status',
					description: '',
					cortextType: 'select',
					cortextElements: [
						{
							value: 'todo',
							label: 'To do',
							color: 'blue',
						},
					],
					cortextDefaultConfig: null,
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
			/>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Property settings…' } )
		);

		expect(
			screen.queryByRole( 'combobox', { name: 'Default' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'textbox', { name: 'Search or create option' } )
		).toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'To do' } ) );

		await waitFor( () =>
			expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_field',
				{
					id: 77,
					meta: {
						default_value: '{"mode":"value","value":"todo"}',
					},
				}
			)
		);
	} );

	it( 'hides default controls for unsupported field types', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Assignee',
					description: '',
					cortextType: 'relation',
					cortextDefaultConfig: null,
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ { fields: [ 'field-77' ] } }
			/>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Property settings…' } )
		);

		expect( screen.getByLabelText( 'Description' ) ).toBeInTheDocument();
		expect( screen.queryByLabelText( 'Default' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Clear default' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Cancel' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save' } )
		).not.toBeInTheDocument();
	} );

	it( 'passes the created field out of the add-field dropdown', async () => {
		const onFieldCreated = jest.fn();
		render(
			<Harness collectionId={ 5 } onFieldCreated={ onFieldCreated } />
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add property' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Create mock field',
			} )
		);

		expect( onFieldCreated ).toHaveBeenCalledWith( { id: 123 } );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
	} );

	it( 'refreshes rows when a created field is a rollup', async () => {
		const onRowsChanged = jest.fn();
		render(
			<Harness collectionId={ 5 } onRowsChanged={ onRowsChanged } />
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add property' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Create mock rollup',
			} )
		);

		expect( onRowsChanged ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'refreshes rows when duplicating a rollup field', async () => {
		mockDuplicateFieldRun.mockResolvedValue( { id: 88, type: 'rollup' } );
		const onRowsChanged = jest.fn();
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Invoice total',
					cortextType: 'rollup',
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				onRowsChanged={ onRowsChanged }
			/>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Duplicate' } )
		);

		await waitFor( () => expect( onRowsChanged ).toHaveBeenCalled() );
		expect( mockDuplicateFieldRun ).toHaveBeenCalledWith( 77 );
	} );

	describe( 'the question before deleting', () => {
		const albums = { id: 5, title: 'Albums' };
		const labels = { id: 6, title: 'Labels' };

		async function askToDelete( dependents ) {
			mockFieldDependentsRun.mockImplementation( dependents );
			useCollectionFieldsContext.mockReturnValue( {
				fields: [
					{
						id: 'field-77',
						recordId: 77,
						label: 'Label',
						cortextType: 'relation',
					},
				],
			} );
			render( <Harness collectionId={ 5 } recordId={ 77 } /> );
			const deleteItem = await screen.findByRole( 'button', {
				name: 'Delete…',
			} );
			await act( async () => {
				fireEvent.click( deleteItem );
			} );
			expect( mockFieldDependentsRun ).toHaveBeenCalledWith( 77 );
		}

		it( 'names what goes in both collections', async () => {
			await askToDelete( async () => [
				{
					type: 'relation',
					id: 80,
					title: 'Albums',
					collection: labels,
				},
				{
					type: 'rollup',
					id: 81,
					title: 'Album count',
					collection: labels,
				},
				{
					type: 'rollup',
					id: 82,
					title: 'Label city',
					collection: albums,
				},
				{ type: 'formula', id: 83, title: 'Twice', collection: labels },
			] );

			expect(
				await screen.findByText(
					'This also deletes the property “Albums” in Labels, and its values.'
				)
			).toBeInTheDocument();
			expect(
				screen.getByText(
					'This also deletes 2 rollups that use it: Album count (in Labels), Label city'
				)
			).toBeInTheDocument();
			expect(
				screen.getByText(
					'This also deletes 1 formula that uses it: Twice (in Labels)'
				)
			).toBeInTheDocument();
		} );

		it( "doesn't name a collection the person can't read", async () => {
			await askToDelete( async () => [
				{ type: 'relation' },
				{ type: 'rollup' },
			] );

			expect(
				await screen.findByText(
					"This also deletes the linked property in a collection you don't have access to, and its values."
				)
			).toBeInTheDocument();
			expect(
				screen.getByText(
					"This also deletes 1 rollup in a collection you don't have access to."
				)
			).toBeInTheDocument();
			expect( screen.queryByText( /uses? it/ ) ).toBeNull();
		} );

		it( "can't be answered until it knows what goes", async () => {
			await askToDelete( () => Promise.reject( new Error( 'offline' ) ) );

			expect(
				await screen.findByText( /Couldn't check what else/ )
			).toBeInTheDocument();
			expect( screen.queryByText( /Delete this property/ ) ).toBeNull();
		} );

		it.each( [
			[
				{ code: 'rest_cannot_delete' },
				"You can't delete this property because its linked property is in a collection you can't edit.",
			],
			[
				{ code: 'fetch_error' },
				"Couldn't delete this property. Try again.",
			],
		] )( "says why it couldn't be deleted: %o", async ( error, reason ) => {
			mockDeleteFieldRun.mockRejectedValueOnce( error );
			await askToDelete( async () => [ { type: 'relation' } ] );

			fireEvent.click(
				await screen.findByRole( 'button', { name: 'Delete' } )
			);
			expect( await screen.findByText( reason ) ).toBeInTheDocument();
			expect( screen.queryByText( /Delete this property/ ) ).toBeNull();

			fireEvent.click( screen.getByRole( 'button', { name: 'Close' } ) );
			await waitFor( () =>
				expect( screen.queryByText( reason ) ).toBeNull()
			);
		} );
	} );

	it( 'shows select field options in the shared field menu', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Tags',
					cortextType: 'multiselect',
					cortextElements: [],
				},
			],
		} );

		render( <Harness collectionId={ 5 } recordId={ 77 } /> );

		expect(
			await screen.findByRole( 'button', { name: 'Edit options…' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Change type…' } )
		).toBeInTheDocument();
	} );

	it( 'shows format controls for number fields', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Year',
					cortextType: 'number',
				},
			],
		} );

		render( <Harness collectionId={ 5 } recordId={ 77 } /> );

		expect(
			await screen.findByRole( 'button', { name: 'Format' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Change type…' } )
		).toBeInTheDocument();
	} );

	it( 'keeps table header submenus mutually exclusive', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Score',
					cortextType: 'number',
				},
			],
		} );

		render( <Harness collectionId={ 5 } recordId={ 77 } /> );

		const format = await screen.findByRole( 'button', {
			name: 'Format',
		} );
		const calculate = screen.getByRole( 'button', {
			name: 'Calculate',
		} );

		fireEvent.click( format );
		expect(
			screen.getByRole( 'button', { name: 'Save mock format' } )
		).toBeInTheDocument();

		fireEvent.click( calculate );
		expect(
			screen.getByTestId( 'calculation-popover' )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save mock format' } )
		).not.toBeInTheDocument();

		fireEvent.click( format );
		expect(
			screen.getByRole( 'button', { name: 'Save mock format' } )
		).toBeInTheDocument();
		expect(
			screen.queryByTestId( 'calculation-popover' )
		).not.toBeInTheDocument();
	} );

	it( 'shows change type for plain text fields', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Author',
					cortextType: 'text',
				},
			],
		} );

		render( <Harness collectionId={ 5 } recordId={ 77 } /> );

		expect(
			await screen.findByRole( 'button', { name: 'Change type…' } )
		).toBeInTheDocument();
	} );

	it( 'hides change type for relation fields', async () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Invoices',
					cortextType: 'relation',
				},
			],
		} );

		render( <Harness collectionId={ 5 } recordId={ 77 } /> );

		await screen.findByRole( 'button', { name: 'Rename' } );
		expect(
			screen.queryByRole( 'button', { name: 'Change type…' } )
		).not.toBeInTheDocument();
	} );

	it( 'duplicates fields and refreshes rows from the shared field menu', async () => {
		const onRowsChanged = jest.fn();
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Author',
					cortextType: 'text',
				},
			],
		} );
		mockDuplicateFieldRun.mockResolvedValue( { id: 88 } );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				onRowsChanged={ onRowsChanged }
			/>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Duplicate' } )
		);

		await waitFor( () =>
			expect( mockDuplicateFieldRun ).toHaveBeenCalledWith( 77 )
		);
		expect( onRowsChanged ).toHaveBeenCalled();
	} );

	it( 'stores format changes and refreshes rows from the shared field menu', async () => {
		const onFieldFormatSaved = jest.fn();
		const onRowsChanged = jest.fn();
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-77',
					recordId: 77,
					label: 'Score',
					cortextType: 'number',
				},
			],
		} );

		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				onFieldFormatSaved={ onFieldFormatSaved }
				onRowsChanged={ onRowsChanged }
			/>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Format' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save mock format' } )
		);

		expect( onFieldFormatSaved ).toHaveBeenCalledWith( 77, {
			style: 'comma',
		} );
		expect( onRowsChanged ).toHaveBeenCalled();
	} );

	it( 'inserts a hidden property beside the column', async () => {
		const onChangeView = jest.fn();
		const view = { fields: [ 'title', 'field-77', 'field-78' ] };
		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ view }
				onChangeView={ onChangeView }
				fields={ [
					{ id: 'title', label: 'Title' },
					{ id: 'field-77', label: 'Score' },
					{ id: 'field-78', label: 'Notes' },
					{ id: 'created', label: 'Created' },
					{ id: 'field-79', label: 'Budget', cortextType: 'number' },
					{ id: 'id', label: 'ID', enableHiding: false },
				] }
			/>
		);

		expect(
			await screen.findByRole( 'menuitem', { name: 'Insert left' } )
		).toBeInTheDocument();
		// Each property shows its type's icon, as in its column header.
		const [ budget ] = screen.getAllByRole( 'button', { name: 'Budget' } );
		expect(
			budget.querySelector( '[data-prefix-icon] svg' )
		).toBeInTheDocument();
		// Only properties the view hides and that can be shown are offered.
		expect(
			screen.queryByRole( 'button', { name: 'ID' } )
		).not.toBeInTheDocument();

		const [ insertLeft, insertRight ] = screen.getAllByRole( 'button', {
			name: 'Created',
		} );
		fireEvent.click( insertLeft );
		expect( onChangeView ).toHaveBeenLastCalledWith( {
			...view,
			fields: [ 'title', 'created', 'field-77', 'field-78' ],
		} );

		fireEvent.click( insertRight );
		expect( onChangeView ).toHaveBeenLastCalledWith( {
			...view,
			fields: [ 'title', 'field-77', 'created', 'field-78' ],
		} );
	} );

	it( 'adds an empty filter for the column and opens its panel', async () => {
		const dataViews = {
			fields: [
				{
					id: 'field-77',
					Edit: () => null,
					filterBy: { operators: [ 'is', 'isNot' ] },
				},
			],
			view: { type: 'table', filters: [] },
			onChangeView: jest.fn(),
			setOpenedFilter: jest.fn(),
			setIsShowingFilter: jest.fn(),
		};
		render(
			<DataViewsContext.Provider value={ dataViews }>
				<Harness
					collectionId={ 5 }
					recordId={ 77 }
					view={ { fields: [ 'title', 'field-77' ] } }
				/>
			</DataViewsContext.Provider>
		);

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add filter' } )
		);

		expect( dataViews.setOpenedFilter ).toHaveBeenCalledWith( 'field-77' );
		expect( dataViews.setIsShowingFilter ).toHaveBeenCalledWith( true );
		expect( dataViews.onChangeView ).toHaveBeenCalledWith( {
			type: 'table',
			page: 1,
			filters: [
				{ field: 'field-77', value: undefined, operator: 'is' },
			],
		} );
	} );

	it( 'leaves Add filter out when the column already has a filter', async () => {
		render(
			<DataViewsContext.Provider
				value={ {
					fields: [
						{
							id: 'field-77',
							Edit: () => null,
							filterBy: { operators: [ 'is' ] },
						},
					],
					view: {
						filters: [ { field: 'field-77', operator: 'is' } ],
					},
					onChangeView: jest.fn(),
					setOpenedFilter: jest.fn(),
					setIsShowingFilter: jest.fn(),
				} }
			>
				<Harness
					collectionId={ 5 }
					recordId={ 77 }
					view={ { fields: [ 'title', 'field-77' ] } }
				/>
			</DataViewsContext.Provider>
		);

		expect(
			await screen.findByRole( 'button', { name: 'Calculate' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Add filter' } )
		).not.toBeInTheDocument();
	} );

	it( 'gives built-in columns a menu with view actions only', async () => {
		const fields = [
			{ id: 'title', label: 'Title', enableHiding: false },
			{ id: 'created_at', label: 'Created' },
			{ id: 'modified_at', label: 'Last edited' },
		];
		const view = { fields: [ 'title', 'created_at' ] };
		const { unmount } = render(
			<Harness
				collectionId={ 5 }
				recordId="created_at"
				fields={ fields }
				view={ view }
			/>
		);

		expect(
			await screen.findByRole( 'menuitemradio', {
				name: 'Sort ascending',
			} )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Hide in view' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Move left' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Rename' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Delete…' } )
		).not.toBeInTheDocument();
		unmount();

		// Title moves like any column but can't be hidden.
		render(
			<Harness
				collectionId={ 5 }
				recordId="title"
				fields={ fields }
				view={ view }
			/>
		);
		expect(
			await screen.findByRole( 'menuitem', { name: 'Insert left' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'menuitem', { name: 'Insert right' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Move right' } )
		).toBeEnabled();
		expect(
			screen.queryByRole( 'button', { name: 'Hide in view' } )
		).not.toBeInTheDocument();
	} );

	it( 'flips Move and Insert in right-to-left languages', async () => {
		const { isRTL } = require( '@wordpress/i18n' );
		isRTL.mockReturnValue( true );
		const onChangeView = jest.fn();
		const view = { fields: [ 'title', 'field-77', 'field-78' ] };
		render(
			<Harness
				collectionId={ 5 }
				recordId={ 77 }
				view={ view }
				onChangeView={ onChangeView }
				fields={ [
					{ id: 'title', label: 'Title' },
					{ id: 'field-77', label: 'Score' },
					{ id: 'field-78', label: 'Notes' },
					{ id: 'created', label: 'Created' },
				] }
			/>
		);

		// On screen, left is later in the order.
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move left' } )
		);
		expect( onChangeView ).toHaveBeenLastCalledWith( {
			...view,
			fields: [ 'title', 'field-78', 'field-77' ],
		} );

		const [ insertLeft ] = screen.getAllByRole( 'button', {
			name: 'Created',
		} );
		fireEvent.click( insertLeft );
		expect( onChangeView ).toHaveBeenLastCalledWith( {
			...view,
			fields: [ 'title', 'field-77', 'created', 'field-78' ],
		} );
	} );
} );
