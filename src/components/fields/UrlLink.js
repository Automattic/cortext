import { useSyncExternalStore } from '@wordpress/element';
import { Icon, link as linkIcon } from '@wordpress/icons';

import RemoteIcon from '../RemoteIcon';
import {
	linkAddress,
	urlLabelParts,
	urlTitleFromMeta,
} from '../../utils/urlLabel';
import { readUrlTitle, subscribeToUrlTitles } from '../../utils/urlTitles';

/**
 * A URL property's link: the title of its page or, without one, its short
 * address. The full address shows on hover.
 *
 * @param {Object}  props
 * @param {string}  props.url            Address.
 * @param {?Object} props.title          `{ title, icon }`, or null.
 * @param {?Object} [props.fallbackIcon] Shown when the site has no icon.
 */
export function UrlLink( { url, title, fallbackIcon } ) {
	const { number, text } = urlLabelParts( url, title?.title );
	return (
		<a
			href={ url }
			title={ url }
			target="_blank"
			rel="noopener noreferrer"
			className={
				'cortext-cell-link cortext-url-link' +
				( title ? '' : ' cortext-url-link--address' )
			}
			onClick={ ( event ) => event.stopPropagation() }
		>
			<RemoteIcon
				className="cortext-url-link__icon"
				src={ title?.icon }
				fallback={ fallbackIcon }
			/>
			<span className="cortext-url-link__text">
				{ number ? (
					<>
						<span className="cortext-url-link__number">
							{ number }
						</span>{ ' ' }
					</>
				) : null }
				{ text }
			</span>
		</a>
	);
}

/**
 * The link in the app, which picks up a title read in this session.
 *
 * @param {Object}  props
 * @param {number}  props.rowId   Row.
 * @param {string}  props.fieldId Field, as `field-<id>`.
 * @param {string}  props.value   The property's value, a link.
 * @param {?Object} props.meta    Row values, by key.
 */
export default function RowUrlLink( { rowId, fieldId, value, meta } ) {
	const url = linkAddress( value );
	// A title read in this session is newer than the row's.
	const title =
		useSyncExternalStore( subscribeToUrlTitles, () =>
			readUrlTitle( rowId, fieldId, url )
		) ?? urlTitleFromMeta( meta, fieldId, value );

	return (
		<UrlLink
			url={ url }
			title={ title }
			fallbackIcon={
				<Icon
					className="cortext-url-link__icon"
					icon={ linkIcon }
					size={ 16 }
				/>
			}
		/>
	);
}
