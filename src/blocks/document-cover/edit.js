import { __ } from '@wordpress/i18n';
import {
	useBlockProps,
	InspectorControls,
	BlockControls,
	MediaUploadCheck,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import MediaPicker from '../../components/MediaPicker';
import { useEntityProp, useEntityRecord } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { createBlock } from '@wordpress/blocks';
import {
	Button,
	PanelBody,
	ToolbarButton,
	ToolbarGroup,
} from '@wordpress/components';
import { replace, trash } from '@wordpress/icons';
import AddFirstTraitAction from '../../components/AddFirstTraitAction';
import DocumentIdentityControls from '../../components/DocumentIdentityControls';
import { useRevisionedDocumentIdentity } from '../../hooks/useRevisions';
import SmallNotice from '../large-file/SmallNotice';

// Renders the featured image as a full-width banner with hover-revealed
// Replace/Remove controls in the top-right corner. We deliberately don't
// reuse <PostFeaturedImage> from @wordpress/editor; its built-in layout
// flanks a natural-size thumbnail with Replace/Remove buttons, which
// fights any attempt at a full-width page cover. We keep the same plumbing
// underneath (MediaUpload + featured_media) so the WP media library and
// inspector continue to work.
export default function Edit( {
	attributes,
	setAttributes,
	context,
	clientId,
} ) {
	const postId = context?.postId;
	const postType = context?.postType;

	const [ featuredId, setFeaturedId ] = useEntityProp(
		'postType',
		postType,
		'featured_media',
		postId
	);
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const { coverIndex, hasIconBlock, revisionDiffStatus } = useSelect(
		( select ) => {
			const store = select( blockEditorStore );
			const revisionBlock = clientId ? store.getBlock( clientId ) : null;
			return {
				coverIndex: clientId ? store.getBlockIndex( clientId ) : 0,
				hasIconBlock: store
					.getBlocks()
					.some(
						( block ) => block.name === 'cortext/document-icon'
					),
				revisionDiffStatus:
					revisionBlock?.__revisionDiffStatus?.status ??
					revisionBlock?.attributes?.__revisionDiffStatus?.status,
			};
		},
		[ clientId ]
	);
	const {
		featuredId: displayFeaturedId,
		featuredMediaChanged,
		iconMeta,
		isRevisionsMode,
	} = useRevisionedDocumentIdentity( {
		postId,
		postType,
		meta,
		featuredId,
		revisionDiffStatus,
	} );
	const blockProps = useBlockProps( {
		className: [
			'cortext-document-cover-block',
			featuredMediaChanged ? 'is-revision-modified' : '',
		]
			.filter( Boolean )
			.join( ' ' ),
	} );
	const { record: media } = useEntityRecord(
		'root',
		'media',
		displayFeaturedId || 0
	);
	const { insertBlocks, removeBlock, updateBlockAttributes } =
		useDispatch( blockEditorStore );

	// `setFeaturedId(0)` clears the meta; `removeBlock` deletes this
	// block. Doing both in the same user-triggered handler keeps block
	// presence and value coupled without a reactive useEffect, which
	// previously misfired during page switches when useEntityProp was
	// briefly out of sync and removed the saved cover.
	const removeCover = () => {
		if ( clientId ) {
			updateBlockAttributes( clientId, { lock: {} } );
			removeBlock( clientId, false );
		}
		setFeaturedId( 0 );
	};

	const pickCover = ( picked ) => {
		if ( attributes?.tooLarge ) {
			setAttributes( { tooLarge: undefined } );
		}
		setFeaturedId( picked.id );
	};

	const src =
		media?.media_details?.sizes?.large?.source_url ??
		media?.source_url ??
		null;

	const ensureIconBlock = () => {
		if ( hasIconBlock || ! clientId ) {
			return;
		}
		insertBlocks(
			createBlock( 'cortext/document-icon', {
				lock: { move: true, remove: true },
			} ),
			coverIndex + 1,
			undefined,
			false
		);
	};

	if ( ! postId || ! postType ) {
		return (
			<div { ...blockProps }>
				<span className="cortext-document-cover-block__hint">
					{ __( 'Cover is unavailable here.', 'cortext' ) }
				</span>
			</div>
		);
	}

	return (
		<>
			<BlockControls group="other">
				<ToolbarGroup>
					<MediaUploadCheck>
						<MediaPicker
							allowedTypes={ [ 'image' ] }
							postId={ postId }
							value={ displayFeaturedId }
							onSelect={ pickCover }
							render={ ( { open } ) => (
								<ToolbarButton
									icon={ replace }
									label={ __( 'Replace cover', 'cortext' ) }
									onClick={ open }
								/>
							) }
						/>
					</MediaUploadCheck>
					{ displayFeaturedId > 0 && (
						<ToolbarButton
							icon={ trash }
							label={ __( 'Remove cover', 'cortext' ) }
							onClick={ removeCover }
						/>
					) }
				</ToolbarGroup>
			</BlockControls>
			<InspectorControls>
				<PanelBody title={ __( 'Cover', 'cortext' ) }>
					<MediaUploadCheck>
						<MediaPicker
							allowedTypes={ [ 'image' ] }
							postId={ postId }
							value={ displayFeaturedId }
							onSelect={ pickCover }
							render={ ( { open } ) => (
								<Button
									variant="secondary"
									onClick={ open }
									__next40pxDefaultSize
								>
									{ __( 'Replace cover', 'cortext' ) }
								</Button>
							) }
						/>
					</MediaUploadCheck>
					{ displayFeaturedId > 0 && (
						<Button
							variant="tertiary"
							isDestructive
							onClick={ removeCover }
							style={ { marginInlineStart: 8 } }
							__next40pxDefaultSize
						>
							{ __( 'Remove cover', 'cortext' ) }
						</Button>
					) }
				</PanelBody>
			</InspectorControls>
			<div { ...blockProps }>
				{ src && (
					<img
						className="cortext-document-cover-block__image"
						src={ src }
						alt={ media?.alt_text ?? '' }
						// Cover is always above the fold; eager fetch beats the
						// iframe paint, otherwise the slot stays blank for a beat
						// after the editor swaps documents.
						loading="eager"
						decoding="async"
					/>
				) }
				{ ! displayFeaturedId && attributes?.tooLarge && (
					<SmallNotice
						file={ attributes.tooLarge }
						label={ __( 'Cover too large to copy', 'cortext' ) }
					/>
				) }
				{ /* A previewed revision is read-only: no cover or icon edits. */ }
				{ ! isRevisionsMode && (
					<div className="cortext-document-cover-block__controls">
						{ ! iconMeta && (
							<DocumentIdentityControls
								postId={ postId }
								postType={ postType }
								currentIcon={ iconMeta }
								onAfterSave={ ensureIconBlock }
								renderToggle={ ( { onToggle } ) => (
									<Button
										variant="secondary"
										size="small"
										onClick={ onToggle }
									>
										{ __( 'Add icon', 'cortext' ) }
									</Button>
								) }
							/>
						) }
						<AddFirstTraitAction
							postId={ postId }
							postType={ postType }
							renderToggle={ ( {
								ref,
								isOpen,
								onToggle,
								disabled,
							} ) => (
								<Button
									ref={ ref }
									variant="secondary"
									size="small"
									aria-expanded={ isOpen }
									disabled={ disabled }
									onClick={ onToggle }
								>
									{ __( 'Add trait', 'cortext' ) }
								</Button>
							) }
						/>
						<MediaUploadCheck>
							<MediaPicker
								allowedTypes={ [ 'image' ] }
								postId={ postId }
								value={ displayFeaturedId }
								onSelect={ pickCover }
								render={ ( { open } ) => (
									<Button
										variant="secondary"
										size="small"
										onClick={ open }
									>
										{ __( 'Replace', 'cortext' ) }
									</Button>
								) }
							/>
						</MediaUploadCheck>
						{ displayFeaturedId > 0 && (
							<Button
								variant="secondary"
								size="small"
								onClick={ removeCover }
							>
								{ __( 'Remove', 'cortext' ) }
							</Button>
						) }
					</div>
				) }
			</div>
		</>
	);
}
