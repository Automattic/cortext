// A link that can't be embedded becomes a bookmark card. Pasting a lone URL
// makes a `core/embed` block; when oEmbed has nothing for it, core shows a
// "Sorry, this content could not be embedded" placeholder. That placeholder
// has no extension point, so this filter replaces the whole block instead.
//
// core-data stores a failed oEmbed request the same way as a link with no
// embed, so a link that could embed looks unembeddable while offline or when
// the proxy errors. The block converts once the page's details request
// settles: on success the card starts out filled in, and when only the
// linked page refused WordPress (bot checks often answer 403 or 429) it
// becomes a card with just the site name. Any other failure keeps core's
// placeholder, with its "Try again".
import { createBlock } from '@wordpress/blocks';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { useEffect } from '@wordpress/element';
import { addFilter } from '@wordpress/hooks';

import { toBookmarkAttributes } from './details';

// Errors url-details returns when its request to the linked page fails.
const REMOTE_PAGE_ERRORS = [ 'no_response', 'no_content' ];

/**
 * Whether a failed details request still means the card can be made. The
 * server also answers `no_response` when it can't reach the internet, so
 * the browser being online is what separates a page that refused WordPress
 * from a connection that's down.
 *
 * @param {*}       error    Rejection from the url-details request.
 * @param {boolean} isOnline `navigator.onLine`.
 * @return {boolean} True when only the linked page failed.
 */
export function isRemotePageError( error, isOnline ) {
	return isOnline && REMOTE_PAGE_ERRORS.includes( error?.code );
}

/**
 * Mirrors core's `cannotEmbed` rule in the embed block's edit
 * (`@wordpress/block-library/src/embed/edit.js`).
 *
 * @param {?Object} preview    `getEmbedPreview()` result.
 * @param {boolean} isFallback `isPreviewEmbedFallback()` result.
 * @return {boolean} True when the URL has no usable embed.
 */
export function cannotEmbed( preview, isFallback ) {
	const badEmbedProvider =
		preview?.html === false && preview?.type === undefined;
	const wordpressCantEmbed = preview?.data?.status === 404;
	const validPreview =
		!! preview && ! badEmbedProvider && ! wordpressCantEmbed;
	return ! validPreview || isFallback;
}

/**
 * Only the generic embed converts: a block picked as a provider variation
 * (YouTube, X…) keeps core's error so the user can fix the URL. A URL with
 * a trailing slash waits, because core first retries it without the slash.
 *
 * @param {Object} attributes `core/embed` attributes.
 * @return {boolean} True when the block may become a bookmark.
 */
export function canBecomeBookmark( attributes ) {
	const { url, providerNameSlug } = attributes;
	return !! url && ! providerNameSlug && ! url.endsWith( '/' );
}

function EmbedToBookmark( { clientId, url } ) {
	const shouldConvert = useSelect(
		( select ) => {
			const {
				getEmbedPreview,
				hasFinishedResolution,
				isPreviewEmbedFallback,
			} = select( coreStore );
			const preview = getEmbedPreview( url );
			return (
				hasFinishedResolution( 'getEmbedPreview', [ url ] ) &&
				cannotEmbed( preview, isPreviewEmbedFallback( url ) )
			);
		},
		[ url ]
	);
	const fetchRichUrlData = useSelect(
		( select ) =>
			select( blockEditorStore ).getSettings()
				.__experimentalFetchRichUrlData,
		[]
	);
	const { replaceBlocks, __unstableMarkNextChangeAsNotPersistent } =
		useDispatch( blockEditorStore );

	useEffect( () => {
		if ( ! shouldConvert || ! fetchRichUrlData ) {
			return;
		}
		let isCurrent = true;
		const convert = ( details ) => {
			if ( ! isCurrent ) {
				return;
			}
			// Join the undo step that made the embed, so undo goes back to
			// before the paste instead of to the failed embed, which would
			// convert again.
			__unstableMarkNextChangeAsNotPersistent();
			replaceBlocks(
				clientId,
				createBlock( 'cortext/bookmark', {
					url,
					...toBookmarkAttributes( url, details ),
				} )
			);
		};
		fetchRichUrlData( url ).then( convert, ( error ) => {
			if ( isRemotePageError( error, window.navigator.onLine ) ) {
				convert( null );
			}
		} );
		return () => {
			isCurrent = false;
		};
	}, [
		shouldConvert,
		fetchRichUrlData,
		clientId,
		url,
		replaceBlocks,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	return null;
}

function withEmbedToBookmark( BlockEdit ) {
	return function EmbedToBookmarkEdit( props ) {
		if ( props.name !== 'core/embed' ) {
			return <BlockEdit { ...props } />;
		}
		// Keep `BlockEdit` at the same position whether or not the watcher
		// renders, so the embed's own state survives core's URL retry.
		return (
			<>
				{ canBecomeBookmark( props.attributes ) && (
					<EmbedToBookmark
						clientId={ props.clientId }
						url={ props.attributes.url }
					/>
				) }
				<BlockEdit { ...props } />
			</>
		);
	};
}

addFilter(
	'editor.BlockEdit',
	'cortext/bookmark/embed-to-bookmark',
	withEmbedToBookmark
);
