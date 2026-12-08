import { useEntityRecords } from '@wordpress/core-data';
import { useMemo, useRef } from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../collections';
import useDebouncedValue from '../hooks/useDebouncedValue';
import { definesTrait, hasTrait, isInTree } from './capabilities';

const ACTIVE_STATUSES = [ 'draft', 'private', 'publish' ];

/**
 * Pages the given documents can move into, matching `search`. Leaves out
 * the documents themselves, collections, and the page they are all already
 * in. `showTopLevel` is true when one of them isn't at the top level of the
 * tree yet, which includes documents that live only in collections.
 * `showOutsideTree` is true when one of them is a page with traits, which
 * can leave the tree and live only in its collections.
 *
 * @param {Object[]} records              Documents to move.
 * @param {string}   search               Typed search.
 * @param {Object}   options
 * @param {boolean}  options.inCollection The documents come from a
 *                                        collection's table, so they all
 *                                        carry a trait.
 * @return {{destinations: Object[], showTopLevel: boolean, showOutsideTree: boolean, hasResolved: boolean}}
 *         Destinations, and whether the first search came back.
 */
export default function useMoveDestinations(
	records,
	search,
	{ inCollection = false } = {}
) {
	const debouncedSearch = useDebouncedValue( search, 150 );
	const ids = records.map( ( record ) => record.id ).join( ',' );
	const query = useMemo(
		() => ( {
			search: debouncedSearch,
			...( debouncedSearch ? { orderby: 'relevance' } : {} ),
			per_page: 20,
			status: ACTIVE_STATUSES,
			context: 'edit',
			cortext_in_tree: 1,
			cortext_no_collections: 1,
			exclude: ids.split( ',' ).map( Number ),
			// The list shows pages only, so the icon needs just the meta:
			// records without the trait and tree flags count as pages.
			_fields: 'id,parent,title,meta',
		} ),
		[ debouncedSearch, ids ]
	);
	const { records: fetched } = useEntityRecords(
		'postType',
		DOCUMENT_POST_TYPE,
		query
	);
	// Keep the last results while the next search loads, so the list (and
	// the highlighted item Enter picks) doesn't empty between keystrokes.
	const lastFetched = useRef( null );
	if ( fetched ) {
		lastFetched.current = fetched;
	}
	const pages = fetched ?? lastFetched.current;

	const destinations = useMemo(
		() =>
			( pages ?? [] ).filter(
				( page ) =>
					! records.every(
						( record ) =>
							isInTree( record ) && record.parent === page.id
					)
			),
		[ pages, records ]
	);
	const showTopLevel =
		! search &&
		records.some( ( record ) => ! isInTree( record ) || record.parent > 0 );

	const showOutsideTree =
		! search &&
		records.some(
			( record ) =>
				isInTree( record ) &&
				! definesTrait( record ) &&
				( inCollection || hasTrait( record ) )
		);

	return {
		destinations,
		showTopLevel,
		showOutsideTree,
		hasResolved: Boolean( pages ),
	};
}
