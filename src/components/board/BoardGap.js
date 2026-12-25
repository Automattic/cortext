import { __, sprintf } from '@wordpress/i18n';

import LoadMore from '../LoadMore';
import { columnKey } from './boardColumns';

/**
 * Takes the place of a column's cards that aren't loaded yet. They load on
 * their own as it comes into view, unless cards go after them: those would
 * move away from whoever just put them there.
 *
 * @param {Object} props
 * @param {Object} props.column Column from boardColumns().
 * @param {Object} props.parts  Loaded parts, see useCollectionRows().
 */
export default function BoardGap( { column, parts } ) {
	const key = columnKey( column );
	return (
		<LoadMore
			className="cortext-board__gap"
			label={ sprintf(
				/* translators: %s: a board column, like "In progress" */
				__( 'Load more documents in %s', 'cortext' ),
				column.label
			) }
			isLoading={ parts.partsLoading.includes( key ) }
			hasFailed={ parts.partsFailed.includes( key ) }
			isManual={ column.gapIndex < column.rows.length }
			after={ parts.columns }
			onLoad={ () => parts.loadMore( key ) }
		/>
	);
}
