// How each peek kind (see kinds.js) finds its content again from the address
// alone, after a reload or from a link. Each component takes the peek's URI
// and reports once through onResolved( { docId, slug, postType, traitIds } )
// or onMissing() when the content is gone, in the Trash, or out of the
// user's reach. It renders nothing.
import { useEffect } from '@wordpress/element';

import { useResolveDocument } from '../../router/useResolveEntity';
import { DOCUMENT_PEEK_KIND, getPeekKind } from './kinds';

function DocumentPeekRestore( { uri, onResolved, onMissing } ) {
	const { entity, traitIds, isResolving, notFound } =
		useResolveDocument( uri );

	useEffect( () => {
		if ( isResolving ) {
			return;
		}
		if ( notFound || ! entity || entity.status === 'trash' ) {
			onMissing();
			return;
		}
		onResolved( {
			docId: entity.id,
			slug: entity.slug ?? '',
			postType: entity.type,
			traitIds,
		} );
	}, [ entity, isResolving, notFound, onMissing, onResolved, traitIds ] );

	return null;
}

export const PEEK_RESTORE_KINDS = {
	[ DOCUMENT_PEEK_KIND.postType ]: DocumentPeekRestore,
};

export function getPeekRestore( kind ) {
	return PEEK_RESTORE_KINDS[ getPeekKind( kind?.postType ).postType ];
}
