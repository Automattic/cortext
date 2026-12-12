import { computeDocumentUri, parseIdFromUri } from '../router/useResolveEntity';

// `templates` lists the templates of the sidebar's New menu,
// `<collection>/templates` a collection's, and `templates/<id>` opens one.
export const TEMPLATES_URI = 'templates';

const LIST_SUFFIX = `/${ TEMPLATES_URI }`;

export function templateUri( templateId ) {
	return `${ TEMPLATES_URI }/${ templateId }`;
}

/**
 * Address of a templates list.
 *
 * @param {?Object|number} collection Collection record or ID, or null for the
 *                                    templates of the sidebar's New menu.
 * @return {string} Route URI.
 */
export function templatesListUri( collection = null ) {
	if ( ! collection ) {
		return TEMPLATES_URI;
	}
	const prefix =
		typeof collection === 'object'
			? computeDocumentUri( collection )
			: `${ collection }`;
	return `${ prefix }${ LIST_SUFFIX }`;
}

/**
 * Reads a templates address.
 *
 * @param {string} uri Route URI.
 * @return {?Object} `{ list: true, collectionId }` for a list,
 *                   `{ templateId }` for a template, null otherwise.
 */
export function parseTemplatesUri( uri ) {
	if ( uri === TEMPLATES_URI ) {
		return { list: true, collectionId: null };
	}
	if ( uri.endsWith( LIST_SUFFIX ) ) {
		const collectionId = parseIdFromUri(
			uri.slice( 0, -LIST_SUFFIX.length )
		);
		return collectionId ? { list: true, collectionId } : null;
	}
	if ( uri.startsWith( `${ TEMPLATES_URI }/` ) ) {
		const templateId = parseIdFromUri(
			uri.slice( TEMPLATES_URI.length + 1 )
		);
		return templateId ? { templateId } : null;
	}
	return null;
}
