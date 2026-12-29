import { ColorPalette } from '@wordpress/components';
import { store as coreStore, useEntityProp } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { __ } from '@wordpress/i18n';

import {
	collectionColorOf,
	collectionColorStyle,
	collectionHueNames,
} from '../documents/collectionColor';
import InspectorRow from './InspectorRow';
import useCollectionHues from '../hooks/useCollectionHues';

import './CollectionColor.scss';

// A collection's color, as the index of one of the palette's hues, from its
// record, with the editor's autosave writing any change.
export function useCollectionColor( postId, postType ) {
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const { editEntityRecord } = useDispatch( coreStore );
	return [
		collectionColorOf( postId, meta?.cortext_collection_color ),
		( index ) =>
			editEntityRecord( 'postType', postType, postId, {
				meta: { cortext_collection_color: index },
			} ),
	];
}

// The six hues to pick a collection's color from, in the palette's shades.
export function CollectionColorControl( { postId, postType } ) {
	const hues = useCollectionHues();
	const [ index, setIndex ] = useCollectionColor( postId, postType );
	if ( ! hues.length ) {
		return null;
	}
	const names = collectionHueNames();
	const colors = hues.map( ( color, hue ) => ( {
		name: names[ hue ],
		color,
	} ) );

	return (
		<InspectorRow
			className="cortext-collection-color"
			label={ __( 'Color', 'cortext' ) }
		>
			<ColorPalette
				aria-label={ __( 'Collection color', 'cortext' ) }
				colors={ colors }
				value={ hues[ index ] }
				onChange={ ( color ) => {
					const picked = hues.indexOf( color );
					if ( picked >= 0 ) {
						setIndex( picked );
					}
				} }
				disableCustomColors
				clearable={ false }
			/>
		</InspectorRow>
	);
}

// The band at the top of a collection, in its color. A cover takes its
// place.
export function CollectionBand( { postId, postType } ) {
	const [ index ] = useCollectionColor( postId, postType );
	const [ cover ] = useEntityProp(
		'postType',
		postType,
		'featured_media',
		postId
	);
	if ( Number( cover ) > 0 ) {
		return null;
	}
	return (
		<div
			className="cortext-collection-band"
			style={ collectionColorStyle( index ) }
			aria-hidden="true"
		/>
	);
}
