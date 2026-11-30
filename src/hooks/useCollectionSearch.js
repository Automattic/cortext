import { useEntityRecords } from '@wordpress/core-data';
import { useRef } from '@wordpress/element';

import { DOCUMENT_POST_TYPE, collectionSearchQuery } from '../collections';
import useDebouncedValue from './useDebouncedValue';

const SEARCH_DEBOUNCE_MS = 150;

/**
 * Collections matching `search`, for pickers. Keeps the previous results
 * while the next query loads so the list does not flash empty while typing.
 *
 * @param {string}  search                   Raw search input.
 * @param {Object}  options                  Query options.
 * @param {boolean} options.withSingularName Include the singular names.
 * @return {{records: Array|null, isResolving: boolean, hasResolved: boolean}} Matches and loading state.
 */
export default function useCollectionSearch(
	search,
	{ withSingularName = false } = {}
) {
	const term = search.trim();
	const debouncedTerm = useDebouncedValue( term, SEARCH_DEBOUNCE_MS );
	const { records, isResolving, hasResolved } = useEntityRecords(
		'postType',
		DOCUMENT_POST_TYPE,
		collectionSearchQuery( debouncedTerm, { withSingularName } )
	);
	const lastRecords = useRef( null );
	if ( records ) {
		lastRecords.current = records;
	}

	return {
		records: records ?? lastRecords.current,
		isResolving: isResolving || term !== debouncedTerm,
		hasResolved: hasResolved && term === debouncedTerm,
	};
}
