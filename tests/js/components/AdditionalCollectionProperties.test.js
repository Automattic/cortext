/**
 * Tests for `src/components/AdditionalCollectionProperties.js`: a non-source
 * collection's property group for a multi-collection row. It is editable
 * (shares the layout-editing toggle), folds under its trait header, and offers
 * to remove the trait.
 */

import { fireEvent, render, screen } from '@testing-library/react';

let mockFields;
let mockLayout;
let mockRowPropertiesProps;
let mockRowPropertiesCalls = [];
let mockCanAdd;
let mockAddFormProps;

jest.mock( '../../../src/hooks/useCollectionFields', () => ( {
	__esModule: true,
	default: () => mockFields,
} ) );

jest.mock( '../../../src/hooks/useDetailLayoutEditing', () => ( {
	__esModule: true,
	default: () => mockLayout,
} ) );

jest.mock( '../../../src/components/RowProperties', () => ( {
	__esModule: true,
	default: ( props ) => {
		mockRowPropertiesProps = props;
		mockRowPropertiesCalls.push( props );
		return <div data-testid="row-properties" />;
	},
} ) );

let mockOrigin;
jest.mock( '../../../src/documents/readOnlyStore', () => ( {
	__esModule: true,
	selectCurrentPostOrigin: () => mockOrigin,
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: ( { icon } ) => <span data-testid="icon" data-icon={ icon } />,
} ) );

jest.mock( '../../../src/components/CollectionFieldsContext', () => ( {
	__esModule: true,
	CollectionFieldsSnapshotProvider: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '../../../src/components/fields/AddPropertyForm', () => ( {
	__esModule: true,
	canAddPropertyTo: () => mockCanAdd,
	default: ( props ) => {
		mockAddFormProps = props;
		return <p data-testid="add-property-form" />;
	},
} ) );

const mockNavigate = jest.fn();
jest.mock( '@tanstack/react-router', () => ( {
	__esModule: true,
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, label, onClick, 'aria-expanded': expanded } ) => (
		<button
			type="button"
			aria-label={ label }
			aria-expanded={ expanded }
			onClick={ onClick }
		>
			{ children }
		</button>
	),
	Dropdown: ( { renderContent, renderToggle } ) => (
		<div>
			{ renderToggle( { isOpen: true, onToggle: () => {} } ) }
			{ renderContent( { onClose: () => {} } ) }
		</div>
	),
	MenuGroup: ( { children } ) => <div>{ children }</div>,
	MenuItem: ( { children, disabled, info, onClick } ) => (
		<button
			type="button"
			role="menuitem"
			disabled={ disabled }
			onClick={ onClick }
		>
			{ children }
			{ info ? <span>{ info }</span> : null }
		</button>
	),
	Notice: ( { children } ) => <div role="alert">{ children }</div>,
	ExternalLink: ( { children, href } ) => <a href={ href }>{ children }</a>,
	SVG: () => null,
	Path: () => null,
} ) );

import AdditionalCollectionProperties from '../../../src/components/AdditionalCollectionProperties';

beforeEach( () => {
	mockFields = {
		detailFields: [ { id: 'field-1', label: 'A' } ],
		allDetailFields: [ { id: 'field-1', label: 'A' } ],
		detailLayoutEntries: undefined,
		isResolving: false,
	};
	mockLayout = {
		propertyFieldsForDisplay: [ { id: 'field-1', label: 'A' } ],
		layoutReorderHandler: jest.fn(),
		layoutVisibilityHandler: jest.fn(),
		isLayoutEditingEnabled: true,
		saveError: null,
		visiblePropertyCount: 1,
		hasLayoutProperties: true,
	};
	mockRowPropertiesProps = undefined;
	mockRowPropertiesCalls = [];
	mockOrigin = null;
	mockCanAdd = false;
	mockAddFormProps = undefined;
	mockNavigate.mockReset();
} );

describe( 'AdditionalCollectionProperties', () => {
	it( 'renders the collection header and an editable RowProperties', () => {
		const isCollectionSaveLocked = jest.fn().mockReturnValue( true );
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				isCollectionSaveLocked={ isCollectionSaveLocked }
				isSaveLocked
				rowId={ 5 }
				row={ {} }
				isLayoutEditing={ true }
			/>
		);

		expect( screen.getByText( 'People' ) ).toBeInTheDocument();
		expect( screen.getByTestId( 'row-properties' ) ).toBeInTheDocument();
		expect( mockRowPropertiesProps.collectionId ).toBe( 7 );
		expect( mockRowPropertiesProps.isLayoutEditing ).toBe( true );
		expect( mockRowPropertiesProps.isSaveLocked ).toBe( true );
		expect( mockRowPropertiesProps.isCollectionSaveLocked ).toBe(
			isCollectionSaveLocked
		);
		expect( typeof mockRowPropertiesProps.onLayoutReorder ).toBe(
			'function'
		);
		expect( typeof mockRowPropertiesProps.onLayoutVisibilityToggle ).toBe(
			'function'
		);
	} );

	it( 'folds under its header and shows the count while folded', () => {
		const onToggleCollapsed = jest.fn();
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				isCollapsed
				onToggleCollapsed={ onToggleCollapsed }
			/>
		);

		expect( screen.queryByTestId( 'row-properties' ) ).toBeNull();
		const toggle = screen.getByRole( 'button', { name: /^People/ } );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.getByLabelText( '1 property' ) ).toBeInTheDocument();

		fireEvent.click( toggle );
		expect( onToggleCollapsed ).toHaveBeenCalledWith( 7 );
	} );

	it( 'ignores its fold on a read-only row', () => {
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				isCollapsed
				isReadOnly
				onToggleCollapsed={ jest.fn() }
			/>
		);

		expect( screen.getByTestId( 'row-properties' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^People/ } )
		).toBeNull();
	} );

	it( 'stays open while customizing the layout', () => {
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				isCollapsed
				isLayoutEditing
				onRemove={ jest.fn() }
				onToggleCollapsed={ jest.fn() }
			/>
		);

		expect( screen.getByTestId( 'row-properties' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^People/ } )
		).toBeNull();
		expect( screen.queryByRole( 'menuitem' ) ).toBeNull();
	} );

	it( 'folds with the block even while customizing the layout', () => {
		const onToggleCollapsed = jest.fn();
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				isBlockCollapsed
				isLayoutEditing
				onToggleCollapsed={ onToggleCollapsed }
			/>
		);

		expect( screen.queryByTestId( 'row-properties' ) ).toBeNull();
		fireEvent.click( screen.getByRole( 'button', { name: /^People/ } ) );
		expect( onToggleCollapsed ).toHaveBeenCalledWith( 7 );
	} );

	it( 'shows the collection glyph when the collection has no icon', () => {
		const { rerender } = render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
			/>
		);

		expect( screen.getByTestId( 'icon' ) ).toHaveAttribute(
			'data-icon',
			JSON.stringify( { type: 'wp', name: 'collection' } )
		);

		rerender(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '🎭' } }
				rowId={ 5 }
				row={ {} }
			/>
		);

		expect( screen.getByTestId( 'icon' ) ).toHaveAttribute(
			'data-icon',
			'🎭'
		);
	} );

	it( 'names the trait by the singular name of its collection', () => {
		render(
			<AdditionalCollectionProperties
				collection={ {
					id: 7,
					title: 'People',
					singular_name: 'Person',
					icon: '',
				} }
				rowId={ 5 }
				row={ {} }
				onRemove={ jest.fn() }
				onToggleCollapsed={ jest.fn() }
			/>
		);

		expect(
			screen.getByRole( 'button', { name: /^Person/ } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Actions for Person' } )
		).toBeInTheDocument();
		expect( screen.queryByText( 'People' ) ).toBeNull();
	} );

	it( 'names the trait by the collection title without a singular name', () => {
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				onRemove={ jest.fn() }
				onToggleCollapsed={ jest.fn() }
			/>
		);

		expect(
			screen.getByRole( 'button', { name: /^People/ } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Actions for People' } )
		).toBeInTheDocument();
	} );

	it( 'removes its trait from the header menu', () => {
		const onRemove = jest.fn();
		const collection = { id: 7, title: 'People', icon: '' };
		render(
			<AdditionalCollectionProperties
				collection={ collection }
				rowId={ 5 }
				row={ {} }
				onRemove={ onRemove }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Remove trait' } )
		);
		expect( onRemove ).toHaveBeenCalledWith( collection );
	} );

	it( 'keeps the last trait with "Remove trait" off and the reason', () => {
		const onRemove = jest.fn();
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				onRemove={ onRemove }
				isLastTrait
			/>
		);

		const remove = screen.getByRole( 'menuitem', {
			name: /Remove trait/,
		} );
		expect( remove ).toBeDisabled();
		expect(
			screen.getByText(
				'This document lives only in its collections, so it keeps at least one trait.'
			)
		).toBeInTheDocument();
		fireEvent.click( remove );
		expect( onRemove ).not.toHaveBeenCalled();
	} );

	it( 'opens the collection of its trait', () => {
		render(
			<AdditionalCollectionProperties
				collection={ {
					id: 7,
					title: 'Notes',
					singular_name: 'Note',
					path: 'notes-7',
					icon: '',
				} }
				rowId={ 5 }
				row={ {} }
			/>
		);

		// Without a way to remove it, the menu still opens the collection.
		expect(
			screen.queryByRole( 'menuitem', { name: /Remove trait/ } )
		).toBeNull();
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Open Notes' } )
		);
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'notes-7' },
		} );
	} );

	it( 'keeps an inherited trait with "Remove trait" off and the trait to remove first', () => {
		const onRemove = jest.fn();
		render(
			<AdditionalCollectionProperties
				collection={ {
					id: 7,
					title: 'Notes',
					singular_name: 'Note',
					path: 'notes-7',
					icon: '',
					inheritedFrom: 'Meeting',
				} }
				rowId={ 5 }
				row={ {} }
				onRemove={ onRemove }
			/>
		);

		expect(
			screen.getByText( 'inherited from Meeting' )
		).toBeInTheDocument();
		const remove = screen.getByRole( 'menuitem', {
			name: /Remove trait/,
		} );
		expect( remove ).toBeDisabled();
		expect(
			screen.getByText( 'Inherited from Meeting. Remove Meeting first.' )
		).toBeInTheDocument();
		fireEvent.click( remove );
		expect( onRemove ).not.toHaveBeenCalled();

		// The menu acts on its own trait only.
		expect(
			screen.getAllByRole( 'menuitem', { name: /^Open / } )
		).toHaveLength( 1 );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Open Notes' } )
		);
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'notes-7' },
		} );
	} );

	it( 'says an inherited trait comes with one the user cannot read', () => {
		render(
			<AdditionalCollectionProperties
				collection={ {
					id: 7,
					title: 'Notes',
					path: 'notes-7',
					icon: '',
					inheritedFrom: '',
				} }
				rowId={ 5 }
				row={ {} }
				onRemove={ jest.fn() }
			/>
		);

		expect(
			screen.getByText( 'Inherited from another trait on this document.' )
		).toBeInTheDocument();
	} );

	it( 'renders nothing while hidden for a membership refresh', () => {
		const { container } = render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				showGroup={ false }
			/>
		);

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'renders nothing until fields resolve', () => {
		mockFields = { ...mockFields, isResolving: true };
		const { container, rerender } = render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
			/>
		);

		expect( container ).toBeEmptyDOMElement();

		mockFields = { ...mockFields, isResolving: false };
		rerender(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
			/>
		);

		expect( screen.getByTestId( 'row-properties' ) ).toBeInTheDocument();
	} );

	it( 'keeps only its header when the collection has no properties of its own', () => {
		mockFields = {
			...mockFields,
			detailFields: [],
			allDetailFields: [ { id: 'title', label: 'Title' } ],
		};
		mockLayout = {
			...mockLayout,
			propertyFieldsForDisplay: [],
			hasLayoutProperties: false,
		};
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'People', icon: '' } }
				rowId={ 5 }
				row={ {} }
				onToggleCollapsed={ jest.fn() }
			/>
		);

		expect( screen.getByText( 'People' ) ).toBeInTheDocument();
		expect( screen.queryByTestId( 'row-properties' ) ).toBeNull();
		// Nothing to fold.
		expect(
			screen.queryByRole( 'button', { name: /^People/ } )
		).toBeNull();
	} );
	describe( 'Add property', () => {
		const author = {
			id: 7,
			title: 'Authors',
			singular_name: 'Author',
			icon: '',
		};
		const renderGroup = ( props = {} ) =>
			render(
				<AdditionalCollectionProperties
					collection={ author }
					rowId={ 5 }
					row={ {} }
					{ ...props }
				/>
			);

		beforeEach( () => {
			mockCanAdd = true;
		} );

		it( 'adds a property to the trait from its header menu', () => {
			renderGroup( { onRemove: jest.fn() } );

			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Add property' } )
			);

			expect( mockAddFormProps.collection ).toBe( author );
		} );

		it( 'offers it on an inherited trait, without "Remove trait"', () => {
			renderGroup( {
				collection: { ...author, inheritedFrom: 'Novelist' },
				onRemove: jest.fn(),
			} );

			expect(
				screen.getByRole( 'menuitem', { name: 'Add property' } )
			).toBeInTheDocument();
			expect(
				screen.queryByRole( 'menuitem', { name: 'Remove trait' } )
			).toBeNull();
		} );

		it( 'is not offered when the trait can’t take a property', () => {
			mockCanAdd = false;
			renderGroup( { onRemove: jest.fn() } );

			expect(
				screen.queryByRole( 'menuitem', { name: 'Add property' } )
			).toBeNull();
		} );

		it( 'is not offered while customizing the layout', () => {
			renderGroup( { isLayoutEditing: true } );

			expect(
				screen.queryByRole( 'menuitem', { name: 'Add property' } )
			).toBeNull();
		} );
	} );

	it( 'keeps what a source fills in apart from properties added to its trait', () => {
		mockOrigin = {
			type: 'github-issues',
			name: 'GitHub',
			url: 'https://github.com/o/r/issues/1',
			gone: false,
		};
		mockLayout.isLayoutEditingEnabled = false;
		mockLayout.propertyFieldsForDisplay = [
			{ id: 'field-1', label: 'State', cortextSynced: true },
			{ id: 'field-2', label: 'Priority' },
		];
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'o/r', source: mockOrigin } }
				onRemove={ () => {} }
				rowId={ 5 }
			/>
		);

		const [ synced, own ] = mockRowPropertiesCalls;
		expect( synced.fields.map( ( { id } ) => id ) ).toEqual( [
			'field-1',
		] );
		expect( synced.foldsEmpty ).toBe( true );
		expect( own.fields.map( ( { id } ) => id ) ).toEqual( [ 'field-2' ] );
		expect( own.foldsEmpty ).toBeFalsy();
		expect(
			screen.getByText( 'From GitHub, read only' )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'Edit on GitHub' } )
		).toHaveAttribute( 'href', mockOrigin.url );
		expect( screen.getByText( 'Yours' ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'menuitem', { name: /Remove trait/ } )
		).toBeDisabled();
	} );

	it( 'says a document is gone from its source, without a link there', () => {
		mockOrigin = {
			type: 'github-issues',
			name: 'GitHub',
			url: 'https://github.com/o/r/issues/1',
			gone: true,
		};
		render(
			<AdditionalCollectionProperties
				collection={ { id: 7, title: 'o/r', source: mockOrigin } }
				rowId={ 5 }
			/>
		);

		expect( screen.getByText( 'Gone from GitHub' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'link' ) ).toBeNull();
	} );
} );
