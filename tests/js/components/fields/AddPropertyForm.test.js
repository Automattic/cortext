/**
 * Tests for `src/components/fields/AddPropertyForm.js`: when a trait can take
 * a new property from a document, and the form that says who gets it.
 */

import { render, screen } from '@testing-library/react';

let mockReadOnly;
let mockAddFieldProps;

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '../../../../src/documents/readOnlyStore', () => ( {
	selectCurrentPostReadOnlyState: () => mockReadOnly,
} ) );
jest.mock( '../../../../src/components/fields/AddFieldPopover', () => ( {
	__esModule: true,
	default: ( props ) => {
		mockAddFieldProps = props;
		return <p>{ props.scope }</p>;
	},
} ) );
jest.mock( '../../../../src/components/CollectionFieldsContext', () => ( {
	CollectionFieldsProvider: ( { children } ) => <>{ children }</>,
} ) );

import AddPropertyForm, {
	canAddPropertyTo,
} from '../../../../src/components/fields/AddPropertyForm';

function selectWith( { canUpdate = true, frozen = null } = {} ) {
	return () => ( {
		canUser: ( action, { id } ) =>
			action === 'update' && id === 7 && canUpdate,
		getEntityRecord: () => ( { cortext_frozen: frozen } ),
	} );
}

beforeEach( () => {
	mockReadOnly = null;
	mockAddFieldProps = undefined;
} );

describe( 'canAddPropertyTo', () => {
	it( 'allows a collection the user can edit', () => {
		expect( canAddPropertyTo( selectWith(), 7 ) ).toBe( true );
	} );

	it( 'refuses a collection the user can’t edit', () => {
		expect(
			canAddPropertyTo( selectWith( { canUpdate: false } ), 7 )
		).toBe( false );
	} );

	it( 'refuses a locked collection', () => {
		expect(
			canAddPropertyTo( selectWith( { frozen: { frozen_by: 1 } } ), 7 )
		).toBe( false );
	} );

	it( 'refuses from a read-only document', () => {
		mockReadOnly = 'archived';
		expect( canAddPropertyTo( selectWith(), 7 ) ).toBe( false );
	} );
} );

describe( 'AddPropertyForm', () => {
	it( 'opens the form for the trait and says who gets the property', () => {
		const onCreate = jest.fn();
		render(
			<AddPropertyForm
				collection={ {
					id: 7,
					title: 'Authors',
					singular_name: 'Author',
				} }
				onCreate={ onCreate }
			/>
		);

		expect( mockAddFieldProps.collectionId ).toBe( 7 );
		expect( mockAddFieldProps.onCreate ).toBe( onCreate );
		expect(
			screen.getByText( 'Every Author gets this property.' )
		).toBeInTheDocument();
	} );
} );
