jest.mock( '@wordpress/data', () => ( {
	useDispatch: jest.fn(),
} ) );

jest.mock( '@wordpress/editor', () => ( { store: {} } ) );

jest.mock( '../../../../src/hooks/useAutosave', () => jest.fn() );

import { render } from '@testing-library/react';
import { useDispatch } from '@wordpress/data';

import useAutosave from '../../../../src/hooks/useAutosave';
import {
	DOCUMENT_PEEK_EDITOR_KIND,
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

	it( 'saves right away and records the row as a recent document', () => {
		render( <SaveBridge collectionId={ 7 } rowId={ 42 } /> );

		expect( useAutosave ).toHaveBeenCalledWith( {
			debounceMs: 0,
			minSaveIntervalMs: 0,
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
