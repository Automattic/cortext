import { useNavigate } from '@tanstack/react-router';
import { useCallback } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { useDocumentPeekActions } from '../components/DocumentPeekProvider';
import { DOCUMENT_PEEK_KIND } from '../components/peek/kinds';
import { useCreateRowDocument } from '../components/rowDocumentCreation';
import { useCreateDocument } from '../documents/actions';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import { computeDocumentUri } from '../router/useResolveEntity';
import { createTemplate } from './actions';
import { useInstantiateTemplate } from './hooks';
import { TEMPLATE_POST_TYPE } from './constants';
import { templateUri, templatesListUri } from './uris';

/**
 * Opens a template: a collection's centered in the peek, over the document
 * open there so closing it goes back to that document, and the others full
 * screen.
 *
 * @return {Function} Called with the template ID and, for a collection's
 *                    template, `{ collectionId, back }`. `back`, as
 *                    `{ label, onBack }`, leads back to the list it was
 *                    opened from.
 */
export function useOpenTemplate() {
	const navigate = useNavigate();
	const { openDocument } = useDocumentPeekActions();
	return useCallback(
		( templateId, { collectionId = null, back = null } = {} ) => {
			if ( collectionId ) {
				openDocument( {
					id: templateId,
					postType: TEMPLATE_POST_TYPE,
					collectionId,
					preferredMode: 'modal',
					over: true,
					back,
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
 * @return {Function} Called with `{ kind, collectionId, back }`; resolves to
 *                    the new template. Throws when it couldn't be created.
 */
export function useCreateTemplate() {
	const openTemplate = useOpenTemplate();
	return useCallback(
		async ( { kind, collectionId = null, back = null } ) => {
			const template = await createTemplate( {
				kind,
				...( collectionId ? { collection_id: collectionId } : {} ),
				title: __( 'Untitled template', 'cortext' ),
			} );
			if ( template?.id ) {
				openTemplate( template.id, { collectionId, back } );
			}
			return template;
		},
		[ openTemplate ]
	);
}

/**
 * Creates a document from a template, or a blank one, and opens it full
 * page: a page, or a document of the collection when there is one.
 *
 * @return {Function} Called with the template, or null for a blank
 *                    document, and `{ collectionId }`; resolves to the new
 *                    document. Throws when it couldn't be created.
 */
export function useCreateFromTemplateAndOpen() {
	const navigate = useNavigate();
	const instantiateTemplate = useInstantiateTemplate();
	const createRowDocument = useCreateRowDocument();
	const createDocument = useCreateDocument();
	return useCallback(
		async ( template, { collectionId = null } = {} ) => {
			let created;
			if ( template?.id ) {
				created = await instantiateTemplate( template.id );
			} else if ( collectionId ) {
				created = await createRowDocument( { collectionId } );
			} else {
				created = await createDocument();
			}
			if ( ! created?.id ) {
				return created;
			}
			if ( collectionId ) {
				// Full screen as from the peek, so the page knows which
				// collection the document came from.
				const { uri, search } =
					DOCUMENT_PEEK_KIND.getFullScreenLocation( {
						id: created.id,
						slug: created.slug,
						collectionId,
					} );
				navigate( { to: '/$', params: { _splat: uri }, search } );
				return created;
			}
			// Pages live in the sidebar's tree.
			notifySidebarTreeChanged( { revealId: created.id } );
			navigate( {
				to: '/$',
				params: { _splat: computeDocumentUri( created ) },
			} );
			return created;
		},
		[ createDocument, createRowDocument, instantiateTemplate, navigate ]
	);
}
