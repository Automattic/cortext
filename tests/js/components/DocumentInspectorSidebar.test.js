import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import { useEffect } from '@wordpress/element';

let mockActiveArea;
let mockIsSmall;
let mockEntityProps = {};
let mockIsRevisionsMode = false;
let mockRestoreChanges = [];
let mockRevisionPair = {};
const mockEditEntityRecord = jest.fn();
const mockEnableComplementaryArea = jest.fn();
const mockDisableComplementaryArea = jest.fn();
const mockFlushActiveEditor = jest.fn();
const mockUnlockEditors = jest.fn();
const mockLockEditors = jest.fn( () => mockUnlockEditors );
const mockSetFavorites = jest.fn();
const mockCreateErrorNotice = jest.fn();
const mockSetHome = jest.fn();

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
		Button: ( { children, className, disabled, label, onClick } ) => (
			<button
				className={ className }
				disabled={ disabled }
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
		PanelBody: ( { title, children } ) => (
			<section aria-label={ title }>{ children }</section>
		),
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
	useEntityRecord: () => ( { record: null } ),
	useEntityRecords: () => ( { records: [] } ),
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( {
		createErrorNotice: mockCreateErrorNotice,
		disableComplementaryArea: mockDisableComplementaryArea,
		editEntityRecord: mockEditEntityRecord,
		enableComplementaryArea: mockEnableComplementaryArea,
	} ),
	useSelect: ( callback ) =>
		callback( ( store ) => {
			if ( store === 'core/viewport' ) {
				return {
					isViewportMatch: () => mockIsSmall,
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

jest.mock( '../../../src/components/CanvasOwnerInspector', () => {
	const CanvasOwnerInspector = () => null;
	CanvasOwnerInspector.Slot = () => null;
	return {
		__esModule: true,
		default: CanvasOwnerInspector,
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
jest.mock( '../../../src/components/TraitsInspectorPanel', () => () => (
	<div data-testid="traits-panel" />
) );
jest.mock( '../../../src/components/MediaPicker', () => ( {
	__esModule: true,
	default: () => null,
} ) );
jest.mock( '../../../src/components/DocumentIcon', () => () => null );
jest.mock(
	'../../../src/components/DocumentIdentityControls',
	() => () => null
);
jest.mock( '../../../src/components/RevisionPropertiesDiff', () => () => (
	<div data-testid="revision-properties-diff" />
) );
jest.mock( '../../../src/components/RevisionRestoreChanges', () => ( {
	__esModule: true,
	default: () => <div data-testid="revision-restore-changes" />,
	useRestoreChanges: () => ( { changes: mockRestoreChanges } ),
} ) );
jest.mock( '../../../src/components/RevisionHistoryPanel', () => ( {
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
		home: null,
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
	revisionMetaValue: ( revision, key, fallback ) =>
		revision?.meta?.[ key ] ?? fallback,
	revisionFeaturedMedia: ( revision ) => revision?.featured_media ?? 0,
	revisionIconChanged: ( current, previous ) =>
		Boolean( current && previous ) &&
		current.meta.cortext_document_icon !==
			previous.meta.cortext_document_icon,
	revisionFeaturedMediaChanged: ( current, previous ) =>
		Boolean( current && previous ) &&
		current.featured_media !== previous.featured_media,
	useRevisionControls: () => ( {
		isAvailable: true,
		isRevisionsMode: mockIsRevisionsMode,
		currentRevisionId: mockIsRevisionsMode ? 11 : null,
		exitRevisions: jest.fn(),
		selectRevision: jest.fn(),
	} ),
	useRevisionedDocumentIdentity: ( { featuredId, meta } ) => ( {
		featuredId: mockRevisionPair.current?.featured_media ?? featuredId,
		iconMeta:
			mockRevisionPair.current?.meta?.cortext_document_icon ??
			meta?.cortext_document_icon ??
			'',
		currentRevision: mockRevisionPair.current,
		previousRevision: mockRevisionPair.previous,
	} ),
} ) );

import apiFetch from '@wordpress/api-fetch';
import DocumentInspectorSidebar, {
	CollectionSingularNameControl,
	DOCUMENT_INSPECTOR,
	DocumentInspectorContent,
	InspectorComplementaryArea,
	InspectorFrame,
	PageActionsPanel,
} from '../../../src/components/DocumentInspectorSidebar';

const defaultProps = {
	identifier: DOCUMENT_INSPECTOR,
	isActiveByDefault: true,
	tabs: [ { id: DOCUMENT_INSPECTOR, label: 'Document' } ],
	title: 'Document',
};

describe( 'PageActionsPanel', () => {
	beforeEach( () => {
		apiFetch.mockReset();
		mockFlushActiveEditor.mockReset();
		mockLockEditors.mockClear();
		mockUnlockEditors.mockClear();
		mockSetFavorites.mockReset();
		mockSetHome.mockReset();
		mockCreateErrorNotice.mockReset();
	} );

	it( 'removes the trashed page and its cascade from Favorites', async () => {
		apiFetch.mockResolvedValueOnce( {
			id: 7,
			status: 'trash',
			cascade_deleted: [ 8 ],
		} );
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
		apiFetch.mockResolvedValueOnce( { id: 7, status: 'trash' } );
		render( <PageActionsPanel postId={ 7 } /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move to Trash' } )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalled() );
		expect(
			mockFlushActiveEditor.mock.invocationCallOrder[ 0 ]
		).toBeLessThan( apiFetch.mock.invocationCallOrder[ 0 ] );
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
		apiFetch.mockRejectedValueOnce( new Error( 'Trash failed.' ) );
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

describe( 'InspectorComplementaryArea', () => {
	beforeEach( () => {
		mockActiveArea = undefined;
		mockIsSmall = false;
		mockEnableComplementaryArea.mockReset();
		mockEnableComplementaryArea.mockImplementation(
			( _scope, identifier ) => {
				mockActiveArea = identifier;
			}
		);
		mockDisableComplementaryArea.mockReset();
		mockDisableComplementaryArea.mockImplementation( () => {
			mockActiveArea = null;
		} );
	} );

	it( 'opens by default after an initially small viewport widens', () => {
		mockIsSmall = true;
		const { rerender } = render(
			<InspectorComplementaryArea { ...defaultProps } />
		);
		mockEnableComplementaryArea.mockClear();

		mockActiveArea = null;
		mockIsSmall = false;
		rerender( <InspectorComplementaryArea { ...defaultProps } /> );

		expect( mockEnableComplementaryArea ).toHaveBeenCalledWith(
			'cortext',
			DOCUMENT_INSPECTOR
		);
	} );

	it( 'does not reopen after the user opened and closed it', () => {
		mockIsSmall = true;
		const { rerender } = render(
			<InspectorComplementaryArea { ...defaultProps } />
		);

		mockActiveArea = DOCUMENT_INSPECTOR;
		rerender( <InspectorComplementaryArea { ...defaultProps } /> );
		mockActiveArea = null;
		rerender( <InspectorComplementaryArea { ...defaultProps } /> );
		mockIsSmall = false;
		rerender( <InspectorComplementaryArea { ...defaultProps } /> );

		expect( mockEnableComplementaryArea ).not.toHaveBeenCalled();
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

	it( 'leaves identity out of a read-only document', () => {
		renderContent( { isReadOnlyDocument: true } );

		expect(
			screen.queryByRole( 'region', { name: 'Identity' } )
		).toBeNull();
		expect( screen.getByTestId( 'traits-panel' ) ).toBeInTheDocument();
	} );
} );

describe( 'DocumentInspectorSidebar', () => {
	afterEach( () => {
		mockIsRevisionsMode = false;
		mockRevisionPair = {};
	} );

	it( 'shows a previewed revision read-only, without document actions', () => {
		mockIsRevisionsMode = true;

		render( <DocumentInspectorSidebar postId={ 7 } postType="page" /> );

		const diff = screen.getByTestId( 'revision-properties-diff' );
		expect( diff.closest( '[data-disabled]' ) ).toHaveAttribute(
			'data-disabled',
			'true'
		);
		expect(
			screen.getByTestId( 'revision-restore-changes' )
		).toBeInTheDocument();
		expect( screen.getAllByText( 'Revision' ).length ).toBeGreaterThan( 0 );
		expect( screen.queryByTestId( 'traits-panel' ) ).toBeNull();
		expect(
			screen.queryByRole( 'button', { name: 'Archive' } )
		).toBeNull();
		// The identity it had, with nothing to change.
		const identity = screen.getByRole( 'region', { name: 'Identity' } );
		expect( within( identity ).queryAllByRole( 'button' ) ).toHaveLength(
			0
		);
		expect( within( identity ).getAllByText( 'None' ) ).toHaveLength( 2 );
	} );

	it( "shows a previewed revision's icon and cover next to the ones before it", () => {
		mockIsRevisionsMode = true;
		mockRevisionPair = {
			current: {
				featured_media: 0,
				meta: { cortext_document_icon: 'emoji:😘' },
			},
			previous: {
				featured_media: 5,
				meta: { cortext_document_icon: '' },
			},
		};

		render( <DocumentInspectorSidebar postId={ 7 } postType="page" /> );

		const identity = screen.getByRole( 'region', { name: 'Identity' } );
		const [ icon, cover ] = identity.querySelectorAll(
			'.cortext-document-inspector__tool.is-revision-modified'
		);
		// No icon before; the cover was removed.
		expect( within( icon ).getByText( 'None' ).closest( 'del' ) ).not.toBe(
			null
		);
		expect(
			cover.querySelector(
				'del .cortext-document-inspector__featured-image-preview'
			)
		).not.toBeNull();
		expect( within( cover ).getByText( 'None' ).closest( 'del' ) ).toBe(
			null
		);
	} );

	it( 'marks nothing when the identity stayed the same', () => {
		mockIsRevisionsMode = true;
		const revision = {
			featured_media: 0,
			meta: { cortext_document_icon: '' },
		};
		mockRevisionPair = { current: revision, previous: revision };

		render( <DocumentInspectorSidebar postId={ 7 } postType="page" /> );

		const identity = screen.getByRole( 'region', { name: 'Identity' } );
		expect( identity.querySelector( 'del' ) ).toBeNull();
		expect( identity.querySelector( '.is-revision-modified' ) ).toBeNull();
	} );

	it( 'shows the document panels outside a revision preview', () => {
		render( <DocumentInspectorSidebar postId={ 7 } postType="page" /> );

		expect( screen.getByTestId( 'traits-panel' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'revision-properties-diff' ) ).toBeNull();
		// History is a sidebar of its own, with just its list.
		expect( screen.getByTestId( 'history-list' ) ).toBeInTheDocument();
		expect(
			screen.getAllByRole( 'button', { name: 'History' } )
		).toHaveLength( 1 );
	} );

	it( 'puts the versions and the open revision side by side as tabs', () => {
		mockIsRevisionsMode = true;
		mockRestoreChanges = [ {}, {} ];

		render( <DocumentInspectorSidebar postId={ 7 } postType="page" /> );

		// Both areas carry the same two tabs.
		expect(
			screen.getAllByRole( 'button', { name: 'History' } )
		).toHaveLength( 2 );
		expect(
			screen.getAllByRole( 'button', { name: 'Revision (2)' } )
		).toHaveLength( 2 );
		expect( screen.getByTestId( 'history-list' ) ).toBeInTheDocument();
		mockRestoreChanges = [];
	} );
} );
