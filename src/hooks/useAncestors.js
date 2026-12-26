import { useEntityRecords } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useEffect, useMemo, useRef } from '@wordpress/element';

import { ancestorsQuery, POST_TYPE } from '../components/page-queries';
import { SIDEBAR_TREE_CHANGED_EVENT } from './sidebarTreeInvalidation';

/**
 * The documents above one, as the breadcrumb climbs them: its parent pages,
 * the collections it's in, and whatever is above those.
 *
 * @param {?number} documentId Document id, or null for none.
 * @return {{ancestors: ?Object[], hasLoaded: boolean}} The ancestors the user
 *         can read, in no particular order. `hasLoaded` stays true while they
 *         refresh.
 */
export default function useAncestors( documentId ) {
	const query = useMemo( () => ancestorsQuery( documentId ), [ documentId ] );
	const { records, hasResolved } = useEntityRecords(
		'postType',
		POST_TYPE,
		query,
		{ enabled: Boolean( documentId ) }
	);
	return {
		ancestors: records,
		hasLoaded: hasResolved || Array.isArray( records ),
	};
}

/**
 * Asks for a document's ancestors as soon as it's the one to open, so the
 * breadcrumb has its whole path when the document paints, and keeps every path
 * seen so far current when the tree changes.
 *
 * @param {?number} documentId Document about to open, or null for none.
 */
export function usePreloadAncestors( documentId ) {
	const { invalidateResolution } = useDispatch( 'core' );
	const askedRef = useRef( new Set() );
	useAncestors( documentId );

	useEffect( () => {
		if ( documentId ) {
			askedRef.current.add( documentId );
		}
	}, [ documentId ] );

	useEffect( () => {
		const refresh = () =>
			askedRef.current.forEach( ( id ) =>
				invalidateResolution( 'getEntityRecords', [
					'postType',
					POST_TYPE,
					ancestorsQuery( id ),
				] )
			);
		window.addEventListener( SIDEBAR_TREE_CHANGED_EVENT, refresh );
		return () =>
			window.removeEventListener( SIDEBAR_TREE_CHANGED_EVENT, refresh );
	}, [ invalidateResolution ] );
}
