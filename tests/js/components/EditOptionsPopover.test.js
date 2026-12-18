import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

jest.mock( '@wordpress/components', () => {
	const { createElement, forwardRef } = require( '@wordpress/element' );

	const Button = forwardRef( ( props, ref ) => {
		const { children, label, onClick, ...rest } = props;
		delete rest.icon;
		delete rest.size;
		delete rest.isPressed;
		return createElement(
			'button',
			{
				ref,
				type: 'button',
				onClick,
				'aria-label': label,
				...rest,
			},
			children ?? label
		);
	} );
	Button.displayName = 'Button';

	const Icon = () => createElement( 'span', null );
	const MenuGroup = ( { children } ) =>
		createElement( 'div', null, children );
	const MenuItem = ( props ) => {
		const { children, onClick, ...rest } = props;
		delete rest.icon;
		delete rest.isDestructive;
		return createElement(
			'button',
			{ type: 'button', onClick, ...rest },
			children
		);
	};
	const Notice = ( { children } ) =>
		createElement( 'div', { role: 'alert' }, children );
	const Popover = ( { children } ) => createElement( 'div', null, children );
	const SelectControl = ( { label, value, options, onChange } ) =>
		createElement( 'label', null, [
			label,
			createElement(
				'select',
				{
					key: 'select',
					value,
					onChange: ( event ) => onChange( event.target.value ),
				},
				options.map( ( option ) =>
					createElement(
						'option',
						{ key: option.value, value: option.value },
						option.label
					)
				)
			),
		] );
	const TextControl = ( { label, value, onChange, onBlur, onKeyDown } ) =>
		createElement( 'label', null, [
			label,
			createElement( 'input', {
				key: 'input',
				value,
				onChange: ( event ) => onChange( event.target.value ),
				onBlur,
				onKeyDown,
			} ),
		] );
	const ConfirmDialog = ( {
		children,
		onConfirm,
		onCancel,
		confirmButtonText,
	} ) =>
		createElement( 'div', { role: 'dialog' }, [
			children,
			createElement(
				'button',
				{ key: 'confirm', type: 'button', onClick: onConfirm },
				confirmButtonText
			),
			createElement(
				'button',
				{ key: 'cancel', type: 'button', onClick: onCancel },
				'Cancel'
			),
		] );

	const ToggleGroupControl = ( { label, value, onChange, children } ) =>
		createElement(
			'div',
			{ role: 'radiogroup', 'aria-label': label },
			( Array.isArray( children ) ? children : [ children ] ).map(
				( child ) =>
					createElement(
						'button',
						{
							key: child.props.value,
							type: 'button',
							role: 'radio',
							'aria-checked': child.props.value === value,
							onClick: () => onChange( child.props.value ),
						},
						child.props.label
					)
			)
		);
	const ToggleGroupControlOption = () => null;
	const ToggleGroupControlOptionIcon = () => null;

	return {
		__esModule: true,
		__experimentalToggleGroupControl: ToggleGroupControl,
		__experimentalToggleGroupControlOption: ToggleGroupControlOption,
		__experimentalToggleGroupControlOptionIcon:
			ToggleGroupControlOptionIcon,
		Button,
		Icon,
		MenuGroup,
		MenuItem,
		Notice,
		Popover,
		SelectControl,
		TextControl,
		__experimentalConfirmDialog: ConfirmDialog,
	};
} );

jest.mock( '@wordpress/icons', () => ( {
	__esModule: true,
	check: 'check-icon',
	dragHandle: 'drag-handle-icon',
	moreHorizontal: 'more-horizontal-icon',
	plus: 'plus-icon',
	trash: 'trash-icon',
} ) );

const mockDragEnd = { current: null };
const mockDnd = { current: null };

jest.mock( '@dnd-kit/core', () => ( {
	__esModule: true,
	DndContext: ( props ) => {
		mockDnd.current = props;
		mockDragEnd.current = props.onDragEnd;
		return props.children;
	},
	DragOverlay: ( { children } ) => children ?? null,
	KeyboardSensor: jest.fn(),
	PointerSensor: jest.fn(),
	closestCenter: jest.fn(),
	useSensor: jest.fn( () => ( {} ) ),
	useSensors: jest.fn( ( ...sensors ) => sensors ),
} ) );

jest.mock( '@dnd-kit/sortable', () => ( {
	__esModule: true,
	SortableContext: ( { children } ) => children,
	arrayMove: jest.fn( ( items, from, to ) => {
		const next = [ ...items ];
		const [ item ] = next.splice( from, 1 );
		next.splice( to, 0, item );
		return next;
	} ),
	useSortable: jest.fn( () => ( {
		attributes: {},
		listeners: {},
		setNodeRef: jest.fn(),
		transform: null,
		transition: undefined,
	} ) ),
	sortableKeyboardCoordinates: jest.fn(),
	verticalListSortingStrategy: {},
} ) );

const mockUpdateRun = jest.fn();
const mockFlushRun = jest.fn();
const mockUsageRun = jest.fn();

jest.mock( '../../../src/hooks/useFieldMutations', () => ( {
	__esModule: true,
	useUpdateFieldOptions: () => ( {
		run: mockUpdateRun,
		error: null,
	} ),
	useFlushFieldRecord: () => mockFlushRun,
	useOptionUsage: () => ( {
		run: mockUsageRun,
		error: null,
	} ),
} ) );

import EditOptionsPopover from '../../../src/components/fields/EditOptionsPopover';
import CollectionFieldsContext from '../../../src/components/collectionFieldsContextObject';

const STATUS_GROUPS = [
	{ id: 'todo', label: 'To-do', color: 'gray' },
	{ id: 'in_progress', label: 'In progress', color: 'blue' },
	{ id: 'done', label: 'Done', color: 'green' },
];
const STATUS_OPTIONS = [
	{ value: 'new', label: 'Not started', group: 'todo' },
	{ value: 'wip', label: 'Working', group: 'in_progress' },
];

function renderStatus( props = {} ) {
	return render(
		<CollectionFieldsContext.Provider
			value={ {
				fieldsByRecordId: new Map( [
					[ 7, { cortextOptionGroups: STATUS_GROUPS } ],
				] ),
			} }
		>
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ STATUS_OPTIONS }
				{ ...props }
			/>
		</CollectionFieldsContext.Provider>
	);
}

describe( 'EditOptionsPopover', () => {
	beforeEach( () => {
		mockUpdateRun.mockReset();
		mockUpdateRun.mockResolvedValue( { id: 7 } );
		mockFlushRun.mockReset();
		mockUsageRun.mockReset();
		mockUsageRun.mockResolvedValue( 0 );
	} );

	it( 'stores explicit default color instead of clearing it', async () => {
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [
					{ value: 'todo', label: 'To do', color: 'blue' },
				] }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit option' } )
		);
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: /Default/ } )
		);

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[ { value: 'todo', label: 'To do', color: 'default' } ],
				undefined
			)
		);
	} );

	it( 'keeps pick-mode cell editors open after a color edit saves', async () => {
		const onOptionsSaved = jest.fn();
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [
					{ value: 'high', label: 'High', color: 'orange' },
				] }
				value="high"
				onPick={ jest.fn() }
				onOptionsSaved={ onOptionsSaved }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit option' } )
		);
		fireEvent.click( screen.getByRole( 'menuitemradio', { name: /Red/ } ) );

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[ { value: 'high', label: 'High', color: 'red' } ],
				undefined
			)
		);
		expect(
			screen.getByLabelText( 'Search or create option' )
		).toBeInTheDocument();
		expect( onOptionsSaved ).toHaveBeenCalledWith( [
			{ value: 'high', label: 'High', color: 'red' },
		] );
		expect(
			screen.getByRole( 'menuitemradio', { name: /Red/ } )
		).toBeInTheDocument();
	} );

	it( 'requests the host popover to close when clicking outside an open option menu', async () => {
		const onRequestClose = jest.fn();
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [
					{ value: 'high', label: 'High', color: 'orange' },
				] }
				value="high"
				onPick={ jest.fn() }
				onRequestClose={ onRequestClose }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit option' } )
		);
		fireEvent.click( screen.getByRole( 'menuitemradio', { name: /Red/ } ) );
		await waitFor( () => expect( mockUpdateRun ).toHaveBeenCalled() );

		fireEvent.pointerDown( document.body );

		expect( onRequestClose ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'shows unknown selected values so they can be cleared', () => {
		const onPick = jest.fn();
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [ { value: 'known', label: 'Known' } ] }
				value="stale"
				onPick={ onPick }
			/>
		);

		expect(
			screen.getByText( 'stale' ).closest( '.cortext-chip' )
		).toHaveClass( 'cortext-chip--neutral' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove' } ) );

		expect( onPick ).toHaveBeenCalledWith( null );
	} );

	it( 'shows unknown multiselect values so they can be cleared', () => {
		const onPick = jest.fn();
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="multiselect"
				initialOptions={ [ { value: 'known', label: 'Known' } ] }
				value={ [ 'known', 'stale' ] }
				onPick={ onPick }
			/>
		);

		expect( screen.getAllByText( 'Known' ).length ).toBeGreaterThan( 0 );
		expect(
			screen.getByText( 'stale' ).closest( '.cortext-chip' )
		).toHaveClass( 'cortext-chip--neutral' );
		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Remove' } )[ 1 ]
		);

		expect( onPick ).toHaveBeenCalledWith( 'stale' );
	} );

	it( 'uses a compact picker without selected token chips', () => {
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="multiselect"
				initialOptions={ [ { value: 'known', label: 'Known' } ] }
				value={ [ 'known' ] }
				variant="compact"
				onPick={ jest.fn() }
			/>
		);

		expect(
			screen.getByPlaceholderText( 'Search options' )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Remove' } )
		).not.toBeInTheDocument();
	} );

	it( 'does not pick a newly-created option when saving it fails', async () => {
		const onPick = jest.fn();
		mockUpdateRun.mockRejectedValueOnce( new Error( 'nope' ) );
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [] }
				onPick={ onPick }
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Search or create option' ), {
			target: { value: 'Critical' },
		} );
		fireEvent.click( screen.getByText( 'Create' ).closest( 'button' ) );

		await waitFor( () => expect( mockUpdateRun ).toHaveBeenCalled() );
		expect( onPick ).not.toHaveBeenCalled();
		expect(
			screen.getByLabelText( 'Search or create option' )
		).toHaveValue( 'Critical' );
	} );

	it( 'refreshes rows after a delete migration succeeds', async () => {
		const onRowsChanged = jest.fn();
		mockUsageRun.mockResolvedValueOnce( 2 );
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [
					{ value: 'old', label: 'Old', color: 'red' },
					{ value: 'next', label: 'Next', color: 'blue' },
				] }
				onRowsChanged={ onRowsChanged }
			/>
		);

		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Edit option' } )[ 0 ]
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );
		await screen.findByRole( 'dialog' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Delete option' } )
		);

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[ { value: 'next', label: 'Next', color: 'blue' } ],
				[ { from: 'old', action: 'clear' } ]
			)
		);
		expect( onRowsChanged ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'blocks deletion when option usage lookup fails', async () => {
		mockUsageRun.mockRejectedValueOnce( new Error( 'nope' ) );
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [ { value: 'old', label: 'Old' } ] }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit option' } )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Delete' } ) );

		expect( await screen.findByRole( 'dialog' ) ).toHaveTextContent(
			"Couldn't check whether documents use this option."
		);
		expect( mockUpdateRun ).not.toHaveBeenCalled();
	} );

	it( 'does not close pick-mode editors when a color edit fails', async () => {
		mockUpdateRun.mockRejectedValueOnce( new Error( 'nope' ) );
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [
					{ value: 'high', label: 'High', color: 'orange' },
				] }
				value="high"
				onPick={ jest.fn() }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit option' } )
		);
		fireEvent.click( screen.getByRole( 'menuitemradio', { name: /Red/ } ) );

		await waitFor( () => expect( mockUpdateRun ).toHaveBeenCalled() );
		expect(
			screen.getByLabelText( 'Search or create option' )
		).toBeInTheDocument();
	} );

	it( 'lists Status options under their groups, empty groups included', () => {
		const { container } = renderStatus();

		const rows = [
			...container.querySelectorAll(
				'.cortext-edit-options-popover__group, .cortext-edit-options-popover__row-chip'
			),
		].map( ( node ) => node.textContent.trim() );
		expect( rows ).toEqual( [
			'To-do',
			'Not started',
			'In progress',
			'Working',
			'Done',
		] );
	} );

	it( 'creates a Status option in To-do on Enter', async () => {
		renderStatus();

		fireEvent.change( screen.getByLabelText( 'Add option' ), {
			target: { value: 'Idea' },
		} );
		fireEvent.keyDown( screen.getByLabelText( 'Add option' ), {
			key: 'Enter',
		} );

		await waitFor( () => expect( mockUpdateRun ).toHaveBeenCalled() );
		expect( mockUpdateRun.mock.calls[ 0 ][ 1 ][ 2 ] ).toMatchObject( {
			value: 'idea',
			group: 'todo',
		} );
	} );

	it( 'moves the new option to another group with the arrow keys', async () => {
		renderStatus();
		const input = screen.getByLabelText( 'Add option' );

		fireEvent.change( input, { target: { value: 'Review' } } );
		fireEvent.keyDown( input, { key: 'ArrowDown' } );
		expect(
			screen.getByRole( 'radio', { name: 'In progress' } )
		).toHaveAttribute( 'aria-checked', 'true' );
		fireEvent.keyDown( input, { key: 'Enter' } );

		await waitFor( () => expect( mockUpdateRun ).toHaveBeenCalled() );
		expect( mockUpdateRun.mock.calls[ 0 ][ 1 ][ 2 ] ).toMatchObject( {
			value: 'review',
			group: 'in_progress',
		} );
	} );

	it( 'creates a Status option in the group picked with a click', async () => {
		renderStatus();

		fireEvent.change( screen.getByLabelText( 'Add option' ), {
			target: { value: 'Duplicate' },
		} );
		fireEvent.click( screen.getByRole( 'radio', { name: 'Done' } ) );
		expect( mockUpdateRun ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByText( 'Create' ).closest( 'button' ) );

		await waitFor( () => expect( mockUpdateRun ).toHaveBeenCalled() );
		expect( mockUpdateRun.mock.calls[ 0 ][ 1 ][ 2 ] ).toMatchObject( {
			value: 'duplicate',
			group: 'done',
		} );
	} );

	it( 'shows no group picker when creating a plain select option', () => {
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="select"
				initialOptions={ [] }
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Add option' ), {
			target: { value: 'Urgent' },
		} );

		expect( screen.getByText( 'Create' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'radiogroup', { name: 'Group' } )
		).not.toBeInTheDocument();
	} );

	it( 'marks Status chips with their group', () => {
		const { container } = renderStatus();

		expect(
			[
				...container.querySelectorAll( '[data-cortext-status-group]' ),
			].map( ( node ) => node.dataset.cortextStatusGroup )
		).toEqual( [ 'todo', 'in_progress' ] );
	} );

	it( 'moves an option to another group from its menu', async () => {
		renderStatus();

		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Edit option' } )[ 0 ]
		);
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Done' } )
		);

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[
					{ value: 'new', label: 'Not started', group: 'done' },
					STATUS_OPTIONS[ 1 ],
				],
				undefined
			)
		);
	} );

	it( 'names the options and groups it announces while one is dragged', () => {
		renderStatus();
		const { announcements } = mockDnd.current.accessibility;

		expect( announcements.onDragStart( { active: { id: 'new' } } ) ).toBe(
			'Picked up Not started.'
		);
		expect(
			announcements.onDragOver( {
				active: { id: 'new' },
				over: { id: 'group:done' },
			} )
		).toBe( 'Not started is over Done.' );
	} );

	it( 'lifts a copy of the dragged option over the popover', async () => {
		renderStatus();
		const copy = () =>
			document.body.querySelector(
				'.cortext-edit-options-popover__drag-copy'
			);

		await act( async () => {
			mockDnd.current.onDragStart( { active: { id: 'new' } } );
		} );
		// Drawn in the body, out of the popover's transform.
		expect( copy() ).toHaveTextContent( 'Not started' );
		expect( copy().closest( '.cortext-edit-options-popover' ) ).toBeNull();
		expect( copy() ).toHaveAttribute( 'aria-hidden', 'true' );

		await act( async () => {
			mockDnd.current.onDragCancel();
		} );

		expect( copy() ).toBeNull();
		expect( mockUpdateRun ).not.toHaveBeenCalled();
	} );

	it( 'drops an option on a group title, even an empty group', async () => {
		renderStatus();

		await act( async () => {
			mockDragEnd.current( {
				active: { id: 'new' },
				over: { id: 'group:done' },
			} );
		} );

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[
					STATUS_OPTIONS[ 1 ],
					{ value: 'new', label: 'Not started', group: 'done' },
				],
				undefined
			)
		);
	} );

	it( 'dropping upward on a group title lands at the end of the group above', async () => {
		renderStatus();

		await act( async () => {
			mockDragEnd.current( {
				active: { id: 'wip' },
				over: { id: 'group:in_progress' },
			} );
		} );

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[
					STATUS_OPTIONS[ 0 ],
					{ value: 'wip', label: 'Working', group: 'todo' },
				],
				undefined
			)
		);
	} );

	it( 'keeps the latest edit when an older save answers last', async () => {
		const onOptionsSaved = jest.fn();
		let answerFirst;
		mockUpdateRun
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						answerFirst = resolve;
					} )
			)
			.mockImplementationOnce( async ( _id, options ) => ( {
				options,
			} ) );
		const { container } = renderStatus( { onOptionsSaved } );
		const labels = () =>
			[
				...container.querySelectorAll(
					'.cortext-edit-options-popover__row-chip'
				),
			].map( ( node ) => node.textContent.trim() );

		await act( async () => {
			mockDragEnd.current( {
				active: { id: 'new' },
				over: { id: 'group:done' },
			} );
		} );
		await act( async () => {
			mockDragEnd.current( {
				active: { id: 'new' },
				over: { id: 'group:in_progress' },
			} );
		} );
		await act( async () => {
			answerFirst( {
				options: [
					STATUS_OPTIONS[ 1 ],
					{ ...STATUS_OPTIONS[ 0 ], group: 'done' },
				],
			} );
		} );

		expect( labels() ).toEqual( [ 'Not started', 'Working' ] );
		expect( onOptionsSaved ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'drops an option on an option of another group', async () => {
		renderStatus();

		await act( async () => {
			mockDragEnd.current( {
				active: { id: 'wip' },
				over: { id: 'new' },
			} );
		} );

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[
					{ value: 'wip', label: 'Working', group: 'todo' },
					STATUS_OPTIONS[ 0 ],
				],
				undefined
			)
		);
	} );

	it( 'picks an icon from the option group', async () => {
		renderStatus();

		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Edit option' } )[ 1 ]
		);
		fireEvent.click( screen.getByRole( 'radio', { name: 'In review' } ) );

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[
					STATUS_OPTIONS[ 0 ],
					{ ...STATUS_OPTIONS[ 1 ], icon: 'in_review' },
				],
				undefined
			)
		);
	} );

	it( 'resets the icon when an option changes group', async () => {
		renderStatus( {
			initialOptions: [
				STATUS_OPTIONS[ 0 ],
				{ ...STATUS_OPTIONS[ 1 ], icon: 'paused' },
			],
		} );

		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Edit option' } )[ 1 ]
		);
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Done' } )
		);

		await waitFor( () =>
			expect( mockUpdateRun ).toHaveBeenCalledWith(
				7,
				[
					STATUS_OPTIONS[ 0 ],
					{ value: 'wip', label: 'Working', group: 'done' },
				],
				undefined
			)
		);
	} );

	it( 'shows the option icon on its chip, or its group default', () => {
		const { container } = renderStatus( {
			initialOptions: [
				STATUS_OPTIONS[ 0 ],
				{ ...STATUS_OPTIONS[ 1 ], icon: 'paused' },
				{ value: 'x', label: 'X', group: 'done', icon: 'paused' },
			],
		} );

		expect(
			[
				...container.querySelectorAll( '[data-cortext-status-icon]' ),
			].map( ( node ) => node.dataset.cortextStatusIcon )
		).toEqual( [ 'not_started', 'paused', 'done' ] );
	} );

	it( 'offers no way to add or edit groups', () => {
		renderStatus();

		expect(
			screen.queryByRole( 'button', { name: 'Add group' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Edit group' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Add option to this group' } )
		).not.toBeInTheDocument();
	} );

	it( 'focuses the search input when the token input surface is clicked', () => {
		render(
			<EditOptionsPopover
				recordId={ 7 }
				fieldType="multiselect"
				initialOptions={ [ { value: 'todo', label: 'To do' } ] }
				value={ [ 'todo' ] }
				onPick={ jest.fn() }
			/>
		);

		const input = screen.getByLabelText( 'Search or create option' );
		fireEvent.pointerDown(
			input.closest( '.cortext-edit-options-popover__token-input' )
		);

		expect( input ).toHaveFocus();
	} );
} );
