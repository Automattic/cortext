import { act, renderHook } from '@testing-library/react';

const mockEnable = jest.fn();
const mockDisable = jest.fn();
let mockActiveArea = 'cortext/revision-history';
let mockIsPhone = true;

jest.mock( '@wordpress/interface', () => ( { store: 'core/interface' } ) );
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( {
		enableComplementaryArea: mockEnable,
		disableComplementaryArea: mockDisable,
	} ),
	useSelect: ( callback ) =>
		callback( () => ( {
			getActiveComplementaryArea: () => mockActiveArea,
		} ) ),
} ) );
jest.mock( '@wordpress/compose', () => ( {
	usePrevious: jest.requireActual( '@wordpress/compose' ).usePrevious,
	useReducedMotion: () => false,
} ) );
jest.mock( '../../../src/hooks/useInspectorScope', () => () => 'cortext' );
jest.mock( '../../../src/hooks/usePhoneScreen', () => () => mockIsPhone );

import { REVISION_HISTORY_PANEL } from '../../../src/components/editorPanelConstants';
import {
	dropHistoryRequest,
	openHistory,
} from '../../../src/hooks/historyRequest';
import useVersionList from '../../../src/hooks/useVersionList';

const renderList = ( isRevisionsMode = true ) =>
	renderHook(
		( { documentId = 7, ...props } ) =>
			useVersionList( documentId, props.isRevisionsMode, true ),
		{ initialProps: { isRevisionsMode } }
	);

describe( 'useVersionList', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		jest.clearAllMocks();
		mockActiveArea = REVISION_HISTORY_PANEL;
		mockIsPhone = true;
	} );

	afterEach( () => jest.useRealTimers() );

	it( 'folds the list without closing History, and brings it back', () => {
		const { result } = renderList();
		expect( result.current.isOpen ).toBe( true );

		act( () => result.current.fold() );
		act( () => jest.runAllTimers() );
		expect( result.current ).toMatchObject( {
			isOpen: false,
			isFolded: true,
		} );
		expect( mockDisable ).not.toHaveBeenCalled();

		act( () => result.current.open() );
		expect( result.current.isOpen ).toBe( true );
	} );

	it( 'closes History after leaving a version on a phone, but not on larger screens', () => {
		const { rerender } = renderList();
		rerender( { isRevisionsMode: false } );
		expect( mockDisable ).not.toHaveBeenCalled();
		act( () => jest.runAllTimers() );
		expect( mockDisable ).toHaveBeenCalledWith( 'cortext' );

		mockDisable.mockClear();
		mockIsPhone = false;
		const desktop = renderList();
		desktop.rerender( { isRevisionsMode: false } );
		act( () => jest.runAllTimers() );
		expect( mockDisable ).not.toHaveBeenCalled();
	} );

	it( 'waits folded for a version to open, until History closes', () => {
		const { result, rerender } = renderList( false );
		act( () => result.current.fold() );
		act( () => jest.runAllTimers() );
		expect( mockDisable ).not.toHaveBeenCalled();
		rerender( { isRevisionsMode: true } );
		expect( result.current.isFolded ).toBe( true );
	} );

	it( 'closes History when there is no version to wait for', () => {
		const { result, rerender } = renderList( false );
		act( () => result.current.fold() );
		act( () => result.current.leave() );
		act( () => jest.runAllTimers() );
		expect( mockDisable ).toHaveBeenCalledWith( 'cortext' );

		// Closed meanwhile, it opens again with its list.
		act( () => result.current.fold() );
		mockActiveArea = null;
		rerender( { isRevisionsMode: false } );
		expect( result.current.isFolded ).toBe( false );
	} );

	it( 'reopens a list closed by turning the phone, unless it was folded', () => {
		mockActiveArea = null;
		const { result } = renderList();
		expect( mockEnable ).toHaveBeenCalledWith(
			'cortext',
			REVISION_HISTORY_PANEL
		);

		act( () => result.current.fold() );
		mockEnable.mockClear();
		mockActiveArea = REVISION_HISTORY_PANEL;
		act( () => result.current.fold() );
		expect( mockEnable ).not.toHaveBeenCalled();
	} );

	it( 'opens History once the editor shows the document it was asked for', () => {
		const { rerender } = renderList( false );
		act( () => openHistory( 8 ) );
		expect( mockEnable ).not.toHaveBeenCalled();

		rerender( { documentId: 8, isRevisionsMode: false } );
		expect( mockEnable ).toHaveBeenCalledTimes( 1 );
		expect( mockEnable ).toHaveBeenCalledWith(
			'cortext',
			REVISION_HISTORY_PANEL
		);
	} );

	it( 'forgets History when the user goes to another document instead', () => {
		const { rerender } = renderList( false );
		act( () => openHistory( 8 ) );
		act( () => dropHistoryRequest( 8 ) );
		act( () => dropHistoryRequest( 9 ) );
		rerender( { documentId: 8, isRevisionsMode: false } );
		expect( mockEnable ).not.toHaveBeenCalled();
	} );
} );
