// The table columns for a collection's properties: what `propertyFields`
// says about each property, plus the cell and header DataViews draws.
import EditableCell, {
	formatDateValue,
	formatDisplay,
	formatNumberValue,
} from '../components/EditableCell';
import { SystemFieldIcon } from '../components/fields/fieldTypes';
import { elementsFromOptions } from './optionElements';
import { sortByDateRangeStart } from '../utils/dateRange';
import { STATUS_GROUP_FILTER_ELEMENTS } from './statusGroups';
import { peopleFromValue } from '../components/fields/PersonChips';
import {
	EDITABLE_TYPES,
	ROLLUP_NUMERIC_AGGREGATORS,
	ROLLUP_SCALAR_DATE_AGGREGATORS,
	checkboxFieldValue,
	fieldValue,
	personElements,
	propertyField,
	rollupDisplayType,
	systemPropertyFields,
} from '../utils/propertyFields';

// Re-export for existing call sites. The implementation lives in
// `optionElements` (a leaf module with no React/component imports) so
// it can be pulled into both UI code and Jest unit tests of
// `useFieldMutations` without dragging `@wordpress/components` along.
export { elementsFromOptions };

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

// What each built-in property's column draws on top of the property.
function withSystemChrome( property ) {
	const { id, label } = property;
	const render =
		property.cortextFieldType === 'datetime'
			? ( { item } ) => (
					<span className="cortext-cell-readonly">
						{ formatDateValue( item?.[ id ], 'datetime' ) }
					</span>
			  )
			: ( { item } ) => (
					<span className="cortext-cell-readonly">
						{ property.getValueFormatted( { item } ) }
					</span>
			  );
	return {
		...property,
		header: <SystemHeaderLabel fieldId={ id }>{ label }</SystemHeaderLabel>,
		render,
	};
}

// The built-in properties' columns; see `systemPropertyFields`.
export function systemFields( people ) {
	return systemPropertyFields( people ).map( withSystemChrome );
}

export function mapField( field, people = [] ) {
	const model = propertyField( field );
	const {
		id,
		label,
		cortextFieldType: type,
		cortextElements: elements,
		cortextFormat: format,
		cortextOptionGroups: optionGroups,
		formulaResultType,
	} = model;
	// The cell takes a relation's settings as one object.
	const relation =
		model.relatedCollectionId === undefined
			? undefined
			: {
					targetCollectionId: model.relatedCollectionId,
					multiple: model.relationMultiple,
			  };
	const base = {
		...model,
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
		render: buildRender(
			id,
			type,
			label,
			elements,
			format,
			relation,
			formulaResultType
		),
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
