// How each peek kind (see kinds.js) finds its content again from the address
// alone, after a reload or from a link. Each component takes the peek's URI
// and reports once through onResolved( { docId, slug, postType, traitIds } )
// or onMissing() when the content is gone, in the Trash, or out of the
// user's reach. It renders nothing.
import apiFetch from '@wordpress/api-fetch';
import { useEffect } from '@wordpress/element';

import { useResolveDocument } from '../../router/useResolveEntity';
import {
	TEMPLATE_POST_TYPE,
	templateCollectionId,
} from '../../templates/constants';
import { parseTemplatesUri } from '../../templates/uris';
import { DOCUMENT_PEEK_KIND, TEMPLATE_PEEK_KIND, getPeekKind } from './kinds';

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

// A template isn't in the tree or any collection: it's read as it is, and its
// own collection is the one its properties come from.
function TemplatePeekRestore( { uri, onResolved, onMissing } ) {
	const templateId = parseTemplatesUri( uri )?.templateId ?? null;

	useEffect( () => {
		if ( ! templateId ) {
			onMissing();
			return undefined;
		}
		let cancelled = false;
		apiFetch( {
			path: `/wp/v2/crtxt_templates/${ templateId }?context=edit&_fields=id,meta`,
		} ).then(
			( record ) => {
				if ( cancelled ) {
					return;
				}
				const collectionId = templateCollectionId( record );
				onResolved( {
					docId: record.id,
					slug: '',
					postType: TEMPLATE_POST_TYPE,
					traitIds: collectionId ? [ collectionId ] : [],
				} );
			},
			() => ! cancelled && onMissing()
		);
		return () => {
			cancelled = true;
		};
	}, [ onMissing, onResolved, templateId ] );

	return null;
}

export const PEEK_RESTORE_KINDS = {
	[ DOCUMENT_PEEK_KIND.postType ]: DocumentPeekRestore,
	[ TEMPLATE_PEEK_KIND.postType ]: TemplatePeekRestore,
};

export function getPeekRestore( kind ) {
	return PEEK_RESTORE_KINDS[ getPeekKind( kind?.postType ).postType ];
}
