/**
 * The Properties list a collection puts in the document tab. The table and
 * each card layout keep their own visible properties, so the list has to show
 * and change the ones of the layout on screen.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { SlotFillProvider } from '@wordpress/components';

jest.mock( '@wordpress/data', () => {
	const actual = jest.requireActual( '@wordpress/data' );
	return new Proxy( actual, {
		get: ( target, key ) =>
			key === 'useSelect' ? () => false : target[ key ],
	} );
} );

jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: 'core/editor',
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	...jest.requireActual( '@wordpress/core-data' ),
	useEntityRecord: () => ( { record: null } ),
	useEntityRecords: () => ( { records: [] } ),
} ) );

jest.mock( '@wordpress/block-editor', () => ( {
	...jest.requireActual( '@wordpress/block-editor' ),
	useBlockProps: () => ( {} ),
	BlockControls: () => null,
	InspectorControls: () => null,
} ) );

let mockView;
const mockOnChangeView = jest.fn();

jest.mock( '../../../src/components/CollectionViewSurface', () => ( {
	__esModule: true,
	default: ( { renderViewControls } ) =>
		renderViewControls( {
			view: mockView,
			onChangeView: mockOnChangeView,
		} ),
} ) );

jest.mock( '../../../src/components/CanvasOwnerInspector', () => {
	const actual = jest.requireActual(
		'../../../src/components/CanvasOwnerInspector'
	);
	return {
		__esModule: true,
		default: actual.default,
		useIsCanvasOwnerBlock: () => true,
	};
} );

jest.mock( '../../../src/components/CanvasReadyContext', () => ( {
	useCanvasReadySignals: () => ( {} ),
} ) );

jest.mock( '../../../src/hooks/useCollectionViews', () => ( {
	__esModule: true,
	default: () => ( { viewConfig: {}, isLoading: false } ),
} ) );

jest.mock( '../../../src/hooks/useInspectorScope', () => ( {
	__esModule: true,
	default: () => 'cortext',
} ) );

const mockCollectionFields = {
	fields: [
		{ id: 'field-1', recordId: 1, cortextType: 'text', label: 'City' },
		{ id: 'field-2', recordId: 2, cortextType: 'number', label: 'Budget' },
	],
	collection: { id: 5 },
	isResolving: false,
	fieldsResolved: true,
};

jest.mock( '../../../src/hooks/useCollectionFields', () => ( {
	__esModule: true,
	default: () => mockCollectionFields,
} ) );

import Edit from '../../../src/blocks/data-view/edit';
import CanvasOwnerInspector from '../../../src/components/CanvasOwnerInspector';

function renderInspector( view ) {
	mockView = view;
	render(
		<SlotFillProvider>
			<Edit
				attributes={ { collectionId: 5 } }
				clientId="block-1"
				context={ { postType: 'crtxt_document', postId: 5 } }
				setAttributes={ jest.fn() }
			/>
			<CanvasOwnerInspector.Slot />
		</SlotFillProvider>
	);
}

const checkbox = ( name ) => screen.getByRole( 'checkbox', { name } );

describe( 'Collection inspector, visible properties', () => {
	beforeEach( () => mockOnChangeView.mockClear() );

	it.each( [ 'grid', 'list', 'board', 'calendar' ] )(
		'shows and changes the properties of the %s, not the table columns',
		( type ) => {
			renderInspector( {
				type,
				fields: [ 'title', 'field-1' ],
				fieldsByType: { [ type ]: [ 'field-2' ] },
			} );

			expect( checkbox( 'City' ) ).not.toBeChecked();
			expect( checkbox( 'Budget' ) ).toBeChecked();

			fireEvent.click( checkbox( 'City' ) );

			expect( mockOnChangeView ).toHaveBeenCalledWith( {
				type,
				fields: [ 'title', 'field-1' ],
				fieldsByType: { [ type ]: [ 'field-1', 'field-2' ] },
			} );
		}
	);

	it( 'changes the columns of the table', () => {
		renderInspector( {
			type: 'table',
			fields: [ 'title', 'field-1' ],
			fieldsByType: { grid: [ 'field-2' ] },
		} );

		fireEvent.click( checkbox( 'City' ) );

		expect( mockOnChangeView ).toHaveBeenCalledWith( {
			type: 'table',
			fields: [ 'title' ],
			fieldsByType: { grid: [ 'field-2' ] },
		} );
	} );
} );
