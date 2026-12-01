import { fireEvent, render, screen } from '@testing-library/react';

let mockTraits;
let mockEditable;
let mockFrozenIds;
let mockAddFieldProps;

import DocumentPropertiesActions from '../../../src/components/DocumentPropertiesActions';
import { DocumentPropertiesProvider } from '../../../src/components/DocumentPropertiesContext';

jest.mock( '@wordpress/components', () => ( {
	Button: ( { children, isPressed, onClick } ) => (
		<button type="button" aria-pressed={ isPressed } onClick={ onClick }>
			{ children }
		</button>
	),
	Dropdown: ( { renderContent, renderToggle } ) => (
		<div>
			{ renderToggle( { isOpen: true, onToggle: () => {} } ) }
			{ renderContent( { onClose: () => {} } ) }
		</div>
	),
	MenuGroup: ( { children, label } ) => (
		<div role="group" aria-label={ label }>
			{ children }
		</div>
	),
	MenuItem: ( { children, onClick } ) => (
		<button type="button" role="menuitem" onClick={ onClick }>
			{ children }
		</button>
	),
	PanelBody: ( { children, title } ) => (
		<section aria-label={ title }>{ children }</section>
	),
} ) );

jest.mock( '@wordpress/icons', () => ( {
	chevronLeftSmall: 'chevronLeftSmall',
	pencil: 'pencil',
	plus: 'plus',
	seen: 'seen',
	unseen: 'unseen',
} ) );

jest.mock( '../../../src/components/fields/AddFieldPopover', () => ( {
	__esModule: true,
	default: ( props ) => {
		mockAddFieldProps = props;
		return <p data-testid="add-field">{ props.scope }</p>;
	},
} ) );

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( mapSelect ) =>
		mapSelect( () => ( {
			canUser: ( _action, { id } ) => mockEditable.includes( id ),
			getEntityRecord: ( _kind, _name, id ) => ( {
				cortext_frozen: mockFrozenIds.includes( id )
					? { frozen_by: 1 }
					: null,
			} ),
		} ) ),
} ) );
jest.mock( '../../../src/hooks/useDocumentTraits', () => ( {
	__esModule: true,
	default: () => ( { collections: mockTraits } ),
} ) );
jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: () => null,
} ) );
jest.mock( '../../../src/documents', () => ( {
	COLLECTION_ICON: 'collection',
} ) );

jest.mock( '../../../src/documents/readOnlyStore', () => ( {
	useIsDocumentFrozen: () => false,
} ) );
jest.mock( '../../../src/components/CollectionFieldsContext', () => ( {
	CollectionFieldsProvider: ( { children } ) => <>{ children }</>,
} ) );

const BOOKS = { id: 3, title: 'Books', singular_name: 'Book' };
const AUTHORS = { id: 7, title: 'Authors', singular_name: 'Author' };

beforeEach( () => {
	mockTraits = [];
	mockEditable = [ 3, 7 ];
	mockFrozenIds = [];
	mockAddFieldProps = undefined;
} );

function renderActions() {
	return render(
		<DocumentPropertiesProvider
			collectionId={ 3 }
			rowId={ 9 }
			fields={ [ { id: 'field-1', label: 'Status' } ] }
			isVisible
			onToggleVisible={ jest.fn() }
		>
			<DocumentPropertiesActions />
		</DocumentPropertiesProvider>
	);
}

describe( 'DocumentPropertiesActions', () => {
	it( 'adds a property straight to the only trait', () => {
		mockTraits = [ BOOKS ];
		renderActions();

		expect( screen.queryByRole( 'group', { name: 'Add to' } ) ).toBeNull();
		expect( mockAddFieldProps.collectionId ).toBe( 3 );
		expect(
			screen.getByText( 'Every Book gets this property.' )
		).toBeInTheDocument();
	} );

	it( 'asks which trait first when the document has several', () => {
		mockTraits = [ AUTHORS, BOOKS ];
		renderActions();

		const items = screen.getAllByRole( 'menuitem' );
		// The collection the document was opened from comes first.
		expect( items.map( ( item ) => item.textContent ) ).toEqual( [
			'Book',
			'Author',
		] );
		expect( screen.queryByTestId( 'add-field' ) ).toBeNull();

		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Author' } ) );

		expect( mockAddFieldProps.collectionId ).toBe( 7 );
		expect(
			screen.getByText( 'Every Author gets this property.' )
		).toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( screen.getByRole( 'group', { name: 'Add to' } ) ).toBeVisible();
	} );

	it( 'leaves out traits the user can’t edit or that are locked', () => {
		mockTraits = [ BOOKS, AUTHORS, { id: 11, title: 'People' } ];
		mockEditable = [ 3, 11 ];
		mockFrozenIds = [ 11 ];
		renderActions();

		expect( screen.queryByRole( 'menuitem' ) ).toBeNull();
		expect( mockAddFieldProps.collectionId ).toBe( 3 );
	} );

	it( 'offers no Add property when no trait can take one', () => {
		mockTraits = [ BOOKS ];
		mockEditable = [];
		renderActions();

		expect(
			screen.queryByRole( 'button', { name: 'Add property' } )
		).toBeNull();
	} );

	it( 'shows the row properties edit action in the inspector', () => {
		const onRequestLayoutEdit = jest.fn();

		render(
			<DocumentPropertiesProvider
				fields={ [ { id: 'field-1', label: 'Status' } ] }
				isVisible
				onRequestLayoutEdit={ onRequestLayoutEdit }
				onToggleVisible={ jest.fn() }
			>
				<DocumentPropertiesActions />
			</DocumentPropertiesProvider>
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'Customize' } ) );

		expect( onRequestLayoutEdit ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'shows nothing for a document without a collection', () => {
		const { container } = render(
			<DocumentPropertiesProvider
				isVisible
				onRequestLayoutEdit={ jest.fn() }
				onToggleVisible={ jest.fn() }
			>
				<DocumentPropertiesActions />
			</DocumentPropertiesProvider>
		);

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'marks the edit action pressed while properties are being edited', () => {
		render(
			<DocumentPropertiesProvider
				fields={ [ { id: 'field-1', label: 'Status' } ] }
				isLayoutEditing
				isVisible
				onRequestLayoutEdit={ jest.fn() }
				onToggleVisible={ jest.fn() }
			>
				<DocumentPropertiesActions />
			</DocumentPropertiesProvider>
		);

		expect(
			screen.getByRole( 'button', { name: 'Done customizing' } )
		).toHaveAttribute( 'aria-pressed', 'true' );
	} );
} );
