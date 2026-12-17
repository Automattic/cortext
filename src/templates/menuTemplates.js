// How many templates the sidebar's New menus list before "More templates…".
// The blank document always comes first, so they show three ways to start.
export const MENU_TEMPLATES_LIMIT = 2;

// The default first, then the order set by dragging. Templates nobody placed
// yet share `menu_order` 0, so the newest edit leads among them, then the
// newest template.
function byMenuOrder( a, b ) {
	if ( a.is_default !== b.is_default ) {
		return a.is_default ? -1 : 1;
	}
	if ( ( a.menu_order ?? 0 ) !== ( b.menu_order ?? 0 ) ) {
		return ( a.menu_order ?? 0 ) - ( b.menu_order ?? 0 );
	}
	return (
		( b.modified ?? '' ).localeCompare( a.modified ?? '' ) || b.id - a.id
	);
}

/**
 * Templates in the order the New menus list them.
 *
 * @param {Array} templates Templates from `useTemplates`.
 * @return {Array} The default first, then the rest in their set order.
 */
export function sortMenuTemplates( templates ) {
	return [ ...templates ].sort( byMenuOrder );
}

/**
 * The templates a New menu lists, in menu order.
 *
 * @param {Array}   templates     Templates from `useTemplates`.
 * @param {Object}  options
 * @param {?number} options.limit How many to list, or null for all of them.
 * @return {{shown: Array, hasMore: boolean}} The templates to list, and
 *                                            whether some are left out.
 */
export function menuTemplates( templates, { limit = null } = {} ) {
	const sorted = sortMenuTemplates( templates );
	return {
		shown: limit === null ? sorted : sorted.slice( 0, limit ),
		hasMore: limit !== null && templates.length > limit,
	};
}
