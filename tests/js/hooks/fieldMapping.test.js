import { fireEvent, render, screen } from '@testing-library/react';
import { DataForm, filterSortAndPaginate } from '@wordpress/dataviews/wp';

import {
	dataViewsFilterByForType,
	elementsFromOptions,
	mapField,
	parseFormat,
	rollupDisplayType,
	systemFields,
} from '../../../src/hooks/fieldMapping';

describe( 'elementsFromOptions', () => {
	it( 'returns undefined for falsy input', () => {
		expect( elementsFromOptions( null ) ).toBeUndefined();
		expect( elementsFromOptions( '' ) ).toBeUndefined();
	} );

	it( 'returns undefined for malformed JSON strings', () => {
		expect( elementsFromOptions( '{not json' ) ).toBeUndefined();
	} );

	it( 'returns undefined when the parsed value is not an array', () => {
		expect( elementsFromOptions( '{}' ) ).toBeUndefined();
	} );

	it( 'parses string entries into matching value/label pairs', () => {
		expect( elementsFromOptions( [ 'open', 'closed' ] ) ).toEqual( [
			{ value: 'open', label: 'open' },
			{ value: 'closed', label: 'closed' },
		] );
	} );

	it( 'parses { value, label } entries', () => {
		expect(
			elementsFromOptions( [ { value: 'open', label: 'Open' } ] )
		).toEqual( [ { value: 'open', label: 'Open' } ] );
	} );

	it( 'carries color through when present', () => {
		expect(
			elementsFromOptions( [
				{ value: 'open', label: 'Open', color: '#ffe2dd' },
			] )
		).toEqual( [ { value: 'open', label: 'Open', color: '#ffe2dd' } ] );
	} );

	it( 'accepts a JSON string as input', () => {
		expect(
			elementsFromOptions(
				JSON.stringify( [
					{ value: 'a', label: 'A', color: '#ffe2dd' },
				] )
			)
		).toEqual( [ { value: 'a', label: 'A', color: '#ffe2dd' } ] );
	} );
} );

describe( 'parseFormat', () => {
	it( 'returns undefined for falsy input', () => {
		expect( parseFormat( null ) ).toBeUndefined();
		expect( parseFormat( '' ) ).toBeUndefined();
	} );

	it( 'returns undefined for malformed JSON', () => {
		expect( parseFormat( '{not json' ) ).toBeUndefined();
	} );

	it( 'returns undefined for non-objects', () => {
		expect( parseFormat( '"hello"' ) ).toBeUndefined();
		expect( parseFormat( '[1,2]' ) ).toBeUndefined();
	} );

	it( 'parses a JSON object', () => {
		expect( parseFormat( '{"style":"comma","decimals":2}' ) ).toEqual( {
			style: 'comma',
			decimals: 2,
		} );
	} );

	it( 'accepts an already-parsed object', () => {
		expect( parseFormat( { style: 'us', time: false } ) ).toEqual( {
			style: 'us',
			time: false,
		} );
	} );
} );

describe( 'mapField', () => {
	const baseField = ( overrides ) => ( {
		id: 5,
		title: { rendered: 'Status', raw: 'Status' },
		meta: { type: 'text', ...( overrides ?? {} ) },
	} );

	it( 'makes a property a synced collection’s source fills in read-only', () => {
		const field = {
			...baseField( { type: 'text' } ),
			cortext_capabilities: { synced: true },
		};
		const mapped = mapField( field );

		expect( mapped.editable ).toBe( false );
		expect( mapped.cortextSynced ).toBe( true );

		const { container } = render(
			mapped.render( {
				item: { id: 1, meta: { 'field-5': 'From GitHub' } },
			} )
		);
		expect(
			container.querySelector( '.cortext-cell-readonly' )
		).toHaveTextContent( 'From GitHub' );
	} );

	it( 'keeps the properties added in Cortext editable', () => {
		const mapped = mapField( {
			...baseField( { type: 'text' } ),
			cortext_capabilities: { synced: false },
		} );

		expect( mapped.editable ).toBe( true );
		expect( mapped.cortextSynced ).toBe( false );
	} );

	it( "maps Cortext's number and precision to DataViews 'number'", () => {
		const mapped = mapField(
			baseField( {
				type: 'number',
				number_format: '{"style":"comma","decimals":3}',
			} )
		);

		expect( mapped.type ).toBe( 'number' );
		expect( mapped.format ).toEqual( { decimals: 3 } );
		expect(
			mapped.getValueFormatted( {
				item: { 'field-5': 1234.5 },
				field: mapped,
			} )
		).toBe( '1,234.500' );
	} );

	it( 'keeps natural precision and no grouping when no number format is saved', () => {
		const mapped = mapField( baseField( { type: 'number' } ) );

		expect(
			mapped.getValueFormatted( {
				item: { 'field-5': 1234.5 },
				field: mapped,
			} )
		).toBe( '1234.5' );
	} );

	it( 'gives a Status select the three fixed groups', () => {
		const status = mapField(
			baseField( {
				type: 'select',
				status_groups: true,
				options: '[{"value":"a","label":"A","group":"done"}]',
			} )
		);
		const plain = mapField( baseField( { type: 'select' } ) );

		expect( status.cortextIconType ).toBe( 'status' );
		expect( status.cortextOptionGroups.map( ( g ) => g.id ) ).toEqual( [
			'todo',
			'in_progress',
			'done',
		] );
		expect( status.cortextElements ).toEqual( [
			{ value: 'a', label: 'A', group: 'done' },
		] );
		expect( plain.cortextIconType ).toBe( 'select' );
		expect( plain.cortextOptionGroups ).toEqual( [] );
	} );

	it( 'lists the Status groups before its options in the filter', () => {
		const options = '[{"value":"a","label":"A","group":"done"}]';
		const status = mapField(
			baseField( { type: 'select', status_groups: true, options } )
		);
		const plain = mapField( baseField( { type: 'select', options } ) );

		expect( status.elements.map( ( e ) => e.value ) ).toEqual( [
			'group:todo',
			'group:in_progress',
			'group:done',
			'a',
		] );
		expect( status.sort( 'a', '', 'asc' ) ).toBeLessThan( 0 );
		expect( plain.elements.map( ( e ) => e.value ) ).toEqual( [ 'a' ] );
	} );

	it( 'sorts a Status and a plain select by option order', () => {
		const options =
			'[{"value":"b","label":"B","group":"todo"},{"value":"a","label":"A","group":"done"}]';
		const status = mapField(
			baseField( { type: 'select', status_groups: true, options } )
		);
		const plain = mapField( baseField( { type: 'select', options } ) );

		expect( status.sort( 'b', 'a', 'asc' ) ).toBeLessThan( 0 );
		expect( status.sort( 'b', 'a', 'desc' ) ).toBeGreaterThan( 0 );
		expect( status.sort( '', 'a', 'asc' ) ).toBeGreaterThan( 0 );
		expect( plain.sort( 'b', 'a', 'asc' ) ).toBeLessThan( 0 );
		expect( plain.sort( 'b', 'a', 'desc' ) ).toBeGreaterThan( 0 );
		expect( plain.sort( 'a', '', 'desc' ) ).toBeLessThan( 0 );
		// Values outside the options fall back to the stored value.
		expect( plain.sort( 'b', 'zz', 'asc' ) ).toBeLessThan( 0 );
		expect( plain.sort( 'yy', 'zz', 'asc' ) ).toBeLessThan( 0 );
		expect( plain.sort( 'yy', 'zz', 'desc' ) ).toBeGreaterThan( 0 );

		const noOptions = mapField( baseField( { type: 'select' } ) );
		expect( noOptions.sort( 'beta', 'alpha', 'asc' ) ).toBeGreaterThan( 0 );
	} );

	it( 'carries server query capabilities from the REST field record', () => {
		const mapped = mapField( {
			...baseField( { type: 'select' } ),
			cortext_capabilities: {
				sortable: true,
				filterable: true,
				operators: [ 'is', 'isAny' ],
			},
		} );

		expect( mapped.sortable ).toBe( true );
		expect( mapped.filterable ).toBe( true );
		expect( mapped.operators ).toEqual( [ 'is', 'isAny' ] );
	} );

	it( 'carries field descriptions and parsed defaults', () => {
		const mapped = mapField(
			baseField( {
				type: 'number',
				description: 'Expected invoice total.',
				default_value: '{"mode":"value","value":12.5}',
			} )
		);

		expect( mapped.description ).toBe( 'Expected invoice total.' );
		expect( mapped.cortextDefaultConfig ).toEqual( {
			mode: 'value',
			value: 12.5,
		} );
	} );

	it( 'configures DataViews text filters from UI-supported server operators', () => {
		const mapped = mapField( {
			...baseField( { type: 'text' } ),
			cortext_capabilities: {
				sortable: true,
				filterable: true,
				operators: [
					'is',
					'isNot',
					'contains',
					'notContains',
					'startsWith',
					'endsWith',
					'isEmpty',
				],
			},
		} );

		expect( mapped.filterBy ).toEqual( {
			operators: [
				'is',
				'isNot',
				'contains',
				'notContains',
				'startsWith',
			],
		} );
	} );

	it( 'configures DataViews number filters from UI-supported server operators', () => {
		const mapped = mapField( {
			...baseField( { type: 'number' } ),
			cortext_capabilities: {
				sortable: true,
				filterable: true,
				operators: [
					'is',
					'greaterThan',
					'lessThan',
					'between',
					'isEmpty',
				],
			},
		} );

		expect( mapped.filterBy ).toEqual( {
			operators: [ 'is', 'greaterThan', 'lessThan', 'between' ],
		} );
	} );

	it( 'configures DataViews date filters from UI-supported server operators', () => {
		const mapped = mapField( {
			...baseField( { type: 'date' } ),
			cortext_capabilities: {
				sortable: true,
				filterable: true,
				operators: [
					'on',
					'is',
					'before',
					'after',
					'between',
					'isEmpty',
				],
			},
		} );

		expect( mapped.filterBy ).toEqual( {
			operators: [ 'on', 'before', 'after', 'between' ],
		} );
	} );

	it( 'configures DataViews datetime filters without unsupported date-only range operators', () => {
		const mapped = mapField( {
			...baseField( { type: 'datetime' } ),
			cortext_capabilities: {
				sortable: true,
				filterable: true,
				operators: [
					'on',
					'is',
					'before',
					'after',
					'between',
					'isEmpty',
				],
			},
		} );

		expect( mapped.filterBy ).toEqual( {
			operators: [ 'on', 'before', 'after' ],
		} );
	} );

	it( 'configures DataViews option filters from UI-supported server operators', () => {
		const select = mapField( {
			...baseField( { type: 'select' } ),
			cortext_capabilities: {
				sortable: true,
				filterable: true,
				operators: [ 'is', 'isNot', 'isAny', 'isNone' ],
			},
		} );
		const multiselect = mapField( {
			...baseField( { type: 'multiselect' } ),
			cortext_capabilities: {
				sortable: false,
				filterable: true,
				operators: [ 'contains', 'notContains', 'isAny', 'isNone' ],
			},
		} );

		expect( select.filterBy ).toEqual( {
			operators: [ 'isAny', 'isNone' ],
		} );
		expect( multiselect.filterBy ).toEqual( {
			operators: [ 'isAny', 'isNone' ],
		} );
	} );

	it( 'defaults missing server query capabilities to unsupported', () => {
		const mapped = mapField( baseField( { type: 'text' } ) );

		expect( mapped.sortable ).toBe( false );
		expect( mapped.filterable ).toBe( false );
		expect( mapped.operators ).toEqual( [] );
	} );

	it( 'reads filter control data from top-level field ids', () => {
		const mapped = mapField( baseField( { type: 'text' } ) );

		expect( mapped.getValue( { item: { 'field-5': 'alpha' } } ) ).toBe(
			'alpha'
		);
		expect(
			mapped.getValue( { item: { meta: { 'field-5': 'beta' } } } )
		).toBe( 'beta' );
	} );

	it( 'sorts number field values numerically with empty values last', () => {
		const mapped = mapField( baseField( { type: 'number' } ) );

		expect( mapped.sort( '2', '10', 'asc' ) ).toBeLessThan( 0 );
		expect( mapped.sort( '2', '10', 'desc' ) ).toBeGreaterThan( 0 );
		expect( mapped.sort( '', '10', 'asc' ) ).toBeGreaterThan( 0 );
	} );

	it( "maps checkbox to DataViews 'boolean' values", () => {
		const mapped = mapField( baseField( { type: 'checkbox' } ) );

		expect( mapped.type ).toBe( 'boolean' );
		expect(
			mapped.getValue( { item: { meta: { 'field-5': '1' } } } )
		).toBe( true );
		expect( mapped.getValue( { item: { meta: { 'field-5': '' } } } ) ).toBe(
			false
		);
		expect(
			mapped.getValue( { item: { meta: { 'field-5': false } } } )
		).toBe( false );
	} );

	it( "maps multiselect to DataViews 'array' (not text + isMultiple)", () => {
		const mapped = mapField( baseField( { type: 'multiselect' } ) );
		expect( mapped.type ).toBe( 'array' );
		expect( mapped.isMultiple ).toBeUndefined();
	} );

	it( 'maps person to user ID values with the collection people as choices', () => {
		const people = [
			{ id: 3, name: 'Bo' },
			{ id: 7, name: 'Ana' },
		];
		const mapped = mapField(
			{ ...baseField( { type: 'person', person_single: true } ) },
			people
		);
		const item = {
			meta: {
				'field-5': [
					{ id: 3, name: 'Bo', avatar: '' },
					{ id: 7, name: 'Ana', avatar: '' },
				],
			},
		};

		expect( mapped.type ).toBe( 'array' );
		expect( mapped.editable ).toBe( true );
		expect( mapped.cortextFormat ).toEqual( { person_single: true } );
		expect( mapped.elements ).toEqual( [
			{ value: 3, label: 'Bo' },
			{ value: 7, label: 'Ana' },
		] );
		expect( mapped.getValue( { item } ) ).toEqual( [ 3, 7 ] );
		expect( mapped.getValueFormatted( { item } ) ).toBe( 'Bo, Ana' );
	} );

	it( 'counts a guest-only person row as not empty but filters it as nobody', () => {
		const mapped = mapField( baseField( { type: 'person' } ) );
		const item = {
			meta: { 'field-5': [ { id: 0, guest: true, name: 'Rosa' } ] },
		};

		expect( mapped.getCalculationValue( { item } ) ).toHaveLength( 1 );
		expect( mapped.getValue( { item } ) ).toEqual( [] );
	} );

	it( 'leaves guests out of the person sort, like the server', () => {
		const mapped = mapField( baseField( { type: 'person' } ) );
		const zedAndGuest = {
			meta: {
				'field-5': [
					{ id: 1, name: 'Zed' },
					{ id: 0, guest: true, name: 'Ana' },
				],
			},
		};
		const bo = { meta: { 'field-5': [ { id: 2, name: 'Bo' } ] } };

		expect( mapped.sort( zedAndGuest, bo, 'asc' ) ).toBe( 1 );
		expect( mapped.getValue( { item: zedAndGuest } ) ).toEqual( [ 1 ] );
	} );

	it( 'sorts person rows by their alphabetically first name', () => {
		const mapped = mapField( baseField( { type: 'person' } ) );
		const row = ( ...names ) => ( {
			meta: {
				'field-5': names.map( ( name, index ) => ( {
					id: index + 1,
					name,
				} ) ),
			},
		} );

		expect( mapped.sort( row( 'Zoe', 'Ana' ), row( 'Bo' ), 'asc' ) ).toBe(
			-1
		);
		expect( mapped.sort( row( 'Zoe', 'Ana' ), row( 'Bo' ), 'desc' ) ).toBe(
			1
		);
	} );

	it( "maps files to an editable, non-sortable DataViews 'array'", () => {
		const mapped = mapField( baseField( { type: 'files' } ) );
		expect( mapped.type ).toBe( 'array' );
		expect( mapped.editable ).toBe( true );
		expect( mapped.enableSorting ).toBe( false );
		expect( mapped.filterBy ).toBe( false );
	} );

	it( "maps relation to a sortable DataViews 'array'", () => {
		const mapped = mapField( {
			...baseField( {
				type: 'relation',
				related_collection_id: '9',
				relation_multiple: '0',
			} ),
			cortext_capabilities: {
				sortable: true,
				filterable: false,
				operators: [],
			},
		} );
		expect( mapped.type ).toBe( 'array' );
		expect( mapped.editable ).toBe( true );
		expect( mapped.sortable ).toBe( true );
		expect( mapped.enableSorting ).toBeUndefined();
		expect( mapped.filterBy ).toBe( false );
		expect( mapped.relatedCollectionId ).toBe( 9 );
		expect( mapped.relationMultiple ).toBe( false );
	} );

	it( 'sorts relations by the first chip title, ignoring case, with empty values last', () => {
		const { sort } = mapField( baseField( { type: 'relation' } ) );
		const mangoThenApple = [
			{ id: 30, title: { raw: 'Mango' } },
			{ id: 10, title: { raw: 'Apple' } },
		];
		const zebra = [ { id: 40, title: { raw: 'zebra' } } ];

		expect( sort( mangoThenApple, zebra, 'asc' ) ).toBeLessThan( 0 );
		expect( sort( mangoThenApple, zebra, 'desc' ) ).toBeGreaterThan( 0 );
		expect(
			sort(
				[ { id: 10, title: { raw: 'Apple' } } ],
				[ { id: 11, title: { raw: 'apple' } } ],
				'asc'
			)
		).toBe( 0 );
		expect( sort( [], zebra, 'asc' ) ).toBeGreaterThan( 0 );
		expect( sort( [], zebra, 'desc' ) ).toBeGreaterThan( 0 );
		expect(
			sort( [ { id: 12, title: { raw: '' } } ], zebra, 'asc' )
		).toBeLessThan( 0 );
	} );

	it( "maps numeric rollups to read-only DataViews 'number' fields", () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'sum',
				rollup_target_type: 'number',
				rollup_target_number_format: '{"decimals":1}',
			} )
		);
		expect( mapped.type ).toBe( 'number' );
		expect( mapped.format ).toEqual( { decimals: 1 } );
		expect( mapped.editable ).toBe( false );
		expect( mapped.enableSorting ).toBe( true );
		expect( mapped.rollupAggregator ).toBe( 'sum' );
		expect( mapped.sort( 2, 10, 'asc' ) ).toBeLessThan( 0 );
		expect(
			mapped.getValueFormatted( {
				item: { 'field-5': 12.34 },
				field: mapped,
			} )
		).toBe( '12.3' );
	} );

	it( 'shows a rollup of the related titles as text', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'show_original',
				rollup_target_type: 'title',
			} )
		);
		expect( mapped.rollupTargetFieldId ).toBe( 'title' );
		expect(
			rollupDisplayType( {
				rollup_aggregator: 'show_original',
				rollup_target_type: 'title',
			} )
		).toBe( 'text' );
	} );

	it( 'shows a share of checked boxes as a percent', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'percent_checked',
				rollup_target_type: 'checkbox',
			} )
		);
		expect( mapped.type ).toBe( 'number' );
		expect( mapped.enableSorting ).toBe( true );
		expect(
			mapped.getValueFormatted( {
				item: { 'field-5': 0.5 },
				field: mapped,
			} )
		).toBe( '50%' );
	} );

	it( 'carries the reason the server flagged a rollup', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'sum',
				rollup_target_type: 'text',
				rollup_invalid: 'target_must_be_number',
			} )
		);

		expect( mapped.cortextRollupInvalid ).toBe( 'target_must_be_number' );
	} );

	it( 'leaves a valid rollup rendering its value', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'sum',
				rollup_target_type: 'number',
			} )
		);

		expect( mapped.cortextRollupInvalid ).toBe( '' );

		const { container } = render(
			mapped.render( { item: { meta: { 'field-5': 30 } } } )
		);

		expect( container.textContent ).toContain( '30' );
		expect(
			screen.queryByText( 'Target property changed type' )
		).toBeNull();
	} );

	it( 'sorts numeric rollups through the DataViews client pipeline', () => {
		const mapped = mapField(
			baseField( { type: 'rollup', rollup_aggregator: 'sum' } )
		);
		const items = [
			{ id: 'high', meta: { 'field-5': 10 } },
			{ id: 'low', meta: { 'field-5': 2 } },
		];
		const sort = ( direction ) =>
			filterSortAndPaginate(
				items,
				{ sort: { field: mapped.id, direction } },
				[ mapped ]
			).data.map( ( item ) => item.id );

		expect( sort( 'asc' ) ).toEqual( [ 'low', 'high' ] );
		expect( sort( 'desc' ) ).toEqual( [ 'high', 'low' ] );
	} );

	it( "maps latest rollups against a date target to read-only DataViews 'date' fields", () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'latest',
				rollup_target_type: 'date',
			} )
		);
		expect( mapped.type ).toBe( 'date' );
		expect( mapped.editable ).toBe( false );
		expect( mapped.enableSorting ).toBe( true );
	} );

	it( "maps latest rollups against a datetime target to read-only DataViews 'datetime' fields", () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'latest',
				rollup_target_type: 'datetime',
			} )
		);
		expect( mapped.type ).toBe( 'datetime' );
		expect( mapped.editable ).toBe( false );
		expect( mapped.enableSorting ).toBe( true );
	} );

	it( 'maps value-list rollups to read-only non-sortable fields', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'show_unique',
				rollup_target_type: 'select',
				rollup_target_options:
					'[{"value":"paid","label":"Paid","color":"green"}]',
			} )
		);
		expect( mapped.type ).toBe( 'array' );
		expect( mapped.editable ).toBe( false );
		expect( mapped.enableSorting ).toBe( false );
		expect( mapped.filterBy ).toBe( false );
	} );

	it( 'renders select value-list rollups as multiple chips', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'show_original',
				rollup_target_type: 'select',
				rollup_target_options:
					'[{"value":"paid","label":"Paid","color":"green"},{"value":"draft","label":"Draft","color":"gray"}]',
			} )
		);
		const { container } = render(
			mapped.render( {
				item: {
					meta: {
						'field-5': [ 'paid', 'draft' ],
					},
				},
			} )
		);

		expect( container.textContent ).toContain( 'Paid' );
		expect( container.textContent ).toContain( 'Draft' );
	} );

	it( 'maps date range rollups to read-only non-sortable text fields', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'date_range',
				rollup_target_type: 'date',
			} )
		);
		expect( mapped.type ).toBe( 'text' );
		expect( mapped.editable ).toBe( false );
		expect( mapped.enableSorting ).toBe( false );
		expect( mapped.filterBy ).toBe( false );
	} );

	it( 'renders a rollup of places as a list, not one map link', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'show_original',
				rollup_target_type: 'place',
			} )
		);
		const { container } = render(
			mapped.render( {
				item: { meta: { 'field-5': [ 'Lisbon', 'Madrid' ] } },
			} )
		);

		expect( container.textContent ).toBe( 'Lisbon, Madrid' );
		expect( container.querySelector( 'a' ) ).toBeNull();
	} );

	it( 'renders date range rollups as start and end text', () => {
		const mapped = mapField(
			baseField( {
				type: 'rollup',
				rollup_aggregator: 'date_range',
				rollup_target_type: 'date',
				rollup_target_date_format: '{"style":"us"}',
			} )
		);
		const { container } = render(
			mapped.render( {
				item: {
					meta: {
						'field-5': {
							start: '2026-05-01',
							end: '2026-05-03',
						},
					},
				},
			} )
		);

		expect( container.textContent ).toContain( '05/01/2026 - 05/03/2026' );
	} );

	it( 'maps IDs to read-only numbers shown with their prefix', () => {
		const mapped = mapField(
			baseField( { type: 'unique_id', id_prefix: 'TASK' } )
		);

		expect( mapped.type ).toBe( 'integer' );
		expect( mapped.editable ).toBe( false );
		expect( mapped.cortextQueryType ).toBe( 'number' );
		expect( mapped.cortextFormat ).toEqual( { id_prefix: 'TASK' } );
		expect(
			mapped.getValueFormatted( { item: { meta: { 'field-5': 42 } } } )
		).toBe( 'TASK-42' );
	} );

	it( "maps phone to DataViews 'telephone' with text filters", () => {
		const mapped = mapField(
			baseField( {
				type: 'phone',
			} )
		);

		expect( mapped.type ).toBe( 'telephone' );
		expect( mapped.editable ).toBe( true );
		expect( mapped.enableGlobalSearch ).toBe( true );
	} );

	it( 'maps places to editable, searchable text with text filters', () => {
		const mapped = mapField( baseField( { type: 'place' } ) );

		expect( mapped.type ).toBe( 'text' );
		expect( mapped.editable ).toBe( true );
		expect( mapped.enableGlobalSearch ).toBe( true );
		expect(
			dataViewsFilterByForType( 'place', [
				'is',
				'contains',
				'endsWith',
			] )
		).toEqual( { operators: [ 'is', 'contains' ] } );
	} );

	it( "maps email to DataViews 'email'", () => {
		expect( mapField( baseField( { type: 'email' } ) ).type ).toBe(
			'email'
		);
	} );

	it( 'uses a text control for partial URL filter values', () => {
		const mapped = mapField( baseField( { type: 'url' } ) );
		expect( mapped.cortextFormat ).toEqual( { full_address: false } );
		expect(
			mapField( baseField( { type: 'url', url_full_address: true } ) )
				.cortextFormat
		).toEqual( { full_address: true } );

		expect( mapped.type ).toBe( 'url' );
		expect( mapped.Edit ).toBe( 'text' );

		render(
			<DataForm
				data={ { 'field-5': '' } }
				fields={ [ mapped ] }
				form={ { fields: [ 'field-5' ] } }
				onChange={ jest.fn() }
			/>
		);
		const input = screen.getByRole( 'textbox', { name: 'Status' } );
		fireEvent.change( input, { target: { value: 'example' } } );

		expect( input.type ).toBe( 'text' );
		expect( input ).toBeValid();
	} );

	it( 'maps date and datetime to matching DataViews date types', () => {
		expect( mapField( baseField( { type: 'date' } ) ).type ).toBe( 'date' );
		expect( mapField( baseField( { type: 'datetime' } ) ).type ).toBe(
			'datetime'
		);
	} );

	it( 'prefers title.raw over title.rendered for the column label', () => {
		// `the_title` filter encodes `&` as `&#038;` on `title.rendered`,
		// so we use the unfiltered string for the column header text.
		const mapped = mapField( {
			id: 5,
			title: { raw: 'A & B', rendered: 'A &#038; B' },
			meta: { type: 'text' },
		} );
		expect( mapped.label ).toBe( 'A & B' );
	} );

	it( 'preserves Cortext type and format metadata for table calculations', () => {
		const mapped = mapField(
			baseField( {
				type: 'number',
				number_format: '{"style":"comma","decimals":2}',
			} )
		);
		expect( mapped.cortextType ).toBe( 'number' );
		expect( mapped.cortextFormat ).toEqual( {
			style: 'comma',
			decimals: 2,
		} );
	} );
} );

describe( 'systemFields', () => {
	const fields = systemFields();
	const byId = ( id ) => fields.find( ( f ) => f.id === id );

	it( 'returns the four system fields with stable ids', () => {
		expect( fields ).toHaveLength( 4 );
		expect( fields.map( ( f ) => f.id ) ).toEqual( [
			'created_at',
			'created_by',
			'modified_at',
			'modified_by',
		] );
	} );

	it( 'marks every system field as not editable', () => {
		fields.forEach( ( f ) => expect( f.editable ).toBe( false ) );
	} );

	it( 'sorts and filters every built-in property on the server', () => {
		fields.forEach( ( f ) => {
			expect( f.enableSorting ).toBe( true );
			expect( f.sortable ).toBe( true );
			expect( f.filterable ).toBe( true );
		} );
		expect( byId( 'created_at' ).operators ).toEqual( [
			'is',
			'on',
			'before',
			'after',
			'between',
		] );
		expect( byId( 'created_at' ).filterBy ).toEqual( {
			operators: [ 'on', 'before', 'after' ],
		} );
		expect( byId( 'created_by' ).operators ).toEqual( [
			'is',
			'isNot',
			'isAny',
			'isNone',
		] );
		expect( byId( 'created_by' ).filterBy ).toEqual( {
			operators: [ 'isAny', 'isNone' ],
		} );
	} );

	it( 'maps timestamps to datetime and people to user IDs', () => {
		expect( byId( 'created_at' ).type ).toBe( 'datetime' );
		expect( byId( 'modified_at' ).type ).toBe( 'datetime' );
		expect( byId( 'created_by' ).type ).toBe( 'integer' );
		expect( byId( 'modified_by' ).cortextQueryType ).toBe( 'person' );
	} );

	it( 'offers the collection people as filter choices', () => {
		const withPeople = systemFields( [ { id: 3, name: 'Ada' } ] );
		const createdBy = withPeople.find( ( f ) => f.id === 'created_by' );
		expect( createdBy.elements ).toEqual( [ { value: 3, label: 'Ada' } ] );
		expect( systemFields( null )[ 1 ].elements ).toEqual( [] );
	} );

	it( 'sorts people by name in the client', () => {
		const { sort } = byId( 'created_by' );
		const ada = { created_by: 'Ada', created_by_id: 9 };
		const grace = { created_by: 'Grace', created_by_id: 1 };
		expect( sort( ada, grace, 'asc' ) ).toBeLessThan( 0 );
		expect( sort( ada, grace, 'desc' ) ).toBeGreaterThan( 0 );
	} );

	it( 'renders system icons in their table headers', () => {
		const { container } = render( byId( 'modified_at' ).header );
		expect(
			container.querySelector(
				'.cortext-column-header-system-icon[data-cortext-system-field="modified_at"]'
			)
		).toBeInTheDocument();
		expect( container.textContent ).toContain( 'Last edited' );
	} );

	it( 'reads each value from the row payload', () => {
		const item = {
			created_at: '2026-04-30T09:48:54+00:00',
			modified_at: '2026-04-30T10:00:00+00:00',
			created_by: 'Ada Lovelace',
			created_by_id: 3,
			modified_by: 'Grace Hopper',
			modified_by_id: 5,
		};
		expect( byId( 'created_at' ).getValue( { item } ) ).toBe(
			'2026-04-30T09:48:54+00:00'
		);
		expect( byId( 'modified_at' ).getValue( { item } ) ).toBe(
			'2026-04-30T10:00:00+00:00'
		);
		expect( byId( 'created_by' ).getValue( { item } ) ).toBe( 3 );
		expect( byId( 'modified_by' ).getValue( { item } ) ).toBe( 5 );
	} );

	it( 'returns null when the row is missing the value', () => {
		fields.forEach( ( f ) =>
			expect( f.getValue( { item: {} } ) ).toBeNull()
		);
	} );

	it( 'renders names as plain text', () => {
		const Render = byId( 'created_by' ).render;
		const { container } = render(
			<Render item={ { created_by: 'Ada Lovelace' } } />
		);
		expect( container.textContent ).toBe( 'Ada Lovelace' );
	} );

	it( 'renders empty when the value is missing', () => {
		const Render = byId( 'modified_by' ).render;
		const { container } = render( <Render item={ {} } /> );
		expect( container.textContent ).toBe( '' );
	} );

	it( 'renders timestamps as a non-empty formatted string', () => {
		const Render = byId( 'created_at' ).render;
		const { container } = render(
			<Render item={ { created_at: '2026-04-30T09:48:54+00:00' } } />
		);
		// We don't assert the exact format (locale-dependent), only that
		// something formatted comes out and the empty branch isn't hit.
		expect( container.textContent.length ).toBeGreaterThan( 0 );
		expect( container.textContent ).not.toBe( '2026-04-30T09:48:54+00:00' );
	} );
} );
