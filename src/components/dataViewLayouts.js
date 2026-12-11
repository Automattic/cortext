// The layouts a collection view can use. Table, grid and list are DataViews
// layouts. Board, calendar and timeline are Cortext's own
// (tech-debt.md#td-dataviews-custom-layouts): DataViews has no way to
// register a layout, so these views hand DataViews a grid view for its
// toolbar (search, filters, view options) and Cortext renders the rest.
import { __, isRTL } from '@wordpress/i18n';
import {
	blockTable,
	calendar,
	category,
	columns,
	formatListBullets,
	formatListBulletsRTL,
} from '@wordpress/icons';

import { timelineIcon } from './timeline/timelineIcon';

export const BOARD_LAYOUT_TYPE = 'board';
export const CALENDAR_LAYOUT_TYPE = 'calendar';
export const TIMELINE_LAYOUT_TYPE = 'timeline';

// Layouts Cortext draws itself. They show every row at once, with no pages.
const CORTEXT_LAYOUT_TYPES = [
	BOARD_LAYOUT_TYPE,
	CALENDAR_LAYOUT_TYPE,
	TIMELINE_LAYOUT_TYPE,
];

export const DATA_VIEW_LAYOUT_TYPES = [
	'table',
	'grid',
	'list',
	...CORTEXT_LAYOUT_TYPES,
];

// Layouts that keep their own list of visible fields. The table keeps its
// columns in `view.fields`.
export const DATA_VIEW_FIELD_LAYOUT_TYPES = [
	'grid',
	'list',
	...CORTEXT_LAYOUT_TYPES,
];

export function normalizeLayoutType( type ) {
	return DATA_VIEW_LAYOUT_TYPES.includes( type ) ? type : 'table';
}

export function isCortextLayout( type ) {
	return CORTEXT_LAYOUT_TYPES.includes( type );
}

export function layoutLabel( type ) {
	switch ( normalizeLayoutType( type ) ) {
		case 'grid':
			return __( 'Grid', 'cortext' );
		case 'list':
			return __( 'List', 'cortext' );
		case BOARD_LAYOUT_TYPE:
			return __( 'Board', 'cortext' );
		case CALENDAR_LAYOUT_TYPE:
			return __( 'Calendar', 'cortext' );
		case TIMELINE_LAYOUT_TYPE:
			return __( 'Timeline', 'cortext' );
		default:
			return __( 'Table', 'cortext' );
	}
}

// The DataViews layout that stands in for a Cortext layout.
export function dataViewsLayoutType( type ) {
	const layoutType = normalizeLayoutType( type );
	return isCortextLayout( layoutType ) ? 'grid' : layoutType;
}

export function layoutIcon( type ) {
	switch ( normalizeLayoutType( type ) ) {
		case 'grid':
			return category;
		case 'list':
			return isRTL() ? formatListBulletsRTL : formatListBullets;
		case BOARD_LAYOUT_TYPE:
			return columns;
		case CALENDAR_LAYOUT_TYPE:
			return calendar;
		case TIMELINE_LAYOUT_TYPE:
			return timelineIcon;
		default:
			return blockTable;
	}
}

// The layouts a view can pick, in menu order.
export function layoutChoices() {
	return DATA_VIEW_LAYOUT_TYPES.map( ( type ) => ( {
		value: type,
		label: layoutLabel( type ),
		icon: layoutIcon( type ),
	} ) );
}
