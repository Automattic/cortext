import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import { useEffect } from '@wordpress/element';

let mockActiveArea;
let mockEntityProps = {};
let mockMedia = { record: null };
let mockIsRevisionsMode = false;
const mockEditEntityRecord = jest.fn();
const mockEnableComplementaryArea = jest.fn();
const mockFlushActiveEditor = jest.fn();
const mockUnlockEditors = jest.fn();
const mockLockEditors = jest.fn( () => mockUnlockEditors );
const mockSetFavorites = jest.fn();
const mockCreateErrorNotice = jest.fn();
const mockSetHome = jest.fn();
let mockHome = null;

jest.mock( '@wordpress/block-editor', () => ( {
	BlockInspector: () => null,
	MediaUploadCheck: ( { children } ) => <>{ children }</>,
	store: {},
} ) );

jest.mock( '@wordpress/blocks', () => ( {
	createBlock: jest.fn(),
} ) );

jest.mock( '@wordpress/components', () => {
	const React = require( 'react' );
	const TabsContext = React.createContext( {} );
	const Tabs = ( { children } ) => <>{ children }</>;
	Tabs.Context = TabsContext;
	Tabs.Tab = ( { children } ) => <button>{ children }</button>;
	Tabs.TabList = ( { children } ) => <div>{ children }</div>;
	Tabs.TabPanel = ( { children } ) => <div>{ children }</div>;

	return {
		// Like WordPress's: a disabled button that stays accessible is
		// aria-disabled instead.
		Button: ( {
			accessibleWhenDisabled,
			children,
			className,
			disabled,
			isPressed,
			label,
			onClick,
		} ) => (
			<button
				className={ className }
				disabled={ disabled && ! accessibleWhenDisabled }
				aria-disabled={
					disabled && accessibleWhenDisabled ? true : undefined
				}
				aria-pressed={ isPressed }
				onClick={ onClick }
				aria-label={ label }
			>
				{ children }
			</button>
		),
		Disabled: ( { children, isDisabled = true } ) => (
			<div data-disabled={ String( isDisabled ) }>{ children }</div>
		),
		Notice: ( { children } ) => <>{ children }</>,
		PanelBody: React.forwardRef( ( { title, children }, ref ) => (
			<section ref={ ref } aria-label={ title }>
				{ children }
			</section>
		) ),
		TextControl: ( {
			help,
			label,
			onBlur,
			onChange,
			placeholder,
			value,
		} ) => (
			<>
				<input
					aria-label={ label }
					placeholder={ placeholder }
					value={ value }
					onBlur={ onBlur }
					onChange={ ( event ) => onChange( event.target.value ) }
				/>
				{ help ? <p>{ help }</p> : null }
			</>
		),
		privateApis: { Tabs },
	};
} );

jest.mock( '@wordpress/core-data', () => ( {
	store: {},
	useEntityProp: ( kind, name, prop ) => [
		mockEntityProps[ prop ] ?? null,
		jest.fn(),
	],
	useEntityRecord: ( kind, name ) =>
		name === 'media' ? mockMedia : { record: null },
	useEntityRecords: () => ( { records: [] } ),
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( {
		createErrorNotice: mockCreateErrorNotice,
		editEntityRecord: mockEditEntityRecord,
		enableComplementaryArea: mockEnableComplementaryArea,
	} ),
	useSelect: ( callback ) =>
		callback( ( store ) => {
			if ( store === 'core/viewport' ) {
				return {
					isViewportMatch: () => false,
				};
			}
			return {
				getActiveComplementaryArea: () => mockActiveArea,
				getEntityRecord: () => null,
				getBlocks: () => [],
				getSettings: () => ( {} ),
				getCurrentPostAttribute: () => undefined,
				isPostLocked: () => false,
				getSelectedBlockClientId: () => null,
			};
		} ),
} ) );

jest.mock( '@wordpress/editor', () => ( { store: {} } ) );
jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( text, value ) => text.replace( '%d', value ),
} ) );
jest.mock( '@wordpress/icons', () => ( {
	box: 'archive',
	home: 'home',
	lock: 'lock',
	unlock: 'unlock',
	starEmpty: 'star-empty',
	starFilled: 'star-filled',
	trash: 'trash',
} ) );
jest.mock( '@wordpress/interface', () => {
	const ComplementaryArea = ( { children, header } ) => (
		<>
			{ header }
			{ children }
		</>
	);
	ComplementaryArea.Slot = () => null;
	return { ComplementaryArea, store: {} };
} );
jest.mock( '@wordpress/api-fetch', () => jest.fn() );

let mockHasOwnerPanels = false;
jest.mock( '../../../src/components/CanvasOwnerInspector', () => {
	const CanvasOwnerInspector = () => null;
	CanvasOwnerInspector.Slot = () => null;
	return {
		__esModule: true,
		default: CanvasOwnerInspector,
		useHasCanvasOwnerInspector: () => mockHasOwnerPanels,
		useIsCanvasOwnerSelected: () => false,
	};
} );
jest.mock( '../../../src/components/DocumentPropertiesActions', () => () => (
	<div data-testid="properties-panel" />
) );
jest.mock( '../../../src/components/BacklinksPanel', () => () => null );
jest.mock( '../../../src/components/KindOfPanel', () => () => (
	<div data-testid="kind-of-panel" />
) );
jest.mock( '../../../src/components/SubItemsSwitch', () => () => null );
jest.mock( '../../../src/components/TraitsInspectorPanel', () => () => (
	<div data-testid="traits-panel" />
) );
jest.mock( '../../../src/components/MediaPicker', () => ( {
	__esModule: true,
	default: () => null,
} ) );
jest.mock( '../../../src/components/DocumentIcon', () => () => null );
jest.mock( '../../../src/components/DocumentEditedInfo', () => ( {
	DocumentEditedDetails: ( { info } ) => (
		<p>{ `Created by ${ info.created.by }` }</p>
	),
	useDocumentEditedInfo: () => ( { created: { by: 'Grace' } } ),
} ) );
jest.mock(
	'../../../src/components/DocumentIdentityControls',
	() => () => null
);
jest.mock( '../../../src/components/RevisionHistoryList', () => ( {
	RevisionHistoryList: () => <div data-testid="history-list" />,
} ) );
jest.mock( '../../../src/components/Skeleton', () => ( {
	SkeletonBlock: () => null,
} ) );
jest.mock( '../../../src/hooks/useDelayedFlag', () => ( {
	__esModule: true,
	default: () => false,
	SKELETON_MIN_VISIBLE_MS: 0,
} ) );
jest.mock( '../../../src/components/page-queries', () => ( {
	ACTIVE_PAGES_QUERY: {},
	POST_TYPE: 'page',
	TRASHED_PAGES_QUERY: {},
} ) );
jest.mock( '../../../src/collections', () => ( {
	DOCUMENT_POST_TYPE: 'page',
	FULL_PAGE_COLLECTION_QUERY: {},
	collectionSearchQuery: () => ( {} ),
	traitPickerQuery: () => ( {} ),
} ) );
jest.mock( '../../../src/documents/capabilities', () => ( {
	definesTrait: () => false,
} ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );
jest.mock( '../../../src/hooks/documentTrashInvalidation', () => ( {
	notifyDocumentTrashChanged: jest.fn(),
} ) );
jest.mock( '../../../src/hooks/useFavorites', () => ( {
	useFavorites: () => ( {
		favorites: [],
		setFavorites: mockSetFavorites,
		isResolving: false,
		isUpdating: false,
	} ),
} ) );
jest.mock( '../../../src/hooks/useWorkspaceHome', () => ( {
	useWorkspaceHome: () => ( {
		home: mockHome,
		setHome: mockSetHome,
		isUpdating: false,
	} ),
} ) );
jest.mock( '../../../src/components/ActiveEditorContext', () => ( {
	useActiveEditor: () => ( {
		flushActiveEditor: mockFlushActiveEditor,
		lockEditors: mockLockEditors,
	} ),
} ) );
jest.mock( '../../../src/hooks/useRevisions', () => ( {
	useRevisionControls: () => ( {
		isRevisionsMode: mockIsRevisionsMode,
		currentRevisionId: mockIsRevisionsMode ? 11 : null,
		exitRevisions: jest.fn(),
		selectRevision: jest.fn(),
	} ),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { runAbility } from '../../../src/abilities/runAbility';
import DocumentInspectorSidebar, {
	CollectionSingularNameControl,
	CollectionTitleNameControl,
	DocumentInspectorContent,
	InspectorFrame,
	PageActionsPanel,
} from '../../../src/components/DocumentInspectorSidebar';
import {
	DOCUMENT_INSPECTOR,
	REVISION_HISTORY_PANEL,
} from '../../../src/components/editorPanelConstants';

describe( 'PageActionsPanel', () => {
	beforeEach( () => {
		apiFetch.mockReset();
		mockFlushActiveEditor.mockReset();
		mockLockEditors.mockClear();
		mockUnlockEditors.mockClear();
		mockSetFavorites.mockReset();
		mockSetHome.mockReset();
		mockCreateErrorNotice.mockReset();
		mockHome = null;
	} );

	it( 'keeps Home pressed and focusable on the home document', () => {
		mockHome = { id: 7 };
		render( <PageActionsPanel postId={ 7 } /> );

		const home = screen.getByRole( 'button', {
			name: 'This is your home document',
		} );
		expect( home ).toHaveAttribute( 'aria-pressed', 'true' );
		expect( home ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( home ).not.toHaveAttribute( 'disabled' );
	} );

	it( 'removes the trashed page and its cascade from Favorites', async () => {
		runAbility.mockResolvedValueOnce( { trashed: [ 7, 8 ] } );
		apiFetch.mockResolvedValueOnce( { id: 7, status: 'trash' } );
		mockSetFavorites.mockResolvedValue( [] );
		render( <PageActionsPanel postId={ 7 } /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move to Trash' } )
		);

		await waitFor( () => expect( mockSetFavorites ).toHaveBeenCalled() );
		const updateFavorites = mockSetFavorites.mock.calls[ 0 ][ 0 ];
		expect(
			updateFavorites( [ { id: 7 }, { id: 8 }, { id: 9 } ] )
		).toEqual( [ { id: 9 } ] );
		await waitFor( () =>
			expect(
				screen.getByRole( 'button', { name: 'Move to Trash' } )
			).toBeEnabled()
		);
	} );

	it( 'saves the open editors before moving the page to Trash', async () => {
		mockFlushActiveEditor.mockResolvedValue( true );
		runAbility.mockResolvedValueOnce( { trashed: [ 7 ] } );
		apiFetch.mockResolvedValueOnce( { id: 7, status: 'trash' } );
		render( <PageActionsPanel postId={ 7 } /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move to Trash' } )
		);

		await waitFor( () => expect( runAbility ).toHaveBeenCalled() );
		expect(
			mockFlushActiveEditor.mock.invocationCallOrder[ 0 ]
		).toBeLessThan( runAbility.mock.invocationCallOrder[ 0 ] );
		expect( mockLockEditors ).toHaveBeenCalledTimes( 1 );
		await waitFor( () =>
			expect( mockUnlockEditors ).toHaveBeenCalledTimes( 1 )
		);
	} );

	it( 'explains once when Trash is canceled because saving failed', async () => {
		mockFlushActiveEditor.mockResolvedValue( false );
		render( <PageActionsPanel postId={ 7 } /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move to Trash' } )
		);

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't save changes. Move to Trash was canceled.",
				expect.objectContaining( { type: 'snackbar' } )
			)
		);
		expect( mockCreateErrorNotice ).toHaveBeenCalledTimes( 1 );
		expect(
			screen.queryByText(
				"Couldn't save changes. Move to Trash was canceled."
			)
		).not.toBeInTheDocument();
		expect( apiFetch ).not.toHaveBeenCalled();
		await waitFor( () =>
			expect(
				screen.getByRole( 'button', { name: 'Move to Trash' } )
			).toBeEnabled()
		);
	} );

	it( 'says in a snackbar, and only there, when Trash fails', async () => {
		mockFlushActiveEditor.mockResolvedValue( true );
		runAbility.mockRejectedValueOnce( new Error( 'Trash failed.' ) );
		render( <PageActionsPanel postId={ 7 } /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move to Trash' } )
		);

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				'Trash failed.',
				{ id: 'cortext-document-trash-error', type: 'snackbar' }
			)
		);
		expect( screen.queryByText( 'Trash failed.' ) ).not.toBeInTheDocument();
		await waitFor( () =>
			expect(
				screen.getByRole( 'button', { name: 'Move to Trash' } )
			).toBeEnabled()
		);
	} );

	it( 'explains once when Archive is canceled because saving failed', async () => {
		mockFlushActiveEditor.mockResolvedValue( false );
		render( <PageActionsPanel postId={ 7 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Archive' } ) );

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't save changes. Archive was canceled.",
				expect.objectContaining( { type: 'snackbar' } )
			)
		);
		expect( mockCreateErrorNotice ).toHaveBeenCalledTimes( 1 );
		await waitFor( () =>
			expect(
				screen.getByRole( 'button', { name: 'Archive' } )
			).toBeEnabled()
		);
	} );
} );

describe( 'CollectionSingularNameControl', () => {
	function renderControl() {
		render(
			<CollectionSingularNameControl
				postId={ 7 }
				postType="crtxt_document"
			/>
		);
		return screen.getByLabelText( 'Singular name' );
	}

	beforeEach( () => {
		mockEntityProps = {};
		mockEditEntityRecord.mockReset();
	} );

	it( 'shows the name the collection already has', () => {
		mockEntityProps = {
			meta: { cortext_singular_name: 'Author' },
			title: 'Authors',
		};

		expect( renderControl() ).toHaveValue( 'Author' );
	} );

	it( 'says the singular name names the collection’s trait', () => {
		mockEntityProps = { meta: {}, title: 'Authors' };

		renderControl();

		expect(
			screen.getByText(
				'The name of this collection’s trait, like “Author” for “Authors”.'
			)
		).toBeInTheDocument();
	} );

	it( 'offers the collection title while the name is empty', () => {
		mockEntityProps = { meta: {}, title: 'Authors' };

		const input = renderControl();

		expect( input ).toHaveValue( '' );
		expect( input ).toHaveAttribute( 'placeholder', 'Authors' );
	} );

	it( 'edits only the singular name on the collection', () => {
		mockEntityProps = {
			meta: { cortext_document_icon: 'emoji:1f4da' },
			title: 'Authors',
		};

		fireEvent.change( renderControl(), { target: { value: 'Author' } } );

		expect( mockEditEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			7,
			{ meta: { cortext_singular_name: 'Author' } }
		);
	} );
} );

describe( 'CollectionSingularNameControl while typing', () => {
	it( 'keeps a trailing space the save trims until the field loses focus', () => {
		mockEntityProps = { meta: {}, title: 'Posts' };
		const control = (
			<CollectionSingularNameControl
				postId={ 7 }
				postType="crtxt_document"
			/>
		);
		const { rerender } = render( control );
		const input = screen.getByLabelText( 'Singular name' );

		fireEvent.change( input, { target: { value: 'Blog ' } } );
		// The autosave answers with the trimmed value.
		mockEntityProps = {
			meta: { cortext_singular_name: 'Blog' },
			title: 'Posts',
		};
		rerender( control );
		expect( input ).toHaveValue( 'Blog ' );

		fireEvent.blur( input );
		expect( input ).toHaveValue( 'Blog' );
	} );
} );

describe( 'CollectionTitleNameControl', () => {
	function renderControl( meta ) {
		mockEntityProps = { meta, title: 'Recipes' };
		mockEditEntityRecord.mockReset();
		render(
			<CollectionTitleNameControl
				postId={ 7 }
				postType="crtxt_document"
			/>
		);
		return screen.getByLabelText( 'Title name' );
	}

	it( 'shows the name the collection already has', () => {
		expect( renderControl( { cortext_title_name: 'Recipe' } ) ).toHaveValue(
			'Recipe'
		);
	} );

	it( 'offers "Title" while the name is empty', () => {
		const input = renderControl( {} );

		expect( input ).toHaveValue( '' );
		expect( input ).toHaveAttribute( 'placeholder', 'Title' );
	} );

	it( 'edits only the title name on the collection', () => {
		fireEvent.change( renderControl( { cortext_singular_name: 'Dish' } ), {
			target: { value: 'Recipe' },
		} );

		expect( mockEditEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			7,
			{ meta: { cortext_title_name: 'Recipe' } }
		);
	} );
} );

describe( 'InspectorFrame', () => {
	it( 'keeps the panels mounted while a lifecycle request locks them', () => {
		const mounts = jest.fn();
		function Panel() {
			useEffect( () => {
				mounts();
			}, [] );
			return null;
		}
		const { rerender } = render(
			<InspectorFrame isLocked={ false }>
				<Panel />
			</InspectorFrame>
		);

		rerender(
			<InspectorFrame isLocked>
				<Panel />
			</InspectorFrame>
		);
		rerender(
			<InspectorFrame isLocked={ false }>
				<Panel />
			</InspectorFrame>
		);

		expect( mounts ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'DocumentInspectorContent', () => {
	function renderContent( props = {} ) {
		mockEntityProps = { title: 'Books', meta: {} };
		return render(
			<DocumentInspectorContent
				postId={ 7 }
				postType="crtxt_document"
				isCollection={ false }
				isLocked={ false }
				areActionsLocked={ false }
				isReadOnlyDocument={ false }
				isDimmed={ false }
				{ ...props }
			/>
		);
	}

	it( 'says the cover is unavailable only once its image fails to load', () => {
		const renderCover = ( media ) => {
			mockMedia = { record: null, ...media };
			mockEntityProps = { featured_media: 9, meta: {} };
			return (
				<DocumentInspectorContent
					postId={ 7 }
					postType="crtxt_document"
				/>
			);
		};
		const message = () => screen.queryByText( 'Cover is unavailable.' );

		// Right after picking an image, its request hasn't started yet.
		const { rerender } = render(
			renderCover( { isResolving: false, hasResolved: false } )
		);
		expect( message() ).toBeNull();

		rerender( renderCover( { isResolving: true, hasResolved: false } ) );
		expect( message() ).toBeNull();

		rerender( renderCover( { isResolving: false, hasResolved: true } ) );
		expect( message() ).toBeInTheDocument();
		mockMedia = { record: null };
	} );

	it( 'gives a page or a row identity, traits and property controls', () => {
		renderContent();

		expect(
			screen.getByRole( 'region', { name: 'Identity' } )
		).toBeInTheDocument();
		expect( screen.getByTestId( 'traits-panel' ) ).toBeInTheDocument();
		expect( screen.getByTestId( 'properties-panel' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'kind-of-panel' ) ).toBeNull();
		expect( screen.queryByLabelText( 'Singular name' ) ).toBeNull();
	} );

	it( 'gives a collection its singular name and Kind of instead of traits', () => {
		renderContent( { isCollection: true } );

		expect(
			screen.getByRole( 'region', { name: 'Identity' } )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Singular name' ) ).toBeInTheDocument();
		expect( screen.getByTestId( 'kind-of-panel' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'traits-panel' ) ).toBeNull();
		expect( screen.queryByTestId( 'properties-panel' ) ).toBeNull();
	} );

	it( 'says who created the document and when, above its panels', () => {
		renderContent();

		expect( screen.getByText( 'Created by Grace' ) ).toBeInTheDocument();
	} );

	it( 'holds the panels under a collection’s own until those land', () => {
		mockHasOwnerPanels = false;
		const { container, rerender } = renderContent( {
			isCollection: true,
		} );
		const afterOwner = container.querySelector(
			'.cortext-document-inspector__after-owner'
		);

		expect( afterOwner ).toHaveClass( 'is-awaiting' );

		mockHasOwnerPanels = true;
		rerender(
			<DocumentInspectorContent
				postId={ 7 }
				postType="crtxt_document"
				isCollection
				isLocked={ false }
				areActionsLocked={ false }
				isReadOnlyDocument={ false }
				isDimmed={ false }
			/>
		);

		expect( afterOwner ).not.toHaveClass( 'is-awaiting' );
		mockHasOwnerPanels = false;
	} );

	it( 'shows the panels under a collection’s own if those never land', () => {
		jest.useFakeTimers();
		mockHasOwnerPanels = false;
		const { container } = renderContent( { isCollection: true } );

		act( () => {
			jest.advanceTimersByTime( 2000 );
		} );

		expect(
			container.querySelector(
				'.cortext-document-inspector__after-owner'
			)
		).not.toHaveClass( 'is-awaiting' );
		jest.useRealTimers();
	} );

	it( 'never holds a document’s panels', () => {
		const { container } = renderContent();

		expect(
			container.querySelector(
				'.cortext-document-inspector__after-owner'
			)
		).not.toHaveClass( 'is-awaiting' );
	} );

	it( 'leaves identity out of a read-only document', () => {
		renderContent( { isReadOnlyDocument: true } );

		expect(
			screen.queryByRole( 'region', { name: 'Identity' } )
		).toBeNull();
		expect( screen.getByTestId( 'traits-panel' ) ).toBeInTheDocument();
	} );
} );

describe( 'DocumentInspectorSidebar', () => {
	beforeEach( () => {
		mockActiveArea = REVISION_HISTORY_PANEL;
		mockEnableComplementaryArea.mockClear();
	} );

	afterEach( () => {
		mockIsRevisionsMode = false;
	} );

	it( 'shows the document panels outside a revision preview', () => {
		render(
			<DocumentInspectorSidebar
				postId={ 7 }
				postType="page"
				versionList={ { isFolded: false } }
			/>
		);

		expect( screen.getByTestId( 'traits-panel' ) ).toBeInTheDocument();
		// History is a sidebar of its own, with just its list.
		expect( screen.getByTestId( 'history-list' ) ).toBeInTheDocument();
		expect(
			screen.getAllByRole( 'button', { name: 'History' } )
		).toHaveLength( 1 );
	} );

	it( 'keeps History on its own while a revision is open', () => {
		mockIsRevisionsMode = true;

		render(
			<DocumentInspectorSidebar
				postId={ 7 }
				postType="page"
				versionList={ { isFolded: false } }
			/>
		);

		expect( screen.getByTestId( 'history-list' ) ).toBeInTheDocument();
		expect(
			screen.getAllByRole( 'button', { name: 'History' } )
		).toHaveLength( 1 );
		expect( screen.queryByRole( 'button', { name: /^Revision/ } ) ).toBe(
			null
		);
		expect( mockEnableComplementaryArea ).not.toHaveBeenCalled();
	} );

	it( 'turns the document panels into History when a revision opens', () => {
		mockIsRevisionsMode = true;
		mockActiveArea = DOCUMENT_INSPECTOR;

		render(
			<DocumentInspectorSidebar
				postId={ 7 }
				postType="page"
				versionList={ { isFolded: false } }
			/>
		);

		expect( mockEnableComplementaryArea ).toHaveBeenCalledWith(
			'cortext',
			REVISION_HISTORY_PANEL
		);
	} );
} );
