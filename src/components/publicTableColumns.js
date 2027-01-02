// The narrowest a column of long text gets before the table scrolls instead.
const TEXT_COLUMN_WIDTH = '14rem';

const TEXT_TYPES = new Set( [ 'text', 'email', 'url', 'telephone' ] );

/**
 * Keeps the text columns of a published table wide enough to read. Text can
 * wrap at any word, so with many columns the browser would otherwise squeeze
 * it into one word per line before the table scrolls.
 *
 * A column is at least as wide as its longest value, up to a cap. A width the
 * author gave it is never widened.
 *
 * @param {Object}   view   View as DataViews takes it.
 * @param {Object[]} fields DataViews fields.
 * @param {Object[]} rows   Rows on the page.
 * @return {Object} The view, with a least width for its text columns.
 */
export function withTextColumnStyles( view, fields, rows ) {
	if ( view.type !== 'table' ) {
		return view;
	}
	const styles = {};
	for ( const field of fields ) {
		// The title has its own width, which leaves room next to it on a
		// phone, in frontend.scss.
		if (
			field.id === 'title' ||
			! TEXT_TYPES.has( field.type ) ||
			field.elements?.length > 0 ||
			field.cortextFieldType === 'relation' ||
			! view.fields?.includes( field.id )
		) {
			continue;
		}
		const longest = Math.max(
			0,
			...rows.map(
				( item ) => String( field.getValue( { item } ) ?? '' ).length
			)
		);
		const saved = view.layout?.styles?.[ field.id ];
		if ( longest === 0 || saved?.minWidth ) {
			continue;
		}
		const limits = [ `${ longest }ch`, TEXT_COLUMN_WIDTH ];
		if ( saved?.width ) {
			limits.push(
				typeof saved.width === 'number'
					? `${ saved.width }px`
					: saved.width
			);
		}
		styles[ field.id ] = {
			...saved,
			minWidth: `max(7rem, min(${ limits.join( ', ' ) }))`,
		};
	}
	if ( Object.keys( styles ).length === 0 ) {
		return view;
	}
	return {
		...view,
		layout: {
			...view.layout,
			styles: { ...view.layout?.styles, ...styles },
		},
	};
}
