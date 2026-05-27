import { fireEvent, render, screen } from '@testing-library/react';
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

		fireEvent.click( screen.getByRole( 'tab', { name: 'Focus' } ) );

		expect( onChangeViewConfig ).toHaveBeenCalledWith(
			expect.objectContaining( { active_view: 'view-1' } )
		);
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
