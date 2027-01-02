import { __ } from '@wordpress/i18n';

import EditableCell, {
	formatDateValue,
	formatDisplay,
	formatNumberValue,
} from '../components/EditableCell';
import { SystemFieldIcon } from '../components/fields/fieldTypes';
import { parseDefaultConfig } from './fieldDefaults';
import { elementsFromOptions } from './optionElements';
import { sortByDateRangeStart } from '../utils/dateRange';
import { STATUS_GROUP_FILTER_ELEMENTS, STATUS_GROUPS } from './statusGroups';
import { peopleFromValue } from '../components/fields/PersonChips';

// Re-export for existing call sites. The implementation lives in
// `optionElements` (a leaf module with no React/component imports) so
// it can be pulled into both UI code and Jest unit tests of
// `useFieldMutations` without dragging `@wordpress/components` along.
export { elementsFromOptions };

// Parses stored format meta (number_format / date_format) into a plain
// object. Same forgiving contract as `elementsFromOptions`: malformed
// JSON, non-objects, and empty values all return `undefined` so callers
// fall through to type-level defaults.
export function parseFormat( raw ) {
	if ( ! raw ) {
		return undefined;
	}
	let parsed;
	try {
		parsed = typeof raw === 'string' ? JSON.parse( raw ) : raw;
	} catch {
		return undefined;
	}
	if ( ! parsed || typeof parsed !== 'object' || Array.isArray( parsed ) ) {
		return undefined;
	}
	return parsed;
}

// Cortext field types that this client knows how to edit inline. Anything
// outside this set (formula, rollup, …) renders read-only — see
// `EditableCell`'s `readOnly` branch.
export const EDITABLE_TYPES = new Set( [
	'text',
	'number',
	'email',
	'phone',
	'url',
	'place',
	'select',
	'multiselect',
	'date',
	'datetime',
	'checkbox',
	'relation',
	'files',
	'person',
] );

const SEARCHABLE_TYPES = new Set( [
	'text',
	'email',
	'phone',
	'url',
	'place',
] );
const DATAVIEWS_TEXT_FILTER_OPERATORS = [
	'is',
	'isNot',
	'contains',
	'notContains',
	'startsWith',
];
const DATAVIEWS_NUMBER_FILTER_OPERATORS = [
	'is',
	'greaterThan',
	'lessThan',
	'between',
];
const DATAVIEWS_DATE_FILTER_OPERATORS = [ 'on', 'before', 'after', 'between' ];
const DATAVIEWS_DATETIME_FILTER_OPERATORS = [ 'on', 'before', 'after' ];
const DATAVIEWS_OPTION_FILTER_OPERATORS = [ 'isAny', 'isNone' ];
const ROLLUP_VALUE_AGGREGATORS = new Set( [ 'show_original', 'show_unique' ] );
const ROLLUP_NUMERIC_AGGREGATORS = new Set( [
	'count',
	'count_values',
	'count_unique',
	'empty',
	'not_empty',
	'percent_empty',
	'percent_not_empty',
	'checked',
	'unchecked',
	'percent_checked',
	'percent_unchecked',
	'sum',
	'avg',
	'median',
	'min',
	'max',
	'range',
] );
const ROLLUP_SCALAR_DATE_AGGREGATORS = new Set( [ 'earliest', 'latest' ] );
const ROLLUP_PERCENT_AGGREGATORS = new Set( [
	'percent_empty',
	'percent_not_empty',
	'percent_checked',
	'percent_unchecked',
] );
const FORMULA_RESULT_TYPES = new Set( [
	'text',
	'number',
	'date',
	'datetime',
	'checkbox',
] );

function parseBooleanMeta( raw, fallback = false ) {
	if ( raw === undefined || raw === null || raw === '' ) {
		return fallback;
	}
	if ( typeof raw === 'boolean' ) {
		return raw;
	}
	return [ '1', 'true', 'yes', 'on' ].includes(
		String( raw ).trim().toLowerCase()
	);
}

export function rollupDisplayType( meta ) {
	const aggregator = meta?.rollup_aggregator ?? 'count';
	if ( aggregator === 'date_range' ) {
		return 'rollup-date-range';
	}
	if ( ROLLUP_VALUE_AGGREGATORS.has( aggregator ) ) {
		const targetType = meta?.rollup_target_type ?? 'text';
		// Titles read as text.
		if ( targetType === 'title' ) {
			return 'text';
		}
		if ( targetType === 'select' ) {
			return 'multiselect';
		}
		// A list of places reads as text: one map link can't hold them all.
		return targetType === 'place' ? 'text' : targetType;
	}
	if ( ! ROLLUP_SCALAR_DATE_AGGREGATORS.has( aggregator ) ) {
		return 'number';
	}
	// Preserve the target field's date/datetime distinction so
	// `formatDateValue` can take its timezone-safe `date` path on
	// `YYYY-MM-DD` values. Defaults to `date` when unknown — that's the
	// branch that won't shift west of UTC.
	return meta?.rollup_target_type === 'datetime' ? 'datetime' : 'date';
}

function buildRender(
	id,
	type,
	label,
	elements,
	format,
	relation,
	formulaResultType
) {
	const readOnly = ! EDITABLE_TYPES.has( type );
	let displayType = type;
	if ( type === 'formula' ) {
		displayType = formulaResultType ?? 'text';
	} else if ( type === 'rollup' ) {
		displayType = rollupDisplayType( format );
	}
	return ( { item } ) => (
		<EditableCell
			item={ item }
			fieldId={ id }
			fieldType={ displayType }
			elements={ elements }
			format={ format }
			relation={ relation }
			label={ label }
			readOnly={ readOnly }
		/>
	);
}

function HeaderLabel( { children } ) {
	return <span className="cortext-column-header-label">{ children }</span>;
}

// The marker lets `ColumnHeaderActions` replace DataViews' column menu with
// Cortext's (tech-debt.md#td-dataviews-header-extension-slots).
function SystemHeaderLabel( { fieldId, children } ) {
	return (
		<span className="cortext-column-header-content">
			<span
				className="cortext-column-header-marker"
				data-cortext-field-marker={ fieldId }
				aria-hidden="true"
			/>
			<SystemFieldIcon
				fieldId={ fieldId }
				className="cortext-column-header-type-icon cortext-column-header-system-icon"
			/>
			<span className="cortext-column-header-label">{ children }</span>
		</span>
	);
}

function rollupTargetFormat( meta ) {
	if ( meta?.rollup_target_type === 'number' ) {
		return parseFormat( meta?.rollup_target_number_format );
	}
	if (
		meta?.rollup_target_type === 'date' ||
		meta?.rollup_target_type === 'datetime'
	) {
		return parseFormat( meta?.rollup_target_date_format );
	}
	return undefined;
}

function dataViewsNumberFormat( format ) {
	if ( format?.decimals === undefined || format.decimals === null ) {
		return undefined;
	}
	const decimals = Number( format.decimals );
	return Number.isFinite( decimals ) ? { decimals } : undefined;
}

function getNumberValueFormatted( format ) {
	return ( { item, field } ) =>
		formatNumberValue( field.getValue( { item } ), format );
}

function fieldRelationConfig( field, type, rollupTargetType ) {
	if ( type === 'relation' ) {
		return {
			targetCollectionId: Number( field.meta?.related_collection_id ),
			multiple: parseBooleanMeta( field.meta?.relation_multiple, true ),
		};
	}
	if ( type === 'rollup' && rollupTargetType === 'relation' ) {
		return {
			targetCollectionId: Number(
				field.meta?.rollup_target_related_collection_id
			),
			multiple: parseBooleanMeta(
				field.meta?.rollup_target_relation_multiple,
				true
			),
		};
	}
	return undefined;
}

function isEmptySortValue( value ) {
	return value === null || value === undefined || value === '';
}

function compareEmptyLast( aValue, bValue ) {
	const aEmpty = isEmptySortValue( aValue );
	const bEmpty = isEmptySortValue( bValue );
	if ( aEmpty && bEmpty ) {
		return 0;
	}
	if ( aEmpty ) {
		return 1;
	}
	if ( bEmpty ) {
		return -1;
	}
	return null;
}

// A select sorts by the order of its options, like the server does, when
// DataViews sorts the rows itself. For a Status that keeps its groups together.
function sortByOptionOrder( elements ) {
	const rank = new Map(
		( elements ?? [] ).map( ( element, index ) => [ element.value, index ] )
	);
	return ( av, bv, direction ) => {
		const emptyCompare = compareEmptyLast( av, bv );
		if ( emptyCompare !== null ) {
			return emptyCompare;
		}
		// Values outside the options tie on rank and fall back to the stored
		// value, like the server does.
		const diff =
			( rank.get( av ) ?? rank.size ) - ( rank.get( bv ) ?? rank.size ) ||
			String( av ).localeCompare( String( bv ) );
		return direction === 'asc' ? diff : -diff;
	};
}

function sortNumberValues( av, bv, direction ) {
	const emptyCompare = compareEmptyLast( av, bv );
	if ( emptyCompare !== null ) {
		return emptyCompare;
	}

	const an = Number( av );
	const bn = Number( bv );
	const diff =
		Number.isFinite( an ) && Number.isFinite( bn )
			? an - bn
			: String( av ).localeCompare( String( bv ) );
	return direction === 'asc' ? diff : -diff;
}

// A relation reads as its first chip, so it sorts by that row's title, like
// the server does.
function firstRelationTitle( value ) {
	const first = Array.isArray( value ) ? value[ 0 ] : null;
	if ( ! first ) {
		return '';
	}
	return first.title?.raw || `#${ first.id }`;
}

function sortRelationValues( av, bv, direction ) {
	const aTitle = firstRelationTitle( av );
	const bTitle = firstRelationTitle( bv );
	const emptyCompare = compareEmptyLast( aTitle, bTitle );
	if ( emptyCompare !== null ) {
		return emptyCompare;
	}

	const result = aTitle.localeCompare( bTitle, undefined, {
		sensitivity: 'base',
	} );
	return direction === 'asc' ? result : -result;
}

function supportedDataViewsOperators( operators, candidates ) {
	return candidates.filter( ( operator ) => operators.includes( operator ) );
}

export function dataViewsFilterByForType( type, operators ) {
	let supported = [];
	switch ( type ) {
		case 'text':
		case 'email':
		case 'phone':
		case 'url':
		case 'place':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_TEXT_FILTER_OPERATORS
			);
			break;
		case 'number':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_NUMBER_FILTER_OPERATORS
			);
			break;
		case 'date':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_DATE_FILTER_OPERATORS
			);
			break;
		case 'datetime':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_DATETIME_FILTER_OPERATORS
			);
			break;
		case 'select':
		case 'multiselect':
		case 'person':
			supported = supportedDataViewsOperators(
				operators,
				DATAVIEWS_OPTION_FILTER_OPERATORS
			);
			break;
		default:
			return undefined;
	}
	return supported.length > 0 ? { operators: supported } : undefined;
}

function fieldValue( item, id ) {
	if ( item && Object.prototype.hasOwnProperty.call( item, id ) ) {
		return item[ id ];
	}
	return item?.meta?.[ id ] ?? null;
}

function checkboxFieldValue( item, id ) {
	return parseBooleanMeta( fieldValue( item, id ), false );
}

// The server's operators for the built-in properties. See
// `RowsSystemFields` in `includes/Rest/RowsSystemFields.php`.
const SYSTEM_DATE_OPERATORS = [
	'is',
	'on',
	'before',
	'after',
	'beforeInc',
	'afterInc',
	'between',
];
const SYSTEM_PERSON_OPERATORS = [ 'is', 'isNot', 'isAny', 'isNone' ];

function systemDateField( id, label ) {
	return {
		id,
		label,
		header: <SystemHeaderLabel fieldId={ id }>{ label }</SystemHeaderLabel>,
		type: 'datetime',
		cortextType: 'datetime',
		cortextFieldType: 'datetime',
		sortable: true,
		filterable: true,
		operators: SYSTEM_DATE_OPERATORS,
		filterBy: dataViewsFilterByForType( 'datetime', SYSTEM_DATE_OPERATORS ),
		editable: false,
		enableSorting: true,
		getValue: ( { item } ) => item?.[ id ] ?? null,
		render: ( { item } ) => (
			<span className="cortext-cell-readonly">
				{ formatDateValue( item?.[ id ], 'datetime' ) }
			</span>
		),
	};
}

// Person values are user IDs so filters can match them. The row also
// carries the display name, which cells show and sorting compares.
function systemPersonField( id, label, elements ) {
	const nameOf = ( item ) => String( item?.[ id ] ?? '' );
	return {
		id,
		label,
		header: <SystemHeaderLabel fieldId={ id }>{ label }</SystemHeaderLabel>,
		type: 'integer',
		cortextType: 'person',
		cortextQueryType: 'person',
		cortextFieldType: 'person',
		cortextElements: elements,
		elements,
		sortable: true,
		filterable: true,
		operators: SYSTEM_PERSON_OPERATORS,
		filterBy: dataViewsFilterByForType( 'person', SYSTEM_PERSON_OPERATORS ),
		editable: false,
		enableSorting: true,
		getValue: ( { item } ) => item?.[ `${ id }_id` ] ?? null,
		getValueFormatted: ( { item } ) => nameOf( item ),
		sort: ( a, b, direction ) => {
			const diff = nameOf( a ).localeCompare( nameOf( b ) );
			return direction === 'asc' ? diff : -diff;
		},
		render: ( { item } ) => (
			<span className="cortext-cell-readonly">{ nameOf( item ) }</span>
		),
	};
}

// The choices of a person filter. "Me" is whoever looks at the view.
function personElements( people ) {
	return [
		{ value: 'me', label: __( 'Me', 'cortext' ) },
		...( people ?? [] ).map( ( person ) => ( {
			value: person.id,
			label: person.name,
		} ) ),
	];
}

// Filters read a rollup as what it shows. `filter_type_for_field()` in
// `includes/Fields/FieldTypeRegistry.php` decides the same on the server.
function filterType( queryType, meta ) {
	if ( queryType !== 'rollup' ) {
		return queryType;
	}
	const display = rollupDisplayType( meta );
	if ( display !== 'rollup-date-range' ) {
		return display;
	}
	return meta?.rollup_target_type === 'datetime' ? 'datetime' : 'date';
}

// Returns the four read-only built-in properties shown alongside each
// collection's own: created at, last edited at, created by, last edited
// by. The values come straight off the row payload (`format_row` in the
// REST controller). `people` are the choices for the person filters: the
// collection's `cortext_people` plus the current user.
//
// `editable: false` and no `recordId` keeps them out of the default
// `view.fields` seed, so they start hidden and can be shown from the
// view options' Properties list.
export function systemFields( people ) {
	const elements = personElements( people );
	return [
		systemDateField( 'created_at', __( 'Created', 'cortext' ) ),
		systemPersonField(
			'created_by',
			__( 'Created by', 'cortext' ),
			elements
		),
		systemDateField( 'modified_at', __( 'Last edited', 'cortext' ) ),
		systemPersonField(
			'modified_by',
			__( 'Last edited by', 'cortext' ),
			elements
		),
	];
}

export function mapField( field, people = [] ) {
	const id = `field-${ field.id }`;
	// Prefer `title.raw` over `title.rendered`: the latter has the
	// `the_title` filter applied (wptexturize, entity encoding), which
	// turns `&` into `&#038;`. We render the label as a JSX text child
	// (auto-escaped by React), so the entity layer is unwanted noise.
	const label = field.title?.raw || field.title?.rendered || `#${ field.id }`;
	const type = field.meta?.type ?? 'text';
	const formulaMeta = field.cortext_formula ?? {};
	let formulaResultType = null;
	if ( type === 'formula' ) {
		const rawFormulaResultType =
			formulaMeta.result_type ?? field.meta?.formula_result_type;
		formulaResultType = FORMULA_RESULT_TYPES.has( rawFormulaResultType )
			? rawFormulaResultType
			: 'text';
	}
	let queryType = type;
	if ( type === 'formula' ) {
		queryType = formulaResultType;
	} else if ( type === 'unique_id' ) {
		// IDs are stored and queried as plain numbers.
		queryType = 'number';
	}
	const rollupTargetType = field.meta?.rollup_target_type;
	const elements = elementsFromOptions(
		type === 'rollup'
			? field.meta?.rollup_target_options
			: field.meta?.options
	);
	const optionGroups =
		type === 'select' && field.meta?.status_groups ? STATUS_GROUPS : [];
	const description = field.meta?.description ?? '';
	const defaultConfig = parseDefaultConfig(
		field.meta?.default_value,
		type,
		elements
	);
	let format;
	if ( type === 'number' ) {
		format = parseFormat( field.meta?.number_format );
	} else if ( type === 'unique_id' ) {
		format = { id_prefix: field.meta?.id_prefix ?? '' };
	} else if ( type === 'person' ) {
		format = { person_single: Boolean( field.meta?.person_single ) };
	} else if ( type === 'url' ) {
		format = { full_address: Boolean( field.meta?.url_full_address ) };
	} else if ( type === 'date' || type === 'datetime' ) {
		format = parseFormat( field.meta?.date_format );
	} else if ( type === 'rollup' ) {
		const aggregator = field.meta?.rollup_aggregator ?? 'count';
		format = {
			...( rollupTargetFormat( field.meta ) ?? {} ),
			rollup_aggregator: aggregator,
			rollup_target_type: rollupTargetType,
		};
		if ( ROLLUP_PERCENT_AGGREGATORS.has( aggregator ) ) {
			format.style = 'percent';
			format.decimals = format.decimals ?? 0;
		}
	}
	const relation = fieldRelationConfig( field, type, rollupTargetType );
	// The reason the server flagged this rollup, or '' when it computes.
	const rollupInvalid =
		type === 'rollup' ? String( field.meta?.rollup_invalid ?? '' ) : '';
	const capabilities = field.cortext_capabilities ?? {};
	const operators = Array.isArray( capabilities.operators )
		? capabilities.operators
		: [];
	const base = {
		id,
		label,
		description,
		recordId: field.id,
		cortextType: type,
		cortextQueryType: queryType,
		cortextFilterType: filterType( queryType, field.meta ),
		sortable: capabilities.sortable === true,
		filterable: capabilities.filterable === true,
		operators,
		filterBy: dataViewsFilterByForType(
			filterType( queryType, field.meta ),
			operators
		),
		relatedCollectionId: relation?.targetCollectionId,
		relationMultiple: relation?.multiple,
		rollupAggregator: field.meta?.rollup_aggregator,
		rollupRelationFieldId: Number( field.meta?.rollup_relation_field_id ),
		// `title` when the rollup reads the related documents' titles.
		rollupTargetFieldId:
			! Number( field.meta?.rollup_target_field_id ) &&
			field.meta?.rollup_target_type === 'title'
				? 'title'
				: Number( field.meta?.rollup_target_field_id ),
		formulaExpression:
			formulaMeta.expression ?? field.meta?.expression ?? '',
		formulaResultType,
		formulaDepFieldIds: Array.isArray( formulaMeta.dep_field_ids )
			? formulaMeta.dep_field_ids.map( Number ).filter( Boolean )
			: [],
		// Header content is just an aria-hidden marker.
		// `ColumnHeaderActions` queries the DOM for it and portals our
		// combined-dropdown trigger into the owning <th>; DataViews'
		// built-in trigger is hidden via CSS on marker-bearing columns
		// (tech-debt.md#td-dataviews-header-extension-slots). Skipping the label here avoids leaking
		// duplicate text into the th's accessible/text content.
		header: (
			<HeaderLabel>
				<span
					className="cortext-column-header-marker"
					data-cortext-field-marker={ field.id }
					aria-hidden="true"
				/>
			</HeaderLabel>
		),
		getValue: ( { item } ) => fieldValue( item, id ),
		render: buildRender(
			id,
			type,
			label,
			elements,
			format,
			relation,
			formulaResultType
		),
		editable: EDITABLE_TYPES.has( type ),
		enableGlobalSearch: SEARCHABLE_TYPES.has( queryType ),
		cortextFieldType: type,
		// A select with option groups is a Status property: same storage,
		// its own icon.
		cortextIconType: optionGroups.length > 0 ? 'status' : type,
		cortextOptionGroups: optionGroups,
		cortextElements: elements,
		cortextFormat: format,
		cortextDefaultConfig: defaultConfig,
		cortextRollupInvalid: rollupInvalid,
		cortextRecordId: field.id,
	};

	switch ( type ) {
		case 'number':
			return {
				...base,
				type: 'number',
				format: dataViewsNumberFormat( format ),
				getValueFormatted: getNumberValueFormatted( format ),
				sort: sortNumberValues,
			};
		case 'unique_id':
			return {
				...base,
				type: 'integer',
				editable: false,
				getValueFormatted: ( { item } ) =>
					formatDisplay( fieldValue( item, id ), type, { format } ),
			};
		case 'email':
			return { ...base, type: 'email' };
		case 'phone':
			return { ...base, type: 'telephone' };
		case 'url':
			return { ...base, type: 'url', Edit: 'text' };
		case 'select':
			return {
				...base,
				type: 'text',
				// A Status lists its groups before its options in the filter.
				elements:
					optionGroups.length > 0
						? [
								...STATUS_GROUP_FILTER_ELEMENTS,
								...( elements ?? [] ),
						  ]
						: elements,
				sort: sortByOptionOrder( elements ),
			};
		case 'multiselect':
			return { ...base, type: 'array', elements };
		case 'person': {
			// Filters match user IDs; the choices are the people the
			// collection already shows. Sorting compares each row's
			// alphabetically first user name, like the server, which
			// leaves guests out.
			const namesOf = ( item ) =>
				peopleFromValue( fieldValue( item, id ) ).map(
					( person ) => person.name
				);
			const firstName = ( item ) =>
				peopleFromValue( fieldValue( item, id ) )
					.filter( ( person ) => ! person.guest )
					.map( ( person ) => person.name )
					.sort()[ 0 ] ?? '';
			return {
				...base,
				type: 'array',
				elements: personElements( people ),
				// Guests have no user ID, so filters skip them.
				getValue: ( { item } ) =>
					peopleFromValue( fieldValue( item, id ) )
						.filter( ( person ) => ! person.guest )
						.map( ( person ) => person.id ),
				// Counts everyone the cell shows, guests too, as the server does.
				getCalculationValue: ( { item } ) =>
					peopleFromValue( fieldValue( item, id ) ),
				getValueFormatted: ( { item } ) => namesOf( item ).join( ', ' ),
				sort: ( a, b, direction ) => {
					const diff = firstName( a ).localeCompare( firstName( b ) );
					return direction === 'asc' ? diff : -diff;
				},
			};
		}
		case 'checkbox':
			return {
				...base,
				type: 'boolean',
				getValue: ( { item } ) => checkboxFieldValue( item, id ),
			};
		case 'relation':
			return {
				...base,
				type: 'array',
				sort: sortRelationValues,
				filterBy: false,
			};
		case 'files':
			return {
				...base,
				type: 'array',
				enableSorting: false,
				filterBy: false,
			};
		case 'formula':
			if ( formulaResultType === 'number' ) {
				return {
					...base,
					type: 'number',
					editable: false,
					getValueFormatted: getNumberValueFormatted( format ),
					sort: sortNumberValues,
				};
			}
			if ( formulaResultType === 'checkbox' ) {
				return {
					...base,
					type: 'boolean',
					editable: false,
					getValue: ( { item } ) => checkboxFieldValue( item, id ),
				};
			}
			if (
				formulaResultType === 'date' ||
				formulaResultType === 'datetime'
			) {
				return {
					...base,
					type: formulaResultType,
					editable: false,
				};
			}
			return { ...base, type: 'text', editable: false };
		case 'rollup': {
			const aggregator = field.meta?.rollup_aggregator ?? 'count';
			const display = rollupDisplayType( field.meta );
			if ( ROLLUP_SCALAR_DATE_AGGREGATORS.has( aggregator ) ) {
				return {
					...base,
					type: display,
					editable: false,
					enableSorting: true,
				};
			}
			if ( ROLLUP_NUMERIC_AGGREGATORS.has( aggregator ) ) {
				return {
					...base,
					type: 'number',
					format: dataViewsNumberFormat( format ),
					editable: false,
					enableSorting: true,
					getValueFormatted: getNumberValueFormatted( format ),
					sort: ( aValue, bValue, direction ) => {
						const av = Number( aValue ?? 0 );
						const bv = Number( bValue ?? 0 );
						return direction === 'asc' ? av - bv : bv - av;
					},
				};
			}
			return {
				...base,
				type:
					display === 'relation' || display === 'multiselect'
						? 'array'
						: 'text',
				elements:
					display === 'person' ? personElements( people ) : elements,
				editable: false,
				enableSorting: false,
				filterBy: false,
			};
		}
		case 'date':
			return { ...base, type: 'date', sort: sortByDateRangeStart };
		case 'datetime':
			return { ...base, type: 'datetime', sort: sortByDateRangeStart };
		case 'text':
		default:
			return { ...base, type: 'text' };
	}
}
