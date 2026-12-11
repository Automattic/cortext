// Mentions of pages outside Cortext. Pasting a link and picking Mention
// saves a plain link with its own class, the page title as its text and the
// site's icon in a data attribute, so readers and feeds see a normal link.
// The title and icon come from core's url-details endpoint, like the
// bookmark card's.
import { renderToString } from '@wordpress/element';
import { create, insert } from '@wordpress/rich-text';

import { getSiteName } from '../../blocks/bookmark/details';
import {
	LINK_MENTION_CLASS,
	LINK_MENTION_FORMAT,
	LINK_MENTION_ICON_ATTRIBUTE,
} from './constants';
import { cssUrl } from './icon';

const ICON_STYLE_ATTRIBUTE = 'data-cortext-link-mention-icons';

/**
 * The chip's text. While the details load (`undefined`) it shows the link,
 * then the page title, or the hostname when the page has none or the
 * request failed (`null`).
 *
 * @param {string}            url     Linked page.
 * @param {?Object|undefined} details url-details response.
 * @return {string} Text to show.
 */
export function getLinkMentionLabel( url, details ) {
	if ( details === undefined ) {
		return url;
	}
	return details?.title || getSiteName( url ) || url;
}

/**
 * The chip as HTML, with a trailing space so the caret can sit after it.
 *
 * @param {string}            url     Linked page.
 * @param {?Object|undefined} details url-details response.
 * @return {string} HTML.
 */
export function getLinkMentionHtml( url, details ) {
	// Only web addresses, as on the public page: a `data:` icon would also
	// bloat the saved content.
	const icon = /^https?:\/\//i.test( details?.icon ?? '' )
		? details.icon
		: undefined;
	return renderToString(
		<>
			<a
				className={ LINK_MENTION_CLASS }
				href={ url }
				{ ...( icon ? { [ LINK_MENTION_ICON_ATTRIBUTE ]: icon } : {} ) }
			>
				{ getLinkMentionLabel( url, details ) }
			</a>{ ' ' }
		</>
	);
}

/**
 * Fills a chip inserted before its details arrived: the one linking to
 * `url` that still shows the link. A chip is a single object character in
 * rich text, so the text around it and the caret keep their places.
 *
 * @param {Object|string} content Rich text holding the chip, as the block
 *                                stores it.
 * @param {string}        url     Linked page.
 * @param {?Object}       details url-details response, or null when it failed.
 * @return {?Object} The new rich text value, or null when the chip is gone.
 */
export function fillPendingLinkMention( content, url, details ) {
	const value = create( { html: content } );
	// Compared as rich text keeps it: the link's `&` comes back as `&amp;`.
	const [ pending ] = create( {
		html: getLinkMentionHtml( url, undefined ).trimEnd(),
	} ).replacements;
	const index = value.replacements.findIndex(
		( replacement ) =>
			replacement?.type === LINK_MENTION_FORMAT &&
			replacement.attributes?.href === url &&
			replacement.innerHTML === pending.innerHTML
	);
	if ( index === -1 ) {
		return null;
	}
	return insert(
		value,
		create( { html: getLinkMentionHtml( url, details ).trimEnd() } ),
		index,
		index + 1
	);
}

function escapeAttribute( value ) {
	return String( value ).replace( /["\\\n\r]/g, '\\$&' );
}

/**
 * One rule per icon in `root`, setting the variable the chip's `::before`
 * draws.
 *
 * @param {Element} root Where to look for chips.
 * @return {string} CSS.
 */
export function linkMentionIconRules( root ) {
	const icons = new Set(
		[
			...root.querySelectorAll(
				`.${ LINK_MENTION_CLASS }[${ LINK_MENTION_ICON_ATTRIBUTE }]`
			),
		].map( ( anchor ) =>
			anchor.getAttribute( LINK_MENTION_ICON_ATTRIBUTE )
		)
	);
	return [ ...icons ]
		.map(
			( icon ) =>
				`.${ LINK_MENTION_CLASS }[${ LINK_MENTION_ICON_ATTRIBUTE }="${ escapeAttribute(
					icon
				) }"]{--cortext-link-mention-icon:${ cssUrl( icon ) }}`
		)
		.join( '\n' );
}

// Icons live in a stylesheet instead of on the chip, like person avatars:
// rich text reads the chip's attributes back into the block on every edit,
// so an inline style would end up saved in the content.
export function retainLinkMentionIconStyles( ownerDocument ) {
	const head = ownerDocument?.head;
	const view = ownerDocument?.defaultView;
	if ( ! head || ! ownerDocument.body ) {
		return () => {};
	}

	const style = ownerDocument.createElement( 'style' );
	style.setAttribute( ICON_STYLE_ATTRIBUTE, '' );
	head.appendChild( style );
	const render = () => {
		const rules = linkMentionIconRules( ownerDocument.body );
		if ( style.textContent !== rules ) {
			style.textContent = rules;
		}
	};
	let scheduled = false;
	const observer = view?.MutationObserver
		? new view.MutationObserver( () => {
				if ( scheduled ) {
					return;
				}
				scheduled = true;
				view.requestAnimationFrame( () => {
					scheduled = false;
					render();
				} );
		  } )
		: null;
	render();
	observer?.observe( ownerDocument.body, {
		attributes: true,
		attributeFilter: [ LINK_MENTION_ICON_ATTRIBUTE ],
		childList: true,
		subtree: true,
	} );

	return () => {
		observer?.disconnect();
		style.remove();
	};
}

// A plain click on a chip opens the page in a new tab. In the editor a link
// would otherwise load inside the canvas.
export function retainLinkMentionClicks( ownerDocument ) {
	function onClick( event ) {
		if (
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		) {
			return;
		}
		const anchor = event.target?.closest?.( `a.${ LINK_MENTION_CLASS }` );
		if ( ! anchor ) {
			return;
		}
		event.preventDefault();
		ownerDocument.defaultView?.open(
			anchor.getAttribute( 'href' ),
			'_blank',
			'noopener,noreferrer'
		);
	}
	ownerDocument.addEventListener( 'click', onClick, true );
	return () => ownerDocument.removeEventListener( 'click', onClick, true );
}
