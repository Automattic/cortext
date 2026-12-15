/**
 * Tests for `src/components/RevisionRestoreChanges.js`.
 *
 * The hook compares the row's current values with the selected revision's,
 * which is what a restore overwrites. The Restore confirmation lists them.
 */
import { renderHook } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__esModule: true,
	__: ( text ) => text,
	sprintf: ( text, ...args ) => {
		let index = 0;
		return text.replace( /%[ds]/g, () => String( args[ index++ ] ) );
	},
} ) );

const mockUseRevisionControls = jest.fn();
const mockUseDocumentPropertiesContext = jest.fn();
let mockEditorMeta = {};

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useSelect: ( mapSelect ) =>
		mapSelect( () => ( {
			getEditedPostAttribute: () => mockEditorMeta,
		} ) ),
} ) );

jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: 'editor',
} ) );

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	__esModule: true,
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
} ) );

jest.mock( '../../../src/hooks/revisionProperties', () => ( {
	carriesRevisionMeta: ( revision ) =>
		revision?.cortext_carries_meta !== false,
} ) );

// The values as the History list shows them.
jest.mock( '../../../src/components/RevisionChanges', () => ( {
	propertyChange: ( field, beforeMeta, afterMeta ) => ( {
		before: `shown ${ beforeMeta?.[ field.id ] }`,
		after: `shown ${ afterMeta?.[ field.id ] }`,
	} ),
} ) );

jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	__esModule: true,
	useDocumentPropertiesContext: ( ...args ) =>
		mockUseDocumentPropertiesContext( ...args ),
} ) );

import { useRestoreChanges } from '../../../src/components/RevisionRestoreChanges';
import {
	isBlank,
	metaValues,
	valuesEqual,
} from '../../../src/components/revisionPropertyChanges';

const FIELDS = [
	{ id: 'field-1', label: 'Status', cortextFieldType: 'text' },
	{ id: 'field-2', label: 'Owner', cortextFieldType: 'text' },
	{ id: 'field-3', label: 'Total', cortextFieldType: 'rollup' },
];

function changedLabels() {
	const { result } = renderHook( () => useRestoreChanges() );
	return result.current.changes.map( ( { field } ) => field.label );
}

describe( 'useRestoreChanges', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		mockEditorMeta = {};
		mockUseDocumentPropertiesContext.mockReturnValue( { fields: FIELDS } );
	} );

	it( 'lists the properties a restore would overwrite', () => {
		mockEditorMeta = { 'field-1': 'Done', 'field-2': 'Ana' };
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: {
				cortext_carries_meta: true,
				meta: { 'field-1': 'Todo', 'field-2': 'Ana', 'field-3': '9' },
			},
		} );

		const { result } = renderHook( () => useRestoreChanges() );

		// The row's value goes, the revision's value comes back, both shown
		// as the History list shows them. Unchanged and computed properties
		// stay out.
		expect( result.current.changes ).toEqual( [
			{ field: FIELDS[ 0 ], before: 'shown Done', after: 'shown Todo' },
		] );
	} );

	it( 'reads the row record ahead of the editor copy', () => {
		mockEditorMeta = { 'field-1': 'Stale' };
		mockUseDocumentPropertiesContext.mockReturnValue( {
			fields: FIELDS,
			fallbackRecord: { meta: { 'field-1': 'Todo' } },
		} );
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: {
				cortext_carries_meta: true,
				meta: { 'field-1': 'Todo' },
			},
		} );

		expect( changedLabels() ).toEqual( [] );
	} );

	it( 'reports no changes for a revision that restores content only', () => {
		mockEditorMeta = { 'field-1': 'Done' };
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: {
				cortext_carries_meta: false,
				// What REST reports for a revision with no stored metadata.
				meta: { 'field-1': '', 'field-2': '' },
			},
		} );

		expect( changedLabels() ).toEqual( [] );
	} );

	it( 'reports nothing without fields or a revision', () => {
		mockUseDocumentPropertiesContext.mockReturnValue( { fields: [] } );
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: { meta: {} },
		} );

		expect( changedLabels() ).toEqual( [] );
	} );
} );

describe( 'revision value helpers', () => {
	it( 'normalizes meta to an array', () => {
		expect( metaValues( { 'field-1': 'a' }, 'field-1' ) ).toEqual( [
			'a',
		] );
		expect( metaValues( { 'field-1': [ 'a', 'b' ] }, 'field-1' ) ).toEqual(
			[ 'a', 'b' ]
		);
		expect( metaValues( {}, 'field-1' ) ).toEqual( [] );
		expect( metaValues( null, 'field-1' ) ).toEqual( [] );
	} );

	it( 'compares values by content', () => {
		expect( valuesEqual( [ 'a' ], [ 'a' ] ) ).toBe( true );
		expect( valuesEqual( [ 'a' ], [ 'b' ] ) ).toBe( false );
		expect( valuesEqual( undefined, [] ) ).toBe( true );
	} );

	it( 'treats missing values and REST defaults as blank', () => {
		expect( isBlank( [] ) ).toBe( true );
		expect( isBlank( [ '' ] ) ).toBe( true );
		expect( isBlank( [ 0 ] ) ).toBe( true );
		expect( isBlank( [ false ] ) ).toBe( true );
		expect( isBlank( [ 'a' ] ) ).toBe( false );
		expect( isBlank( [ 3 ] ) ).toBe( false );
	} );
} );
