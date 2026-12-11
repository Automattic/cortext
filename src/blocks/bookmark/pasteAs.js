// Pure helpers for the "Paste as" menu, kept apart from the component so
// they can be tested without an editor.
import { getBlockVariations } from '@wordpress/blocks';
import { isURL } from '@wordpress/url';

import { parseTarget } from '../../router/entityRouteReducer';
import { TEMPLATE_POST_TYPE } from '../../templates/constants';

/**
 * The pasted text when it is a single http(s) link, else null.
 *
 * @param {string} text Plain text from the clipboard.
 * @return {?string} The link, trimmed.
 */
export function getPastedLink( text ) {
	const trimmed = ( text ?? '' ).trim();
	if (
		! trimmed ||
		/\s/.test( trimmed ) ||
		! /^https?:\/\//i.test( trimmed ) ||
		! isURL( trimmed )
	) {
		return null;
	}
	return trimmed;
}

/**
 * Whether a provider the embed block knows (YouTube, X…) recognizes the
 * link. The menu then suggests Embed first instead of Bookmark.
 *
 * @param {string} url Pasted link.
 * @return {boolean} True for a known embed provider.
 */
export function isKnownEmbed( url ) {
	return (
		getBlockVariations( 'core/embed' )?.some( ( { patterns } ) =>
			patterns?.some( ( pattern ) => pattern.test( url ) )
		) ?? false
	);
}

/**
 * The path a link opens in the Cortext workspace, like `/notes-42` for
 * `…/wp-admin/admin.php?page=cortext&p=/notes-42`, else null.
 *
 * @param {string} url               Pasted link.
 * @param {Object} settings          Defaults to `cortextSettings`.
 * @param {string} settings.adminUrl The site's wp-admin address.
 * @param {string} settings.menuSlug The workspace's admin page.
 * @return {?string} Path without the leading slash.
 */
function getWorkspacePath(
	url,
	{
		adminUrl = '/wp-admin/',
		menuSlug = 'cortext',
	} = window.cortextSettings ?? {}
) {
	let link;
	let admin;
	try {
		link = new URL( url );
		admin = new URL(
			'admin.php',
			new URL(
				adminUrl.endsWith( '/' ) ? adminUrl : `${ adminUrl }/`,
				window.location.origin
			)
		);
	} catch {
		return null;
	}
	if (
		link.origin !== admin.origin ||
		link.pathname !== admin.pathname ||
		link.searchParams.get( 'page' ) !== menuSlug
	) {
		return null;
	}
	return ( link.searchParams.get( 'p' ) ?? '' ).replace( /^\//, '' );
}

/**
 * Whether a link opens the Cortext workspace, whatever it shows there.
 *
 * @param {string} url      Pasted link.
 * @param {Object} settings Defaults to `cortextSettings`.
 * @return {boolean} True for a workspace address.
 */
export function isWorkspaceLink( url, settings ) {
	return getWorkspacePath( url, settings ) !== null;
}

/**
 * The id of the Cortext document a link opens in the workspace, else null.
 * The path is read the way the router reads it. Public permalinks are left
 * out: they hold no id, only the slugs of the page and its parents.
 *
 * @param {string} url      Pasted link.
 * @param {Object} settings Defaults to `cortextSettings`.
 * @return {?number} Document id.
 */
export function getDocumentIdFromLink( url, settings ) {
	const path = getWorkspacePath( url, settings );
	if ( path === null ) {
		return null;
	}
	const target = parseTarget( path );
	return target.kind === 'document' &&
		target.id &&
		target.postType !== TEMPLATE_POST_TYPE
		? target.id
		: null;
}

/**
 * What the menu offers. Inside text only the inline options make sense:
 * Bookmark and Embed are blocks of their own.
 *
 * @param {Object}  options
 * @param {boolean} options.mention Whether the link can become a mention.
 * @param {boolean} options.inText  Whether it was pasted inside text.
 * @return {string[]} Options, in menu order.
 */
export function getPasteAsOptions( { mention = false, inText = false } = {} ) {
	const inline = mention ? [ 'mention', 'url' ] : [ 'url' ];
	return inText ? inline : [ ...inline, 'bookmark', 'embed' ];
}

/**
 * The option the menu starts on.
 *
 * @param {string}  url             Pasted link.
 * @param {Object}  options
 * @param {boolean} options.mention Whether the link can become a mention.
 * @return {string} One of the options from `getPasteAsOptions`.
 */
export function getDefaultPasteAsOption( url, { mention = false } = {} ) {
	if ( mention ) {
		return 'mention';
	}
	return isKnownEmbed( url ) ? 'embed' : 'bookmark';
}
