import { __ } from '@wordpress/i18n';
import { useEffect, useState } from '@wordpress/element';
import { useDispatch, useSelect } from '@wordpress/data';
import {
	BlockControls,
	BlockIcon,
	store as blockEditorStore,
	useBlockProps,
} from '@wordpress/block-editor';
import {
	Button,
	Placeholder,
	Spinner,
	TextControl,
	ToolbarButton,
	ToolbarGroup,
} from '@wordpress/components';
import { link, pencil } from '@wordpress/icons';

import BookmarkCard from './BookmarkCard';
import { hasBookmarkDetails, toBookmarkAttributes } from './details';

const EMPTY_DETAILS = {
	title: undefined,
	description: undefined,
	image: undefined,
	icon: undefined,
	siteName: undefined,
};

export default function BookmarkEdit( { attributes, setAttributes } ) {
	const { url } = attributes;
	const [ isEditingURL, setIsEditingURL ] = useState( ! url );
	const [ inputURL, setInputURL ] = useState( url ?? '' );
	const [ isFetching, setIsFetching ] = useState( false );
	const blockProps = useBlockProps();

	const fetchRichUrlData = useSelect(
		( select ) =>
			select( blockEditorStore ).getSettings()
				.__experimentalFetchRichUrlData,
		[]
	);
	const { __unstableMarkNextChangeAsNotPersistent } =
		useDispatch( blockEditorStore );

	const needsDetails = !! url && ! hasBookmarkDetails( attributes );

	useEffect( () => {
		if ( ! needsDetails || ! fetchRichUrlData ) {
			return;
		}
		let isCurrent = true;
		const store = ( details ) => {
			if ( ! isCurrent ) {
				return;
			}
			// The details follow from the link, so they join the undo step
			// that set it (a paste, or the URL form below).
			__unstableMarkNextChangeAsNotPersistent();
			setAttributes( toBookmarkAttributes( url, details ) );
			setIsFetching( false );
		};
		setIsFetching( true );
		fetchRichUrlData( url ).then( store, () => store( null ) );
		return () => {
			isCurrent = false;
		};
	}, [
		url,
		needsDetails,
		fetchRichUrlData,
		setAttributes,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	if ( isEditingURL ) {
		const onSubmit = ( event ) => {
			event.preventDefault();
			const nextURL = inputURL.trim();
			if ( ! nextURL ) {
				return;
			}
			if ( nextURL !== url ) {
				setAttributes( { ...EMPTY_DETAILS, url: nextURL } );
			}
			setIsEditingURL( false );
		};

		return (
			<div { ...blockProps }>
				<Placeholder
					icon={ <BlockIcon icon={ link } showColors /> }
					label={ __( 'Bookmark', 'cortext' ) }
					instructions={ __(
						'Paste a link to show it as a card.',
						'cortext'
					) }
				>
					<form
						className="cortext-bookmark-placeholder__form"
						onSubmit={ onSubmit }
					>
						<TextControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							type="url"
							value={ inputURL }
							label={ __( 'Link', 'cortext' ) }
							hideLabelFromVision
							placeholder={ __( 'Paste a link…', 'cortext' ) }
							onChange={ ( value ) => setInputURL( value ?? '' ) }
						/>
						<Button
							__next40pxDefaultSize
							variant="primary"
							type="submit"
						>
							{ __( 'Create bookmark', 'cortext' ) }
						</Button>
					</form>
				</Placeholder>
			</div>
		);
	}

	return (
		<>
			<BlockControls>
				<ToolbarGroup>
					<ToolbarButton
						icon={ pencil }
						label={ __( 'Edit link', 'cortext' ) }
						onClick={ () => {
							setInputURL( url ?? '' );
							setIsEditingURL( true );
						} }
					/>
				</ToolbarGroup>
			</BlockControls>
			<div { ...blockProps }>
				<BookmarkCard
					{ ...attributes }
					// The card is a link; in the editor a click selects the
					// block instead of leaving the page.
					onClick={ ( event ) => event.preventDefault() }
				/>
				{ isFetching && (
					<Spinner className="cortext-bookmark__spinner" />
				) }
			</div>
		</>
	);
}
