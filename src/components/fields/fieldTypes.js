import { __ } from '@wordpress/i18n';
import { Icon } from '@wordpress/components';
import {
	atSymbol,
	backup,
	calendar,
	check,
	code,
	drafts,
	formatListBullets,
	globe,
	key,
	link,
	media,
	mapMarker,
	mobile,
	pencil,
	postAuthor,
	tag,
	typography,
} from '@wordpress/icons';

import './fieldTypes.scss';

import { hasSystemFieldIcon } from './systemFieldIconIds';
import { STATUS_GROUPS } from '../../hooks/statusGroups';

// Inline SVG for the "number" type. `@wordpress/icons` doesn't ship a
// numeric glyph that reads as "single number" (formatListNumbered looks
// like an ordered list), so we draw a `#` at the same stroke weight.
const numberIcon = (
	<svg
		xmlns="http://www.w3.org/2000/svg"
		viewBox="0 0 24 24"
		width="24"
		height="24"
	>
		<path
			d="M9.5 5l-1 5H5v1.5h3.2l-.7 3.5H4v1.5h3.2L6.5 19h1.5l.7-3.5h3.5L11.5 19h1.5l.7-3.5h3v-1.5h-2.7l.7-3.5H17V9h-3.2l.7-4h-1.5l-.7 4h-3.5l.7-4h-1.5z"
			fill="currentColor"
		/>
	</svg>
);

// Inline SVG for "date and time": a calendar with a clock face. Mirrors
// Keep "Date" and "Date and time" as separate field choices.
const datetimeIcon = (
	<svg
		xmlns="http://www.w3.org/2000/svg"
		viewBox="0 0 24 24"
		width="24"
		height="24"
	>
		<path
			d="M19 4h-2V3a1 1 0 1 0-2 0v1H9V3a1 1 0 1 0-2 0v1H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h7.1a5.5 5.5 0 1 1 8.4-7H21V6a2 2 0 0 0-2-2zm0 6H5V6h2v1a1 1 0 1 0 2 0V6h6v1a1 1 0 1 0 2 0V6h2v4zm-2 4v3h-3v1.5h4.5V14H17z"
			fill="currentColor"
		/>
		<circle
			cx="17"
			cy="17"
			r="4.5"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
		/>
	</svg>
);

export const FIELD_TYPES = [
	{ value: 'text', label: __( 'Text', 'cortext' ), icon: typography },
	{ value: 'number', label: __( 'Number', 'cortext' ), icon: numberIcon },
	{
		value: 'select',
		label: __( 'Select', 'cortext' ),
		icon: formatListBullets,
	},
	{
		value: 'multiselect',
		label: __( 'Multi-select', 'cortext' ),
		icon: tag,
	},
	{ value: 'date', label: __( 'Date', 'cortext' ), icon: calendar },
	{
		value: 'datetime',
		label: __( 'Date and time', 'cortext' ),
		icon: datetimeIcon,
	},
	{ value: 'checkbox', label: __( 'Checkbox', 'cortext' ), icon: check },
	{ value: 'files', label: __( 'Files & media', 'cortext' ), icon: media },
	{ value: 'person', label: __( 'Person', 'cortext' ), icon: postAuthor },
	{ value: 'relation', label: __( 'Relation', 'cortext' ), icon: link },
	{ value: 'rollup', label: __( 'Rollup', 'cortext' ), icon: backup },
	{ value: 'formula', label: __( 'Formula', 'cortext' ), icon: code },
	{ value: 'url', label: __( 'URL', 'cortext' ), icon: globe },
	{ value: 'email', label: __( 'Email', 'cortext' ), icon: atSymbol },
	{ value: 'phone', label: __( 'Phone', 'cortext' ), icon: mobile },
	{ value: 'place', label: __( 'Place', 'cortext' ), icon: mapMarker },
	{ value: 'unique_id', label: __( 'ID', 'cortext' ), icon: key },
];

// A select whose options sit in the three fixed workflow groups. Not a
// stored type: the field saves as `select` with `status_groups`, so it only
// shows up in the add menu and as the icon of such a select.
export const STATUS_FIELD_TYPE = {
	value: 'status',
	label: __( 'Status', 'cortext' ),
	icon: drafts,
};

// The add-property menu: every stored type, with Status after Select.
export const ADD_FIELD_TYPES = FIELD_TYPES.flatMap( ( fieldType ) =>
	fieldType.value === 'select'
		? [ fieldType, STATUS_FIELD_TYPE ]
		: [ fieldType ]
);

export function fieldTypeDefinition( type ) {
	return ADD_FIELD_TYPES.find( ( fieldType ) => fieldType.value === type );
}

// Starting options for a new Status property, one per group. The first option
// is also its default value.
export function defaultStatusConfig() {
	const options = {
		todo: { value: 'not-started', label: __( 'Not started', 'cortext' ) },
		in_progress: {
			value: 'in-progress',
			label: __( 'In progress', 'cortext' ),
		},
		done: { value: 'done', label: __( 'Done', 'cortext' ) },
	};
	return {
		status_groups: true,
		options: STATUS_GROUPS.map( ( group ) => ( {
			...options[ group.id ],
			color: group.color,
			group: group.id,
		} ) ),
	};
}

// Types that ask for more than a name before the property is added.
export const FIELD_TYPES_WITH_SETUP = [
	'relation',
	'rollup',
	'formula',
	'unique_id',
];

// What adding a property of a type that needs no setup sends: a name and a
// type, and for a Status, the select with its starting options.
export function newPropertyInput( type, name ) {
	return type === STATUS_FIELD_TYPE.value
		? { title: name, type: 'select', ...defaultStatusConfig() }
		: { title: name, type };
}

export function fieldTypeLabel( type ) {
	return fieldTypeDefinition( type )?.label;
}

export function FieldTypeIcon( { type, className = '' } ) {
	const definition = fieldTypeDefinition( type );
	if ( ! definition?.icon ) {
		return null;
	}

	return (
		<span
			className={ `cortext-field-type-icon ${ className }`.trim() }
			data-cortext-field-type={ type }
			aria-hidden="true"
		>
			<Icon icon={ definition.icon } />
		</span>
	);
}

const SYSTEM_FIELD_ICONS = {
	created_at: calendar,
	created_by: postAuthor,
	modified_at: pencil,
	modified_by: postAuthor,
};

// The icon a property shows wherever DataViews lists properties, as its
// Add filter menu: a system property's own, or its type's, the same one its
// column header shows. The title takes text's, so every item has one.
// `icon` isn't part of DataViews' Field API; Cortext's patch to DataViews
// reads it (tech-debt.md#td-dataviews-action-menu-icons).
export function dataViewFieldIcon( field ) {
	if ( hasSystemFieldIcon( field.id ) ) {
		return SYSTEM_FIELD_ICONS[ field.id ];
	}
	const type = field.cortextIconType ?? field.cortextType;
	return fieldTypeDefinition( type === 'title' ? 'text' : type )?.icon;
}

export function SystemFieldIcon( { fieldId, className = '' } ) {
	if ( ! hasSystemFieldIcon( fieldId ) ) {
		return null;
	}
	const icon = SYSTEM_FIELD_ICONS[ fieldId ];
	if ( ! icon ) {
		return null;
	}

	return (
		<span
			className={ `cortext-field-type-icon ${ className }`.trim() }
			data-cortext-system-field={ fieldId }
			aria-hidden="true"
		>
			<Icon icon={ icon } />
		</span>
	);
}
