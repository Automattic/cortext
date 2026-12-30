import apiFetch from '@wordpress/api-fetch';

// Moves a row between two neighbors in the collection's manual order.
// `before_id` is the row that comes after it, `after_id` the row before it.
// `right_next` says there may be rows past its only neighbor that aren't
// loaded, and it goes before those.
// With `parent_id` it also goes under that row, or to the top level for 0,
// and it needs no neighbors to go after the parent's sub-items.
export function postRowReorder(
	collectionId,
	rowId,
	{
		before_id: beforeId,
		after_id: afterId,
		right_next: rightNext,
		parent_id: parentId,
	},
	currentSort = null
) {
	return apiFetch( {
		path: `/cortext/v1/documents/${ rowId }/reorder`,
		method: 'POST',
		data: {
			collection_id: collectionId,
			before_id: beforeId,
			after_id: afterId,
			current_sort: currentSort,
			...( rightNext ? { right_next: true } : {} ),
			...( parentId === undefined ? {} : { parent_id: parentId } ),
		},
	} );
}
