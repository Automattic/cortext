// The layouts a collection view can use. Table, grid and list are DataViews
// layouts. Board is Cortext's own (tech-debt.md#td-dataviews-custom-layouts):
// DataViews has no way to register a layout, so a board view hands DataViews
// a grid view for its toolbar (search, filters, view options) and Cortext
// renders the columns itself.
import { __, isRTL } from '@wordpress/i18n';
import {
	blockTable,
	category,
	columns,
	formatListBullets,
	formatListBulletsRTL,
} from '@wordpress/icons';

export const BOARD_LAYOUT_TYPE = 'board';

export const DATA_VIEW_LAYOUT_TYPES = [
	'table',
	'grid',
	'list',
	BOARD_LAYOUT_TYPE,
];

// Layouts that keep their own list of visible fields. The table keeps its
// columns in `view.fields`.
export const DATA_VIEW_FIELD_LAYOUT_TYPES = [
	'grid',
	'list',
	BOARD_LAYOUT_TYPE,
];

export function normalizeLayoutType( type ) {
	return DATA_VIEW_LAYOUT_TYPES.includes( type ) ? type : 'table';
}

export function layoutLabel( type ) {
	switch ( normalizeLayoutType( type ) ) {
		case 'grid':
			return __( 'Grid', 'cortext' );
		case 'list':
			return __( 'List', 'cortext' );
		case BOARD_LAYOUT_TYPE:
			return __( 'Board', 'cortext' );
		default:
			return __( 'Table', 'cortext' );
	}
}

// The DataViews layout that stands in for a Cortext layout.
export function dataViewsLayoutType( type ) {
	const layoutType = normalizeLayoutType( type );
	return layoutType === BOARD_LAYOUT_TYPE ? 'grid' : layoutType;
}

export function layoutIcon( type ) {
	switch ( normalizeLayoutType( type ) ) {
		case 'grid':
			return category;
		case 'list':
			return isRTL() ? formatListBulletsRTL : formatListBullets;
		case BOARD_LAYOUT_TYPE:
			return columns;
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
