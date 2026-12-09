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

beforeEach( () => {
	useCollectionFieldsContext.mockReturnValue( {
		fields: [],
		isResolving: true,
		fieldsResolved: false,
	} );
} );

const viewConfig = {
	active_view: 'default',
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
	it( 'offers the view list controls by default', () => {
		renderSurface();

		expect(
			screen.getByRole( 'button', { name: 'New view' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Actions for Peek' } )
		).toBeInTheDocument();
	} );

	it( 'hides the view list controls when read only but still switches views', () => {
		const onChangeViewConfig = renderSurface( { isReadOnly: true } );

		expect(
			screen.queryByRole( 'button', { name: 'New view' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Actions for Peek' } )
		).not.toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Focus', exact: true } )
		);

		expect( onChangeViewConfig ).toHaveBeenCalledWith(
			expect.objectContaining( { active_view: 'view-1' } )
		);
	} );

	it( 'offers to undo deleting a view', () => {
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

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Actions for Peek' } )
		);
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Delete' } ) );

		expect( saved.view_list.map( ( entry ) => entry.title ) ).toEqual( [
			'Focus',
		] );
		const notice = select( noticesStore )
			.getNotices()
			.find( ( { id } ) => id === 'cortext-collection-view-deleted' );
		expect( notice.content ).toBe( '“Peek” deleted.' );

		// A change made while the snackbar shows stays after the undo.
		fireEvent.click( screen.getByRole( 'button', { name: 'New view' } ) );
		act( () => notice.actions[ 0 ].onClick() );

		expect( saved.view_list.map( ( entry ) => entry.title ) ).toEqual( [
			'Peek',
			'Focus',
			'View',
		] );
		expect( saved.active_view ).toBe( 'default' );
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
					active_view: 'default',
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
				active_view: 'default',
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
} );
