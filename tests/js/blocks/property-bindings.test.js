import { act, render } from '@testing-library/react';
import {
	registerBlockBindingsSource,
	registerBlockType,
} from '@wordpress/blocks';
import {
	createReduxStore,
	createRegistry,
	RegistryProvider,
} from '@wordpress/data';

import {
	PROPERTY_BINDINGS_SOURCE,
	PropertyBindingsFields,
	propertyBindingsSource,
} from '../../../src/blocks/property-bindings';
import { selectRowPropertyState } from '../../../src/utils/rowPropertyFields';

// The real package pulls in ESM-only code Jest can't parse; the bindings
// module only reads its store key.
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
// The editor store's revision selectors are private.
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );
jest.mock( '@wordpress/blocks', () => ( {
	...jest.requireActual( '@wordpress/blocks' ),
	registerBlockBindingsSource: jest.fn(),
	unregisterBlockBindingsSource: jest.fn(),
} ) );

const ROW_ID = 7;
const COLLECTION_ID = 3;
const TERM_ID = 30;
const OTHER_COLLECTION_ID = 4;
const OTHER_TERM_ID = 40;

const BLOCK_CLIENT_ID = 'block-1';

// A content attribute read as HTML, like a paragraph's, and a plain one.
registerBlockType( 'cortext-test/bound', {
	apiVersion: 3,
	title: 'Bound',
	category: 'text',
	attributes: {
		content: { type: 'rich-text', source: 'rich-text', selector: 'p' },
		url: { type: 'string' },
	},
	save: () => null,
} );

const fieldRecords = [
	{ id: 11, title: { raw: 'Website' }, meta: { type: 'url' } },
	{
		id: 12,
		title: { raw: 'Pages' },
		meta: { type: 'number', number_format: '{"style":"comma"}' },
	},
	{ id: 13, title: { raw: 'Rating' }, meta: { type: 'number' } },
	{ id: 14, title: { raw: 'Website' }, meta: { type: 'url' } },
	{ id: 15, title: { raw: 'Owner' }, meta: { type: 'person' } },
];

// `otherCollection` is 'readable', 'forbidden' (finished loading without a
// record) or 'loading'.
function makeSelect(
	row,
	{
		otherStatus = 'publish',
		otherCollection = 'readable',
		otherFields = [ 12, 13 ],
		revision = null,
	} = {}
) {
	const terms = {
		[ TERM_ID ]: COLLECTION_ID,
		[ OTHER_TERM_ID ]: OTHER_COLLECTION_ID,
	};
	const collections = {
		[ COLLECTION_ID ]: {
			id: COLLECTION_ID,
			status: 'publish',
			title: { raw: 'Books' },
			meta: {
				cortext_fields: [ 11, 12 ],
				cortext_document_icon: '{"type":"emoji","value":"📚"}',
			},
		},
		[ OTHER_COLLECTION_ID ]: {
			id: OTHER_COLLECTION_ID,
			status: otherStatus,
			title: { raw: 'Films' },
			meta: {
				cortext_fields: otherFields,
				cortext_document_icon: '{"type":"wp","name":"video"}',
			},
		},
	};
	const store = {
		isRevisionsMode: () => Boolean( revision ),
		getCurrentPostId: () => ROW_ID,
		getCurrentRevision: () => revision,
		getBlockName: ( clientId ) =>
			clientId === BLOCK_CLIENT_ID ? 'cortext-test/bound' : null,
		getEditedEntityRecord: ( kind, name, id ) =>
			id === ROW_ID ? row : undefined,
		getEntityRecord: ( kind, name, id ) => {
			if ( kind === 'taxonomy' && terms[ id ] ) {
				return { id, slug: String( terms[ id ] ) };
			}
			if (
				id === OTHER_COLLECTION_ID &&
				otherCollection !== 'readable'
			) {
				return undefined;
			}
			return kind === 'postType' ? collections[ id ] : undefined;
		},
		hasFinishedResolution: ( selector, [ kind, , id ] ) =>
			! (
				kind === 'postType' &&
				id === OTHER_COLLECTION_ID &&
				otherCollection === 'loading'
			),
		getEntityRecords: ( kind, name, query ) =>
			fieldRecords.filter( ( record ) =>
				query.include.includes( record.id )
			),
	};
	return () => store;
}

const context = { postId: ROW_ID, postType: 'crtxt_document' };

describe( 'cortext/property bindings source', () => {
	const row = {
		id: ROW_ID,
		crtxt_trait: [ TERM_ID ],
		meta: { 'field-11': 'https://example.com', 'field-12': 1200 },
		created_by: 'Ada',
	};

	it( 'registers itself', () => {
		expect( registerBlockBindingsSource ).toHaveBeenCalledWith(
			propertyBindingsSource
		);
		expect( propertyBindingsSource.name ).toBe( PROPERTY_BINDINGS_SOURCE );
	} );

	it( 'returns formatted text, and the stored value for link attributes', () => {
		const values = propertyBindingsSource.getValues( {
			select: makeSelect( row ),
			context,
			bindings: {
				content: { args: { key: '12' } },
				url: { args: { key: '11' } },
				text: { args: { key: 'created_by' } },
			},
		} );

		expect( values ).toEqual( {
			content: '1,200',
			url: 'https://example.com',
			text: 'Ada',
		} );
	} );

	it( 'shows the values a previewed revision stored', () => {
		const values = propertyBindingsSource.getValues( {
			select: makeSelect( row, {
				revision: {
					id: 90,
					meta: {
						'field-11': 'https://example.com/old',
						'field-12': 800,
					},
				},
			} ),
			context,
			bindings: {
				content: { args: { key: '12' } },
				url: { args: { key: '11' } },
			},
		} );

		expect( values ).toEqual( {
			content: '800',
			url: 'https://example.com/old',
		} );
	} );

	it( "keeps another document's values while a revision is previewed", () => {
		const values = propertyBindingsSource.getValues( {
			select: makeSelect( row, {
				revision: { id: 90, meta: { 'field-12': 800 } },
			} ),
			context: { ...context, postId: ROW_ID + 1 },
			bindings: { content: { args: { key: '12' } } },
		} );

		expect( values.content ).not.toBe( '800' );
	} );

	it( 'escapes values for attributes read as HTML', () => {
		const values = propertyBindingsSource.getValues( {
			select: makeSelect( {
				...row,
				meta: {
					...row.meta,
					'field-11': 'https://example.com/?a=1&b=<2>',
				},
				created_by: 'Fix <input> focus',
			} ),
			context,
			clientId: BLOCK_CLIENT_ID,
			bindings: {
				content: { args: { key: 'created_by' } },
				url: { args: { key: '11' } },
			},
		} );

		expect( values ).toEqual( {
			content: 'Fix &lt;input> focus',
			url: 'https://example.com/?a=1&b=<2>',
		} );
	} );

	it( 'leaves unknown properties empty', () => {
		const values = propertyBindingsSource.getValues( {
			select: makeSelect( row ),
			context,
			bindings: { content: { args: { key: '99' } } },
		} );

		expect( values ).toEqual( { content: '' } );
	} );

	it( 'lists the row properties, then the system fields', () => {
		const fields = propertyBindingsSource.getFieldsList( {
			select: makeSelect( row ),
			context,
		} );

		expect( fields.map( ( field ) => field.args.key ) ).toEqual( [
			'11',
			'12',
			'created_at',
			'created_by',
			'modified_at',
			'modified_by',
		] );
		expect( fields[ 0 ] ).toEqual( {
			label: 'Website',
			type: 'string',
			args: { key: '11' },
		} );
	} );

	it( 'lists person properties', () => {
		const fields = propertyBindingsSource.getFieldsList( {
			select: makeSelect(
				{ ...row, crtxt_trait: [ TERM_ID, OTHER_TERM_ID ] },
				{ otherFields: [ 15 ] }
			),
			context,
		} );

		expect( fields.map( ( field ) => field.label ) ).toContain( 'Owner' );
	} );

	it( 'lists the properties of every collection the row belongs to', () => {
		const fields = propertyBindingsSource.getFieldsList( {
			select: makeSelect( {
				...row,
				crtxt_trait: [ TERM_ID, OTHER_TERM_ID ],
			} ),
			context,
		} );

		expect(
			fields.map( ( field ) => field.args.key ).slice( 0, 3 )
		).toEqual( [ '11', '12', '13' ] );
	} );

	it( 'leaves out collections that were archived while the row lives on', () => {
		const fields = propertyBindingsSource.getFieldsList( {
			select: makeSelect(
				{ ...row, crtxt_trait: [ TERM_ID, OTHER_TERM_ID ] },
				{ otherStatus: 'crtxt_archived' }
			),
			context,
		} );

		expect( fields.map( ( field ) => field.args.key ) ).not.toContain(
			'13'
		);
	} );

	it( 'names the collection of properties whose names collide', () => {
		const fields = propertyBindingsSource.getFieldsList( {
			select: makeSelect(
				{ ...row, crtxt_trait: [ TERM_ID, OTHER_TERM_ID ] },
				{ otherFields: [ 12, 14 ] }
			),
			context,
		} );

		expect( fields.slice( 0, 3 ).map( ( field ) => field.label ) ).toEqual(
			[ 'Website (📚 Books)', 'Pages', 'Website (Films)' ]
		);
	} );

	it( "skips a collection the user can't read", () => {
		const fields = propertyBindingsSource.getFieldsList( {
			select: makeSelect(
				{ ...row, crtxt_trait: [ TERM_ID, OTHER_TERM_ID ] },
				{ otherCollection: 'forbidden' }
			),
			context,
		} );

		expect(
			fields.map( ( field ) => field.args.key ).slice( 0, 2 )
		).toEqual( [ '11', '12' ] );
		expect( fields.map( ( field ) => field.args.key ) ).not.toContain(
			'13'
		);
	} );

	it( "reports when a collection was left out because the user can't read it", () => {
		const twoCollections = {
			...row,
			crtxt_trait: [ TERM_ID, OTHER_TERM_ID ],
		};

		expect(
			selectRowPropertyState( makeSelect( twoCollections ), ROW_ID )
				.isPartial
		).toBe( false );
		expect(
			selectRowPropertyState(
				makeSelect( twoCollections, { otherCollection: 'forbidden' } ),
				ROW_ID
			).isPartial
		).toBe( true );
	} );

	it( 'waits for every collection to load', () => {
		expect(
			propertyBindingsSource.getFieldsList( {
				select: makeSelect(
					{ ...row, crtxt_trait: [ TERM_ID, OTHER_TERM_ID ] },
					{ otherCollection: 'loading' }
				),
				context,
			} )
		).toEqual( [] );
	} );

	it( 'lists nothing for pages', () => {
		expect(
			propertyBindingsSource.getFieldsList( {
				select: makeSelect( { id: ROW_ID, crtxt_trait: [] } ),
				context,
			} )
		).toEqual( [] );
	} );

	it( 'never lets a bound block edit the property', () => {
		expect( propertyBindingsSource.canUserEditValue() ).toBe( false );
	} );

	it( "keeps the system properties when none of the row's collections can be read", () => {
		const state = selectRowPropertyState(
			makeSelect( { ...row, crtxt_trait: [ 999 ] } ),
			ROW_ID
		);

		expect( state.isPartial ).toBe( true );
		expect( state.fields.map( ( field ) => field.id ) ).toEqual( [
			'created_at',
			'created_by',
			'modified_at',
			'modified_by',
		] );
	} );

	describe( 'in a template', () => {
		const TEMPLATE_ID = 90;
		const templateSelect = ( collectionId ) => {
			const store = makeSelect( row )();
			return () => ( {
				...store,
				getEditedEntityRecord: ( kind, name, id ) =>
					name === 'crtxt_template' && id === TEMPLATE_ID
						? {
								id: TEMPLATE_ID,
								meta: {
									cortext_template_collection_id:
										collectionId,
								},
						  }
						: undefined,
			} );
		};

		it( 'gives a row template the properties of its collection', () => {
			const state = selectRowPropertyState(
				templateSelect( COLLECTION_ID ),
				TEMPLATE_ID,
				'crtxt_template'
			);

			expect( state.isPartial ).toBe( false );
			expect( state.fields.map( ( field ) => field.label ) ).toEqual( [
				'Website',
				'Pages',
				'Created',
				'Created by',
				'Last edited',
				'Last edited by',
			] );
		} );

		it( 'gives a page template none', () => {
			expect(
				selectRowPropertyState(
					templateSelect( 0 ),
					TEMPLATE_ID,
					'crtxt_template'
				)
			).toEqual( { fields: [], isPartial: false } );
		} );

		const templateContext = {
			postId: TEMPLATE_ID,
			postType: 'crtxt_template',
		};

		it( "lists the collection's properties in the picker", () => {
			const fields = propertyBindingsSource.getFieldsList( {
				select: templateSelect( COLLECTION_ID ),
				context: templateContext,
			} );

			expect( fields.map( ( field ) => field.label ) ).toEqual( [
				'Website',
				'Pages',
				'Created',
				'Created by',
				'Last edited',
				'Last edited by',
			] );
		} );

		it( 'shows each property as a blank, and leaves links empty', () => {
			const values = propertyBindingsSource.getValues( {
				select: templateSelect( COLLECTION_ID ),
				context: templateContext,
				clientId: BLOCK_CLIENT_ID,
				bindings: {
					content: { args: { key: '12' } },
					url: { args: { key: '11' } },
				},
			} );

			expect( values ).toEqual( { content: '[Pages]', url: '' } );
		} );
	} );
} );

describe( 'PropertyBindingsFields', () => {
	it( 'registers the source again only when the properties change', async () => {
		// `makeSelect` returns new field records on every call, as core-data
		// does when another collection's properties load.
		const recordsFor = ( crtxtTrait ) =>
			makeSelect( { id: ROW_ID, crtxt_trait: crtxtTrait } )();
		const registry = createRegistry();
		registry.register(
			createReduxStore( 'core', {
				reducer: ( state = { traits: [ TERM_ID ] }, action ) =>
					action.type === 'SET' ? { traits: action.traits } : state,
				actions: { set: ( traits ) => ( { type: 'SET', traits } ) },
				selectors: Object.fromEntries(
					[
						'getEditedEntityRecord',
						'getEntityRecord',
						'getEntityRecords',
						'hasFinishedResolution',
					].map( ( name ) => [
						name,
						( state, ...args ) =>
							recordsFor( state.traits )[ name ]( ...args ),
					] )
				),
			} )
		);
		registry.register(
			createReduxStore( 'core/editor', {
				reducer: ( state = {} ) => state,
				selectors: {
					getCurrentPostId: () => ROW_ID,
					getCurrentPostType: () => 'crtxt_document',
				},
			} )
		);
		const setTraits = ( traits ) =>
			act( async () => registry.dispatch( 'core' ).set( traits ) );
		registerBlockBindingsSource.mockClear();

		render(
			<RegistryProvider value={ registry }>
				<PropertyBindingsFields />
			</RegistryProvider>
		);
		expect( registerBlockBindingsSource ).toHaveBeenCalledTimes( 1 );

		await setTraits( [ TERM_ID ] );
		expect( registerBlockBindingsSource ).toHaveBeenCalledTimes( 1 );

		await setTraits( [ TERM_ID, OTHER_TERM_ID ] );
		expect( registerBlockBindingsSource ).toHaveBeenCalledTimes( 2 );
	} );
} );
