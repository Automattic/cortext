/**
 * Tests for `src/components/timeline/DependencySettings.js`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';

const mockSaveEntityRecord = jest.fn( () => Promise.resolve() );
const mockCreateErrorNotice = jest.fn();
const mockCreateField = jest.fn( () => Promise.resolve( { id: 9 } ) );
let mockCanEdit = true;

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );
jest.mock( '../../../../src/components/fields/AddPropertyForm', () => ( {
	canAddPropertyTo: jest.fn(),
} ) );
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useSelect: () => mockCanEdit,
	useDispatch: () => ( {
		saveEntityRecord: mockSaveEntityRecord,
		createErrorNotice: mockCreateErrorNotice,
	} ),
} ) );
jest.mock( '../../../../src/hooks/useFieldMutations', () => ( {
	useCreateField: () => ( { run: mockCreateField, isBusy: false } ),
} ) );

import DependencySettings from '../../../../src/components/timeline/DependencySettings';

const blockedBy = {
	id: 'field-7',
	recordId: 7,
	label: 'Blocked by',
	cortextType: 'relation',
	relatedCollectionId: 40,
};
const blocking = {
	...blockedBy,
	id: 'field-8',
	recordId: 8,
	label: 'Blocking',
};
const owner = {
	id: 'field-9',
	recordId: 9,
	label: 'Owner',
	cortextType: 'relation',
	relatedCollectionId: 41,
};
const fields = [ blockedBy, blocking, owner ];

// Opens the menu, and lets its popover place itself.
async function renderSettings( props = {} ) {
	const onChange = jest.fn();
	render(
		<DependencySettings
			collectionId={ 40 }
			fields={ fields }
			dependencyField={ null }
			onChange={ onChange }
			{ ...props }
		/>
	);
	fireEvent.click( screen.getByRole( 'button', { name: 'Dependencies' } ) );
	await act( async () => {} );
	return { onChange };
}

// The collection's meta as the last save sent it.
function savedSetting() {
	return mockSaveEntityRecord.mock.calls.at( -1 )[ 2 ].meta
		.cortext_dependencies;
}

beforeEach( () => {
	mockCanEdit = true;
	mockSaveEntityRecord.mockClear();
	mockCreateField.mockClear();
} );

describe( 'DependencySettings', () => {
	it( 'adds Blocked by and Blocking as the collection’s dependencies', async () => {
		await renderSettings();
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'menuitem', {
					name: 'Add Blocked by and Blocking',
				} )
			);
		} );
		expect( mockCreateField ).toHaveBeenCalledWith( {
			title: 'Blocked by',
			type: 'relation',
			related_collection_id: 40,
			reverse_title: 'Blocking',
			dependencies: true,
		} );
	} );

	it( 'offers the collection’s relations to itself, and uses one', async () => {
		await renderSettings();
		expect(
			screen.queryByRole( 'menuitem', { name: 'Owner' } )
		).toBeNull();
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Blocking' } ) );
		expect( savedSetting() ).toEqual( { field: 8 } );
	} );

	it( 'changes how waiting documents move, keeping the property', async () => {
		await renderSettings( {
			dependencyField: blockedBy,
			setting: { field: 7 },
		} );
		fireEvent.click(
			screen.getByRole( 'menuitemradio', {
				name: 'Move them by as much',
			} )
		);
		expect( savedSetting() ).toEqual( { field: 7, shift: 'keep_gap' } );
	} );

	it( 'switches the property, keeping how waiting documents move', async () => {
		await renderSettings( {
			dependencyField: blockedBy,
			setting: { field: 7, shift: 'none' },
		} );
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Blocking' } )
		);
		expect( savedSetting() ).toEqual( { field: 8, shift: 'none' } );
	} );

	it( 'turns dependencies off', async () => {
		await renderSettings( {
			dependencyField: blockedBy,
			setting: { field: 7 },
		} );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Turn off dependencies' } )
		);
		expect( savedSetting() ).toBeNull();
	} );

	it( 'shows or hides the arrows in this view', async () => {
		const { onChange } = await renderSettings( {
			dependencyField: blockedBy,
			setting: { field: 7 },
		} );
		fireEvent.click(
			screen.getByRole( 'menuitemcheckbox', { name: 'Show arrows' } )
		);
		expect( onChange ).toHaveBeenCalledWith( { dependencies: false } );
	} );

	it( 'lets someone who can’t edit the collection only show or hide arrows', async () => {
		mockCanEdit = false;
		await renderSettings( {
			dependencyField: blockedBy,
			setting: { field: 7 },
		} );
		expect(
			screen.getByRole( 'menuitemcheckbox', { name: 'Show arrows' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'menuitem', { name: 'Turn off dependencies' } )
		).toBeNull();
	} );

	it( 'shows nothing to someone who can’t turn dependencies on', async () => {
		mockCanEdit = false;
		render(
			<DependencySettings
				collectionId={ 40 }
				fields={ fields }
				dependencyField={ null }
				onChange={ jest.fn() }
			/>
		);
		expect(
			screen.queryByRole( 'button', { name: 'Dependencies' } )
		).toBeNull();
	} );
} );
