import {
	act,
	createEvent,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

let mockDndProps;
let mockSortableContextProps;

const mockEditPost = jest.fn();
const mockSaveEntityRecord = jest.fn();
const mockRelationEditorProps = [];

jest.mock( '@wordpress/components', () => {
	const { createElement, forwardRef } = require( '@wordpress/element' );

	const Button = forwardRef(
		( { children, isPressed, label, onClick, ...props }, ref ) =>
			createElement(
				'button',
				{
					...props,
					ref,
					type: 'button',
					'aria-label': label ?? props[ 'aria-label' ],
					onClick,
				},
				children ?? label
			)
	);
	Button.displayName = 'Button';

	return {
		__esModule: true,
		Button,
		CheckboxControl: ( {
			checked,
			onChange,
			__nextHasNoMarginBottom,
			...props
		} ) =>
			createElement( 'input', {
				...props,
				type: 'checkbox',
				checked,
				onChange: ( event ) => onChange?.( event.target.checked ),
			} ),
		DateTimePicker: () => createElement( 'div', null ),
		Dropdown: ( { renderToggle, renderContent } ) =>
			createElement(
				'div',
				null,
				renderToggle?.( { isOpen: false, onToggle: jest.fn() } ),
				renderContent?.( { onClose: jest.fn() } )
			),
		Icon: () => createElement( 'span', { 'data-testid': 'wp-icon' } ),
		Notice: ( { children } ) => createElement( 'div', null, children ),
		Popover: ( { children } ) => createElement( 'div', null, children ),
		Spinner: () => createElement( 'div', null, 'Loading' ),
		TextControl: ( props ) => createElement( 'input', props ),
		VisuallyHidden: ( { children } ) =>
			createElement( 'span', null, children ),
		__experimentalNumberControl: ( props ) =>
			createElement( 'input', props ),
	};
} );

const mockSpeak = jest.fn();
jest.mock( '@wordpress/a11y', () => ( {
	speak: ( ...args ) => mockSpeak( ...args ),
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: jest.fn(),
	useSelect: jest.fn(),
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	store: { name: 'core' },
} ) );

jest.mock( '@wordpress/notices', () => ( {
	store: { name: 'core/notices' },
} ) );

jest.mock( '../../../src/utils/urlTitles', () => ( {
	...jest.requireActual( '../../../src/utils/urlTitles' ),
	loadUrlTitle: jest.fn(),
} ) );

jest.mock( '@wordpress/editor', () => ( {
	store: 'editor-store',
} ) );

jest.mock( '@dnd-kit/core', () => {
	const { createElement } = require( '@wordpress/element' );

	return {
		__esModule: true,
		DndContext: ( props ) => {
			mockDndProps = props;
			return createElement(
				'div',
				{ 'data-testid': 'dnd-context' },
				props.children
			);
		},
		DragOverlay: ( props ) =>
			createElement(
				'div',
				{ 'data-testid': 'drag-overlay' },
				props.children
			),
		KeyboardSensor: jest.fn(),
		PointerSensor: jest.fn(),
		closestCenter: jest.fn(),
		pointerWithin: jest.fn(),
		useSensor: jest.fn( () => ( {} ) ),
		useSensors: jest.fn( ( ...sensors ) => sensors ),
		useDroppable: jest.fn( () => ( {
			isOver: false,
			setNodeRef: jest.fn(),
		} ) ),
	};
} );

jest.mock( '@dnd-kit/sortable', () => {
	const { createElement } = require( '@wordpress/element' );

	return {
		__esModule: true,
		SortableContext: ( props ) =>
			( mockSortableContextProps = props ) &&
			createElement(
				'div',
				{ 'data-testid': 'sortable-context' },
				props.children
			),
		sortableKeyboardCoordinates: jest.fn(),
		useSortable: jest.fn( () => ( {
			attributes: {},
			isDragging: false,
			listeners: {},
			setNodeRef: jest.fn(),
			transform: null,
			transition: undefined,
		} ) ),
		verticalListSortingStrategy: {},
	};
} );

jest.mock( '../../../src/components/fields/FieldActionsMenu', () => ( {
	__esModule: true,
	default: ( { field, triggerContent } ) => (
		<span>
			{ triggerContent }
			{ field?.description ? (
				<button type="button">{ `About ${ field.label }` }</button>
			) : null }
		</span>
	),
} ) );

jest.mock( '../../../src/components/EditableCell', () => {
	const { createContext, createElement } = require( '@wordpress/element' );

	return {
		__esModule: true,
		default: () => null,
		RowMutationContext: createContext( {} ),
		dateOnlyValue: ( value ) => value,
		formatDisplay: ( value, type, options = {} ) => {
			if ( type === 'number' && options.format?.style === 'currency' ) {
				return `$${ value }`;
			}
			if ( type === 'number' && options.format?.display === 'rich' ) {
				return createElement(
					'span',
					{ 'data-testid': 'rich-number-display' },
					`Rich ${ value }`
				);
			}
			return value ? String( value ) : '';
		},
	};
} );

jest.mock( '../../../src/components/relations/RelationEditor', () => ( {
	__esModule: true,
	default: ( props ) => {
		mockRelationEditorProps.push( props );
		const titles = ( Array.isArray( props.value ) ? props.value : [] )
			.map(
				( ref ) => ref?.title?.raw || ref?.title?.rendered || ref?.id
			)
			.join( ', ' );
		return (
			<button type="button" onClick={ () => props.onSave( [ 456 ] ) }>
				{ titles || props.label }
			</button>
		);
	},
} ) );

const mockRelationTargetStatuses = { current: {} };
jest.mock( '../../../src/hooks/useRelationTargetStatuses', () => ( {
	__esModule: true,
	default: () => mockRelationTargetStatuses.current,
} ) );

import { useDispatch, useSelect } from '@wordpress/data';
import { closestCenter, pointerWithin, useDroppable } from '@dnd-kit/core';
import { useSortable } from '@dnd-kit/sortable';
import { RowMutationContext } from '../../../src/components/EditableCell';
import { loadUrlTitle } from '../../../src/utils/urlTitles';
import { RevisionPropertiesProvider } from '../../../src/components/RevisionPropertiesContext';
import RowProperties, {
	HIDDEN_PROPERTIES_DROP_TARGET,
} from '../../../src/components/RowProperties';
import {
	ActiveEditorProvider,
	useActiveEditor,
} from '../../../src/components/ActiveEditorContext';
import { COLLECTION_ROWS_CHANGED_EVENT } from '../../../src/hooks/rowInvalidation';

describe( 'RowProperties', () => {
	beforeEach( () => {
		mockDndProps = null;
		mockSortableContextProps = null;
		mockSaveEntityRecord.mockReset();
		closestCenter.mockReset();
		pointerWithin.mockReset();
		useDroppable.mockReturnValue( {
			isOver: false,
			setNodeRef: jest.fn(),
		} );
		useSortable.mockReturnValue( {
			attributes: {},
			isDragging: false,
			listeners: {},
			setNodeRef: jest.fn(),
			transform: null,
			transition: undefined,
		} );
		mockEditPost.mockReset();
		mockRelationEditorProps.length = 0;
		useDispatch.mockReturnValue( {
			editPost: mockEditPost,
			saveEntityRecord: mockSaveEntityRecord,
		} );
		useSelect.mockReturnValue( {
			title: 'Current title',
			meta: { 'field-7': 'Open' },
			hydratedMeta: {},
		} );
	} );

	it( 'shows icons for collection fields, but not title', () => {
		render(
			<RowProperties
				fields={ [
					{
						id: 'title',
						label: 'Title',
						cortextFieldType: 'title',
						editable: true,
					},
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						cortextRecordId: 7,
						editable: true,
					},
				] }
				row={ {} }
			/>
		);

		const statusLabel = screen
			.getByText( 'Status' )
			.closest( '.cortext-row-detail__property-label' );
		expect(
			statusLabel.querySelector(
				'.cortext-row-detail__property-type-icon[data-cortext-field-type="text"]'
			)
		).toBeInTheDocument();

		expect( screen.queryByText( 'Title' ) ).not.toBeInTheDocument();
	} );

	it( 'uses the label icon chip as a drag handle for layout order', () => {
		const onLayoutReorder = jest.fn();
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						cortextRecordId: 7,
						editable: true,
					},
					{
						id: 'created_at',
						label: 'Created',
						cortextFieldType: 'datetime',
						editable: false,
						getValue: () => '2026-05-23T10:00:00',
					},
				] }
				onLayoutReorder={ onLayoutReorder }
				row={ {} }
			/>
		);

		expect(
			screen.getAllByRole( 'button', { name: 'Reorder property' } )
		).toHaveLength( 2 );
		expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument();

		act( () => {
			mockDndProps.onDragEnd( {
				active: { id: 'created_at' },
				over: { id: 'field-7' },
			} );
		} );

		expect( onLayoutReorder ).toHaveBeenCalledWith(
			'created_at',
			'field-7'
		);
	} );

	it( 'blurs the drag handle when layout dragging ends', () => {
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		const handle = screen.getAllByRole( 'button', {
			name: 'Reorder property',
		} )[ 0 ];
		handle.focus();
		expect( handle ).toHaveFocus();

		act( () => {
			mockDndProps.onDragEnd( {
				active: { id: 'field-7' },
				over: { id: 'field-8' },
			} );
		} );

		expect( handle ).not.toHaveFocus();
	} );

	it( 'keeps text-like properties on one line and saves only the changed field', async () => {
		jest.useFakeTimers();
		mockSaveEntityRecord.mockResolvedValue( {
			id: 99,
			title: { raw: 'Current title', rendered: 'Current title' },
			meta: { 'field-7': 'https://example.com bad' },
		} );

		try {
			render(
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Website',
							cortextFieldType: 'url',
							editable: true,
						},
					] }
					row={ { id: 99 } }
				/>
			);

			const input = screen.getByRole( 'textbox', { name: 'Website' } );
			const enter = createEvent.keyDown( input, {
				key: 'Enter',
				code: 'Enter',
			} );
			fireEvent( input, enter );

			expect( enter.defaultPrevented ).toBe( true );

			fireEvent.change( input, {
				target: { value: 'https://example.com\nbad' },
			} );

			expect( input ).toHaveValue( 'https://example.com bad' );
			expect( mockSaveEntityRecord ).not.toHaveBeenCalled();

			await act( async () => {
				jest.advanceTimersByTime( 500 );
				await Promise.resolve();
			} );

			await waitFor( () =>
				expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
					'postType',
					'crtxt_document',
					{
						id: 99,
						meta: { 'field-7': 'https://example.com bad' },
					},
					{ throwOnError: true }
				)
			);
			expect( mockEditPost ).not.toHaveBeenCalled();
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'puts a text property back as it was when Escape cancels, and keeps focus on it', async () => {
		jest.useFakeTimers();
		try {
			mockSaveEntityRecord.mockImplementation( ( kind, name, record ) =>
				Promise.resolve( record )
			);
			render(
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Status',
							cortextFieldType: 'text',
							cortextRecordId: 7,
							editable: true,
						},
					] }
					row={ { id: 99 } }
				/>
			);
			const input = screen.getByRole( 'textbox', { name: 'Status' } );
			act( () => input.focus() );
			fireEvent.change( input, { target: { value: 'Closed' } } );
			// The typed value saves before Escape.
			await act( async () => {
				jest.advanceTimersByTime( 600 );
			} );

			// `fireEvent` returns false when the default was prevented, which
			// keeps the block editor from moving focus to the canvas.
			expect( fireEvent.keyDown( input, { key: 'Escape' } ) ).toBe(
				false
			);
			expect( input ).toHaveValue( 'Open' );
			expect( input ).toHaveFocus();
			await act( async () => {
				jest.advanceTimersByTime( 600 );
			} );
			expect( mockSaveEntityRecord ).toHaveBeenLastCalledWith(
				'postType',
				'crtxt_document',
				{ id: 99, meta: { 'field-7': 'Open' } },
				{ throwOnError: true }
			);
		} finally {
			jest.useRealTimers();
		}
	} );

	function renderNumberProperty() {
		mockSaveEntityRecord.mockImplementation( ( kind, name, record ) =>
			Promise.resolve( record )
		);
		useSelect.mockReturnValue( {
			title: 'Current title',
			meta: { 'field-8': 5 },
			hydratedMeta: {},
		} );
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-8',
						label: 'Effort',
						cortextFieldType: 'number',
						editable: true,
					},
				] }
				row={ { id: 99 } }
			/>
		);
		const input = screen.getByRole( 'textbox', { name: 'Effort' } );
		act( () => input.focus() );
		return input;
	}

	it( 'puts a number property back as it was when Escape cancels a saved edit', async () => {
		jest.useFakeTimers();
		try {
			const input = renderNumberProperty();
			fireEvent.change( input, { target: { value: '7' } } );
			await act( async () => {
				jest.advanceTimersByTime( 600 );
			} );
			expect( mockSaveEntityRecord ).toHaveBeenLastCalledWith(
				'postType',
				'crtxt_document',
				{ id: 99, meta: { 'field-8': 7 } },
				{ throwOnError: true }
			);

			fireEvent.keyDown( input, { key: 'Escape' } );
			expect( input ).toHaveValue( '5' );
			await act( async () => {
				jest.advanceTimersByTime( 600 );
			} );
			expect( mockSaveEntityRecord ).toHaveBeenLastCalledWith(
				'postType',
				'crtxt_document',
				{ id: 99, meta: { 'field-8': 5 } },
				{ throwOnError: true }
			);
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'drops an unfinished number on Escape without saving anything', async () => {
		jest.useFakeTimers();
		try {
			const input = renderNumberProperty();
			fireEvent.change( input, { target: { value: '-' } } );
			fireEvent.keyDown( input, { key: 'Escape' } );
			expect( input ).toHaveValue( '5' );
			await act( async () => {
				jest.advanceTimersByTime( 600 );
			} );
			expect( mockSaveEntityRecord ).not.toHaveBeenCalled();
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'announces a value picked from a control once it saves, but not typed ones', async () => {
		mockSpeak.mockClear();
		mockSaveEntityRecord.mockImplementation( ( kind, name, record ) =>
			Promise.resolve( record )
		);
		useSelect.mockReturnValue( {
			title: 'Current title',
			meta: { 'field-9': false, 'field-7': 'Open' },
			hydratedMeta: {},
		} );
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-9',
						label: 'Done',
						cortextFieldType: 'checkbox',
						editable: true,
					},
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
					},
				] }
				row={ { id: 99 } }
			/>
		);
		await act( async () => {
			fireEvent.click( screen.getByRole( 'checkbox', { name: 'Done' } ) );
		} );
		expect( mockSpeak ).toHaveBeenCalledWith( 'Done saved.' );

		mockSpeak.mockClear();
		jest.useFakeTimers();
		try {
			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{ target: { value: 'Closed' } }
			);
			await act( async () => {
				jest.advanceTimersByTime( 600 );
			} );
			expect( mockSpeak ).not.toHaveBeenCalled();
		} finally {
			jest.useRealTimers();
		}
	} );

	function renderUrlProperty() {
		const captured = {};
		function CaptureFlush() {
			captured.flush = useActiveEditor().flushActiveEditor;
			return null;
		}
		render(
			<ActiveEditorProvider>
				<CaptureFlush />
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Website',
							cortextFieldType: 'url',
							editable: true,
						},
					] }
					row={ { id: 99 } }
				/>
			</ActiveEditorProvider>
		);
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Website' } ), {
			target: { value: 'https://example.com' },
		} );
		return () => captured.flush();
	}

	it( 'saves a debounced property edit when an action flushes pending saves', async () => {
		mockSaveEntityRecord.mockResolvedValue( { id: 99, meta: {} } );
		const flushPendingSaves = renderUrlProperty();

		let didFlush;
		await act( async () => {
			didFlush = await flushPendingSaves();
		} );
		expect( didFlush ).toBe( true );
		expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			{ id: 99, meta: { 'field-7': 'https://example.com' } },
			{ throwOnError: true }
		);
	} );

	it( 'reads the title of a link once its new address is saved', async () => {
		let finishSave;
		mockSaveEntityRecord.mockReturnValue(
			new Promise( ( resolve ) => {
				finishSave = resolve;
			} )
		);
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-8',
						label: 'Website',
						cortextFieldType: 'url',
						cortextFormat: { full_address: false },
						editable: true,
					},
				] }
				row={ { id: 99 } }
			/>
		);
		const input = screen.getByRole( 'textbox', { name: 'Website' } );
		act( () => input.focus() );
		fireEvent.change( input, {
			target: { value: 'https://example.com' },
		} );
		await act( async () => fireEvent.blur( input ) );
		await waitFor( () =>
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 )
		);
		expect( loadUrlTitle ).not.toHaveBeenCalled();

		await act( async () => finishSave( { id: 99, meta: {} } ) );
		expect( loadUrlTitle ).toHaveBeenCalledTimes( 1 );
		expect( loadUrlTitle ).toHaveBeenCalledWith( 99, 'field-8' );
	} );

	it( 'reports a failed property save when an action flushes pending saves', async () => {
		mockSaveEntityRecord.mockRejectedValue( new Error( 'offline' ) );
		const flushPendingSaves = renderUrlProperty();

		let didFlush;
		await act( async () => {
			didFlush = await flushPendingSaves();
		} );
		expect( didFlush ).toBe( false );
	} );

	it( 'registers a collection save barrier that flushes and retries debounced edits', async () => {
		jest.useFakeTimers();
		let flushPendingSaves;
		const unregister = jest.fn();
		const registerPendingSaveFlusher = jest.fn( ( id, flush ) => {
			flushPendingSaves = flush;
			return unregister;
		} );
		mockSaveEntityRecord
			.mockRejectedValueOnce( new Error( 'Status could not be saved.' ) )
			.mockResolvedValueOnce( {
				id: 99,
				meta: { 'field-7': 'Doing' },
			} );

		try {
			const { unmount } = render(
				<RowProperties
					collectionId={ 7 }
					fields={ [
						{
							id: 'field-7',
							label: 'Status',
							cortextFieldType: 'text',
							editable: true,
						},
					] }
					registerPendingSaveFlusher={ registerPendingSaveFlusher }
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);

			expect( registerPendingSaveFlusher ).toHaveBeenCalledWith(
				7,
				expect.any( Function )
			);
			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{ target: { value: 'Doing' } }
			);

			await expect(
				act( async () => flushPendingSaves() )
			).rejects.toThrow( 'Status could not be saved.' );
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );
			expect(
				await screen.findByText( 'Status could not be saved.' )
			).toBeInTheDocument();

			await act( async () => flushPendingSaves() );
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 2 );
			act( () => jest.advanceTimersByTime( 500 ) );
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 2 );

			unmount();
			expect( unregister ).toHaveBeenCalledWith( expect.any( Promise ) );
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'leaves a failed save for the collection barrier when the window loses focus', async () => {
		jest.useFakeTimers();
		let flushPendingSaves;
		const registerPendingSaveFlusher = jest.fn( ( id, flush ) => {
			flushPendingSaves = flush;
			return jest.fn();
		} );
		mockSaveEntityRecord
			.mockRejectedValueOnce( new Error( 'Status could not be saved.' ) )
			.mockResolvedValueOnce( {
				id: 99,
				meta: { 'field-7': 'Doing' },
			} );

		try {
			render(
				<RowProperties
					collectionId={ 7 }
					fields={ [
						{
							id: 'field-7',
							label: 'Status',
							cortextFieldType: 'text',
							editable: true,
						},
					] }
					registerPendingSaveFlusher={ registerPendingSaveFlusher }
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);

			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{ target: { value: 'Doing' } }
			);
			await act( async () => {
				jest.advanceTimersByTime( 500 );
				await Promise.resolve();
			} );
			expect(
				await screen.findByText( 'Status could not be saved.' )
			).toBeInTheDocument();
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );

			await act( async () => {
				window.dispatchEvent( new Event( 'blur' ) );
				await Promise.resolve();
			} );
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );

			await act( async () => flushPendingSaves() );
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 2 );
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'hands its pending flush promise to the parent registry on unmount', async () => {
		let resolveSave;
		const unregister = jest.fn();
		mockSaveEntityRecord.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					resolveSave = resolve;
				} )
		);
		const { unmount } = render(
			<RowProperties
				collectionId={ 7 }
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
					},
				] }
				registerPendingSaveFlusher={ () => unregister }
				row={ { id: 99, meta: { 'field-7': 'Open' } } }
			/>
		);

		fireEvent.change( screen.getByRole( 'textbox', { name: 'Status' } ), {
			target: { value: 'Doing' },
		} );
		unmount();

		expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );
		expect( unregister ).toHaveBeenCalledWith( expect.any( Promise ) );
		const orphanedSave = unregister.mock.calls[ 0 ][ 0 ];
		let settled = false;
		orphanedSave.then( () => {
			settled = true;
		} );
		await act( async () => Promise.resolve() );
		expect( settled ).toBe( false );

		await act( async () => {
			resolveSave( { id: 99, meta: { 'field-7': 'Doing' } } );
			await orphanedSave;
		} );
		expect( settled ).toBe( true );
	} );

	it( 'blocks saves synchronously while collection removal owns the lock', async () => {
		jest.useFakeTimers();
		let locked = false;
		const isCollectionSaveLocked = jest.fn( () => locked );
		mockSaveEntityRecord.mockResolvedValue( {
			id: 99,
			meta: { 'field-7': 'Done' },
		} );
		const field = {
			id: 'field-7',
			label: 'Status',
			cortextFieldType: 'text',
			editable: true,
		};

		try {
			const { container, rerender } = render(
				<RowProperties
					collectionId={ 7 }
					fields={ [ field ] }
					isCollectionSaveLocked={ isCollectionSaveLocked }
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);

			// Flip only the authoritative ref read by the callback. This models
			// the same event turn as the remove click, before React rerenders.
			locked = true;
			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{ target: { value: 'Blocked' } }
			);
			act( () => jest.advanceTimersByTime( 500 ) );
			expect( mockSaveEntityRecord ).not.toHaveBeenCalled();

			rerender(
				<RowProperties
					collectionId={ 7 }
					fields={ [ field ] }
					isCollectionSaveLocked={ isCollectionSaveLocked }
					isSaveLocked
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);
			expect(
				screen.queryByRole( 'textbox', { name: 'Status' } )
			).toBeNull();
			expect(
				container.querySelector(
					'.cortext-row-detail__properties--rows'
				)
			).toHaveAttribute( 'aria-disabled', 'true' );

			locked = false;
			rerender(
				<RowProperties
					collectionId={ 7 }
					fields={ [ field ] }
					isCollectionSaveLocked={ isCollectionSaveLocked }
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);
			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{ target: { value: 'Done' } }
			);
			await act( async () => {
				jest.advanceTimersByTime( 500 );
				await Promise.resolve();
			} );
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'keeps draining edits queued while the save barrier is in flight', async () => {
		let flushPendingSaves;
		const requests = [];
		mockSaveEntityRecord.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					requests.push( resolve );
				} )
		);
		render(
			<RowProperties
				collectionId={ 7 }
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
					},
				] }
				registerPendingSaveFlusher={ ( id, flush ) => {
					flushPendingSaves = flush;
					return () => {};
				} }
				row={ { id: 99, meta: { 'field-7': 'Open' } } }
			/>
		);

		fireEvent.change( screen.getByRole( 'textbox', { name: 'Status' } ), {
			target: { value: 'Doing' },
		} );
		let barrier;
		act( () => {
			barrier = flushPendingSaves();
		} );
		expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );

		fireEvent.change( screen.getByRole( 'textbox', { name: 'Status' } ), {
			target: { value: 'Done' },
		} );
		await act( async () => {
			requests[ 0 ]( { id: 99, meta: { 'field-7': 'Doing' } } );
			await Promise.resolve();
		} );
		await waitFor( () =>
			expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 2 )
		);

		let barrierSettled = false;
		barrier.then( () => {
			barrierSettled = true;
		} );
		await act( async () => Promise.resolve() );
		expect( barrierSettled ).toBe( false );

		await act( async () => {
			requests[ 1 ]( { id: 99, meta: { 'field-7': 'Done' } } );
			await barrier;
		} );
		expect( barrierSettled ).toBe( true );
	} );

	it( 'shows row meta updates from the table over stale editor meta', () => {
		const fields = [
			{
				id: 'field-7',
				label: 'Status',
				cortextFieldType: 'text',
				editable: true,
			},
		];

		const { rerender } = render(
			<RowProperties
				fields={ fields }
				row={ { id: 99, meta: { 'field-7': 'Open' } } }
			/>
		);

		expect( screen.getByRole( 'textbox', { name: 'Status' } ) ).toHaveValue(
			'Open'
		);

		rerender(
			<RowProperties
				fields={ fields }
				row={ { id: 99, meta: { 'field-7': 'Closed' } } }
			/>
		);

		expect( screen.getByRole( 'textbox', { name: 'Status' } ) ).toHaveValue(
			'Closed'
		);
	} );

	it( 'shows the values a previewed revision stored and marks the changed ones', () => {
		const fields = [
			{
				id: 'field-7',
				label: 'Status',
				cortextFieldType: 'text',
				editable: true,
			},
			{
				id: 'field-8',
				label: 'Owner',
				cortextFieldType: 'text',
				editable: true,
			},
		];
		const row = {
			id: 99,
			meta: { 'field-7': 'Booked', 'field-8': 'Ana' },
		};
		const preview = ( previousMeta ) => (
			<RevisionPropertiesProvider
				value={ {
					meta: { 'field-7': 'Idea', 'field-8': 'Ana' },
					hydratedMeta: {},
					previousMeta,
				} }
			>
				<RowProperties fields={ fields } row={ row } />
			</RevisionPropertiesProvider>
		);

		const { container, rerender } = render( preview( null ) );

		expect( screen.getByRole( 'textbox', { name: 'Status' } ) ).toHaveValue(
			'Idea'
		);
		expect( container.querySelector( '.is-revision-modified' ) ).toBeNull();
		expect( container.querySelector( 'del' ) ).toBeNull();

		rerender( preview( { 'field-7': 'Planning', 'field-8': 'Ana' } ) );

		const modified = container.querySelectorAll( '.is-revision-modified' );
		expect( modified ).toHaveLength( 1 );
		expect( modified[ 0 ] ).toHaveAttribute(
			'data-cortext-property-id',
			'field-7'
		);
		// What it held in the revision before, crossed out.
		const previous = container.querySelectorAll( 'del' );
		expect( previous ).toHaveLength( 1 );
		expect( previous[ 0 ] ).toHaveTextContent( 'Planning' );
		expect( modified[ 0 ] ).toContainElement( previous[ 0 ] );
	} );

	it( 'keeps a saved value visible while the row fallback catches up', async () => {
		jest.useFakeTimers();
		mockSaveEntityRecord.mockResolvedValue( {
			id: 99,
			meta: { 'field-7': 'Doing' },
		} );
		const fields = [
			{
				id: 'field-7',
				label: 'Status',
				cortextFieldType: 'text',
				editable: true,
			},
		];

		try {
			const { rerender } = render(
				<RowProperties
					fields={ fields }
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);

			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{
					target: { value: 'Doing' },
				}
			);
			await act( async () => {
				jest.advanceTimersByTime( 500 );
				await Promise.resolve();
			} );

			rerender(
				<RowProperties
					fields={ fields }
					row={ { id: 99, meta: { 'field-7': 'Open' } } }
				/>
			);

			expect(
				screen.getByRole( 'textbox', { name: 'Status' } )
			).toHaveValue( 'Doing' );

			rerender(
				<RowProperties
					fields={ fields }
					row={ { id: 99, meta: { 'field-7': 'Doing' } } }
				/>
			);

			await waitFor( () =>
				expect(
					screen.getByRole( 'textbox', { name: 'Status' } )
				).toHaveValue( 'Doing' )
			);

			rerender(
				<RowProperties
					fields={ fields }
					row={ { id: 99, meta: { 'field-7': 'Closed' } } }
				/>
			);

			expect(
				screen.getByRole( 'textbox', { name: 'Status' } )
			).toHaveValue( 'Closed' );
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'saves a place with its coordinates and links to where it is', async () => {
		let resolveSave;
		mockSaveEntityRecord.mockReturnValue(
			new Promise( ( resolve ) => {
				resolveSave = resolve;
			} )
		);
		const fields = [
			{
				id: 'field-8',
				label: 'Office',
				cortextFieldType: 'place',
				editable: true,
			},
		];
		render(
			<RowProperties
				fields={ fields }
				row={ {
					id: 99,
					meta: {
						'field-8': 'Madrid',
						'place-coords-8': '40.4168,-3.7038',
					},
				} }
			/>
		);
		// The components mock renders the link button as a button.
		const mapLink = () =>
			screen.getByRole( 'button', { name: 'Open in OpenStreetMap' } );
		expect( mapLink() ).toHaveAttribute(
			'href',
			expect.stringContaining( 'mlat=40.4168&mlon=-3.7038' )
		);

		fireEvent.change(
			screen.getByRole( 'searchbox', { name: 'Search for a place' } ),
			{ target: { value: 'Porto' } }
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Use “Porto”' } )
			);
		} );

		expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			expect.any( String ),
			{ id: 99, meta: { 'field-8': 'Porto', 'place-coords-8': '' } },
			{ throwOnError: true }
		);
		// While it saves, the link already follows the new place.
		expect( mapLink() ).toHaveAttribute(
			'href',
			'https://www.openstreetmap.org/search?query=Porto'
		);

		await act( async () => {
			resolveSave( {
				id: 99,
				meta: {
					'field-8': 'Porto',
					'place-coords-8': '41.1579,-8.6291',
				},
			} );
		} );

		await waitFor( () =>
			expect( mapLink() ).toHaveAttribute(
				'href',
				expect.stringContaining( 'mlat=41.1579&mlon=-8.6291' )
			)
		);
	} );

	it( 'keeps field save responses from overwriting other edited fields', async () => {
		jest.useFakeTimers();
		const resolvers = [];
		mockSaveEntityRecord.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					resolvers.push( resolve );
				} )
		);

		try {
			render(
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Status',
							cortextFieldType: 'text',
							editable: true,
						},
						{
							id: 'field-8',
							label: 'Tags',
							cortextFieldType: 'text',
							editable: true,
						},
					] }
					row={ {
						id: 99,
						meta: { 'field-7': 'Open', 'field-8': '' },
					} }
				/>
			);

			fireEvent.change(
				screen.getByRole( 'textbox', { name: 'Status' } ),
				{
					target: { value: 'Doing' },
				}
			);
			await act( async () => {
				jest.advanceTimersByTime( 500 );
				await Promise.resolve();
			} );

			fireEvent.change( screen.getByRole( 'textbox', { name: 'Tags' } ), {
				target: { value: 'Tagged' },
			} );
			await act( async () => {
				jest.advanceTimersByTime( 500 );
				await Promise.resolve();
			} );

			expect( mockSaveEntityRecord ).toHaveBeenNthCalledWith(
				1,
				'postType',
				'crtxt_document',
				{ id: 99, meta: { 'field-7': 'Doing' } },
				{ throwOnError: true }
			);
			expect( mockSaveEntityRecord ).toHaveBeenNthCalledWith(
				2,
				'postType',
				'crtxt_document',
				{ id: 99, meta: { 'field-8': 'Tagged' } },
				{ throwOnError: true }
			);

			await act( async () => {
				resolvers[ 1 ]( {
					id: 99,
					meta: { 'field-7': 'Open', 'field-8': 'Tagged' },
				} );
				await Promise.resolve();
			} );
			expect(
				screen.getByRole( 'textbox', { name: 'Tags' } )
			).toHaveValue( 'Tagged' );

			await act( async () => {
				resolvers[ 0 ]( {
					id: 99,
					meta: { 'field-7': 'Doing', 'field-8': '' },
				} );
				await Promise.resolve();
			} );

			expect(
				screen.getByRole( 'textbox', { name: 'Status' } )
			).toHaveValue( 'Doing' );
			expect(
				screen.getByRole( 'textbox', { name: 'Tags' } )
			).toHaveValue( 'Tagged' );
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'remeasures text properties after the side peek width settles', () => {
		const originalResizeObserver = window.ResizeObserver;
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		const originalCancelAnimationFrame = window.cancelAnimationFrame;
		let resizeCallback;
		let width = 0;
		let scrollHeight = 999;
		const rectSpy = jest
			.spyOn( window.HTMLElement.prototype, 'getBoundingClientRect' )
			.mockImplementation( () => ( {
				width,
				height: 0,
				top: 0,
				right: width,
				bottom: 0,
				left: 0,
				x: 0,
				y: 0,
				toJSON: () => {},
			} ) );
		const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(
			window.HTMLTextAreaElement.prototype,
			'scrollHeight'
		);
		Object.defineProperty(
			window.HTMLTextAreaElement.prototype,
			'scrollHeight',
			{
				configurable: true,
				get: () => scrollHeight,
			}
		);
		window.ResizeObserver = jest.fn( ( callback ) => {
			resizeCallback = callback;
			return {
				disconnect: jest.fn(),
				observe: jest.fn(),
			};
		} );
		window.requestAnimationFrame = jest.fn( ( callback ) => {
			callback();
			return 1;
		} );
		window.cancelAnimationFrame = jest.fn();

		try {
			render(
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Notes',
							cortextFieldType: 'text',
							editable: true,
						},
					] }
					row={ {} }
				/>
			);

			const input = screen.getByRole( 'textbox', { name: 'Notes' } );
			expect( input.style.height ).toBe( '30px' );

			width = 320;
			scrollHeight = 42;
			act( () => resizeCallback() );

			expect( input.style.height ).toBe( '42px' );
		} finally {
			rectSpy.mockRestore();
			if ( scrollHeightDescriptor ) {
				Object.defineProperty(
					window.HTMLTextAreaElement.prototype,
					'scrollHeight',
					scrollHeightDescriptor
				);
			} else {
				delete window.HTMLTextAreaElement.prototype.scrollHeight;
			}
			window.ResizeObserver = originalResizeObserver;
			window.requestAnimationFrame = originalRequestAnimationFrame;
			window.cancelAnimationFrame = originalCancelAnimationFrame;
		}
	} );

	it( 'uses format overrides for number properties', () => {
		useSelect.mockReturnValue( {
			title: 'Current title',
			meta: { 'field-7': 42 },
			hydratedMeta: {},
		} );

		render(
			<RowMutationContext.Provider
				value={ {
					formatOverrides: {
						'field-7': { style: 'currency', currency: 'USD' },
					},
				} }
			>
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Score',
							cortextFieldType: 'number',
							cortextRecordId: 7,
							editable: true,
						},
					] }
					row={ {} }
				/>
			</RowMutationContext.Provider>
		);

		const score = screen.getByRole( 'textbox', { name: 'Score' } );
		expect( score ).toHaveValue( '$42' );

		fireEvent.mouseDown( score );

		expect( score ).toHaveFocus();
		expect( score ).toHaveValue( '42' );
	} );

	it( 'explains a flagged rollup instead of showing it as empty', () => {
		useSelect.mockReturnValue( {
			title: 'Current title',
			meta: {},
			hydratedMeta: { 'field-7': null },
		} );

		render(
			<RowProperties
				fields={ [
					{
						id: 'field-7',
						label: 'Total',
						cortextFieldType: 'rollup',
						cortextRecordId: 7,
						cortextRollupInvalid: 'target_must_be_number',
						editable: false,
					},
				] }
				row={ {} }
			/>
		);

		expect(
			screen.getByText( 'Target property changed type' )
		).toBeVisible();
		expect( screen.queryByText( 'Empty' ) ).toBeNull();
	} );

	it( 'shows rich number displays until the value is edited', () => {
		useSelect.mockReturnValue( {
			title: 'Current title',
			meta: { 'field-7': 42 },
			hydratedMeta: {},
		} );

		render(
			<RowMutationContext.Provider
				value={ {
					formatOverrides: {
						'field-7': { style: 'plain', display: 'rich' },
					},
				} }
			>
				<RowProperties
					fields={ [
						{
							id: 'field-7',
							label: 'Score',
							cortextFieldType: 'number',
							cortextRecordId: 7,
							editable: true,
						},
					] }
					row={ {} }
				/>
			</RowMutationContext.Provider>
		);

		const trigger = screen.getByRole( 'button', { name: 'Score' } );
		expect( screen.getByTestId( 'rich-number-display' ) ).toHaveTextContent(
			'Rich 42'
		);

		fireEvent.click( trigger );

		expect( screen.getByRole( 'textbox', { name: 'Score' } ) ).toHaveValue(
			'42'
		);
	} );

	it( 'shows field description help on row property labels', () => {
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						description: 'Pick the current workflow state.',
						cortextFieldType: 'text',
						cortextRecordId: 7,
						editable: true,
					},
				] }
				row={ {} }
			/>
		);

		expect(
			screen.getByRole( 'button', { name: 'About Status' } )
		).toBeInTheDocument();
	} );

	it( 'does not show whitespace-only field descriptions', () => {
		render(
			<RowProperties
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						description: '   ',
						cortextFieldType: 'text',
						cortextRecordId: 7,
						editable: true,
					},
				] }
				row={ {} }
			/>
		);

		expect(
			screen.queryByRole( 'button', { name: 'About Status' } )
		).not.toBeInTheDocument();
	} );

	it( 'saves relation edits through core-data and updates the chip from the hydrated response', async () => {
		const refreshRows = jest.fn();
		const onRowsChanged = jest.fn();
		window.addEventListener( COLLECTION_ROWS_CHANGED_EVENT, onRowsChanged );
		mockSaveEntityRecord.mockResolvedValue( {
			id: 99,
			title: { raw: 'Source row', rendered: 'Source row' },
			meta: { 'field-7': [ 456 ] },
			cortext_hydrated_meta: {
				'field-7': [
					{
						id: 456,
						title: { raw: 'Grace Hopper' },
					},
				],
			},
		} );
		useSelect.mockReturnValue( {
			title: 'Source row',
			meta: { 'field-7': [ '123' ] },
			hydratedMeta: {
				'field-7': [
					{
						id: 123,
						title: { raw: 'Ada Lovelace' },
					},
				],
			},
		} );

		render(
			<RowMutationContext.Provider value={ { refreshRows } }>
				<RowProperties
					collectionId={ 44 }
					row={ { id: 99 } }
					fields={ [
						{
							id: 'field-7',
							label: 'Assignee',
							cortextFieldType: 'relation',
							editable: true,
							relatedCollectionId: 55,
							relationMultiple: true,
						},
					] }
				/>
			</RowMutationContext.Provider>
		);

		expect(
			screen.getByRole( 'button', { name: 'Ada Lovelace' } )
		).toBeInTheDocument();
		expect( mockRelationEditorProps.at( -1 ) ).toEqual(
			expect.objectContaining( {
				defaultOpen: false,
				relation: { targetCollectionId: 55, multiple: true },
			} )
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Ada Lovelace' } )
		);

		await waitFor( () =>
			expect( mockSaveEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_document',
				{
					id: 99,
					meta: { 'field-7': [ 456 ] },
				},
				{ throwOnError: true }
			)
		);
		await screen.findByRole( 'button', { name: 'Grace Hopper' } );
		expect( refreshRows ).toHaveBeenCalled();
		expect( onRowsChanged ).toHaveBeenCalledWith(
			expect.objectContaining( {
				detail: { collectionId: 44 },
			} )
		);
		expect( mockEditPost ).not.toHaveBeenCalled();

		window.removeEventListener(
			COLLECTION_ROWS_CHANGED_EVENT,
			onRowsChanged
		);
	} );

	it( 'marks archived targets without hiding relation edits saved later', async () => {
		mockRelationTargetStatuses.current = { 123: 'crtxt_archived' };
		mockSaveEntityRecord.mockResolvedValue( {
			id: 99,
			meta: { 'field-7': [ 456 ] },
			cortext_hydrated_meta: {
				'field-7': [
					{
						id: 456,
						title: { raw: 'Grace Hopper' },
						status: 'private',
					},
				],
			},
		} );
		useSelect.mockReturnValue( {
			title: 'Source row',
			meta: { 'field-7': [ '123' ] },
			hydratedMeta: {
				'field-7': [
					{
						id: 123,
						title: { raw: 'Ada Lovelace' },
						status: 'private',
					},
				],
			},
		} );
		const fields = [
			{
				id: 'field-7',
				label: 'Assignee',
				cortextFieldType: 'relation',
				editable: true,
				relatedCollectionId: 55,
				relationMultiple: true,
			},
		];

		const { rerender } = render(
			<RowProperties
				collectionId={ 44 }
				row={ { id: 99 } }
				fields={ fields }
			/>
		);

		expect( mockRelationEditorProps.at( -1 ).value ).toEqual( [
			expect.objectContaining( { id: 123, status: 'crtxt_archived' } ),
		] );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Ada Lovelace' } )
		);
		await screen.findByRole( 'button', { name: 'Grace Hopper' } );

		const caughtUpRow = {
			id: 99,
			meta: { 'field-7': [ 456 ] },
			cortext_hydrated_meta: {
				'field-7': [
					{
						id: 456,
						title: { raw: 'Grace Hopper' },
						status: 'private',
					},
				],
			},
		};
		rerender(
			<RowProperties
				collectionId={ 44 }
				row={ caughtUpRow }
				fields={ fields }
			/>
		);

		await waitFor( () =>
			expect( mockRelationEditorProps.at( -1 ).value ).toEqual( [
				expect.objectContaining( { id: 456, status: 'private' } ),
			] )
		);
		expect(
			screen.getByRole( 'button', { name: 'Grace Hopper' } )
		).toBeInTheDocument();
		mockRelationTargetStatuses.current = {};
	} );

	it( 'uses the explicit row id to enable editable relations', () => {
		useSelect.mockReturnValue( {
			title: 'Source row',
			meta: { 'field-7': [ '123' ] },
			hydratedMeta: {
				'field-7': [
					{
						id: 123,
						title: { raw: 'Ada Lovelace' },
					},
				],
			},
		} );

		render(
			<RowProperties
				collectionId={ 44 }
				row={ {} }
				rowId={ 99 }
				fields={ [
					{
						id: 'field-7',
						label: 'Assignee',
						cortextFieldType: 'relation',
						editable: true,
						relatedCollectionId: 55,
						relationMultiple: true,
					},
				] }
			/>
		);

		expect( mockRelationEditorProps.at( -1 ) ).toEqual(
			expect.objectContaining( {
				relation: { targetCollectionId: 55, multiple: true },
			} )
		);
		expect(
			screen.getByRole( 'button', { name: 'Ada Lovelace' } )
		).toBeInTheDocument();
	} );

	it( 'separates hidden fields while editing the layout', () => {
		render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Archived',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: false,
					},
				] }
				row={ {} }
			/>
		);

		expect( screen.getByText( 'Hidden properties' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Status' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Archived' ) ).toBeInTheDocument();
	} );

	it( 'keeps a hidden fields drop zone while no fields are hidden', () => {
		render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		const separator = screen
			.getByText( 'Hidden properties' )
			.closest( '.cortext-row-detail__property-hidden-separator' );
		const dropzone = screen.getByLabelText(
			'Drop properties here to hide them'
		);
		const wrapper = dropzone.closest(
			'.cortext-row-detail__property-hidden-dropzone-wrap'
		);

		expect( separator ).toBeInTheDocument();
		expect( wrapper ).toContainElement( separator );
		expect( wrapper ).toContainElement( dropzone );
		expect( dropzone ).toHaveClass(
			'cortext-row-detail__property-hidden-dropzone'
		);
		expect( screen.getByText( 'Status' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Owner' ) ).toBeInTheDocument();
	} );

	it( 'highlights the hidden fields drop zone while dragging over it', () => {
		useDroppable.mockReturnValue( {
			isOver: true,
			setNodeRef: jest.fn(),
		} );

		render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		expect(
			screen.getByLabelText( 'Drop properties here to hide them' )
		).toHaveClass( 'is-over' );
	} );

	it( 'keeps the empty hidden fields drop zone out of sortable layout shifts', () => {
		render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		expect( mockSortableContextProps.items ).toEqual( [
			'field-7',
			'field-8',
		] );
		expect(
			screen.getByLabelText( 'Drop properties here to hide them' )
		).toBeInTheDocument();
	} );

	it( 'does not render a static row preview inside the hidden fields drop zone', () => {
		const { container } = render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		expect(
			container.querySelectorAll( '.cortext-row-detail__property' )
		).toHaveLength( 2 );
		expect(
			container.querySelector(
				'.cortext-row-detail__property-hidden-dropzone-preview'
			)
		).not.toBeInTheDocument();
		expect(
			container.querySelector(
				'.cortext-row-detail__property.is-dropping-into-hidden'
			)
		).not.toBeInTheDocument();
	} );

	it( 'uses a drag overlay for row property layout drags', () => {
		const { container } = render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);
		container.querySelector(
			'[data-cortext-property-id="field-7"]'
		).getBoundingClientRect = jest.fn( () => ( { width: 384 } ) );

		act( () => {
			mockDndProps.onDragStart( {
				active: {
					id: 'field-7',
					rect: { current: { initial: { width: 512 } } },
				},
			} );
		} );

		expect( screen.getByTestId( 'drag-overlay' ) ).toHaveTextContent(
			'Status'
		);
		expect( screen.getByTestId( 'drag-overlay' ) ).toHaveTextContent(
			'Open'
		);
		expect(
			screen
				.getByTestId( 'drag-overlay' )
				.querySelector( '.cortext-row-detail__property-layout-chip' )
		).toBeInTheDocument();
		expect(
			screen
				.getByTestId( 'drag-overlay' )
				.querySelector( '.cortext-row-detail__property-drag-overlay' )
		).toHaveStyle( { width: '384px' } );
	} );

	it( 'ignores stale sortable dragging after the layout drag ends', () => {
		useSortable.mockReturnValue( {
			attributes: {},
			isDragging: true,
			listeners: {},
			setNodeRef: jest.fn(),
			transform: null,
			transition: undefined,
		} );

		const { container } = render(
			<RowProperties
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		expect(
			container.querySelector(
				'.cortext-row-detail__property.cortext-drop-placeholder'
			)
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'textbox', { name: 'Status' } )
		).toBeVisible();
	} );

	it( 'parks the source row space before the empty hidden fields drop zone', () => {
		useSortable.mockImplementation( ( { id } ) => ( {
			attributes: {},
			isDragging: id === 'field-7',
			listeners: {},
			setNodeRef: jest.fn(),
			transform: { x: 0, y: id === 'field-7' ? 40 : -40 },
			transition: 'transform 200ms ease',
		} ) );

		const { container } = render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);
		container.querySelector(
			'[data-cortext-property-id="field-7"]'
		).getBoundingClientRect = jest.fn( () => ( {
			height: 48,
			width: 320,
		} ) );

		act( () => {
			mockDndProps.onDragStart( {
				active: { id: 'field-7' },
			} );
			mockDndProps.onDragOver( {
				active: { id: 'field-7' },
				over: { id: HIDDEN_PROPERTIES_DROP_TARGET },
			} );
		} );

		const collapsed = container.querySelector(
			'.cortext-row-detail__property.is-collapsed-for-hidden-drop'
		);
		expect( collapsed ).toHaveTextContent( 'Status' );
		expect( collapsed ).toHaveStyle( { transition: 'none' } );
		expect( collapsed.style.transform ).toBe( '' );
		const nextRow = container.querySelector(
			'[data-cortext-property-id="field-8"]'
		);
		expect( nextRow ).toHaveStyle( { transition: 'none' } );
		expect( nextRow.style.transform ).toBe( '' );
		const placeholder = container.querySelector(
			'.cortext-row-detail__property-hidden-placeholder'
		);
		const wrapper = screen
			.getByLabelText( 'Drop properties here to hide them' )
			.closest( '.cortext-row-detail__property-hidden-dropzone-wrap' );
		const separator = screen
			.getByText( 'Hidden properties' )
			.closest( '.cortext-row-detail__property-hidden-separator' );
		expect( placeholder ).toHaveStyle( { height: '48px' } );
		expect( wrapper ).toContainElement( placeholder );
		expect( placeholder.nextElementSibling ).toBe( separator );
	} );

	it( 'does not animate the row after dropping it into an empty hidden fields zone', () => {
		useSortable.mockImplementation( ( { id } ) => ( {
			attributes: {},
			isDragging: false,
			listeners: {},
			setNodeRef: jest.fn(),
			transform: id === 'field-7' ? { x: 0, y: -120 } : null,
			transition: id === 'field-7' ? 'transform 200ms ease' : undefined,
		} ) );

		const { container, rerender } = render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		act( () => {
			mockDndProps.onDragStart( {
				active: { id: 'field-7' },
			} );
			mockDndProps.onDragOver( {
				active: { id: 'field-7' },
				over: { id: HIDDEN_PROPERTIES_DROP_TARGET },
			} );
			mockDndProps.onDragEnd( {
				active: { id: 'field-7' },
				over: { id: HIDDEN_PROPERTIES_DROP_TARGET },
			} );
		} );

		rerender(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: false,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		const hiddenRow = container.querySelector(
			'[data-cortext-property-id="field-7"]'
		);
		expect( hiddenRow ).toHaveStyle( { transition: 'none' } );
		expect( hiddenRow.style.transform ).toBe( '' );
		expect(
			useSortable.mock.calls
				.filter( ( [ options ] ) => options.id === 'field-7' )
				.at( -1 )[ 0 ]
				.animateLayoutChanges()
		).toBe( false );
	} );

	it( 'prefers the hidden fields drop zone under the pointer', () => {
		const hiddenCollision = { id: HIDDEN_PROPERTIES_DROP_TARGET };
		const fallbackCollision = { id: 'field-8' };
		pointerWithin.mockReturnValue( [ hiddenCollision ] );
		closestCenter.mockReturnValue( [ fallbackCollision ] );

		render(
			<RowProperties
				isLayoutEditing
				fields={ [
					{
						id: 'field-7',
						label: 'Status',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
					{
						id: 'field-8',
						label: 'Owner',
						cortextFieldType: 'text',
						editable: true,
						cortextDetailVisible: true,
					},
				] }
				onLayoutReorder={ jest.fn() }
				row={ {} }
			/>
		);

		expect(
			mockDndProps.collisionDetection( { droppableContainers: [] } )
		).toEqual( [ hiddenCollision ] );
		expect( closestCenter ).not.toHaveBeenCalled();
	} );
} );
