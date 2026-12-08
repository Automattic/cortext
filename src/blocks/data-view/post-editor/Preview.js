/**
 * What visitors see of the block, for the WordPress editor. It asks the
 * server for the block's render, which carries the views and how their rows
 * load, and mounts it the way the public page does. It brings in DataViews,
 * so the edit component loads it only once the block has a collection.
 */
import apiFetch from '@wordpress/api-fetch';
import { Disabled, Notice, Spinner } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import {
	PublicDataViewErrorBoundary,
	PublicDataViews,
} from '../../../components/PublicDataView';

/**
 * The init data the server render embeds, or null when it renders nothing,
 * as it does for a collection that isn't published.
 *
 * @param {string} html Rendered block markup.
 * @return {Object|null} Init data for `PublicDataViews`.
 */
export function initFromRender( html ) {
	const script = new window.DOMParser()
		.parseFromString( html ?? '', 'text/html' )
		.querySelector( '.cortext-dv-init' );
	if ( ! script ) {
		return null;
	}
	try {
		return JSON.parse( script.textContent );
	} catch {
		return null;
	}
}

/**
 * Outside Cortext the block shows the collection's own views wherever it
 * sits, so the render needs no post.
 *
 * @param {Object} props              Component props.
 * @param {number} props.collectionId Collection document ID.
 */
export default function Preview( { collectionId } ) {
	const [ init, setInit ] = useState();

	useEffect( () => {
		let isCurrent = true;
		setInit( undefined );
		apiFetch( {
			path: '/wp/v2/block-renderer/cortext/data-view',
			method: 'POST',
			data: {
				context: 'edit',
				attributes: { collectionId },
			},
		} )
			.then( ( response ) => {
				if ( isCurrent ) {
					setInit( initFromRender( response?.rendered ) );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setInit( false );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ collectionId ] );

	if ( init === undefined ) {
		return <Spinner />;
	}
	if ( init === false ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ __( 'The preview could not be loaded.', 'cortext' ) }
			</Notice>
		);
	}
	if ( init === null ) {
		return null;
	}
	return (
		<Disabled>
			<PublicDataViewErrorBoundary>
				<PublicDataViews init={ init } />
			</PublicDataViewErrorBoundary>
		</Disabled>
	);
}
