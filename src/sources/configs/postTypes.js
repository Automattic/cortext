import apiFetch from '@wordpress/api-fetch';
import { SelectControl, Spinner } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { registerSourceConfig } from '../registry';

export const POST_TYPE_SOURCE = 'post-type';

// Kinds of content that aren't posts anyone would list.
const HIDDEN_TYPES = new Set( [
	DOCUMENT_POST_TYPE,
	'crtxt_field',
	'attachment',
	'nav_menu_item',
	'wp_block',
	'wp_navigation',
	'wp_template',
	'wp_template_part',
	'wp_global_styles',
	'wp_font_family',
	'wp_font_face',
] );

/**
 * The post types a collection can show, as select options.
 *
 * @param {Object} types Post types from `/wp/v2/types`, by slug.
 * @return {Array} `{ value, label }` options.
 */
export function postTypeOptions( types ) {
	return Object.values( types ?? {} )
		.filter( ( type ) => ! HIDDEN_TYPES.has( type.slug ) )
		.map( ( type ) => ( { value: type.slug, label: type.name } ) );
}

/**
 * Which kind of content from this site to show.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
export function PostTypeConfig( { config, onChange } ) {
	const [ options, setOptions ] = useState( null );
	useEffect( () => {
		let cancelled = false;
		apiFetch( { path: '/wp/v2/types?context=edit' } )
			.catch( () => ( {} ) )
			.then( ( types ) => {
				if ( cancelled ) {
					return;
				}
				const found = postTypeOptions( types );
				setOptions( found );
				if ( ! config.post_type && found.length > 0 ) {
					onChange( { ...config, post_type: found[ 0 ].value } );
				}
			} );
		return () => {
			cancelled = true;
		};
		// Loads once; picks the first type only when none was picked.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [] );

	if ( ! options ) {
		return <Spinner />;
	}
	return (
		<SelectControl
			__nextHasNoMarginBottom
			__next40pxDefaultSize
			label={ __( 'Show', 'cortext' ) }
			help={ __(
				'Each post becomes a document that updates as the post changes. The posts themselves stay as they are, and opening one from the collection opens the post.',
				'cortext'
			) }
			value={ config.post_type ?? '' }
			options={ options }
			onChange={ ( postType ) =>
				onChange( { ...config, post_type: postType } )
			}
		/>
	);
}

registerSourceConfig( POST_TYPE_SOURCE, {
	Config: PostTypeConfig,
	isReady: ( config ) => Boolean( config?.post_type ),
} );
