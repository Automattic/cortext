// The layouts a collection view can use. Table, grid and list are DataViews
// layouts. Board is Cortext's own (tech-debt.md#td-dataviews-custom-layouts):
// DataViews has no way to register a layout, so a board view hands DataViews
// a grid view for its toolbar (search, filters, view options) and Cortext
// renders the columns itself.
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

// The DataViews layout that stands in for a Cortext layout.
export function dataViewsLayoutType( type ) {
	const layoutType = normalizeLayoutType( type );
	return layoutType === BOARD_LAYOUT_TYPE ? 'grid' : layoutType;
}
