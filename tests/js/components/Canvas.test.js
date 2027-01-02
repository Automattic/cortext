import { act, render, screen } from '@testing-library/react';

let mockIsMobile = false;
let mockReducedMotion = false;
let resizeObserverCallback;

let mockOnNavigate;
const mockRouter = {
	subscribe: ( event, listener ) => {
		mockOnNavigate = listener;
		return () => {};
	},
};
jest.mock( '@tanstack/react-router', () => ( {
	useRouter: () => mockRouter,
} ) );
jest.mock( '@wordpress/i18n', () => ( { __: ( value ) => value } ) );
jest.mock( '@wordpress/core-data', () => ( { useEntityRecord: jest.fn() } ) );
jest.mock( '@wordpress/data', () => ( {
	useDispatch: jest.fn(),
	useSelect: jest.fn(),
} ) );
jest.mock( '@wordpress/editor', () => ( {
	EditorProvider: ( { children } ) => children,
	store: {},
} ) );
jest.mock( '@wordpress/interface', () => ( { store: {} } ) );
jest.mock( '../../../src/blocks/property-bindings', () => ( {
	PropertyBindingsFields: () => null,
} ) );
jest.mock( '@wordpress/keyboard-shortcuts', () => ( {
	store: {},
	useShortcut: jest.fn(),
} ) );
jest.mock( '../../../src/components/CortextListViewSidebar', () =>
	jest.fn( () => null )
);
jest.mock( '@wordpress/components', () => {
	const React = require( 'react' );
	const MotionDiv = React.forwardRef(
		(
			{
				animate,
				children,
				exit,
				initial,
				transition,
				variants,
				...props
			},
			ref
		) => (
			<div
				ref={ ref }
				data-motion-animate={ animate }
				data-motion-closed-x={ variants?.closed?.x }
				data-motion-exit={ exit }
				data-motion-initial={ initial }
				data-motion-open-width={ variants?.open?.width }
				data-motion-duration={ transition?.duration }
				{ ...props }
			>
				{ children }
			</div>
		)
	);
	MotionDiv.displayName = 'MotionDiv';

	return {
		__unstableAnimatePresence: ( { children, initial } ) => (
			<div
				data-testid="secondary-sidebar-presence"
				data-initial={ String( initial ) }
			>
				{ children }
			</div>
		),
		__unstableMotion: { div: MotionDiv },
		Button: React.forwardRef(
			( { accessibleWhenDisabled, children, disabled, label }, ref ) => (
				<button
					ref={ ref }
					aria-label={ label }
					aria-disabled={
						( disabled && accessibleWhenDisabled ) || undefined
					}
					disabled={ disabled && ! accessibleWhenDisabled }
				>
					{ children }
				</button>
			)
		),
		Tooltip: ( { children } ) => children,
	};
} );
jest.mock( '@wordpress/icons', () => ( {
	backup: 'backup',
	closeSmall: 'close-small',
	cog: 'cog',
	pencil: 'pencil',
	plus: 'plus',
	seen: 'seen',
	unseen: 'unseen',
} ) );

jest.mock( '../../../src/components/initEditor', () => ( {
	getEditorSettings: jest.fn(),
} ) );
jest.mock( '../../../src/hooks/useAutosave', () => jest.fn() );
jest.mock( '../../../src/hooks/useDelayedFlag', () => jest.fn() );
jest.mock( '../../../src/hooks/usePostLock', () => jest.fn() );
let mockIsRevisionsMode = false;
jest.mock( '../../../src/hooks/useRevisions', () => ( {
	useRevisionControls: () => ( {
		isRevisionsMode: mockIsRevisionsMode,
	} ),
} ) );
jest.mock( '../../../src/hooks/viewTransition', () => ( {
	withViewTransition: jest.fn(),
} ) );
jest.mock( '../../../src/hooks/backlinksInvalidation', () => ( {
	notifyBacklinksChanged: jest.fn(),
} ) );
jest.mock( '../../../src/documents/capabilities', () => ( {
	definesTrait: jest.fn(),
	hasTrait: jest.requireActual( '../../../src/documents/capabilities' )
		.hasTrait,
	isInTree: jest.requireActual( '../../../src/documents/capabilities' )
		.isInTree,
	documentFeatures: () => ( { canCreateChild: true } ),
} ) );
jest.mock( '../../../src/components/page-queries', () => ( {
	POST_TYPE: 'crtxt_document',
} ) );
jest.mock( '../../../src/components/CortextInserterSidebar', () =>
	jest.fn( () => null )
);
jest.mock( '../../../src/components/CortextLinkSuggestions', () =>
	jest.fn( () => null )
);
jest.mock( '../../../src/components/mention', () => ( {
	CortextMentions: () => null,
} ) );
jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	DocumentPropertiesProvider: jest.fn( ( { children } ) => children ),
} ) );
jest.mock( '../../../src/components/DocumentPublishToggle', () =>
	jest.fn( () => null )
);
jest.mock( '../../../src/components/EditorBody', () => jest.fn( () => null ) );
jest.mock( '../../../src/components/RevisionBar', () => () => null );
jest.mock( '../../../src/components/RevisionsHeader', () => () => null );
jest.mock( '../../../src/components/VersionBar', () => () => null );
jest.mock( '../../../src/components/PublishedStyleNotice', () => () => null );
jest.mock( '../../../src/components/CollectionColor', () => ( {
	CollectionBand: () => null,
} ) );
jest.mock( '../../../src/components/PostLockControls', () => ( {
	PostLockConflictNotice: () => null,
	PostLockFailureNotice: () => null,
	PostLockModal: () => null,
} ) );
jest.mock( '../../../src/components/Skeleton', () => ( {
	CanvasProgressBar: () => null,
} ) );
jest.mock( '../../../src/components/WorkspaceTopBar', () => ( {
	TopBarActionsFill: ( { children } ) => children,
} ) );
jest.mock( '../../../src/components/OutlineRail', () => () => null );
jest.mock( '../../../src/components/DocumentInspectorSidebar', () => ( {
	__esModule: true,
	default: jest.fn( () => null ),
	DOCUMENT_INSPECTOR: 'cortext/document-inspector',
	InspectorSidebarSlot: () => null,
	getActiveInspectorArea: jest.fn(),
	isInspectorArea: jest.fn(),
} ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );
jest.mock( '../../../src/router/rowContextCache', () => ( {
	makeRowDocumentContext: jest.fn(),
	rememberRowDocumentContext: jest.fn(),
	rowDocumentContextForEditorPost: jest.fn(),
} ) );
jest.mock( '../../../src/templates/useTemplateEditing', () => jest.fn() );
jest.mock( '../../../src/components/TemplateBar', () => jest.fn( () => null ) );

import Canvas, {
	AnimatedSecondarySidebar,
	CanvasEditor,
	CanvasInterfaceSkeleton,
} from '../../../src/components/Canvas';
import { useEntityRecord } from '@wordpress/core-data';
import CortextLinkSuggestions from '../../../src/components/CortextLinkSuggestions';
import { useDispatch, useSelect } from '@wordpress/data';
import { definesTrait } from '../../../src/documents/capabilities';
import useAutosave from '../../../src/hooks/useAutosave';
import usePostLock from '../../../src/hooks/usePostLock';
import { withViewTransition } from '../../../src/hooks/viewTransition';
import DocumentPublishToggle from '../../../src/components/DocumentPublishToggle';
import EditorBody from '../../../src/components/EditorBody';
import DocumentInspectorSidebar from '../../../src/components/DocumentInspectorSidebar';
import CortextInserterSidebar from '../../../src/components/CortextInserterSidebar';
import CortextListViewSidebar from '../../../src/components/CortextListViewSidebar';
import { DocumentPropertiesProvider } from '../../../src/components/DocumentPropertiesContext';
import TemplateBar from '../../../src/components/TemplateBar';
import useTemplateEditing from '../../../src/templates/useTemplateEditing';
import {
	ActiveEditorProvider,
	useActiveEditor,
} from '../../../src/components/ActiveEditorContext';

function installMatchMedia() {
	window.matchMedia = jest.fn( ( query ) => {
		const mediaQueryList = {
			matches: query.includes( 'max-width' )
				? mockIsMobile
				: mockReducedMotion,
			addEventListener: jest.fn(),
			removeEventListener: jest.fn(),
			addListener: jest.fn(),
			removeListener: jest.fn(),
		};
		return mediaQueryList;
	} );
}

describe( 'Canvas secondary sidebar', () => {
	beforeEach( () => {
		mockIsMobile = false;
		mockReducedMotion = false;
		resizeObserverCallback = null;
		installMatchMedia();
		global.ResizeObserver = jest.fn( ( callback ) => {
			resizeObserverCallback = callback;
			return {
				observe: jest.fn(),
				disconnect: jest.fn(),
			};
		} );
	} );

	afterEach( () => {
		jest.restoreAllMocks();
		delete global.ResizeObserver;
	} );

	it( "configures the desktop inserter's width and position together", () => {
		const { container } = render(
			<AnimatedSecondarySidebar>
				<div>Library</div>
			</AnimatedSecondarySidebar>
		);
		const sidebar = container.querySelector(
			'.interface-interface-skeleton__secondary-sidebar'
		);
		const content = container.querySelector(
			'[data-motion-closed-x="-100%"]'
		);

		expect( sidebar ).toHaveAttribute( 'data-motion-initial', 'closed' );
		expect( sidebar ).toHaveAttribute( 'data-motion-animate', 'open' );
		expect( sidebar ).toHaveAttribute( 'data-motion-exit', 'closed' );
		expect( sidebar ).toHaveAttribute( 'data-motion-open-width', '350' );
		expect( sidebar ).toHaveAttribute( 'data-motion-duration', '0.25' );
		expect( content ).toHaveAttribute( 'data-motion-duration', '0.25' );
	} );

	it( 'updates the desktop animation width when the inserter resizes', () => {
		let measuredWidth = 420;
		const rect = jest
			.spyOn( window.Element.prototype, 'getBoundingClientRect' )
			.mockImplementation( function () {
				return {
					width: this.hasAttribute( 'data-motion-closed-x' )
						? measuredWidth
						: 0,
				};
			} );

		const { container } = render(
			<AnimatedSecondarySidebar>
				<div>Library</div>
			</AnimatedSecondarySidebar>
		);
		const sidebar = container.querySelector(
			'.interface-interface-skeleton__secondary-sidebar'
		);

		expect( sidebar ).toHaveAttribute( 'data-motion-open-width', '420' );
		expect( resizeObserverCallback ).toEqual( expect.any( Function ) );

		measuredWidth = 512;
		act( () => resizeObserverCallback() );

		expect( sidebar ).toHaveAttribute( 'data-motion-open-width', '512' );
		rect.mockRestore();
	} );

	it( 'opens at viewport width without motion on mobile', () => {
		mockIsMobile = true;
		const { container } = render(
			<AnimatedSecondarySidebar>
				<div>Library</div>
			</AnimatedSecondarySidebar>
		);
		const sidebar = container.querySelector(
			'.interface-interface-skeleton__secondary-sidebar'
		);

		expect( sidebar ).toHaveAttribute( 'data-motion-open-width', '100vw' );
		expect( sidebar ).toHaveAttribute( 'data-motion-duration', '0' );
	} );

	it( 'disables the desktop transition when reduced motion is requested', () => {
		mockReducedMotion = true;
		const { container } = render(
			<AnimatedSecondarySidebar>
				<div>Library</div>
			</AnimatedSecondarySidebar>
		);
		const sidebar = container.querySelector(
			'.interface-interface-skeleton__secondary-sidebar'
		);

		expect( sidebar ).toHaveAttribute( 'data-motion-open-width', '350' );
		expect( sidebar ).toHaveAttribute( 'data-motion-duration', '0' );
	} );

	it( 'keeps the presence wrapper mounted when the sidebar closes', () => {
		const { rerender } = render(
			<CanvasInterfaceSkeleton
				content={ <div>Document</div> }
				secondarySidebar={ <div>Library</div> }
			/>
		);

		expect(
			screen.getByTestId( 'secondary-sidebar-presence' )
		).toHaveAttribute( 'data-initial', 'false' );
		expect( screen.getByText( 'Library' ) ).toBeInTheDocument();

		rerender(
			<CanvasInterfaceSkeleton
				content={ <div>Document</div> }
				secondarySidebar={ null }
			/>
		);
		expect(
			screen.getByTestId( 'secondary-sidebar-presence' )
		).toBeInTheDocument();
		expect( screen.queryByText( 'Library' ) ).not.toBeInTheDocument();
	} );
} );

describe( 'CanvasEditor', () => {
	const unlockedPostLock = {
		hasConflict: false,
		error: null,
		isAcquiring: false,
		isLocked: false,
		isReadOnly: false,
		isTakeover: false,
		isTakingOver: false,
		retry: jest.fn(),
		takeOver: jest.fn(),
		user: null,
	};
	const editorProps = {
		allFields: [],
		fields: [],
		isActive: true,
		onDisplayedPost: jest.fn(),
		onSwitchPost: jest.fn(),
		postType: 'crtxt_document',
	};

	beforeEach( () => {
		useDispatch.mockReturnValue( {
			disableComplementaryArea: jest.fn(),
			enableComplementaryArea: jest.fn(),
			registerShortcut: jest.fn(),
			resetPost: jest.fn(),
			setIsInserterOpened: jest.fn(),
			setIsListViewOpened: jest.fn(),
		} );
		useSelect.mockReturnValue( false );
		useAutosave.mockReturnValue( {
			flushNow: jest.fn(),
			isDirty: false,
			isSaving: false,
			lastSavedAt: null,
			status: 'idle',
		} );
		usePostLock.mockReturnValue( unlockedPostLock );
		definesTrait.mockReturnValue( false );
		useTemplateEditing.mockReturnValue( { isTemplate: false } );
		DocumentPublishToggle.mockClear();
		EditorBody.mockClear();
		DocumentInspectorSidebar.mockClear();
		CortextInserterSidebar.mockClear();
		CortextListViewSidebar.mockClear();
		DocumentPropertiesProvider.mockClear();
	} );

	it( 'pauses autosave until the lock is checked', () => {
		usePostLock.mockReturnValue( {
			...unlockedPostLock,
			isReadOnly: true,
		} );
		render(
			<CanvasEditor
				{ ...editorProps }
				post={ { id: 7, status: 'private', type: 'crtxt_document' } }
			/>
		);

		expect( useAutosave ).toHaveBeenLastCalledWith(
			expect.objectContaining( { isPaused: true } )
		);
	} );

	it( 'hands the active editor a flush that saves the document', () => {
		const flushNow = jest.fn();
		useAutosave.mockReturnValue( {
			flushNow,
			isDirty: false,
			isSaving: false,
			lastSavedAt: null,
			status: 'idle',
		} );
		const onApi = jest.fn();

		render(
			<CanvasEditor
				{ ...editorProps }
				onApi={ onApi }
				post={ { id: 7, status: 'publish', type: 'crtxt_document' } }
			/>
		);

		expect( onApi ).toHaveBeenLastCalledWith( {
			flush: flushNow,
			discard: expect.any( Function ),
			postId: 7,
			postType: 'crtxt_document',
		} );
	} );

	it( "edits a template with its collection's properties and no publish or Recents", () => {
		const fields = [ { id: 'field-5', label: 'Status' } ];
		const traits = [ { id: 210, title: 'Tasks', singular_name: 'Task' } ];
		const fallbackRecord = { id: 318, meta: { 'field-5': 'todo' } };
		const collection = { id: 210, title: { raw: 'Tasks' } };
		useTemplateEditing.mockReturnValue( {
			isTemplate: true,
			collectionId: 210,
			collection,
			fields,
			traits,
			fallbackRecord,
			mutationContext: { saveRowField: jest.fn() },
		} );

		render(
			<CanvasEditor
				{ ...editorProps }
				postType="crtxt_template"
				post={ { id: 318, status: 'private', type: 'crtxt_template' } }
			/>
		);

		expect( DocumentPropertiesProvider.mock.calls.at( -1 )[ 0 ] ).toEqual(
			expect.objectContaining( {
				collectionId: 210,
				rowId: 318,
				fields,
				allFields: fields,
				traits,
				fallbackRecord,
			} )
		);
		expect( usePostLock ).toHaveBeenLastCalledWith(
			expect.objectContaining( {
				enabled: true,
				postType: 'crtxt_template',
			} )
		);
		expect( useAutosave ).toHaveBeenLastCalledWith( {
			isPaused: false,
			recentTarget: null,
		} );
		expect( DocumentPublishToggle ).not.toHaveBeenCalled();
		expect( TemplateBar ).toHaveBeenLastCalledWith( { collection }, {} );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ] ).toEqual(
			expect.objectContaining( { showIdentityActions: false } )
		);
	} );

	it( "doesn't offer to create pages from a template's links", () => {
		useEntityRecord.mockReturnValue( {
			record: { id: 318, status: 'private', type: 'crtxt_template' },
		} );
		render( <Canvas postId={ 318 } postType="crtxt_template" isActive /> );
		expect( CortextLinkSuggestions ).toHaveBeenLastCalledWith(
			{ allowCreate: false },
			{}
		);

		useEntityRecord.mockReturnValue( {
			record: { id: 7, status: 'publish', type: 'crtxt_document' },
		} );
		render( <Canvas postId={ 7 } postType="crtxt_document" isActive /> );
		expect( CortextLinkSuggestions ).toHaveBeenLastCalledWith(
			{ allowCreate: true },
			{}
		);
	} );

	it( 'passes no row id to the properties block on a collection', () => {
		definesTrait.mockReturnValue( true );
		render(
			<CanvasEditor
				{ ...editorProps }
				post={ {
					id: 7,
					status: 'publish',
					type: 'crtxt_document',
					crtxt_trait: [ 3 ],
				} }
			/>
		);

		expect(
			DocumentPropertiesProvider.mock.calls.at( -1 )[ 0 ].rowId
		).toBe( null );
	} );

	it( 'passes the page id to the properties block on a page without traits', () => {
		render(
			<CanvasEditor
				{ ...editorProps }
				post={ { id: 7, status: 'publish', type: 'crtxt_document' } }
			/>
		);

		expect(
			DocumentPropertiesProvider.mock.calls.at( -1 )[ 0 ].rowId
		).toBe( 7 );
	} );

	it( 'passes the row id to the properties block on a row', () => {
		render(
			<CanvasEditor
				{ ...editorProps }
				collectionId={ 77 }
				row={ { id: 9 } }
				post={ {
					id: 9,
					status: 'publish',
					type: 'crtxt_document',
					crtxt_trait: [ 77 ],
				} }
			/>
		);

		expect(
			DocumentPropertiesProvider.mock.calls.at( -1 )[ 0 ].rowId
		).toBe( 9 );
	} );

	it( 'passes the document id to the properties block on a row without a row record', () => {
		render(
			<CanvasEditor
				{ ...editorProps }
				post={ {
					id: 9,
					status: 'publish',
					type: 'crtxt_document',
					crtxt_trait: [ 77 ],
				} }
			/>
		);

		expect(
			DocumentPropertiesProvider.mock.calls.at( -1 )[ 0 ].rowId
		).toBe( 9 );
	} );

	it( 'skips locking while archived and reacquires after restore', () => {
		const archivedPost = {
			id: 7,
			status: 'crtxt_archived',
			type: 'crtxt_document',
		};
		const { rerender } = render(
			<CanvasEditor { ...editorProps } post={ archivedPost } />
		);

		expect( usePostLock ).toHaveBeenLastCalledWith( {
			postId: 7,
			postType: 'crtxt_document',
			enabled: false,
		} );
		// Publishing doesn't apply to an archived document, so the toggle
		// stays out of the top bar until it is restored.
		expect( DocumentPublishToggle ).not.toHaveBeenCalled();
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( true );
		expect(
			DocumentInspectorSidebar.mock.calls.at( -1 )[ 0 ].isLocked
		).toBe( true );

		rerender(
			<CanvasEditor
				{ ...editorProps }
				post={ { ...archivedPost, status: 'publish' } }
			/>
		);

		expect( usePostLock ).toHaveBeenLastCalledWith( {
			postId: 7,
			postType: 'crtxt_document',
			enabled: true,
		} );
		expect( DocumentPublishToggle.mock.calls.at( -1 )[ 0 ].disabled ).toBe(
			false
		);
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( false );
	} );

	it( 'is read-only while a lifecycle request holds the editors and editable once it ends', () => {
		let lockEditors;
		function CaptureLock() {
			lockEditors = useActiveEditor().lockEditors;
			return null;
		}
		const post = { id: 7, status: 'private', type: 'crtxt_document' };
		render(
			<ActiveEditorProvider>
				<CaptureLock />
				<CanvasEditor { ...editorProps } post={ post } />
			</ActiveEditorProvider>
		);
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( false );

		let unlock;
		act( () => {
			unlock = lockEditors();
		} );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( true );
		expect(
			DocumentInspectorSidebar.mock.calls.at( -1 )[ 0 ].isLocked
		).toBe( true );
		// The post lock stays held through the request.
		expect( usePostLock ).toHaveBeenLastCalledWith( {
			postId: 7,
			postType: 'crtxt_document',
			enabled: true,
		} );

		act( () => unlock() );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( false );
	} );

	it( 'closes an already-open inserter when the document is archived', () => {
		const setIsInserterOpened = jest.fn();
		useSelect.mockReturnValue( true );
		useDispatch.mockReturnValue( {
			disableComplementaryArea: jest.fn(),
			enableComplementaryArea: jest.fn(),
			registerShortcut: jest.fn(),
			resetPost: jest.fn(),
			setIsInserterOpened,
			setIsListViewOpened: jest.fn(),
		} );

		render(
			<CanvasEditor
				{ ...editorProps }
				post={ {
					id: 7,
					status: 'crtxt_archived',
					type: 'crtxt_document',
				} }
			/>
		);

		expect( setIsInserterOpened ).toHaveBeenCalledWith( false );
		expect( CortextInserterSidebar ).not.toHaveBeenCalled();
	} );

	it( 'keeps the overview on a read-only document, with its tree locked', () => {
		// Both panels report open: the inserter gives way on a read-only
		// document, the overview stays.
		useSelect.mockReturnValue( true );

		render(
			<CanvasEditor
				{ ...editorProps }
				post={ {
					id: 7,
					status: 'crtxt_archived',
					type: 'crtxt_document',
				} }
			/>
		);

		expect( CortextInserterSidebar ).not.toHaveBeenCalled();
		expect( CortextListViewSidebar.mock.calls.at( -1 )[ 0 ] ).toEqual( {
			isLocked: true,
		} );
	} );

	it( 'keeps every button in its place while a revision shows, with only History working', () => {
		const editor = () => (
			<CanvasEditor
				{ ...editorProps }
				fields={ [ { id: 'field-5', label: 'Status' } ] }
				post={ { id: 7, status: 'publish', type: 'crtxt_document' } }
			/>
		);
		const { rerender } = render( editor() );
		const buttons = screen.getAllByRole( 'button' );
		expect(
			buttons.map( ( button ) => button.getAttribute( 'aria-label' ) )
		).toEqual( [
			'Add block',
			'Document overview',
			'Collapse properties',
			'Customize properties',
			'History',
			'Document details',
		] );

		mockIsRevisionsMode = true;
		try {
			rerender( editor() );
		} finally {
			mockIsRevisionsMode = false;
		}

		expect( screen.getAllByRole( 'button' ) ).toEqual( buttons );
		expect(
			buttons.filter(
				( button ) => button.getAttribute( 'aria-disabled' ) !== 'true'
			)
		).toEqual( [ screen.getByRole( 'button', { name: 'History' } ) ] );
		expect(
			DocumentPublishToggle.mock.calls.at( -1 )[ 0 ].unavailable
		).toMatchObject( { disabled: true } );
	} );

	describe( 'leaving a revision without exiting it', () => {
		const setCurrentRevisionId = jest.fn();
		const post = { id: 7, status: 'publish', type: 'crtxt_document' };

		beforeEach( () => {
			setCurrentRevisionId.mockClear();
			useDispatch.mockReturnValue( {
				disableComplementaryArea: jest.fn(),
				enableComplementaryArea: jest.fn(),
				registerShortcut: jest.fn(),
				resetPost: jest.fn(),
				setCurrentRevisionId,
				setIsInserterOpened: jest.fn(),
				setIsListViewOpened: jest.fn(),
			} );
		} );

		it( 'closes it before the next document renders', async () => {
			const steps = [];
			useAutosave.mockReturnValue( {
				flushNow: jest.fn().mockResolvedValue( true ),
				status: 'idle',
			} );
			withViewTransition.mockImplementation( ( update ) => update() );
			const { rerender } = render(
				<CanvasEditor { ...editorProps } post={ post } />
			);
			setCurrentRevisionId.mockImplementation( ( id ) =>
				steps.push( id )
			);
			await act( async () =>
				rerender(
					<CanvasEditor
						{ ...editorProps }
						post={ post }
						pendingPost={ { ...post, id: 8 } }
						onSwitchPost={ ( next ) => steps.push( next.id ) }
					/>
				)
			);
			expect( steps ).toEqual( [ null, 8 ] );
			setCurrentRevisionId.mockReset();
		} );

		it( 'closes it when another view takes the screen', () => {
			const { rerender } = render(
				<CanvasEditor { ...editorProps } post={ post } />
			);
			setCurrentRevisionId.mockClear();
			rerender(
				<CanvasEditor
					{ ...editorProps }
					isActive={ false }
					post={ post }
				/>
			);
			expect( setCurrentRevisionId ).toHaveBeenCalledWith( null );
		} );

		it( 'closes it when the user goes to the open document again', () => {
			render( <CanvasEditor { ...editorProps } post={ post } /> );
			setCurrentRevisionId.mockClear();

			// A side peek opening over the document changes the address.
			mockOnNavigate( { hrefChanged: true } );
			expect( setCurrentRevisionId ).not.toHaveBeenCalled();

			mockOnNavigate( { hrefChanged: false } );
			expect( setCurrentRevisionId ).toHaveBeenCalledWith( null );
		} );
	} );

	it( 'closes an already-open inserter while a revision shows', () => {
		const setIsInserterOpened = jest.fn();
		mockIsRevisionsMode = true;
		useSelect.mockReturnValue( true );
		useDispatch.mockReturnValue( {
			disableComplementaryArea: jest.fn(),
			enableComplementaryArea: jest.fn(),
			registerShortcut: jest.fn(),
			resetPost: jest.fn(),
			setIsInserterOpened,
			setIsListViewOpened: jest.fn(),
		} );

		try {
			render(
				<CanvasEditor
					{ ...editorProps }
					post={ {
						id: 7,
						status: 'publish',
						type: 'crtxt_document',
					} }
				/>
			);
		} finally {
			mockIsRevisionsMode = false;
		}

		expect( setIsInserterOpened ).toHaveBeenCalledWith( false );
		expect( CortextInserterSidebar ).not.toHaveBeenCalled();
	} );

	it( 'closes an already-open overview while a revision shows', () => {
		const setIsListViewOpened = jest.fn();
		mockIsRevisionsMode = true;
		useSelect.mockReturnValue( true );
		useDispatch.mockReturnValue( {
			disableComplementaryArea: jest.fn(),
			enableComplementaryArea: jest.fn(),
			registerShortcut: jest.fn(),
			resetPost: jest.fn(),
			setIsInserterOpened: jest.fn(),
			setIsListViewOpened,
		} );

		try {
			render(
				<CanvasEditor
					{ ...editorProps }
					post={ {
						id: 7,
						status: 'publish',
						type: 'crtxt_document',
					} }
				/>
			);
		} finally {
			mockIsRevisionsMode = false;
		}

		expect( setIsListViewOpened ).toHaveBeenCalledWith( false );
		expect( CortextListViewSidebar ).not.toHaveBeenCalled();
	} );

	it( 'closes an already-open overview on a collection', () => {
		const setIsListViewOpened = jest.fn();
		definesTrait.mockReturnValue( true );
		useSelect.mockReturnValue( true );
		useDispatch.mockReturnValue( {
			disableComplementaryArea: jest.fn(),
			enableComplementaryArea: jest.fn(),
			registerShortcut: jest.fn(),
			resetPost: jest.fn(),
			setIsInserterOpened: jest.fn(),
			setIsListViewOpened,
		} );

		render(
			<CanvasEditor
				{ ...editorProps }
				post={ {
					id: 7,
					status: 'publish',
					type: 'crtxt_document',
					crtxt_trait: [ 3 ],
				} }
			/>
		);

		expect( setIsListViewOpened ).toHaveBeenCalledWith( false );
		expect( CortextListViewSidebar ).not.toHaveBeenCalled();
	} );
} );
