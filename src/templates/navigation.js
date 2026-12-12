import { useNavigate } from '@tanstack/react-router';
import { useCallback } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { useDocumentPeekActions } from '../components/DocumentPeekProvider';
import { createTemplate } from './actions';
import { TEMPLATE_POST_TYPE } from './constants';
import { templateUri, templatesListUri } from './uris';

/**
 * Opens a template: a collection's in the peek, like its documents, and the
 * others full screen.
 *
 * @return {Function} Called with the template ID and, for a collection's
 *                    template, `{ collectionId }`.
 */
export function useOpenTemplate() {
	const navigate = useNavigate();
	const { openDocument } = useDocumentPeekActions();
	return useCallback(
		( templateId, { collectionId = null } = {} ) => {
			if ( collectionId ) {
				openDocument( {
					id: templateId,
					postType: TEMPLATE_POST_TYPE,
					collectionId,
				} );
				return;
			}
			navigate( {
				to: '/$',
				params: { _splat: templateUri( templateId ) },
			} );
		},
		[ navigate, openDocument ]
	);
}

/**
 * Opens a templates list full screen.
 *
 * @return {Function} Called with the collection, record or ID, or null for
 *                    the templates of the sidebar's New menu.
 */
export function useOpenTemplatesList() {
	const navigate = useNavigate();
	return useCallback(
		( collection = null ) =>
			navigate( {
				to: '/$',
				params: { _splat: templatesListUri( collection ) },
			} ),
		[ navigate ]
	);
}

/**
 * Starts an untitled template and opens it.
 *
 * @return {Function} Called with `{ kind, collectionId }`; resolves to the
 *                    new template. Throws when it couldn't be created.
 */
export function useCreateTemplate() {
	const openTemplate = useOpenTemplate();
	return useCallback(
		async ( { kind, collectionId = null } ) => {
			const template = await createTemplate( {
				kind,
				...( collectionId ? { collection_id: collectionId } : {} ),
				title: __( 'Untitled template', 'cortext' ),
			} );
			if ( template?.id ) {
				openTemplate( template.id, { collectionId } );
			}
			return template;
		},
		[ openTemplate ]
	);
}
