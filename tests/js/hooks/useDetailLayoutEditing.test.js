import { act, renderHook, waitFor } from '@testing-library/react';
import {
	RegistryProvider,
	createReduxStore,
	createRegistry,
	useSelect,
} from '@wordpress/data';

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );

jest.mock( '../../../src/components/RowProperties', () => ( {
	__esModule: true,
	HIDDEN_PROPERTIES_DROP_TARGET: 'hidden-properties',
} ) );

jest.mock( '../../../src/components/dataViewColumns', () => ( {
	__esModule: true,
	TITLE_FIELD_ID: 'title',
} ) );

import { normalizeDetailLayout } from '../../../src/hooks/detailLayout';
import useDetailLayoutEditing from '../../../src/hooks/useDetailLayoutEditing';

const fields = [
	{ id: 'field-1', label: 'Status' },
	{ id: 'field-2', label: 'Owner' },
	{ id: 'field-3', label: 'Country' },
	{ id: 'field-4', label: 'Year' },
];

// Writes a layout as its property numbers, with a minus on the hidden ones.
function layoutOf( text ) {
	return {
		fields: text.split( ' ' ).map( ( item ) => ( {
			field: `field-${ item.replace( '-', '' ) }`,
			visible: ! item.startsWith( '-' ),
		} ) ),
	};
}

function textOf( { fields: entries } ) {
	return entries
		.map(
			( { field, visible } ) =>
				( visible ? '' : '-' ) + field.replace( 'field-', '' )
		)
		.join( ' ' );
}

// A server that keeps the layout the way the REST endpoint does.
function fakeServer( text ) {
	const server = {
		layout: layoutOf( text ),
		saves: 0,
		// Runs before each save, to make it wait or fail.
		beforeSave: async () => {},
		async save( data ) {
			server.saves += 1;
			await server.beforeSave();
			if (
				JSON.stringify( data.cortext_detail_layout_from ) !==
				JSON.stringify( server.layout )
			) {
				throw {
					code: 'cortext_detail_layout_changed',
					message: 'They changed somewhere else.',
					data: { status: 409, layout: server.layout },
				};
			}
			server.layout = data.meta.cortext_detail_layout;
			return server.layout;
		},
	};
	return server;
}

// Opens one of the collection's documents in a browser of its own.
function openSession(
	server,
	{ canEdit = true, isLayoutEditing = true } = {}
) {
	const registry = createRegistry();
	registry.register(
		createReduxStore( 'core', {
			reducer: ( state = { layout: server.layout }, action ) =>
				action.type === 'RECEIVE' ? { layout: action.layout } : state,
			actions: {
				saveEntityRecord:
					( kind, name, data ) =>
					async ( { dispatch } ) => {
						const layout = await server.save( data );
						dispatch( { type: 'RECEIVE', layout } );
					},
			},
			selectors: {
				getEntityRecord: ( { layout } ) => layout,
				canUser: () => canEdit,
				isSavingEntityRecord: () => false,
			},
		} )
	);
	const select = registry.select( 'core' );
	jest.spyOn( registry, 'resolveSelect' ).mockReturnValue( {
		getEntityRecord: async () => ( {
			meta: { cortext_detail_layout: select.getEntityRecord() },
		} ),
	} );
	const { result } = renderHook(
		() => {
			const saved = useSelect(
				( pick ) => pick( 'core' ).getEntityRecord(),
				[]
			);
			const layout = normalizeDetailLayout( fields, saved );
			return useDetailLayoutEditing( {
				collectionId: 7,
				fields: layout.fields,
				allFields: layout.allFields,
				detailLayoutEntries: layout.entries,
				rowId: 5,
				isLayoutEditing,
			} );
		},
		{
			wrapper: ( { children } ) => (
				<RegistryProvider value={ registry }>
					{ children }
				</RegistryProvider>
			),
		}
	);
	return {
		result,
		toggle: ( id ) =>
			act( async () =>
				result.current.layoutVisibilityHandler( `field-${ id }` )
			),
		drop: ( id, onId ) =>
			act( async () =>
				result.current.layoutReorderHandler(
					`field-${ id }`,
					`field-${ onId }`
				)
			),
		shown: () =>
			textOf( {
				fields: result.current.propertyFieldsForDisplay.map(
					( { id, cortextDetailVisible } ) => ( {
						field: id,
						visible: cortextDetailVisible !== false,
					} )
				),
			} ),
	};
}

describe( 'useDetailLayoutEditing', () => {
	it( 'saves a visibility toggle with the rest of the layout', async () => {
		const server = fakeServer( '1 2 3 4' );
		const { result, toggle } = openSession( server );
		expect( result.current.visiblePropertyCount ).toBe( 4 );

		await toggle( 1 );

		expect( result.current.visiblePropertyCount ).toBe( 3 );
		expect( textOf( server.layout ) ).toBe( '-1 2 3 4' );
	} );

	it( 'saves changes made during a save after it', async () => {
		const server = fakeServer( '1 2 3 4' );
		let answer;
		server.beforeSave = () => new Promise( ( done ) => ( answer = done ) );
		const { toggle, shown } = openSession( server );

		await toggle( 1 );
		await toggle( 2 );
		await toggle( 1 );
		expect( shown() ).toBe( '1 3 4 -2' );
		expect( server.saves ).toBe( 1 );

		server.beforeSave = async () => {};
		await act( async () => answer() );

		await waitFor( () =>
			expect( textOf( server.layout ) ).toBe( '1 -2 3 4' )
		);
		expect( server.saves ).toBe( 3 );
		expect( shown() ).toBe( '1 3 4 -2' );
	} );

	it( 'keeps what two sessions hide', async () => {
		const server = fakeServer( '1 2 3 4' );
		const [ first, second ] = [
			openSession( server ),
			openSession( server ),
		];

		await first.toggle( 3 );
		await second.toggle( 4 );

		expect( textOf( server.layout ) ).toBe( '1 2 -3 -4' );
		expect( second.shown() ).toBe( '1 2 -3 -4' );
	} );

	it( 'keeps the order one session gives and what the other hides', async () => {
		const server = fakeServer( '1 2 3 4' );
		const [ first, second ] = [
			openSession( server ),
			openSession( server ),
		];

		await first.toggle( 3 );
		await second.drop( 4, 1 );

		expect( textOf( server.layout ) ).toBe( '4 1 2 -3' );
	} );

	it( 'keeps what two sessions move', async () => {
		const server = fakeServer( '1 2 3 4' );
		const [ first, second ] = [
			openSession( server ),
			openSession( server ),
		];

		await first.drop( 2, 1 );
		await second.drop( 4, 3 );

		expect( textOf( server.layout ) ).toBe( '2 1 4 3' );
	} );

	it.each( [ true, false ] )(
		'moves a property onto one just hidden somewhere else (customizing: %s)',
		async ( isLayoutEditing ) => {
			const server = fakeServer( '1 2 3 4' );
			const first = openSession( server );
			const second = openSession( server, { isLayoutEditing } );

			await first.toggle( 2 );
			await second.drop( 4, 2 );

			expect( textOf( server.layout ) ).toBe( '1 4 -2 3' );
		}
	);

	it( 'keeps a property only the other session knows', async () => {
		const server = fakeServer( '1 2 3 4' );
		const { toggle } = openSession( server );
		server.layout = layoutOf( '1 2 3 4 -5' );

		await toggle( 1 );

		expect( textOf( server.layout ) ).toBe( '-1 2 3 4 -5' );
	} );

	it( 'goes back to the saved layout when a save fails', async () => {
		const server = fakeServer( '1 2 3 4' );
		const { result, toggle, shown } = openSession( server );
		server.beforeSave = async () => {
			throw new Error( 'No permission to save.' );
		};

		await toggle( 1 );

		expect( result.current.saveError ).toBe( 'No permission to save.' );
		expect( shown() ).toBe( '1 2 3 4' );
	} );

	it( 'does not expose editing handlers without collection permission', () => {
		const { result } = openSession( fakeServer( '1' ), { canEdit: false } );

		expect( result.current.isLayoutEditingEnabled ).toBe( false );
		expect( result.current.layoutReorderHandler ).toBeUndefined();
		expect( result.current.layoutVisibilityHandler ).toBeUndefined();
	} );

	it( 'counts the properties the group shows', () => {
		const { result, shown } = openSession( fakeServer( '1 -2 -3 -4' ), {
			isLayoutEditing: false,
		} );

		expect( result.current.visiblePropertyCount ).toBe( 1 );
		expect( result.current.hasLayoutProperties ).toBe( true );
		expect( shown() ).toBe( '1' );
	} );
} );
