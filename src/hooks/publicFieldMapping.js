/**
 * Read-only field mapping for the public frontend.
 *
 * Takes the lightweight field definitions from the REST response
 * ({ id, label, type, options }) and produces DataViews field specs
 * with read-only renderers. No EditableCell, no editor dependencies.
 */

import { __ } from '@wordpress/i18n';

import { dataViewsFilterByForType, elementsFromOptions } from './fieldMapping';
import { STATUS_GROUPS } from './statusGroups';
import { sortByDateRangeStart } from '../utils/dateRange';
import { formatDisplay } from '../utils/formatDisplay';
import { placeCoordsKey } from '../utils/place';
import {
	filesFromValue,
	filesPreviewField,
} from '../components/fields/FilesPreview';
import { peopleFromValue } from '../components/fields/PersonChips';
import DocumentIconView, {
	parseDocumentIcon,
} from '../components/DocumentIconView';
import RelationRefChips from '../components/relations/RelationRefChips';

const PUBLIC_SEARCHABLE_TYPES = new Set( [
	'text',
	'email',
	'phone',
	'url',
	'place',
	'select',
	'multiselect',
	'relation',
	'rollup',
] );
const PUBLIC_FILTER_OPERATORS = {
	text: [ 'is', 'isNot', 'contains', 'notContains', 'startsWith' ],
	email: [ 'is', 'isNot', 'contains', 'notContains', 'startsWith' ],
	phone: [ 'is', 'isNot', 'contains', 'notContains', 'startsWith' ],
	url: [ 'is', 'isNot', 'contains', 'notContains', 'startsWith' ],
	place: [ 'is', 'isNot', 'contains', 'notContains', 'startsWith' ],
	number: [ 'is', 'greaterThan', 'lessThan', 'between' ],
	date: [ 'on', 'before', 'after', 'between' ],
	datetime: [ 'on', 'before', 'after' ],
	select: [ 'isAny', 'isNone' ],
	multiselect: [ 'isAny', 'isNone' ],
};

function publicFilterByForType( type ) {
	return dataViewsFilterByForType(
		type,
		PUBLIC_FILTER_OPERATORS[ type ] ?? []
	);
}

function isPublicSearchable( type ) {
	return PUBLIC_SEARCHABLE_TYPES.has( type );
}

// A document's own icon before its title, as the app's tables and boards draw
// it. Those without one get none.
function TitleIcon( { item } ) {
	const icon = item?.meta?.cortext_document_icon;
	return parseDocumentIcon( icon ) ? (
		<span className="cortext-public-row-icon" aria-hidden="true">
			<DocumentIconView icon={ icon } imageUrl={ item.icon_url } />
		</span>
	) : null;
}

const TITLE_FIELD = {
	id: 'title',
	label: __( 'Title', 'cortext' ),
	type: 'text',
	enableGlobalSearch: true,
	enableHiding: false,
	enableSorting: false,
	filterBy: publicFilterByForType( 'text' ),
	getValue: ( { item } ) => textValue( item?.title?.rendered ),
	rendersIcon: true,
	// A row readers can open links to its page.
	render: ( { item } ) => (
		<>
			<TitleIcon item={ item } />
			{ item?.link ? (
				<a className="cortext-public-row-link" href={ item.link }>
					{ item?.title?.rendered ?? '' }
				</a>
			) : (
				item?.title?.rendered ?? ''
			) }
		</>
	),
};

// Where a related document's chip leads: its page, when readers can open it.
const publicRowLink = ( ref ) => ref?.link ?? '';

const COVER_FIELD = {
	id: 'cover',
	label: __( 'Cover', 'cortext' ),
	type: 'media',
	enableGlobalSearch: false,
	enableSorting: false,
	filterBy: false,
	getValue: ( { item } ) => item?.cover?.url ?? '',
	render: ( { item } ) => {
		const cover = item?.cover;
		if ( ! cover?.url ) {
			return null;
		}
		return <img src={ cover.url } alt={ cover.alt ?? '' } loading="lazy" />;
	},
};

const SYSTEM_FIELDS = [
	{
		id: 'created_at',
		label: __( 'Created', 'cortext' ),
		type: 'datetime',
		enableGlobalSearch: false,
		enableSorting: false,
		filterBy: false,
		getValue: ( { item } ) => textValue( item?.created_at ),
		render: ( { item } ) => {
			const value = item?.created_at;
			if ( ! value ) {
				return '';
			}
			const date = new Date( value );
			return Number.isNaN( date.getTime() )
				? ''
				: date.toLocaleDateString();
		},
	},
	{
		id: 'created_by',
		label: __( 'Created by', 'cortext' ),
		type: 'text',
		enableGlobalSearch: true,
		enableSorting: false,
		filterBy: publicFilterByForType( 'text' ),
		getValue: ( { item } ) => textValue( item?.created_by ),
		render: ( { item } ) => (
			<span className="cortext-cell-readonly">
				{ item?.created_by ? String( item.created_by ) : '' }
			</span>
		),
	},
	{
		id: 'modified_at',
		label: __( 'Last edited', 'cortext' ),
		type: 'datetime',
		enableGlobalSearch: false,
		enableSorting: false,
		filterBy: false,
		getValue: ( { item } ) => textValue( item?.modified_at ),
		render: ( { item } ) => {
			const value = item?.modified_at;
			if ( ! value ) {
				return '';
			}
			const date = new Date( value );
			return Number.isNaN( date.getTime() )
				? ''
				: date.toLocaleDateString();
		},
	},
	{
		id: 'modified_by',
		label: __( 'Last edited by', 'cortext' ),
		type: 'text',
		enableGlobalSearch: true,
		enableSorting: false,
		filterBy: publicFilterByForType( 'text' ),
		getValue: ( { item } ) => textValue( item?.modified_by ),
		render: ( { item } ) => (
			<span className="cortext-cell-readonly">
				{ item?.modified_by ? String( item.modified_by ) : '' }
			</span>
		),
	},
];

function relationTitle( entry ) {
	if ( ! entry ) {
		return '';
	}
	if ( typeof entry !== 'object' ) {
		return String( entry );
	}
	return (
		entry?.title?.raw ||
		entry?.title?.rendered ||
		( entry?.id ? `#${ entry.id }` : '' )
	);
}

function formatPublicRelation( value ) {
	const refs = Array.isArray( value ) ? value : [ value ];
	return refs.map( relationTitle ).filter( Boolean ).join( ', ' );
}

function formatPublicDisplay( value, type, elements, format, coords ) {
	if ( type === 'relation' ) {
		return formatPublicRelation( value );
	}
	if ( type === 'files' ) {
		return formatDisplay( value, type, { linkFiles: true } );
	}
	if ( type === 'person' ) {
		return formatDisplay( value, type );
	}
	if ( type === 'rollup' ) {
		// Date-range rollups arrive as a { start, end } object.
		if (
			value &&
			typeof value === 'object' &&
			! Array.isArray( value ) &&
			( 'start' in value || 'end' in value )
		) {
			return formatDisplay( value, 'rollup-date-range' );
		}
		// Other rollups are a scalar or an array of the target field's
		// values. An array can hold relation references (objects), which
		// formatDisplay stringifies to "[object Object]". textValue reads
		// their titles instead.
		return textValue( value );
	}
	return formatDisplay( value, type, { elements, format, coords } );
}

function textValue( value ) {
	if ( value === null || value === undefined ) {
		return '';
	}
	if ( Array.isArray( value ) ) {
		return value.map( textValue ).filter( Boolean ).join( ', ' );
	}
	if ( typeof value === 'object' ) {
		return relationTitle( value );
	}
	return String( value );
}

function arrayValue( value ) {
	const list = Array.isArray( value ) ? value : [ value ];
	return list.map( textValue ).filter( Boolean );
}

function numberValue( value ) {
	if ( value === null || value === undefined || value === '' ) {
		return '';
	}
	if ( typeof value === 'number' ) {
		return Number.isFinite( value ) ? value : '';
	}
	if ( typeof value === 'string' ) {
		const trimmed = value.trim();
		if ( trimmed === '' ) {
			return '';
		}
		const number = Number( trimmed );
		return Number.isFinite( number ) ? number : value;
	}
	return textValue( value );
}

function publicValue( value, type ) {
	switch ( type ) {
		case 'relation':
			return formatPublicRelation( value );
		case 'multiselect':
			return arrayValue( value );
		case 'files':
			return filesFromValue( value ).map( ( file ) => file.filename );
		case 'person':
			return peopleFromValue( value ).map( ( person ) => person.name );
		case 'checkbox':
			return value === true;
		case 'number':
		case 'unique_id':
			return numberValue( value );
		case 'text':
		case 'email':
		case 'url':
		case 'select':
		case 'date':
		case 'datetime':
		default:
			return textValue( value );
	}
}

const FORMULA_RESULT_TYPES = new Set( [
	'text',
	'number',
	'date',
	'datetime',
	'checkbox',
] );

/**
 * Builds a DataViews-compatible field spec from a REST field definition.
 *
 * @param {Object}      fieldDef          Field definition from the REST response.
 * @param {number}      fieldDef.id
 * @param {string}      fieldDef.label
 * @param {string}      fieldDef.type
 * @param {boolean}     fieldDef.sortable Whether the rows endpoint can sort by it.
 * @param {string|null} fieldDef.options  JSON-encoded options string.
 * @return {Object} DataViews field spec.
 */
function mapPublicField( fieldDef ) {
	const id = `field-${ fieldDef.id }`;
	const { label, type } = fieldDef;
	let displayType = type;
	if ( type === 'formula' ) {
		displayType = FORMULA_RESULT_TYPES.has( fieldDef.formulaResultType )
			? fieldDef.formulaResultType
			: 'text';
	}
	const elements = elementsFromOptions( fieldDef.options );
	const format =
		type === 'unique_id' ? { id_prefix: fieldDef.idPrefix ?? '' } : null;

	const base = {
		id,
		label,
		// The board groups cards by these, like `mapField` in the app.
		cortextFieldType: type,
		cortextOptionGroups:
			type === 'select' && fieldDef.statusGroups ? STATUS_GROUPS : [],
		enableSorting: false,
		enableGlobalSearch: isPublicSearchable( displayType ),
		filterBy: publicFilterByForType( displayType ),
		getValue: ( { item } ) =>
			publicValue( item?.meta?.[ id ] ?? null, displayType ),
		render: ( { item } ) =>
			formatPublicDisplay(
				item?.meta?.[ id ] ?? null,
				displayType,
				elements,
				format,
				displayType === 'place'
					? item?.meta?.[ placeCoordsKey( id ) ]
					: undefined
			),
	};

	switch ( displayType ) {
		case 'number':
		case 'unique_id':
			return {
				...base,
				type: 'number',
			};
		case 'email':
			return {
				...base,
				type: 'email',
			};
		case 'phone':
			return {
				...base,
				type: 'telephone',
			};
		case 'url':
			return {
				...base,
				type: 'url',
			};
		case 'select':
			return {
				...base,
				type: 'text',
				elements,
				// Lets a saved Status filter match by group.
				cortextElements: elements,
			};
		case 'multiselect':
			return {
				...base,
				type: 'array',
				elements,
			};
		case 'date':
		case 'datetime':
			return {
				...base,
				type: 'datetime',
				sort: sortByDateRangeStart,
			};
		case 'checkbox':
			return {
				...base,
				type: 'boolean',
			};
		case 'relation':
			return {
				...base,
				type: 'text',
				filterBy: false,
				render: ( { item } ) => (
					<RelationRefChips
						value={ item?.meta?.[ id ] ?? [] }
						hrefFor={ publicRowLink }
						expandable
					/>
				),
			};
		case 'files':
		case 'person':
			return {
				...base,
				type: 'array',
				filterBy: false,
			};
		case 'rollup':
			return {
				...base,
				type: 'text',
				filterBy: false,
			};
		case 'text':
		default:
			return {
				...base,
				type: 'text',
			};
	}
}

/**
 * Builds the full field list for a public DataViews instance.
 *
 * Returns every available field. DataViews uses `view.fields` to
 * control which columns are visible. Pre-filtering here would cause
 * hidden fields to disappear from the field-visibility settings.
 *
 * @param {Array} fieldDefs Field definitions from the REST response.
 * @return {Object[]} DataViews field specs.
 */
export function buildPublicFields( fieldDefs ) {
	const customFields = fieldDefs.map( mapPublicField );
	const previewFields = fieldDefs
		.filter( ( fieldDef ) => fieldDef.type === 'files' )
		.map( ( fieldDef ) =>
			filesPreviewField( {
				id: `field-${ fieldDef.id }`,
				label: fieldDef.label,
			} )
		);
	return [
		TITLE_FIELD,
		COVER_FIELD,
		...previewFields,
		...customFields,
		...SYSTEM_FIELDS,
	];
}
