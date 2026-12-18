import { act, fireEvent, render, screen } from '@testing-library/react';

const mockRequestFromActivation = jest.fn();

jest.mock( '../../../src/components/SurfaceFocusContext', () => ( {
	useSurfaceFocusIntent: () => ( {
		requestFromActivation: mockRequestFromActivation,
	} ),
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	useEntityRecord: jest.fn().mockReturnValue( { record: null } ),
} ) );

import SidebarFavorites, {
	moveFavorite,
	resolveFavoriteItems,
} from '../../../src/components/SidebarFavorites';
import { favoriteKey } from '../../../src/documents';

function renderFavorites( props = {} ) {
	return render(
		<SidebarFavorites
			favorites={ [] }
			pages={ [] }
			collections={ [] }
			isResolving={ false }
			isResolvingItems={ false }
			isDisabled={ false }
			onSelect={ jest.fn( () => false ) }
			onRemove={ jest.fn() }
			onReorder={ jest.fn() }
			{ ...props }
		/>
	);
}

afterEach( () => {
	jest.useRealTimers();
} );

beforeEach( () => {
	mockRequestFromActivation.mockReset();
} );

describe( 'SidebarFavorites helpers', () => {
	it( 'renders an inline empty state when there are no favorites', () => {
		renderFavorites();

		expect(
			screen.getByText(
				'Use “Add to favorites” on any document to keep it here.'
			)
		).toBeInTheDocument();
	} );

	it( 'builds stable favorite keys from id alone', () => {
		expect( favoriteKey( { id: 12 } ) ).toBe( 'favorite:12' );
		expect( favoriteKey( { id: '9' } ) ).toBe( 'favorite:9' );
	} );

	it( 'moves favorites by sortable id', () => {
		const favorites = [ { id: 1 }, { id: 2 }, { id: 3 } ];

		expect( moveFavorite( favorites, 'favorite:3', 'favorite:1' ) ).toEqual(
			[ { id: 3 }, { id: 1 }, { id: 2 } ]
		);
	} );

	it( 'returns the same list for no-op or unknown moves', () => {
		const favorites = [ { id: 1 } ];

		expect( moveFavorite( favorites, 'favorite:1', 'favorite:1' ) ).toBe(
			favorites
		);
		expect( moveFavorite( favorites, 'favorite:1', 'favorite:999' ) ).toBe(
			favorites
		);
	} );

	it( 'shows a preserved favorite again when it is no longer archived', () => {
		const favorite = { id: 1 };
		const pages = [
			{
				id: 1,
				slug: 'notes',
				title: { rendered: 'Notes', raw: 'Notes' },
			},
		];
		const { rerender } = renderFavorites( {
			favorites: [ favorite ],
			pages,
			hiddenDocumentIds: new Set( [ 1 ] ),
		} );

		expect( screen.queryByText( 'Notes' ) ).not.toBeInTheDocument();

		rerender(
			<SidebarFavorites
				favorites={ [ favorite ] }
				hiddenDocumentIds={ new Set() }
				pages={ pages }
				collections={ [] }
				isResolving={ false }
				isResolvingItems={ false }
				isDisabled={ false }
				onSelect={ jest.fn( () => false ) }
				onRemove={ jest.fn() }
				onReorder={ jest.fn() }
			/>
		);

		expect( screen.getByText( 'Notes' ) ).toBeInTheDocument();
	} );

	it( 'resolves page and collection favorites from loaded records', () => {
		const items = resolveFavoriteItems(
			[
				{ id: 1, path: 'old-1' },
				{ id: 2, path: 'old-2' },
			],
			[
				{
					id: 1,
					type: 'crtxt_document',
					slug: 'hello',
					title: { rendered: 'Hello', raw: 'Hello' },
					crtxt_trait: [],
				},
			],
			[
				{
					id: 2,
					type: 'crtxt_document',
					slug: 'books',
					title: { rendered: 'Books', raw: 'Books' },
					meta: { cortext_fields: [ 7 ] },
				},
			]
		);

		expect( items ).toMatchObject( [
			{
				id: 1,
				title: 'Hello',
				path: 'hello-1',
				sortableId: 'favorite:1',
			},
			{
				id: 2,
				title: 'Books',
				path: 'books-2',
				sortableId: 'favorite:2',
			},
		] );
	} );

	it( 'resolves a collection favorite from the collections list fields', () => {
		const items = resolveFavoriteItems(
			[ { id: 2, path: 'old-2', icon: 'stale' } ],
			[],
			[
				{
					id: 2,
					parent: 0,
					slug: 'books',
					title: { rendered: 'Books', raw: 'Books' },
					meta: { cortext_document_icon: 'library' },
					cortext_defines_trait: true,
					crtxt_trait: [],
				},
			]
		);

		expect( items ).toMatchObject( [
			{
				id: 2,
				title: 'Books',
				path: 'books-2',
				icon: 'library',
			},
		] );
	} );

	it( 'uses stored paths when sidebar records are missing', () => {
		const favorites = [
			{
				id: 1,
				title: 'Stored Notes',
				path: 'old-1',
				icon: 'notebook',
			},
		];

		expect( resolveFavoriteItems( favorites, [], [] ) ).toMatchObject( [
			{
				id: 1,
				title: 'Stored Notes',
				path: 'old-1',
				icon: 'notebook',
			},
		] );
	} );

	it( 'uses stored collection titles when sidebar records are missing', () => {
		expect(
			resolveFavoriteItems(
				[
					{
						id: 2,
						title: 'Stored Books',
						path: 'books-2',
					},
				],
				[],
				[]
			)
		).toMatchObject( [
			{
				id: 2,
				title: 'Stored Books',
				path: 'books-2',
			},
		] );
	} );

	it( 'drops missing favorites without a stored path', () => {
		expect( resolveFavoriteItems( [ { id: 1 } ], [], [] ) ).toEqual( [] );
	} );

	it( 'keeps a re-added favorite visible after the removal timer fires', () => {
		jest.useFakeTimers();
		const favorite = { id: 1, path: 'notes-1' };
		const pages = [
			{
				id: 1,
				slug: 'notes',
				title: { rendered: 'Notes', raw: 'Notes' },
			},
		];
		const { rerender } = renderFavorites( {
			favorites: [ favorite ],
			pages,
		} );

		expect( screen.getByText( 'Notes' ) ).toBeInTheDocument();

		rerender(
			<SidebarFavorites
				favorites={ [] }
				pages={ pages }
				collections={ [] }
				isResolving={ false }
				isResolvingItems={ false }
				isDisabled={ false }
				onSelect={ jest.fn( () => false ) }
				onRemove={ jest.fn() }
				onReorder={ jest.fn() }
			/>
		);
		rerender(
			<SidebarFavorites
				favorites={ [ favorite ] }
				pages={ pages }
				collections={ [] }
				isResolving={ false }
				isResolvingItems={ false }
				isDisabled={ false }
				onSelect={ jest.fn( () => false ) }
				onRemove={ jest.fn() }
				onReorder={ jest.fn() }
			/>
		);

		act( () => {
			jest.advanceTimersByTime( 151 );
		} );

		expect( screen.getByText( 'Notes' ) ).toBeInTheDocument();
	} );

	it( 'does not mark initially loaded favorites as newly added', () => {
		const favorite = { id: 1 };
		const pages = [
			{
				id: 1,
				slug: 'notes',
				title: { rendered: 'Notes', raw: 'Notes' },
			},
		];
		const { rerender } = renderFavorites( {
			favorites: [],
			pages,
			isResolving: true,
		} );

		rerender(
			<SidebarFavorites
				favorites={ [ favorite ] }
				pages={ pages }
				collections={ [] }
				isResolving={ false }
				isResolvingItems={ false }
				isDisabled={ false }
				onSelect={ jest.fn( () => false ) }
				onRemove={ jest.fn() }
				onReorder={ jest.fn() }
			/>
		);

		expect(
			screen
				.getByText( 'Notes' )
				.closest( '.cortext-sidebar__favorite-row' )
		).not.toHaveClass( 'is-added' );
	} );

	it( 'marks favorites added after initial load as newly added', () => {
		const notes = { id: 1 };
		const tasks = { id: 2 };
		const pages = [
			{
				id: 1,
				slug: 'notes',
				title: { rendered: 'Notes', raw: 'Notes' },
			},
			{
				id: 2,
				slug: 'tasks',
				title: { rendered: 'Tasks', raw: 'Tasks' },
			},
		];
		const { rerender } = renderFavorites( {
			favorites: [ notes ],
			pages,
		} );

		rerender(
			<SidebarFavorites
				favorites={ [ notes, tasks ] }
				pages={ pages }
				collections={ [] }
				isResolving={ false }
				isResolvingItems={ false }
				isDisabled={ false }
				onSelect={ jest.fn( () => false ) }
				onRemove={ jest.fn() }
				onReorder={ jest.fn() }
			/>
		);

		expect(
			screen
				.getByText( 'Tasks' )
				.closest( '.cortext-sidebar__favorite-row' )
		).toHaveClass( 'is-added' );
	} );

	it( 'keeps the empty state when favorites is empty and sidebar records re-resolve', () => {
		const { container, rerender } = renderFavorites();

		expect(
			screen.getByText(
				'Use “Add to favorites” on any document to keep it here.'
			)
		).toBeInTheDocument();

		rerender(
			<SidebarFavorites
				favorites={ [] }
				pages={ [] }
				collections={ [] }
				isResolving={ false }
				isResolvingItems
				isDisabled={ false }
				onSelect={ jest.fn( () => false ) }
				onRemove={ jest.fn() }
				onReorder={ jest.fn() }
			/>
		);

		expect(
			screen.getByText(
				'Use “Add to favorites” on any document to keep it here.'
			)
		).toBeInTheDocument();
		expect(
			container.querySelector( '.cortext-sidebar__loading' )
		).toBeNull();
	} );

	it( 'requests canvas focus without blurring the selected favorite', () => {
		const onSelect = jest.fn( () => false );
		const blurSpy = jest.spyOn( window.HTMLElement.prototype, 'blur' );
		const { container } = renderFavorites( {
			favorites: [ { id: 1 } ],
			pages: [
				{
					id: 1,
					slug: 'notes',
					title: { rendered: 'Notes', raw: 'Notes' },
				},
			],
			onSelect,
		} );
		const button = container.querySelector(
			'.cortext-sidebar__favorite-title'
		);

		button.focus();
		fireEvent.click( button, { detail: 0 } );

		expect( mockRequestFromActivation ).toHaveBeenCalledWith(
			expect.objectContaining( { detail: 0 } ),
			1
		);
		expect( onSelect ).toHaveBeenCalled();
		expect( blurSpy ).not.toHaveBeenCalled();
		blurSpy.mockRestore();
	} );

	it( 'lets unrelated shortcuts bubble from a favorite title', () => {
		const { container } = renderFavorites( {
			favorites: [ { id: 1 } ],
			pages: [
				{
					id: 1,
					slug: 'notes',
					title: { rendered: 'Notes', raw: 'Notes' },
				},
			],
		} );
		const keyDown = jest.fn();
		container.addEventListener( 'keydown', keyDown );

		fireEvent.keyDown(
			container.querySelector( '.cortext-sidebar__favorite-title' ),
			{ key: '\\', metaKey: true }
		);

		expect( keyDown ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'still blurs a favorite after pointer activation', () => {
		const onSelect = jest.fn( () => false );
		const blurSpy = jest
			.spyOn( window.HTMLElement.prototype, 'blur' )
			.mockImplementation( () => {} );
		const { container } = renderFavorites( {
			favorites: [ { id: 1 } ],
			pages: [
				{
					id: 1,
					slug: 'notes',
					title: { rendered: 'Notes', raw: 'Notes' },
				},
			],
			onSelect,
		} );

		const button = container.querySelector(
			'.cortext-sidebar__favorite-title'
		);
		fireEvent.click( button, { detail: 1 } );

		expect( mockRequestFromActivation ).toHaveBeenCalledWith(
			expect.objectContaining( { detail: 1 } ),
			1
		);
		expect( onSelect ).toHaveBeenCalled();
		expect( blurSpy ).toHaveBeenCalled();
		blurSpy.mockRestore();
	} );
} );

describe( 'SidebarFavorites keyboard moves', () => {
	const pages = [ 1, 2 ].map( ( id ) => ( {
		id,
		slug: `page-${ id }`,
		title: { rendered: `Page ${ id }`, raw: `Page ${ id }` },
	} ) );

	it( 'picks a favorite up with the keyboard, leaving its outline in place', async () => {
		const { container } = renderFavorites( {
			favorites: [ { id: 1 }, { id: 2 } ],
			pages,
		} );
		const row = container.querySelector(
			'[data-favorite-key="favorite:1"] .cortext-sidebar__row'
		);

		await act( async () => {
			row.focus();
			fireEvent.keyDown( row, { code: 'Space', key: ' ' } );
			// The drag listens for its next keys once it has started.
			await new Promise( ( resolve ) => setTimeout( resolve ) );
		} );

		expect( row ).toHaveClass( 'cortext-drop-placeholder' );
		expect(
			container.querySelector(
				'.cortext-drag-lift .cortext-sidebar__drag-copy'
			)
		).toHaveTextContent( 'Page 1' );

		await act( async () => {
			fireEvent.keyDown( row, { code: 'Escape', key: 'Escape' } );
			await new Promise( ( resolve ) => setTimeout( resolve, 200 ) );
		} );

		expect( row ).not.toHaveClass( 'cortext-drop-placeholder' );
	} );
} );
