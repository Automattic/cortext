import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

let mockSaveRowField;
let mockPropertiesProps;
let mockPendingSaves;
let mockFlushNow;
let mockAutosaveStatus;
let mockCanvasPaints;
const mockClearEntityRecordEdits = jest.fn();

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, label, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ children ?? label }
		</button>
	),
	__experimentalConfirmDialog: ( { children, onConfirm, onCancel } ) => (
		<div role="dialog">
			{ children }
			<button type="button" onClick={ onCancel }>
				Cancel
			</button>
			<button type="button" onClick={ onConfirm }>
				Confirm
			</button>
		</div>
	),
	Modal: ( { children } ) => <div>{ children }</div>,
	Notice: ( { actions = [], children } ) => (
		<div role="alert">
			{ children }
			{ actions.map( ( action ) => (
				<button
					key={ action.label }
					type="button"
					onClick={ action.onClick }
				>
					{ action.label }
				</button>
			) ) }
		</div>
	),
	SlotFillProvider: ( { children } ) => <>{ children }</>,
	Spinner: () => <div>Loading</div>,
} ) );

jest.mock( '@wordpress/compose', () => ( {
	__esModule: true,
	useReducedMotion: () => false,
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
	useEntityRecord: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: jest.fn( () => ( {
		clearEntityRecordEdits: mockClearEntityRecordEdits,
	} ) ),
} ) );

jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	EditorProvider: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	isRTL: () => false,
	sprintf: ( template, value ) => template.replace( '%s', value ),
} ) );

jest.mock( '@wordpress/icons', () => ( {
	chevronLeft: 'chevronLeft',
	chevronRight: 'chevronRight',
	closeSmall: 'closeSmall',
	copy: 'copy',
	trash: 'trash',
} ) );

jest.mock( '../../../src/hooks/useAutosave', () => ( {
	__esModule: true,
	default: () => ( {
		flushNow: ( ...args ) => mockFlushNow( ...args ),
		status: mockAutosaveStatus,
	} ),
} ) );

jest.mock( '../../../src/components/initEditor', () => ( {
	getEditorSettings: () => ( {} ),
} ) );

jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	DocumentPropertiesProvider: ( { children, ...props } ) => {
		mockPropertiesProps = props;
		return <>{ children }</>;
	},
} ) );

jest.mock( '../../../src/components/EditorSurfaceContext', () => ( {
	EditorSurfaceProvider: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '../../../src/components/CortextLinkSuggestions', () => () => null );

jest.mock( '../../../src/components/EditableCell', () => {
	const { createContext } = require( '@wordpress/element' );
	return {
		__esModule: true,
		RowMutationContext: createContext( {} ),
	};
} );

jest.mock( '../../../src/components/EditorBody', () => {
	const React = require( 'react' );
	const {
		RowMutationContext,
	} = require( '../../../src/components/EditableCell' );

	return {
		__esModule: true,
		default: function MockEditorBody( { onReady } ) {
			React.useEffect( () => {
				if ( mockCanvasPaints ) {
					onReady?.();
				}
			}, [ onReady ] );
			mockSaveRowField =
				React.useContext( RowMutationContext ).saveRowField;
			const { registerPendingSaves } =
				require( '../../../src/components/ActiveEditorContext' ).useActiveEditor();
			React.useEffect(
				() =>
					mockPendingSaves
						? registerPendingSaves( mockPendingSaves )
						: undefined,
				[ registerPendingSaves ]
			);
			return <div data-testid="editor-body" />;
		},
	};
} );

jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	TEMPLATE_KIND_ROW: 'row',
	TEMPLATE_POST_TYPE: 'crtxt_template',
	deleteTemplate: jest.fn(),
	duplicateTemplate: jest.fn(),
	fetchTemplate: jest.fn(),
	notifyTemplatesChanged: jest.fn(),
	updateTemplate: jest.fn(),
} ) );

import { useEntityRecord } from '@wordpress/core-data';
import TemplateEditorModal from '../../../src/components/TemplateEditorModal';
import {
	deleteTemplate,
	duplicateTemplate,
	fetchTemplate,
	notifyTemplatesChanged,
	updateTemplate,
} from '../../../src/templates';

describe( 'TemplateEditorModal', () => {
	beforeEach( () => {
		mockSaveRowField = null;
		mockPendingSaves = null;
		mockFlushNow = jest.fn().mockResolvedValue( true );
		mockAutosaveStatus = 'idle';
		mockCanvasPaints = true;
		mockClearEntityRecordEdits.mockReset();
		deleteTemplate.mockReset();
		duplicateTemplate.mockReset();
		fetchTemplate.mockReset();
		fetchTemplate.mockResolvedValue( { id: 123, field_values: {} } );
		updateTemplate.mockReset();
		notifyTemplatesChanged.mockReset();
		useEntityRecord.mockReturnValue( {
			hasResolved: true,
			record: {
				id: 123,
				title: { raw: 'Template' },
				meta: { cortext_template_field_values: {} },
			},
		} );
	} );

	it( 'serializes row template field saves against the latest field value map', async () => {
		let resolveFirst;
		let resolveSecond;
		updateTemplate
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirst = resolve;
					} )
			)
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveSecond = resolve;
					} )
			);

		render(
			<TemplateEditorModal
				collectionId={ 7 }
				fields={ [] }
				kind="row"
				templateId={ 123 }
			/>
		);

		await waitFor( () =>
			expect( mockSaveRowField ).toEqual( expect.any( Function ) )
		);

		let firstSave;
		let secondSave;
		await act( async () => {
			firstSave = mockSaveRowField( 123, 'field-1', 'Open' );
			secondSave = mockSaveRowField( 123, 'field-2', 'High' );
			await Promise.resolve();
		} );

		expect( updateTemplate ).toHaveBeenCalledTimes( 1 );
		expect( updateTemplate ).toHaveBeenNthCalledWith( 1, 123, {
			field_values: { 'field-1': 'Open' },
		} );

		await act( async () => {
			resolveFirst( {
				field_values: { 'field-1': 'Open' },
			} );
			await firstSave;
		} );

		await waitFor( () =>
			expect( updateTemplate ).toHaveBeenCalledTimes( 2 )
		);
		expect( updateTemplate ).toHaveBeenNthCalledWith( 2, 123, {
			field_values: { 'field-1': 'Open', 'field-2': 'High' },
		} );

		await act( async () => {
			resolveSecond( {
				field_values: { 'field-1': 'Open', 'field-2': 'High' },
			} );
			await secondSave;
		} );

		expect( notifyTemplatesChanged ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
	} );

	it( 'shows a spinner while the template loads', () => {
		useEntityRecord.mockReturnValue( {
			hasResolved: false,
			record: undefined,
		} );

		render( <TemplateEditorModal kind="page" templateId={ 123 } /> );

		expect( screen.getByText( 'Loading' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the spinner up until the canvas has painted', async () => {
		mockCanvasPaints = false;
		const { container } = render(
			<TemplateEditorModal kind="page" templateId={ 123 } />
		);
		await screen.findByTestId( 'editor-body' );

		expect( screen.getByText( 'Loading' ) ).toBeInTheDocument();
		expect(
			container.querySelector( '[data-state="preparing"]' )
		).toContainElement( screen.getByTestId( 'editor-body' ) );
	} );

	it( 'fades the canvas in once it has painted', async () => {
		const { container } = render(
			<TemplateEditorModal kind="page" templateId={ 123 } />
		);
		await screen.findByTestId( 'editor-body' );

		expect( screen.queryByText( 'Loading' ) ).not.toBeInTheDocument();
		expect(
			container.querySelector( '[data-state="entering"]' )
		).toContainElement( screen.getByTestId( 'editor-body' ) );
	} );

	it( 'shows an error instead of spinning when the template does not load', () => {
		useEntityRecord.mockReturnValue( {
			hasResolved: true,
			record: undefined,
		} );

		render( <TemplateEditorModal kind="page" templateId={ 123 } /> );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't open the template."
		);
		expect( screen.queryByText( 'Loading' ) ).not.toBeInTheDocument();
		expect( screen.queryByTestId( 'editor-body' ) ).not.toBeInTheDocument();
	} );

	it( 'waits for property saves before closing', async () => {
		let finishSaves;
		mockPendingSaves = jest.fn(
			() =>
				new Promise( ( resolve ) => {
					finishSaves = resolve;
				} )
		);
		const onClose = jest.fn();

		render(
			<TemplateEditorModal
				kind="row"
				templateId={ 123 }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		fireEvent.click( screen.getByText( 'Close' ) );
		await waitFor( () => expect( mockPendingSaves ).toHaveBeenCalled() );
		expect( onClose ).not.toHaveBeenCalled();

		await act( async () => finishSaves( true ) );
		expect( onClose ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'stays open with an error when a property save fails', async () => {
		mockPendingSaves = jest.fn().mockResolvedValue( false );
		const onClose = jest.fn();

		render(
			<TemplateEditorModal
				kind="row"
				templateId={ 123 }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Close' ) );
		} );

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't save the template."
		);
		expect( onClose ).not.toHaveBeenCalled();
	} );

	it( 'discards unsaved changes and closes when saving keeps failing', async () => {
		mockFlushNow = jest.fn().mockResolvedValue( false );
		const onClose = jest.fn();

		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Close' ) );
		} );
		await act( async () => {
			fireEvent.click( screen.getByText( 'Retry' ) );
		} );
		expect( mockFlushNow ).toHaveBeenCalledTimes( 2 );
		expect( onClose ).not.toHaveBeenCalled();

		fireEvent.click( screen.getByText( 'Discard' ) );

		expect( mockClearEntityRecordEdits ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			123
		);
		expect( onClose ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'clears the save error once a later save succeeds', async () => {
		mockFlushNow = jest.fn().mockResolvedValue( false );
		const { rerender } = render(
			<TemplateEditorModal kind="page" templateId={ 123 } />
		);
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Close' ) );
		} );
		expect(
			screen.getByText( "Couldn't save the template." )
		).toBeInTheDocument();

		mockAutosaveStatus = 'saved';
		rerender( <TemplateEditorModal kind="page" templateId={ 123 } /> );

		await waitFor( () =>
			expect(
				screen.queryByText( "Couldn't save the template." )
			).not.toBeInTheDocument()
		);
	} );

	it( 'saves, duplicates and opens the copy', async () => {
		duplicateTemplate.mockResolvedValueOnce( { id: 456 } );
		const onOpenTemplate = jest.fn();
		render(
			<TemplateEditorModal
				kind="row"
				collectionId={ 7 }
				templateId={ 123 }
				onOpenTemplate={ onOpenTemplate }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Duplicate template' ) );
		} );

		expect( mockFlushNow ).toHaveBeenCalled();
		expect( duplicateTemplate ).toHaveBeenCalledWith( 123 );
		expect( notifyTemplatesChanged ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
		expect( onOpenTemplate ).toHaveBeenCalledWith( 456 );
	} );

	it( 'does not duplicate when saving fails', async () => {
		mockFlushNow = jest.fn().mockResolvedValue( false );
		render( <TemplateEditorModal kind="page" templateId={ 123 } /> );
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Duplicate template' ) );
		} );

		expect( duplicateTemplate ).not.toHaveBeenCalled();
		expect(
			screen.getByText( "Couldn't save the template." )
		).toBeInTheDocument();
	} );

	it( 'deletes after confirming, then drops the edits and closes', async () => {
		deleteTemplate.mockResolvedValueOnce();
		const onClose = jest.fn();
		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		fireEvent.click( screen.getByText( 'Delete template' ) );
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			'Delete “Template”?'
		);
		expect( deleteTemplate ).not.toHaveBeenCalled();

		await act( async () => {
			fireEvent.click( screen.getByText( 'Confirm' ) );
		} );

		expect( deleteTemplate ).toHaveBeenCalledWith( 123 );
		expect( mockClearEntityRecordEdits ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			123
		);
		expect( onClose ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'has no way back when it was not opened from the list', async () => {
		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onClose={ jest.fn() }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		expect( screen.queryByText( 'Templates' ) ).not.toBeInTheDocument();
	} );

	it( 'saves and goes back to the list', async () => {
		const onBack = jest.fn();
		const onClose = jest.fn();
		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onBack={ onBack }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Templates' ) );
		} );

		expect( mockFlushNow ).toHaveBeenCalled();
		await waitFor( () => expect( onBack ).toHaveBeenCalledTimes( 1 ) );
		expect( onClose ).not.toHaveBeenCalled();
	} );

	it( 'closes the list too from an editor opened in it', async () => {
		const onBack = jest.fn();
		const onClose = jest.fn();
		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onBack={ onBack }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		await act( async () => {
			fireEvent.click( screen.getByText( 'Close' ) );
		} );

		expect( onClose ).toHaveBeenCalledTimes( 1 );
		expect( onBack ).not.toHaveBeenCalled();
	} );

	it( 'goes back to the list after deleting a template opened in it', async () => {
		deleteTemplate.mockResolvedValueOnce();
		const onBack = jest.fn();
		const onClose = jest.fn();
		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onBack={ onBack }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		fireEvent.click( screen.getByText( 'Delete template' ) );
		await act( async () => {
			fireEvent.click( screen.getByText( 'Confirm' ) );
		} );

		await waitFor( () => expect( onBack ).toHaveBeenCalledTimes( 1 ) );
		expect( onClose ).not.toHaveBeenCalled();
	} );

	it( 'stays open with an error when deleting fails', async () => {
		deleteTemplate.mockRejectedValueOnce( new Error( 'Nope' ) );
		const onClose = jest.fn();
		render(
			<TemplateEditorModal
				kind="page"
				templateId={ 123 }
				onClose={ onClose }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		fireEvent.click( screen.getByText( 'Delete template' ) );
		await act( async () => {
			fireEvent.click( screen.getByText( 'Confirm' ) );
		} );

		expect(
			screen.getByText( "Couldn't delete the template." )
		).toBeInTheDocument();
		expect( mockClearEntityRecordEdits ).not.toHaveBeenCalled();
		expect( onClose ).not.toHaveBeenCalled();
	} );

	it( 'only lists properties a template can fill in', async () => {
		render(
			<TemplateEditorModal
				kind="row"
				collectionId={ 7 }
				templateId={ 123 }
				fields={ [
					{ id: 'field-1', editable: true },
					{ id: 'created_at', editable: false },
					{ id: 'field-2' },
				] }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		expect(
			mockPropertiesProps.fields.map( ( field ) => field.id )
		).toEqual( [ 'field-1', 'field-2' ] );
	} );

	it( 'reads the defaults from the templates endpoint, not the cached record', async () => {
		useEntityRecord.mockReturnValue( {
			hasResolved: true,
			record: {
				id: 123,
				title: { raw: 'Template' },
				meta: { cortext_template_field_values: { 'field-1': 'stale' } },
			},
		} );
		fetchTemplate.mockResolvedValueOnce( {
			id: 123,
			field_values: { 'field-1': 'saved', 'field-2': 'also saved' },
		} );

		render(
			<TemplateEditorModal
				kind="row"
				collectionId={ 7 }
				templateId={ 123 }
			/>
		);
		await screen.findByTestId( 'editor-body' );

		expect( fetchTemplate ).toHaveBeenCalledWith( 123 );
		expect( mockPropertiesProps.fallbackRecord.meta ).toEqual( {
			'field-1': 'saved',
			'field-2': 'also saved',
		} );
	} );

	it( 'keeps the editor closed until the defaults arrive', async () => {
		let resolveDefaults;
		fetchTemplate.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				resolveDefaults = resolve;
			} )
		);

		render( <TemplateEditorModal kind="row" templateId={ 123 } /> );

		expect( screen.getByText( 'Loading' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'editor-body' ) ).not.toBeInTheDocument();

		await act( async () =>
			resolveDefaults( { id: 123, field_values: {} } )
		);
		expect( screen.getByTestId( 'editor-body' ) ).toBeInTheDocument();
	} );

	it( 'shows an error when the defaults fail to load', async () => {
		fetchTemplate.mockRejectedValueOnce( new Error( 'Nope' ) );

		render( <TemplateEditorModal kind="row" templateId={ 123 } /> );

		expect(
			await screen.findByText( "Couldn't open the template." )
		).toBeInTheDocument();
		expect( screen.queryByTestId( 'editor-body' ) ).not.toBeInTheDocument();
	} );
} );
