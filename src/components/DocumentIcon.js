import { useEntityRecord } from '@wordpress/core-data';
import { useEffect, useMemo, useState } from '@wordpress/element';

import './DocumentIcon.scss';

import useDelayedFlag from '../hooks/useDelayedFlag';
import DocumentIconView, {
	DEFAULT_DOCUMENT_ICON_SIZE,
	parseDocumentIcon,
} from './DocumentIconView';

export { parseDocumentIcon };

function ImageIcon( { id, size, alt, className, loading } ) {
	const { record } = useEntityRecord( 'root', 'media', id );
	const src =
		record?.media_details?.sizes?.thumbnail?.source_url ??
		record?.source_url ??
		null;
	// Keep the swatch until the browser has painted the image. REST can return
	// a URL before the bytes are ready, which otherwise leaves an empty slot.
	const [ hasImagePainted, setHasImagePainted ] = useState( false );
	useEffect( () => {
		setHasImagePainted( false );
	}, [ src ] );

	const isLoading = ! src || ! hasImagePainted;
	const showLoadingSwatch = useDelayedFlag( isLoading );
	const classes = [ 'cortext-document-icon' ];
	if ( className ) {
		classes.push( className );
	}

	const wrapperClasses = classes
		.concat( 'cortext-document-icon--image-wrap' )
		.join( ' ' );
	const swatchClasses = [
		'cortext-document-icon--image-loading',
		showLoadingSwatch && 'cortext-document-icon--image-loading-visible',
	]
		.filter( Boolean )
		.join( ' ' );

	return (
		<span
			className={ wrapperClasses }
			style={ { width: size, height: size } }
		>
			{ isLoading && (
				<span className={ swatchClasses } aria-hidden="true" />
			) }
			{ src && (
				<img
					className="cortext-document-icon--image"
					src={ src }
					alt={ alt ?? '' }
					width={ size }
					height={ size }
					loading={ loading }
					decoding="async"
					onLoad={ () => setHasImagePainted( true ) }
					// Failed images should not leave the loading swatch running
					// forever. Let the browser show its normal broken-image UI.
					onError={ () => setHasImagePainted( true ) }
					style={ { opacity: hasImagePainted ? 1 : 0 } }
				/>
			) }
		</span>
	);
}

// A document's icon in the app, which looks up the address of an uploaded one.
export default function DocumentIcon( {
	icon,
	size = DEFAULT_DOCUMENT_ICON_SIZE,
	alt,
	className,
	loading = 'lazy',
} ) {
	const parsed = useMemo( () => parseDocumentIcon( icon ), [ icon ] );
	if ( parsed?.type === 'image' ) {
		return (
			<ImageIcon
				id={ parsed.id }
				size={ size }
				alt={ alt }
				className={ className }
				loading={ loading }
			/>
		);
	}
	return (
		<DocumentIconView
			icon={ icon }
			size={ size }
			alt={ alt }
			className={ className }
		/>
	);
}
