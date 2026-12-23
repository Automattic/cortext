// What a link in a URL property shows. The public page builds the same labels
// in `includes/FieldValues/UrlTitle.php`. Both sides run
// `tests/fixtures/url-labels.json`, so a change to one side needs the same
// change on the other.

// Only http(s) addresses are links. Anything else (relative paths, mailto:,
// plain strings) shows as text, so there's never a broken link.
const LINK_PATTERN = /^https?:\/\//i;

const GITHUB_PATTERN =
	/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?=[/?#]|$)/i;

/**
 * The address a URL property's value links to, or '' when it isn't a link.
 *
 * @param {*} value Stored value.
 * @return {string} Address.
 */
export function linkAddress( value ) {
	const text = String( value ?? '' ).trim();
	return LINK_PATTERN.test( text ) ? text : '';
}

/**
 * Whether a URL property shows titles. Rollups and other values have no such
 * setting and show the address.
 *
 * @param {string}  type   Display type.
 * @param {?Object} format Property's format.
 * @return {boolean} Whether to show a title instead of the address.
 */
export function showsUrlTitle( type, format ) {
	return type === 'url' && format?.full_address === false;
}

/**
 * The title a row carries for a URL property, or null when it has none or
 * it belongs to another address than the one the property holds now.
 *
 * @param {?Object} meta    Row values, by key.
 * @param {string}  fieldId Field, as `field-<id>`.
 * @param {*}       value   The property's value.
 * @return {?{url: string, title: string, icon: (string|undefined)}} Title.
 */
export function urlTitleFromMeta( meta, fieldId, value ) {
	const entry = meta?.[ fieldId.replace( /^field-/, 'url-title-' ) ];
	return entry?.title && entry.url === linkAddress( value ) ? entry : null;
}

/**
 * The label in two parts, so the number of a GitHub issue or pull request can
 * look different from its title.
 *
 * @param {string} url     Address.
 * @param {string} [title] Title of the page, if there is one.
 * @return {{ number: string, text: string }} `number` is '' for other links.
 */
export function urlLabelParts( url, title ) {
	const github = GITHUB_PATTERN.exec( url );
	if ( title ) {
		return { number: github ? `#${ github[ 2 ] }` : '', text: title };
	}
	return {
		number: '',
		text: github
			? `${ github[ 1 ] }#${ github[ 2 ] }`
			: url.replace( /^https?:\/\/(?:www\.)?/i, '' ).replace( /\/$/, '' ),
	};
}

export function urlLabel( url, title ) {
	const { number, text } = urlLabelParts( url, title );
	return number ? `${ number } ${ text }` : text;
}
