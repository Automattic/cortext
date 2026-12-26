/**
 * Adding a property from the panels a collection puts in the document tab.
 * They render through a slot outside the block, so this uses the real slot.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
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

jest.mock( '../../../src/components/CollectionViewSurface', () => ( {
	__esModule: true,
	default: ( { renderViewControls } ) =>
		renderViewControls( {
			view: { type: 'table', fields: [] },
			onChangeView: () => {},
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

jest.mock( '../../../src/hooks/useFieldMutations', () => ( {
	useCreateField: () => ( { run: jest.fn(), isBusy: false, error: null } ),
} ) );

const mockCollectionFields = {
	fields: [
		{
			id: 'field-77',
			recordId: 77,
			cortextType: 'relation',
			label: 'Invoices',
			relatedCollectionId: 9,
		},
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

describe( 'Collection inspector, add property', () => {
	beforeEach( async () => {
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
		// The popover positions itself after it opens.
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Add property' } )
			);
		} );
	} );

	it( "opens the rollup form with the collection's relations", () => {
		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		expect(
			screen.getByRole( 'option', { name: 'Invoices' } )
		).toBeInTheDocument();
	} );

	it( 'opens the formula form', () => {
		fireEvent.click( screen.getByRole( 'button', { name: 'Formula' } ) );

		expect(
			screen.getByRole( 'button', { name: 'Create formula' } )
		).toBeInTheDocument();
	} );
} );
