import { __, sprintf } from '@wordpress/i18n';
import { createBlock } from '@wordpress/blocks';
import {
	BlockIcon,
	MediaUploadCheck,
	store as blockEditorStore,
	useBlockProps,
} from '@wordpress/block-editor';
import { Button, Placeholder } from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { createInterpolateElement } from '@wordpress/element';
import { audio, file as fileIcon, image, video } from '@wordpress/icons';

import MediaPicker from '../../components/MediaPicker';
import { canShowInFolder, describeLargeFile, showInFolder } from './largeFile';
import SmallNotice from './SmallNotice';

const ICONS = { audio, video };

function smallLabel( kind, name ) {
	if ( kind === 'video' ) {
		return __( 'Video too large to copy', 'cortext' );
	}
	if ( kind === 'audio' ) {
		return __( 'Audio too large to copy', 'cortext' );
	}
	return name.toLowerCase().endsWith( '.pdf' )
		? __( 'PDF too large to copy', 'cortext' )
		: __( 'File too large to copy', 'cortext' );
}

function toImageBlock( media ) {
	const large = media.sizes?.large?.url;
	return createBlock( 'core/image', {
		id: media.id,
		url: large ?? media.url,
		alt: media.alt ?? '',
		sizeSlug: large ? 'large' : 'full',
		linkDestination: 'none',
	} );
}

export default function Edit( { attributes, clientId, context } ) {
	const blockProps = useBlockProps();
	const { replaceBlock } = useDispatch( blockEditorStore );
	const { path, name, megabytes } = describeLargeFile( attributes );

	if ( attributes.kind !== 'image' ) {
		return (
			<div { ...blockProps }>
				<SmallNotice
					file={ attributes }
					icon={
						<BlockIcon
							icon={ ICONS[ attributes.kind ] ?? fileIcon }
						/>
					}
					label={ smallLabel( attributes.kind, name ) }
				/>
			</div>
		);
	}

	return (
		<div { ...blockProps }>
			<Placeholder
				className="cortext-large-file"
				icon={ <BlockIcon icon={ image } /> }
				label={ __( 'Image too large to copy', 'cortext' ) }
			>
				<p className="cortext-large-file__text">
					{ createInterpolateElement(
						sprintf(
							/* translators: %d: Size in megabytes. */
							__(
								'<name /> is %d MB. Cortext copies files up to 100 MB. Save a smaller one with the same name and it will show here.',
								'cortext'
							),
							megabytes
						),
						{ name: <strong>{ name }</strong> }
					) }
				</p>
				{ canShowInFolder() && (
					<Button
						__next40pxDefaultSize
						variant="primary"
						onClick={ () => showInFolder( path ) }
					>
						{ __( 'Show in folder', 'cortext' ) }
					</Button>
				) }
				<MediaUploadCheck>
					<MediaPicker
						allowedTypes={ [ 'image' ] }
						postId={ context?.postId }
						onSelect={ ( media ) =>
							replaceBlock( clientId, toImageBlock( media ) )
						}
						render={ ( { open } ) => (
							<Button
								__next40pxDefaultSize
								variant="secondary"
								onClick={ open }
							>
								{ __( 'Use another image', 'cortext' ) }
							</Button>
						) }
					/>
				</MediaUploadCheck>
			</Placeholder>
		</div>
	);
}
