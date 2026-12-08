/**
 * Tests for `src/components/RevisionPropertiesDiff.js`.
 *
 * Covers the pure value helpers and the rendered panel, which diffs the current
 * revision's `meta` against the previous revision's `meta`, mapping each
 * `field-<id>` key to its human label. Rollups are computed, never stored in a
 * revision, so they must never appear.
 */
import { render, screen } from '@testing-library/react';

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	PanelBody: ( { children, title } ) => (
		<section aria-label={ title }>{ children }</section>
	),
} ) );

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

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	__esModule: true,
	useRevisionControls: ( ...args ) => mockUseRevisionControls( ...args ),
} ) );

jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	__esModule: true,
	useDocumentPropertiesContext: ( ...args ) =>
		mockUseDocumentPropertiesContext( ...args ),
} ) );

import RevisionPropertiesDiff, {
	displayValues,
} from '../../../src/components/RevisionPropertiesDiff';
import {
	isBlank,
	metaValues,
	valuesEqual,
} from '../../../src/components/revisionPropertyChanges';

describe( 'RevisionPropertiesDiff helpers', () => {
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

	it( 'formats empty, list, and checkbox values', () => {
		expect( displayValues( [], {} ) ).toBe( 'Empty' );
		expect( displayValues( [ 'a', 'b' ], {} ) ).toBe( 'a, b' );
		expect(
			displayValues( [ '1' ], { cortextFieldType: 'checkbox' } )
		).toBe( 'Yes' );
		expect(
			displayValues( [ '' ], { cortextFieldType: 'checkbox' } )
		).toBe( 'No' );
	} );
} );

describe( 'RevisionPropertiesDiff', () => {
	beforeEach( () => {
		jest.clearAllMocks();
	} );

	it( 'lists only changed, non-computed properties', () => {
		mockUseDocumentPropertiesContext.mockReturnValue( {
			fields: [
				{ id: 'field-1', label: 'Name', cortextFieldType: 'text' },
				{ id: 'field-2', label: 'Status', cortextFieldType: 'text' },
				{ id: 'field-3', label: 'Total', cortextFieldType: 'rollup' },
				{ id: 'field-4', label: 'ID', cortextFieldType: 'unique_id' },
			],
		} );
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: {
				meta: {
					'field-1': 'new',
					'field-2': 'same',
					'field-3': '9',
					'field-4': 7,
				},
			},
			previousRevision: {
				meta: { 'field-1': 'old', 'field-2': 'same', 'field-3': '1' },
			},
		} );

		render( <RevisionPropertiesDiff /> );

		expect( screen.getByText( 'Name' ) ).toBeInTheDocument();
		expect( screen.getByText( 'old' ) ).toBeInTheDocument();
		expect( screen.getByText( 'new' ) ).toBeInTheDocument();
		// Unchanged and computed fields are omitted.
		expect( screen.queryByText( 'Status' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Total' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'ID' ) ).not.toBeInTheDocument();
	} );

	it( 'lists only properties that hold a value on the oldest revision', () => {
		mockUseDocumentPropertiesContext.mockReturnValue( {
			fields: [
				{ id: 'field-1', label: 'Name', cortextFieldType: 'text' },
				{ id: 'field-2', label: 'Notes', cortextFieldType: 'text' },
				{ id: 'field-3', label: 'Amount', cortextFieldType: 'number' },
				{ id: 'field-4', label: 'Done', cortextFieldType: 'checkbox' },
				{
					id: 'field-5',
					label: 'Tags',
					cortextFieldType: 'multiselect',
				},
			],
		} );
		// The oldest revision has no predecessor, and REST fills unset
		// single-value keys with defaults.
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: {
				meta: {
					'field-1': 'first',
					'field-2': '',
					'field-3': 0,
					'field-4': false,
					'field-5': [],
				},
			},
			previousRevision: null,
		} );

		render( <RevisionPropertiesDiff /> );

		expect(
			screen.getByRole( 'region', { name: 'Changed properties (1)' } )
		).toBeInTheDocument();
		expect( screen.getByText( 'Name' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Notes' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Amount' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Done' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Tags' ) ).not.toBeInTheDocument();
	} );

	it( 'renders nothing without fields or a revision', () => {
		mockUseDocumentPropertiesContext.mockReturnValue( { fields: [] } );
		mockUseRevisionControls.mockReturnValue( {
			currentRevision: { meta: {} },
		} );

		const { container } = render( <RevisionPropertiesDiff /> );
		expect( container ).toBeEmptyDOMElement();
	} );
} );
