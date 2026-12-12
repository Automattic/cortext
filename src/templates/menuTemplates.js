// How many templates the New menus list before "More templates…". The blank
// document always comes first, so the menus show three ways to start.
export const MENU_TEMPLATES_LIMIT = 2;

function byMenuOrder( a, b ) {
	if ( a.is_default !== b.is_default ) {
		return a.is_default ? -1 : 1;
	}
	if ( ( a.last_used ?? 0 ) !== ( b.last_used ?? 0 ) ) {
		return ( b.last_used ?? 0 ) - ( a.last_used ?? 0 );
	}
	return ( b.modified ?? '' ).localeCompare( a.modified ?? '' );
}

/**
 * The templates a New menu lists: the default first, then the ones the user
 * used last, then the ones edited last.
 *
 * @param {Array} templates Templates from `useTemplates`.
 * @return {{shown: Array, hasMore: boolean}} The templates to list, and
 *                                            whether some are left out.
 */
export function menuTemplates( templates ) {
	return {
		shown: [ ...templates ]
			.sort( byMenuOrder )
			.slice( 0, MENU_TEMPLATES_LIMIT ),
		hasMore: templates.length > MENU_TEMPLATES_LIMIT,
	};
}
