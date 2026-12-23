import { useState } from '@wordpress/element';

/**
 * The icon of the site a link leads to, loaded from that site. The PHP
 * renders print the same image with `includes/RemoteIcon.php`.
 *
 * @param {Object}  props
 * @param {string}  [props.src]      Icon address.
 * @param {string}  props.className  Class of the image.
 * @param {?Object} [props.fallback] Shown without an icon, or when it fails.
 */
export default function RemoteIcon( { src, className, fallback = null } ) {
	const [ failedSrc, setFailedSrc ] = useState( null );
	if ( ! src || src === failedSrc ) {
		return fallback;
	}
	return (
		// `loading` goes before `src`, or some browsers start loading at once.
		<img
			loading="lazy"
			decoding="async"
			referrerPolicy="no-referrer"
			className={ className }
			src={ src }
			alt=""
			onError={ () => setFailedSrc( src ) }
		/>
	);
}
