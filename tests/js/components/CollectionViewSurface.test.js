import { act, fireEvent, render, screen } from '@testing-library/react';
import { dispatch, select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';
import { useState } from '@wordpress/element';

// Stands in for the table: on mount it seeds the columns of a view that has
// none, the way CollectionDataViews does once properties resolve.
jest.mock( '../../../src/components/CollectionDataViews', () => {
	const { useEffect: useMountEffect } = require( '@wordpress/element' );
	function MockCollectionDataViews( { header, view, onChangeView } ) {
		useMountEffect( () => {
			if ( view.fields.length === 0 ) {
				onChangeView( { ...view, fields: [ 'title', 'field-11' ] } );
			}
		}, [] );
		return <div>{ header }</div>;
	}
	return { __esModule: true, default: MockCollectionDataViews };
} );

jest.mock( '../../../src/components/CollectionFieldsContext', () => ( {
	useCollectionFieldsContext: jest.fn(),
} ) );

import { useCollectionFieldsContext } from '../../../src/components/CollectionFieldsContext';
import CollectionViewSurface from '../../../src/components/CollectionViewSurface';
import {
	createDefaultView,
	getActiveView,
} from '../../../src/components/collectionViewConfig';
import { ACTIVE_VIEWS_KEY } from '../../../src/hooks/useActiveViewSlug';

const COLLECTION_PAGE = '/?page=cortext&p=/books-7';

function latestSnackbar() {
	return select( noticesStore ).getNotices().at( -1 )?.content;
}

function tab( name ) {
	return screen.getByRole( 'tab', { name, exact: true } );
}

beforeEach( () => {
	window.localStorage.clear();
	window.history.replaceState( null, '', '/' );
	useCollectionFieldsContext.mockReturnValue( {
		fields: [],
		isResolving: true,
		fieldsResolved: false,
	} );
} );

const viewConfig = {
	view_list: [
		{
			slug: 'default',
			title: 'Peek',
			view: createDefaultView( { fields: [ 'title' ] } ),
		},
		{
			slug: 'view-1',
			title: 'Focus',
			view: createDefaultView( { fields: [ 'title' ] } ),
		},
	],
};

function renderSurface( props = {} ) {
	const onChangeViewConfig = jest.fn();
	render(
		<CollectionViewSurface
			collectionId={ 7 }
			viewConfig={ viewConfig }
			onChangeViewConfig={ onChangeViewConfig }
			{ ...props }
		/>
	);
	return onChangeViewConfig;
}

describe( 'CollectionViewSurface', () => {
	it( 'offers the view list controls by default', async () => {
		renderSurface();

		expect(
			screen.getByRole( 'button', { name: 'New view' } )
		).toBeInTheDocument();
		await act( async () => fireEvent.click( tab( 'Peek' ) ) );
		expect(
			screen.getByRole( 'menuitem', { name: 'Rename' } )
		).toBeInTheDocument();
	} );

	it( 'hides the view list controls when read only but still switches views', () => {
		renderSurface( { isReadOnly: true } );

		expect(
			screen.queryByRole( 'button', { name: 'New view' } )
		).not.toBeInTheDocument();
		fireEvent.click( tab( 'Peek' ) );
		expect(
			screen.queryByRole( 'menuitem', { name: 'Rename' } )
		).not.toBeInTheDocument();

		fireEvent.click( tab( 'Focus' ) );

		expect( tab( 'Focus' ) ).toHaveAttribute( 'aria-selected', 'true' );
	} );

	it( 'switches views without saving them', () => {
		const onChangeViewConfig = renderSurface();

		fireEvent.click( tab( 'Focus' ) );

		expect( tab( 'Focus' ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( onChangeViewConfig ).not.toHaveBeenCalled();
		expect( window.location.search ).toBe( '' );
	} );

	it( 'keeps the view on screen in the address of a collection page', () => {
		window.history.replaceState( null, '', COLLECTION_PAGE );
		renderSurface( { isCollectionPage: true } );

		fireEvent.click( tab( 'Focus' ) );

		expect(
			new URL( window.location.href ).searchParams.get( 'view' )
		).toBe( 'view-1' );
		expect(
			JSON.parse( window.localStorage.getItem( ACTIVE_VIEWS_KEY ) )
		).toEqual( { 7: 'view-1' } );
	} );

	it( 'opens the view in the address, then the one shown last', () => {
		window.history.replaceState(
			null,
			'',
			`${ COLLECTION_PAGE }&view=view-1`
		);
		const { unmount } = render(
			<CollectionViewSurface
				collectionId={ 7 }
				viewConfig={ viewConfig }
				isCollectionPage
			/>
		);
		expect( tab( 'Focus' ) ).toHaveAttribute( 'aria-selected', 'true' );
		unmount();

		window.history.replaceState( null, '', COLLECTION_PAGE );
		window.localStorage.setItem(
			ACTIVE_VIEWS_KEY,
			JSON.stringify( { 7: 'view-1' } )
		);
		render(
			<CollectionViewSurface
				collectionId={ 7 }
				viewConfig={ viewConfig }
				isCollectionPage
			/>
		);
		expect( tab( 'Focus' ) ).toHaveAttribute( 'aria-selected', 'true' );
	} );

	it.each( [
		[ 'a new collection without a slug yet', '/?page=cortext&p=/7' ],
		[ 'an archived collection', '/?page=cortext&p=/archived/7' ],
	] )( 'keeps the view in the address of %s', ( label, address ) => {
		window.history.replaceState( null, '', address );
		renderSurface( { isCollectionPage: true } );

		fireEvent.click( tab( 'Focus' ) );

		expect(
			new URL( window.location.href ).searchParams.get( 'view' )
		).toBe( 'view-1' );
	} );

	it( 'keeps the view on screen when it moves before anyone picks one', async () => {
		function Harness() {
			const [ config, setConfig ] = useState( viewConfig );
			return (
				<CollectionViewSurface
					collectionId={ 7 }
					viewConfig={ config }
					onChangeViewConfig={ setConfig }
				/>
			);
		}
		render( <Harness /> );

		await act( async () => fireEvent.click( tab( 'Peek' ) ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Move right' } )
		);

		expect( tab( 'Peek' ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect(
			screen.getAllByRole( 'tab' ).map( ( item ) => item.textContent )
		).toEqual( [ 'Focus', 'Peek' ] );
	} );

	it( 'opens on the first view when the remembered one is gone', () => {
		window.history.replaceState( null, '', COLLECTION_PAGE );
		window.localStorage.setItem(
			ACTIVE_VIEWS_KEY,
			JSON.stringify( { 7: 'view-9' } )
		);
		renderSurface( { isCollectionPage: true } );

		expect( tab( 'Peek' ) ).toHaveAttribute( 'aria-selected', 'true' );
	} );

	it( 'leaves the address alone when the collection opens in a peek', async () => {
		const pagePeekedFrom = '/?page=cortext&p=/notes-12&view=view-1';
		window.history.replaceState( null, '', pagePeekedFrom );
		renderSurface( { isCollectionPage: true } );

		expect( tab( 'Peek' ) ).toHaveAttribute( 'aria-selected', 'true' );
		fireEvent.click( tab( 'Focus' ) );
		await act( async () => fireEvent.click( tab( 'Focus' ) ) );

		expect( window.location.pathname + window.location.search ).toBe(
			pagePeekedFrom
		);
		expect(
			screen.queryByRole( 'menuitem', { name: 'Copy link' } )
		).not.toBeInTheDocument();
	} );

	it( 'copies a link that opens the view', async () => {
		const writeText = jest.fn().mockResolvedValue();
		Object.defineProperty( window.navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		} );
		window.history.replaceState( null, '', COLLECTION_PAGE );
		renderSurface( { isCollectionPage: true } );

		fireEvent.click( tab( 'Focus' ) );
		await act( async () => fireEvent.click( tab( 'Focus' ) ) );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Copy link' } )
			)
		);

		expect(
			new URL( writeText.mock.calls[ 0 ][ 0 ] ).searchParams.get( 'view' )
		).toBe( 'view-1' );
		expect( latestSnackbar() ).toBe( 'Link copied.' );

		writeText.mockRejectedValue( new Error( 'Not allowed' ) );
		await act( async () => fireEvent.click( tab( 'Focus' ) ) );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'menuitem', { name: 'Copy link' } )
			)
		);
		expect( latestSnackbar() ).toBe( "Couldn't copy the link." );
	} );

	it( 'focuses the tab of a view just added, duplicated or left after deleting', async () => {
		function Harness() {
			const [ config, setConfig ] = useState( viewConfig );
			return (
				<CollectionViewSurface
					collectionId={ 7 }
					viewConfig={ config }
					onChangeViewConfig={ setConfig }
				/>
			);
		}
		render( <Harness /> );
		const click = ( role, name ) =>
			act( async () =>
				fireEvent.click( screen.getByRole( role, { name } ) )
			);

		await click( 'button', 'New view' );
		await click( 'button', 'Grid' );
		expect( tab( 'Grid' ) ).toHaveFocus();

		await click( 'tab', 'Grid' );
		await click( 'menuitem', 'Duplicate' );
		const copy = screen.getByRole( 'tab', { selected: true } );
		expect( copy ).not.toBe( tab( 'Grid' ) );
		expect( copy ).toHaveFocus();

		await act( async () => fireEvent.click( copy ) );
		await click( 'menuitem', 'Delete' );
		expect( tab( 'Grid' ) ).toHaveFocus();
	} );

	it( 'offers to undo deleting a view', async () => {
		let saved = null;
		function Harness() {
			const [ config, setConfig ] = useState( viewConfig );
			return (
				<CollectionViewSurface
					collectionId={ 7 }
					viewConfig={ config }
					onChangeViewConfig={ ( next ) => {
						saved = next;
						setConfig( next );
					} }
				/>
			);
		}
		render( <Harness /> );

		await act( async () => fireEvent.click( tab( 'Peek' ) ) );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Delete' } ) );

		expect( saved.view_list.map( ( entry ) => entry.title ) ).toEqual( [
			'Focus',
		] );
		const notice = select( noticesStore )
			.getNotices()
			.find( ( { id } ) => id === 'cortext-collection-view-deleted' );
		expect( notice.content ).toBe( '“Peek” deleted.' );

		// A change made while the snackbar shows stays after the undo.
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New view' } )
			)
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Grid' } ) );
		act( () => notice.actions[ 0 ].onClick() );

		expect( saved.view_list.map( ( entry ) => entry.title ) ).toEqual( [
			'Peek',
			'Focus',
			'Grid',
		] );
		expect( saved ).not.toHaveProperty( 'active_view' );
		expect( tab( 'Peek' ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( tab( 'Peek' ) ).toHaveFocus();
		dispatch( noticesStore ).removeNotice( notice.id );
	} );

	it( 'keeps a card preview that uses a files property', () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					id: 'field-9',
					label: 'Scans',
					type: 'text',
					cortextFieldType: 'files',
					editable: true,
				},
			],
			isResolving: false,
			fieldsResolved: true,
		} );
		const onChangeViewConfig = jest.fn();

		render(
			<CollectionViewSurface
				collectionId={ 7 }
				viewConfig={ {
					view_list: [
						{
							slug: 'default',
							title: 'Grid',
							view: createDefaultView( {
								type: 'grid',
								fields: [ 'title' ],
								mediaField: 'preview-field-9',
							} ),
						},
					],
				} }
				onChangeViewConfig={ onChangeViewConfig }
			/>
		);

		const saved = onChangeViewConfig.mock.calls.map(
			( [ config ] ) => getActiveView( config ).mediaField
		);
		expect( saved ).not.toContain( undefined );
	} );

	it( 'keeps every change made while mounting', () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [ { id: 'field-11', type: 'text', editable: true } ],
			isResolving: false,
			fieldsResolved: true,
		} );
		let saved = null;
		function Harness() {
			const [ config, setConfig ] = useState( {
				view_list: [
					{
						slug: 'default',
						title: 'Table',
						view: createDefaultView( {
							sort: { field: 'field-deleted', direction: 'asc' },
						} ),
					},
				],
			} );
			return (
				<CollectionViewSurface
					collectionId={ 7 }
					viewConfig={ config }
					onChangeViewConfig={ ( next ) => {
						saved = next;
						setConfig( next );
					} }
				/>
			);
		}

		render( <Harness /> );

		const view = getActiveView( saved );
		expect( view.fields ).toEqual( [ 'title', 'field-11' ] );
		expect( view.sort ).toBeNull();
	} );

	it( 'offers the other version of a view changed on both sides', () => {
		const other = {
			slug: 'default',
			title: 'Peek',
			view: createDefaultView( { fields: [ 'title', 'field-9' ] } ),
		};
		const onChangeViewConfig = renderSurface( {
			merge: {
				renamed: {},
				overwritten: [ other ],
				restored: [],
				kept: [],
			},
		} );

		expect( latestSnackbar() ).toBe(
			'“Peek” was also changed somewhere else. Your version was kept.'
		);
		act( () =>
			select( noticesStore ).getNotices().at( -1 ).actions[ 0 ].onClick()
		);
		expect(
			onChangeViewConfig.mock.calls.at( -1 )[ 0 ].view_list[ 0 ].view
				.fields
		).toEqual( [ 'title', 'field-9' ] );
	} );

	it( 'follows a view added here to the slug it ended up with', () => {
		window.history.replaceState(
			null,
			'',
			`${ COLLECTION_PAGE }&view=default`
		);
		renderSurface( {
			isCollectionPage: true,
			merge: {
				renamed: { default: 'view-1' },
				overwritten: [],
				restored: [],
				kept: [],
			},
		} );

		expect( tab( 'Focus' ) ).toHaveAttribute( 'aria-selected', 'true' );
	} );
} );
