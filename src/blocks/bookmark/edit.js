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
import { link, pencil, update } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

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
	const [ isEditingURL, setIsEditingURL ] = useState( false );
	const [ inputURL, setInputURL ] = useState( url ?? '' );
	const [ isRefreshing, setIsRefreshing ] = useState( false );
	const blockProps = useBlockProps();

	const fetchRichUrlData = useSelect(
		( select ) =>
			select( blockEditorStore ).getSettings()
				.__experimentalFetchRichUrlData,
		[]
	);
	const { __unstableMarkNextChangeAsNotPersistent } =
		useDispatch( blockEditorStore );
	const { createErrorNotice } = useDispatch( noticesStore );

	// Derived, so the form follows the link when undo clears it or another
	// session sets it.
	const showForm = isEditingURL || ! url;
	const needsDetails = !! url && ! hasBookmarkDetails( attributes );
	const isFetching =
		!! url && !! fetchRichUrlData && ( needsDetails || isRefreshing );

	// One request at a time, for the current link: when the link changes
	// mid-request (a new URL, undo), the old answer is dropped.
	useEffect( () => {
		if ( ! isFetching ) {
			return;
		}
		let isCurrent = true;
		const finish = ( details ) => {
			if ( ! isCurrent ) {
				return;
			}
			setIsRefreshing( false );
			if ( details ) {
				// A first load follows from the link, so it joins the undo
				// step that set it (a paste, or the URL form below). A
				// refresh is its own step.
				if ( needsDetails ) {
					__unstableMarkNextChangeAsNotPersistent();
				}
				setAttributes( toBookmarkAttributes( url, details ) );
			} else if ( needsDetails ) {
				// Store the site name, so the card isn't requested again on
				// every load. Refresh details can try again.
				__unstableMarkNextChangeAsNotPersistent();
				setAttributes( toBookmarkAttributes( url, null ) );
			} else {
				// A failed refresh keeps the details the card already has.
				createErrorNotice(
					__( "Couldn't load the link's details.", 'cortext' ),
					{ id: 'cortext-bookmark-details-error', type: 'snackbar' }
				);
			}
		};
		fetchRichUrlData( url ).then( finish, () => finish( null ) );
		return () => {
			isCurrent = false;
		};
	}, [
		isFetching,
		url,
		needsDetails,
		fetchRichUrlData,
		setAttributes,
		createErrorNotice,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	if ( showForm ) {
		const onSubmit = ( event ) => {
			event.preventDefault();
			const nextURL = inputURL.trim();
			if ( ! nextURL ) {
				return;
			}
			// Submitting the same link again loads its details again.
			setAttributes( { ...EMPTY_DETAILS, url: nextURL } );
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
					<ToolbarButton
						icon={ update }
						label={ __( 'Refresh details', 'cortext' ) }
						disabled={ isFetching || ! fetchRichUrlData }
						onClick={ () => setIsRefreshing( true ) }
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
