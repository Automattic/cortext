// Maps a link to the attributes the bookmark card stores. The details come
// from core's `/wp-block-editor/v1/url-details` endpoint, which reads the
// page's title, description, Open Graph image and favicon. Storing them on
// the block keeps the card's text as it was when it was made, even if the
// page later changes or goes away. The image and icon are links to the
// page's own files, so those can still break.

/**
 * The card's site label: the link's hostname without a leading `www.`.
 * url-details has no `og:site_name`, and the hostname is what readers
 * recognize anyway.
 *
 * @param {string} url Link the card points to.
 * @return {string} Hostname, or an empty string for an unparsable URL.
 */
export function getSiteName( url ) {
	try {
		return new URL( url ).hostname.replace( /^www\./, '' );
	} catch {
		return '';
	}
}

/**
 * @param {string}  url     Link the card points to.
 * @param {?Object} details url-details response, or nothing when the
 *                          request failed.
 * @return {Object} Block attributes for the card.
 */
export function toBookmarkAttributes( url, details ) {
	return {
		title: details?.title || undefined,
		description: details?.description || undefined,
		image: details?.image || undefined,
		icon: details?.icon || undefined,
		siteName: getSiteName( url ) || undefined,
	};
}

/**
 * Whether the card already holds details. `siteName` counts, so a link
 * whose page returned nothing isn't requested again on every load.
 *
 * @param {Object} attributes Block attributes.
 * @return {boolean} True once the details were requested and stored.
 */
export function hasBookmarkDetails( attributes ) {
	const { title, description, image, icon, siteName } = attributes;
	return !! ( title || description || image || icon || siteName );
}
