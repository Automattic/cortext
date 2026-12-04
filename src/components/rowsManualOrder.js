import apiFetch from '@wordpress/api-fetch';

// Moves a row between two neighbors in the collection's manual order.
// `before_id` is the row that comes after it, `after_id` the row before it.
export function postRowReorder(
	collectionId,
	rowId,
	{ before_id: beforeId, after_id: afterId },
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
		},
	} );
}
