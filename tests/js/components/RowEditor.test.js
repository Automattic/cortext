import { act, render } from '@testing-library/react';

import RowEditor from '../../../src/components/RowEditor';
import EditorBody from '../../../src/components/EditorBody';
import { DocumentPropertiesProvider } from '../../../src/components/DocumentPropertiesContext';
import usePostLock from '../../../src/hooks/usePostLock';
import useAutosave from '../../../src/hooks/useAutosave';
import { BACKLINKS_CHANGED_EVENT } from '../../../src/hooks/backlinksInvalidation';
import {
	ActiveEditorProvider,
	useActiveEditor,
} from '../../../src/components/ActiveEditorContext';

jest.mock( '@wordpress/components', () => ( {
	SlotFillProvider: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { resetPost: jest.fn() } ),
} ) );

jest.mock( '@wordpress/notices', () => ( { store: {} } ) );

jest.mock( '@wordpress/editor', () => ( {
	EditorProvider: ( { children } ) => <>{ children }</>,
	store: {},
} ) );

jest.mock( '../../../src/templates/actions', () => ( {} ) );

jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	DocumentPropertiesProvider: jest.fn( ( { children } ) => (
		<>{ children }</>
	) ),
} ) );

jest.mock( '../../../src/components/EditorSurfaceContext', () => ( {
	EditorSurfaceProvider: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '../../../src/components/EditorBody', () =>
	jest.fn( () => <div data-testid="editor-body" /> )
);

jest.mock( '../../../src/components/CortextLinkSuggestions', () =>
	jest.fn( () => null )
);

jest.mock( '../../../src/components/mention', () => ( {
	CortextMentions: jest.fn( () => null ),
} ) );

jest.mock( '../../../src/components/BacklinksPanel', () =>
	jest.fn( () => null )
);

jest.mock( '../../../src/components/initEditor', () => ( {
	getEditorSettings: () => ( {} ),
} ) );

jest.mock( '../../../src/hooks/useAutosave', () =>
	jest.fn( () => ( {
		discard: jest.fn(),
		flushNow: jest.fn(),
		isDirty: false,
		isSaving: false,
		lastSavedAt: null,
		status: 'idle',
	} ) )
);

jest.mock( '../../../src/hooks/usePostLock', () =>
	jest.fn( () => ( {
		error: null,
		isAcquiring: false,
		isLocked: false,
		isReadOnly: false,
		isTakeover: false,
		isTakingOver: false,
		retry: jest.fn(),
		takeOver: jest.fn(),
		user: null,
	} ) )
);

const unlockedPostLock = {
	error: null,
	isAcquiring: false,
	isFailed: false,
	isLocked: false,
	isReadOnly: false,
	isTakeover: false,
	isTakingOver: false,
	retry: jest.fn(),
	takeOver: jest.fn(),
	user: null,
};

function renderRowEditor( overrides = {}, options = {} ) {
	return render(
		<RowEditor
			collectionId={ 10 }
			detailKey="crtxt_tasks:20"
			fields={ [] }
			isActive
			isHidden={ false }
			onApi={ jest.fn() }
			onPaneReady={ jest.fn() }
			onRestored={ jest.fn() }
			onSaved={ jest.fn() }
			onTogglePropertiesVisible={ jest.fn() }
			post={ { id: 20, type: 'crtxt_tasks' } }
			postType="crtxt_tasks"
			propertiesVisible
			row={ { id: 20 } }
			rowId={ 20 }
			shouldAcquirePostLock
			{ ...overrides }
		/>,
		options
	);
}

describe( 'RowEditor', () => {
	beforeEach( () => {
		EditorBody.mockClear();
		usePostLock.mockReturnValue( unlockedPostLock );
		window.cortextEditorSettings = {};
	} );

	it( "shows a template's properties with its defaults, no lock and its blanks", () => {
		const traits = [ { id: 7, title: 'Tasks' } ];
		const propertiesRecord = { id: 318, meta: { 'field-1': 'todo' } };

		renderRowEditor( {
			detailKey: 'crtxt_template:318',
			post: { id: 318, type: 'crtxt_template' },
			postType: 'crtxt_template',
			propertiesRecord,
			row: { id: 318 },
			rowId: 318,
			traits,
		} );

		expect( DocumentPropertiesProvider.mock.calls.at( -1 )[ 0 ] ).toEqual(
			expect.objectContaining( {
				fallbackRecord: propertiesRecord,
				traits,
			} )
		);
		expect( usePostLock ).toHaveBeenLastCalledWith(
			expect.objectContaining( { enabled: false } )
		);
		const body = EditorBody.mock.calls.at( -1 )[ 0 ];
		expect( body.showIdentityActions ).toBe( false );
		expect(
			body.extraStyles.some( ( style ) =>
				style.css.includes( 'data-crtxt-empty' )
			)
		).toBe( true );
	} );

	it( 'marks the pane ready after the editor body has painted', () => {
		const onPaneReady = jest.fn();

		renderRowEditor( { onPaneReady } );

		expect( onPaneReady ).not.toHaveBeenCalled();

		act( () => {
			EditorBody.mock.calls[ 0 ][ 0 ].onReady();
		} );

		expect( onPaneReady ).toHaveBeenCalledWith( 'crtxt_tasks:20' );
	} );

	it( 'hands the peek a flush that saves the row', () => {
		const autosave = useAutosave.getMockImplementation();
		const flushNow = jest.fn();
		useAutosave.mockImplementation( () => ( {
			...autosave(),
			flushNow,
		} ) );
		const onApi = jest.fn();

		try {
			renderRowEditor( { onApi } );
		} finally {
			useAutosave.mockImplementation( autosave );
		}

		expect( onApi ).toHaveBeenLastCalledWith( {
			flush: flushNow,
			discard: expect.any( Function ),
			hasPendingEdits: expect.any( Function ),
			postId: 20,
			postType: 'crtxt_tasks',
		} );
	} );

	it( 'refreshes backlinks and the source once after a save', () => {
		const autosave = useAutosave.getMockImplementation();
		useAutosave.mockImplementation( () => ( {
			...autosave(),
			lastSavedAt: 123,
			status: 'saved',
		} ) );
		const onBacklinksChanged = jest.fn();
		window.addEventListener( BACKLINKS_CHANGED_EVENT, onBacklinksChanged );
		const onSaved = jest.fn();

		try {
			renderRowEditor( { onSaved } );
		} finally {
			useAutosave.mockImplementation( autosave );
			window.removeEventListener(
				BACKLINKS_CHANGED_EVENT,
				onBacklinksChanged
			);
		}

		expect( onBacklinksChanged ).toHaveBeenCalledTimes( 1 );
		expect( onSaved ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps full-page document spacing out of row details', () => {
		renderRowEditor();

		expect( EditorBody.mock.calls[ 0 ][ 0 ].isDocumentCanvas ).not.toBe(
			true
		);
	} );

	it( 'keeps the pane hidden while the first post-lock check runs', () => {
		const onPaneReady = jest.fn();
		usePostLock.mockReturnValue( {
			...unlockedPostLock,
			isAcquiring: true,
			isReadOnly: true,
		} );

		const { rerender } = renderRowEditor( { onPaneReady } );

		act( () => {
			EditorBody.mock.calls[ 0 ][ 0 ].onReady();
		} );

		expect( onPaneReady ).not.toHaveBeenCalled();

		usePostLock.mockReturnValue( unlockedPostLock );
		rerender(
			<RowEditor
				collectionId={ 10 }
				detailKey="crtxt_tasks:20"
				fields={ [] }
				isActive
				isHidden={ false }
				onApi={ jest.fn() }
				onPaneReady={ onPaneReady }
				onRestored={ jest.fn() }
				onSaved={ jest.fn() }
				onTogglePropertiesVisible={ jest.fn() }
				post={ { id: 20, type: 'crtxt_tasks' } }
				postType="crtxt_tasks"
				propertiesVisible
				row={ { id: 20 } }
				rowId={ 20 }
				shouldAcquirePostLock
			/>
		);

		expect( onPaneReady ).toHaveBeenCalledWith( 'crtxt_tasks:20' );
	} );

	it( 'is read-only while a lifecycle request holds the editors and editable once it ends', () => {
		let lockEditors;
		function CaptureLock() {
			lockEditors = useActiveEditor().lockEditors;
			return null;
		}
		renderRowEditor(
			{},
			{
				wrapper: ( { children } ) => (
					<ActiveEditorProvider>
						<CaptureLock />
						{ children }
					</ActiveEditorProvider>
				),
			}
		);
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( false );

		let unlock;
		act( () => {
			unlock = lockEditors();
		} );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( true );

		act( () => unlock() );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( false );
	} );

	it( 'skips locking archived rows and enables locking after restore', () => {
		const { rerender } = renderRowEditor( {
			post: {
				id: 20,
				status: 'crtxt_archived',
				type: 'crtxt_tasks',
			},
			row: { id: 20, status: 'crtxt_archived' },
		} );

		expect( usePostLock ).toHaveBeenLastCalledWith( {
			postId: 20,
			postType: 'crtxt_tasks',
			enabled: false,
		} );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( true );

		rerender(
			<RowEditor
				collectionId={ 10 }
				detailKey="crtxt_tasks:20"
				fields={ [] }
				isActive
				isHidden={ false }
				onApi={ jest.fn() }
				onPaneReady={ jest.fn() }
				onRestored={ jest.fn() }
				onSaved={ jest.fn() }
				onTogglePropertiesVisible={ jest.fn() }
				post={ {
					id: 20,
					status: 'draft',
					type: 'crtxt_tasks',
				} }
				postType="crtxt_tasks"
				propertiesVisible
				row={ { id: 20, status: 'draft' } }
				rowId={ 20 }
				shouldAcquirePostLock
			/>
		);

		expect( usePostLock ).toHaveBeenLastCalledWith( {
			postId: 20,
			postType: 'crtxt_tasks',
			enabled: true,
		} );
		expect( EditorBody.mock.calls.at( -1 )[ 0 ].isLocked ).toBe( false );
	} );
} );
