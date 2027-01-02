import { fireEvent, render, screen } from '@testing-library/react';

import { RowMutationContext } from '../../../src/components/EditableCell';
import {
	OpenRowActionContext,
	TITLE_FIELD,
} from '../../../src/components/CollectionDataViewFields';

jest.mock( '../../../src/components/FrozenBadge', () => ( {
	__esModule: true,
	default: ( { frozen } ) => (
		<span data-testid="lock">{ frozen.frozen_at }</span>
	),
} ) );

function renderTitle( item ) {
	return render( TITLE_FIELD.render( { item } ) );
}

describe( 'Title cell lock icon', () => {
	it( 'shows the lock icon for a locked row', () => {
		renderTitle( {
			id: 1,
			title: { raw: 'Roadmap' },
			cortext_frozen: { frozen_at: '2026-11-19T10:00:00' },
		} );

		expect( screen.getByTestId( 'lock' ) ).toHaveTextContent(
			'2026-11-19T10:00:00'
		);
	} );

	it( 'shows no lock icon for an unlocked row', () => {
		renderTitle( { id: 1, title: { raw: 'Roadmap' } } );

		expect( screen.queryByTestId( 'lock' ) ).toBeNull();
	} );
} );

describe( 'Title cell visibility mark', () => {
	const row = {
		id: 1,
		status: 'private',
		title: { raw: 'Moka pot' },
		cortext_public_places: {
			in: [
				{ id: 5, title: 'Gifts', public: true },
				{ id: 6, title: 'Kitchen', public: false },
			],
		},
	};
	const renderIn = ( collectionId ) =>
		render(
			<OpenRowActionContext.Provider value={ { collectionId } }>
				{ TITLE_FIELD.render( { item: row } ) }
			</OpenRowActionContext.Provider>
		);

	it( 'marks a row only where it differs from its collection', () => {
		renderIn( 6 );
		expect( screen.getByText( 'Public through Gifts' ) ).toBeVisible();
	} );

	it( 'leaves a row like its collection unmarked', () => {
		renderIn( 5 );
		expect( screen.queryByText( 'Public through Gifts' ) ).toBeNull();
	} );
} );

describe( 'Title cell sub-items', () => {
	function renderNested( item, subItems ) {
		return render(
			<OpenRowActionContext.Provider
				value={ { enabled: false, showInlineOpen: true, subItems } }
			>
				{ TITLE_FIELD.render( { item } ) }
			</OpenRowActionContext.Provider>
		);
	}

	it( 'opens and closes a row that has sub-items', () => {
		const toggleRow = jest.fn();
		const { rerender } = renderNested(
			{ id: 3, title: { raw: 'Launch' }, child_count: 2 },
			{ depths: new Map(), expandedIds: new Set(), toggleRow }
		);

		const toggle = screen.getByRole( 'button', { name: 'Expand Launch' } );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		fireEvent.click( toggle );
		expect( toggleRow ).toHaveBeenCalledWith( 3 );

		rerender(
			<OpenRowActionContext.Provider
				value={ {
					enabled: false,
					showInlineOpen: true,
					subItems: {
						depths: new Map(),
						expandedIds: new Set( [ 3 ] ),
						toggleRow,
					},
				} }
			>
				{ TITLE_FIELD.render( {
					item: { id: 3, title: { raw: 'Launch' }, child_count: 2 },
				} ) }
			</OpenRowActionContext.Provider>
		);
		expect(
			screen.getByRole( 'button', { name: 'Collapse Launch' } )
		).toHaveAttribute( 'aria-expanded', 'true' );
	} );

	it( 'sets a sub-item in by its depth, with a gap where the toggle would be', () => {
		const { container } = renderNested(
			{ id: 5, title: { raw: 'Draft copy' }, child_count: 0 },
			{
				depths: new Map( [ [ 5, 2 ] ] ),
				expandedIds: new Set(),
				toggleRow: jest.fn(),
			}
		);

		const cell = container.querySelector( '.cortext-title-cell--nested' );
		expect(
			cell.style.getPropertyValue( '--cortext-sub-item-depth' )
		).toBe( '2' );
		// The indentation says nothing to a screen reader.
		expect( screen.getByText( 'Hierarchy level 3' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: /Expand/ } ) ).toBeNull();
		expect(
			container.querySelector(
				'.cortext-title-cell__sub-items-toggle--placeholder'
			)
		).not.toBeNull();
	} );

	it( 'shows no toggle or gap in a view that lists one level', () => {
		const { container } = renderNested(
			{ id: 3, title: { raw: 'Launch' }, child_count: 2 },
			null
		);

		expect(
			container.querySelector( '.cortext-title-cell__sub-items-toggle' )
		).toBeNull();
		expect(
			container.querySelector( '.cortext-title-cell--nested' )
		).toBeNull();
	} );

	it( "says a sub-item's level with its title", () => {
		render(
			<RowMutationContext.Provider
				value={ {
					saveRowField: jest.fn(),
					canEditCells: true,
					layoutType: 'table',
				} }
			>
				<OpenRowActionContext.Provider
					value={ {
						enabled: false,
						showInlineOpen: true,
						subItems: {
							depths: new Map( [ [ 5, 1 ] ] ),
							expandedIds: new Set(),
							toggleRow: jest.fn(),
						},
					} }
				>
					{ TITLE_FIELD.render( {
						item: { id: 5, title: { raw: 'Draft copy' } },
					} ) }
					{ TITLE_FIELD.render( {
						item: { id: 3, title: { raw: 'Launch' } },
					} ) }
				</OpenRowActionContext.Provider>
			</RowMutationContext.Provider>
		);

		const [ subItem, topLevel ] = screen.getAllByRole( 'button', {
			name: 'Title',
		} );
		expect( subItem ).toHaveAccessibleDescription(
			'Draft copy Hierarchy level 2'
		);
		expect( topLevel ).toHaveAccessibleDescription( 'Launch' );
	} );
} );
