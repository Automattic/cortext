jest.mock( '@wordpress/data', () => ( {
	useDispatch: jest.fn(),
} ) );

jest.mock( '@wordpress/editor', () => ( { store: {} } ) );

jest.mock( '../../../../src/hooks/useAutosave', () => jest.fn() );

const mockFlushPropertySaves = jest.fn();
jest.mock( '../../../../src/components/ActiveEditorContext', () => ( {
	PendingSavesScope: ( { children } ) => children,
	useScopedPendingSaves: () => mockFlushPropertySaves,
} ) );

import { render } from '@testing-library/react';
import { useDispatch } from '@wordpress/data';

import useAutosave from '../../../../src/hooks/useAutosave';
import {
	DOCUMENT_PEEK_EDITOR_KIND,
	TEMPLATE_PEEK_EDITOR_KIND,
	getPeekEditorKind,
} from '../../../../src/components/peek/editorKinds';

describe( 'getPeekEditorKind', () => {
	it( 'edits documents, custom collection rows and unnamed types as documents', () => {
		expect( getPeekEditorKind( 'crtxt_document' ) ).toBe(
			DOCUMENT_PEEK_EDITOR_KIND
		);
		expect( getPeekEditorKind( 'crtxt_tasks' ) ).toBe(
			DOCUMENT_PEEK_EDITOR_KIND
		);
		expect( getPeekEditorKind( null ) ).toBe( DOCUMENT_PEEK_EDITOR_KIND );
	} );
} );

describe( 'document save bridge', () => {
	const { SaveBridge } = DOCUMENT_PEEK_EDITOR_KIND;
	const resetPost = jest.fn();

	beforeEach( () => {
		useAutosave.mockReset().mockReturnValue( {
			flushNow: jest.fn(),
			isDirty: false,
			isSaving: false,
			lastSavedAt: null,
			status: 'idle',
		} );
		useDispatch.mockReturnValue( { resetPost } );
	} );

	it( 'saves after a pause, leaves without one, and records the row as a recent document', () => {
		render( <SaveBridge collectionId={ 7 } rowId={ 42 } /> );

		expect( useAutosave ).toHaveBeenCalledWith( {
			flushIntervalMs: 0,
			recentTarget: { id: 42, collectionId: 7 },
		} );
	} );

	it( 'records no recent document without a collection', () => {
		render( <SaveBridge rowId={ 42 } /> );

		expect( useAutosave.mock.calls[ 0 ][ 0 ].recentTarget ).toBeNull();
	} );

	it( 'discards by resetting the editor', () => {
		const onApi = jest.fn();
		render( <SaveBridge onApi={ onApi } rowId={ 42 } /> );

		onApi.mock.calls[ 0 ][ 0 ].discard();

		expect( resetPost ).toHaveBeenCalled();
	} );

	it( 'hands no API while the pane is inactive', () => {
		const onApi = jest.fn();
		render(
			<SaveBridge isActive={ false } onApi={ onApi } rowId={ 42 } />
		);

		expect( onApi ).not.toHaveBeenCalled();
	} );
} );

describe( 'template save bridge', () => {
	const { SaveBridge } = TEMPLATE_PEEK_EDITOR_KIND;
	let flushNow;

	beforeEach( () => {
		flushNow = jest.fn().mockResolvedValue( true );
		useAutosave.mockReset().mockReturnValue( {
			flushNow,
			isDirty: false,
			isSaving: false,
			lastSavedAt: null,
			status: 'idle',
		} );
		useDispatch.mockReturnValue( { resetPost: jest.fn() } );
	} );

	it( 'edits templates, without a lock or their own icon', () => {
		expect( getPeekEditorKind( 'crtxt_template' ) ).toBe(
			TEMPLATE_PEEK_EDITOR_KIND
		);
		expect( TEMPLATE_PEEK_EDITOR_KIND.usesPostLock ).toBe( false );
		expect( TEMPLATE_PEEK_EDITOR_KIND.showIdentityActions ).toBe( false );
	} );

	it( 'keeps templates out of Recents', () => {
		render( <SaveBridge collectionId={ 7 } rowId={ 318 } /> );

		expect( useAutosave.mock.calls[ 0 ][ 0 ].recentTarget ).toBeNull();
	} );

	it( 'leaves only once the content and the property defaults are saved', async () => {
		mockFlushPropertySaves
			.mockResolvedValueOnce( true )
			.mockResolvedValueOnce( false );
		const onApi = jest.fn();
		render( <SaveBridge onApi={ onApi } rowId={ 318 } /> );
		const { flush } = onApi.mock.calls[ 0 ][ 0 ];

		await expect( flush() ).resolves.toBe( true );
		await expect( flush() ).resolves.toBe( false );
		expect( flushNow ).toHaveBeenCalledTimes( 2 );
		expect( mockFlushPropertySaves ).toHaveBeenCalledTimes( 2 );
	} );

	it( "scopes the pane's property saves to their own provider", () => {
		expect( TEMPLATE_PEEK_EDITOR_KIND.PaneScope ).toEqual(
			expect.any( Function )
		);
		expect( DOCUMENT_PEEK_EDITOR_KIND.PaneScope ).toBeUndefined();
	} );
} );
