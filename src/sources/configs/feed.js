import { TextControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { registerSourceConfig } from '../registry';

export const FEED_SOURCE = 'feed';

/**
 * Whether what someone typed could be a web address. The server has the
 * last word, and finds the feed when it's a site's address.
 *
 * @param {string} text Typed address.
 * @return {boolean} True when it looks like one.
 */
export function looksLikeAddress( text ) {
	return /^(https?:\/\/)?[^\s/.]+\.[^\s]+$/i.test( ( text ?? '' ).trim() );
}

/**
 * Which feed to sync.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
export function FeedConfig( { config, onChange } ) {
	return (
		<TextControl
			__nextHasNoMarginBottom
			__next40pxDefaultSize
			label={ __( 'Feed address', 'cortext' ) }
			placeholder="https://example.com/feed"
			help={ __(
				'An RSS or Atom feed. A site’s address works too.',
				'cortext'
			) }
			type="url"
			value={ config.url ?? '' }
			onChange={ ( url ) => onChange( { ...config, url } ) }
			spellCheck={ false }
		/>
	);
}

registerSourceConfig( FEED_SOURCE, {
	Config: FeedConfig,
	isReady: ( config ) => looksLikeAddress( config?.url ),
} );
