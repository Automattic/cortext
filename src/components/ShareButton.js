import { Button, Dropdown } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import {
	Icon,
	chevronLeft,
	chevronRight,
	external,
	globe,
} from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';
import { useNavigate } from '@tanstack/react-router';

import { DOCUMENT_POST_TYPE } from '../collections';
import { DocumentsProvider, useDocumentActions } from '../documents';
import { PUBLISH_NOTICE_ID } from '../documents/actions';
import { definesTrait } from '../documents/capabilities';
import {
	VISIBILITY_ON_PAGES,
	VISIBILITY_PRIVATE,
	VISIBILITY_PUBLIC,
	VISIBILITY_THROUGH,
	isSeenByVisitors,
	untitledPublishWarning,
	useVisibility,
	visibilityDescription,
	visibilityLabel,
} from '../documents/publicStatus';
import { getReadOnlyState } from '../documents/readOnly';
import useCollectionDependentPages from '../hooks/useCollectionDependentPages';
import { isPublicWebAffordancesEnabled } from '../settings';
import { useCopyToClipboard } from './paletteCommandUtils';
import SharePeople, {
	AllPeople,
	countLabel,
	groupLabel,
	useDocumentPeople,
} from './SharePeople';
import './ShareButton.scss';

/**
 * Opens who can see a document: anyone on the web, and the people in the
 * workspace. It has a globe while visitors see the document.
 *
 * @param {Object}  props
 * @param {number}  props.postId      Document.
 * @param {boolean} props.disabled    Whether the document can't change now.
 * @param {?Object} props.unavailable Button props that disable it and say why.
 */
export default function ShareButton( {
	postId,
	disabled = false,
	unavailable,
} ) {
	if ( ! isPublicWebAffordancesEnabled() ) {
		return null;
	}
	return (
		<Share
			postId={ postId }
			disabled={ disabled }
			renderToggle={ ( { isOpen, onToggle, visibility } ) => {
				const isSeen = isSeenByVisitors( visibility );
				return (
					<Button
						className={
							'cortext-share' + ( isSeen ? ' is-public' : '' )
						}
						size="compact"
						icon={ isSeen ? globe : undefined }
						label={ __( 'Share', 'cortext' ) }
						description={ visibilityLabel( visibility ) }
						showTooltip
						aria-haspopup="dialog"
						aria-expanded={ isOpen }
						onClick={ onToggle }
						{ ...unavailable }
					>
						{ __( 'Share', 'cortext' ) }
					</Button>
				);
			} }
		/>
	);
}

/**
 * The Share panel of a document, in the `Dropdown` of whatever opens it.
 *
 * @param {Object}   props
 * @param {number}   props.postId       Document.
 * @param {boolean}  props.disabled     Whether the document can't change now.
 * @param {Function} props.renderToggle Renders the toggle; also gets `visibility`.
 * @param {?Object}  props.anchor       Where the panel goes, without a toggle.
 * @param {?boolean} props.open         Whether it's open, when controlled.
 * @param {Function} props.onToggle     Called when it opens or closes.
 */
export function Share( { postId, ...props } ) {
	const record = useSelect(
		( select ) =>
			postId
				? select( coreStore ).getEntityRecord(
						'postType',
						DOCUMENT_POST_TYPE,
						postId
				  )
				: null,
		[ postId ]
	);
	if ( ! record ) {
		return null;
	}
	return (
		<DocumentsProvider>
			<ShareDropdown key={ postId } record={ record } { ...props } />
		</DocumentsProvider>
	);
}

function ShareDropdown( {
	record,
	disabled = false,
	renderToggle,
	anchor,
	open,
	onToggle,
} ) {
	const { id } = record;
	const visibility = useVisibility( record );
	const titleId = useInstanceId( ShareDropdown, 'cortext-share-title' );

	const actions = useDocumentActions();
	const { createErrorNotice } = useDispatch( noticesStore );
	const isLockedByOther = useSelect(
		( select ) =>
			select( editorStore ).getCurrentPostId() === id &&
			select( editorStore ).isPostLocked(),
		[ id ]
	);
	const [ isBusy, setIsBusy ] = useState( false );
	const webRef = useRef( null );

	const setPublished = async ( published ) => {
		setIsBusy( true );
		try {
			await ( published ? actions.publish : actions.unpublish )( {
				id,
				...( record.cortext_published_on_pages && {
					cortext_published_on_pages: true,
				} ),
			} );
		} catch ( error ) {
			createErrorNotice(
				error?.message ??
					( published
						? __( "Couldn't publish the document.", 'cortext' )
						: __( "Couldn't unpublish the document.", 'cortext' ) ),
				{ id: PUBLISH_NOTICE_ID, type: 'snackbar' }
			);
		} finally {
			setIsBusy( false );
			// The pressed button gives way to others. The web's entry says
			// how the document is now, so focus goes there.
			webRef.current?.focus();
		}
	};

	return (
		<Dropdown
			open={ open }
			onToggle={ onToggle }
			// Focus starts on the panel, away from Publish, so pressing Enter
			// twice doesn't publish.
			focusOnMount
			popoverProps={ {
				placement: 'bottom-end',
				shift: true,
				className: 'cortext-share__popover',
				role: 'dialog',
				'aria-labelledby': titleId,
				...( anchor && { anchor } ),
			} }
			renderToggle={ ( args ) => renderToggle( { ...args, visibility } ) }
			renderContent={ ( { onClose } ) => (
				<SharePanel record={ record } titleId={ titleId }>
					{ isPublicWebAffordancesEnabled() ? (
						<Web
							record={ record }
							visibility={ visibility }
							webRef={ webRef }
							isBusy={ isBusy }
							disabled={ disabled || isLockedByOther }
							onPublish={ () => setPublished( true ) }
							onUnpublish={ () => setPublished( false ) }
							onClose={ onClose }
						/>
					) : null }
				</SharePanel>
			) }
		/>
	);
}

function SharePanel( { record, titleId, children } ) {
	const people = useDocumentPeople( record.id );
	const [ isListOpen, setIsListOpen ] = useState( false );
	const titleRef = useRef( null );
	const rowRef = useRef( null );
	const wasListOpenRef = useRef( false );

	// The pressed button goes away, so focus goes to the list's title, and
	// back to the row that opened it.
	useEffect( () => {
		if ( isListOpen !== wasListOpenRef.current ) {
			wasListOpenRef.current = isListOpen;
			( isListOpen ? titleRef : rowRef ).current?.focus();
		}
	}, [ isListOpen ] );

	const isCollection = definesTrait( record );
	let title = __( 'Share', 'cortext' );
	let lead = isCollection
		? __( 'Who can see this collection', 'cortext' )
		: __( 'Who can see this document', 'cortext' );
	if ( isListOpen ) {
		title = groupLabel( people.data );
		const count = countLabel( people.data.total, people.data.hasMore );
		lead = isCollection
			? sprintf(
					/* translators: %s: number of people, like "200 people" */
					__( '%s can edit this collection', 'cortext' ),
					count
			  )
			: sprintf(
					/* translators: %s: number of people, like "200 people" */
					__( '%s can edit this document', 'cortext' ),
					count
			  );
	}

	return (
		<div className="cortext-share__panel">
			<div className="cortext-share__header">
				{ isListOpen ? (
					<Button
						className="cortext-share__back"
						size="small"
						icon={ isRTL() ? chevronRight : chevronLeft }
						label={ __( 'Back', 'cortext' ) }
						onClick={ () => setIsListOpen( false ) }
					/>
				) : null }
				<h2
					ref={ titleRef }
					id={ titleId }
					className="cortext-share__title"
					tabIndex={ -1 }
				>
					{ title }
				</h2>
			</div>
			<p className="cortext-share__lead">{ lead }</p>
			{ isListOpen ? <AllPeople postId={ record.id } /> : null }
			<div hidden={ isListOpen }>
				{ children }
				<SharePeople
					{ ...people }
					rowRef={ rowRef }
					onOpenList={ () => setIsListOpen( true ) }
				/>
			</div>
		</div>
	);
}

function Web( {
	record,
	visibility,
	webRef,
	isBusy,
	disabled,
	onPublish,
	onUnpublish,
	onClose,
} ) {
	const { status, link } = record;
	const { kind, isUntitled, publicIn, pages } = visibility;
	const titleId = useInstanceId( Web, 'cortext-share-web' );
	const textId = `${ titleId }-text`;
	const navigate = useNavigate();
	const copyToClipboard = useCopyToClipboard();
	const { createErrorNotice } = useDispatch( noticesStore );
	const [ isConfirming, setIsConfirming ] = useState( false );

	const isCollection = definesTrait( record );
	const isPublic = kind === VISIBILITY_PUBLIC;
	const isRetired = [ 'trash', 'crtxt_archived' ].includes( status );
	const canPublish = Boolean( record._links?.[ 'wp:action-publish' ] );
	const isReadOnly = getReadOnlyState( record ) !== null;
	const canChange = canPublish && ! isReadOnly;
	const lines = visibilityDescription( visibility, {
		status,
		isCollection,
		hasPassword: Boolean( record.password ),
	} );
	if ( ! isRetired && ! canPublish ) {
		lines.push(
			isPublic
				? __( "You don't have permission to unpublish it.", 'cortext' )
				: __( "You don't have permission to publish it.", 'cortext' )
		);
	} else if ( canChange && ! isPublic && isUntitled ) {
		lines.push( untitledPublishWarning( visibility, record ) );
	} else if ( ! isRetired && isReadOnly ) {
		lines.push(
			isPublic
				? __( "It's locked. Unlock it to unpublish it.", 'cortext' )
				: __( "It's locked. Unlock it to publish it.", 'cortext' )
		);
	}

	const copyLink = async () => {
		try {
			await copyToClipboard( link, __( 'Link copied.', 'cortext' ) );
		} catch ( error ) {
			createErrorNotice( error.message, { type: 'snackbar' } );
		}
	};
	// Focus goes to the question or the answer, never to the button that
	// takes the place of the one pressed.
	const confirm = ( isAsking ) => {
		setIsConfirming( isAsking );
		webRef.current?.focus();
	};
	const changeProps = {
		size: 'compact',
		isBusy,
		disabled: disabled || isBusy,
		accessibleWhenDisabled: true,
	};

	let buttons = null;
	if ( isPublic && isConfirming ) {
		buttons = (
			<>
				<Button
					{ ...changeProps }
					variant="primary"
					onClick={ onUnpublish }
				>
					{ __( 'Unpublish', 'cortext' ) }
				</Button>
				<Button
					size="compact"
					variant="tertiary"
					onClick={ () => confirm( false ) }
				>
					{ __( 'Cancel', 'cortext' ) }
				</Button>
			</>
		);
	} else if ( isPublic ) {
		buttons = (
			<>
				{ link ? (
					<>
						<Button
							variant="secondary"
							size="compact"
							onClick={ copyLink }
						>
							{ __( 'Copy link', 'cortext' ) }
						</Button>
						<Button
							variant="tertiary"
							size="compact"
							href={ link }
							target="_blank"
							rel="noreferrer"
							icon={ external }
							iconPosition="right"
							iconSize={ 16 }
						>
							{ __( 'View page', 'cortext' ) }
						</Button>
					</>
				) : null }
				{ canChange ? (
					<Button
						{ ...changeProps }
						variant="tertiary"
						// Documents that show the collection may need it
						// public, so that one asks first.
						onClick={
							isCollection ? () => confirm( true ) : onUnpublish
						}
					>
						{ __( 'Unpublish', 'cortext' ) }
					</Button>
				) : null }
			</>
		);
	} else if ( ! isRetired ) {
		const places =
			{
				[ VISIBILITY_THROUGH ]: publicIn,
				[ VISIBILITY_ON_PAGES ]: pages,
			}[ kind ] ?? [];
		buttons = (
			<>
				{ places.map( ( place ) => (
					<Button
						key={ place.id }
						variant="secondary"
						size="compact"
						onClick={ () => {
							onClose();
							navigate( {
								to: '/$',
								params: { _splat: place.path },
							} );
						} }
					>
						{ sprintf(
							/* translators: %s: name of a document or collection */
							__( 'Open %s', 'cortext' ),
							place.title
						) }
					</Button>
				) ) }
				{ canChange ? (
					<Button
						{ ...changeProps }
						variant={
							kind === VISIBILITY_PRIVATE
								? 'primary'
								: 'secondary'
						}
						onClick={ onPublish }
					>
						{ places.length > 0
							? __( 'Publish its own page', 'cortext' )
							: __( 'Publish', 'cortext' ) }
					</Button>
				) : null }
			</>
		);
	}

	return (
		<div
			ref={ webRef }
			className={
				'cortext-share__web' +
				( isSeenByVisitors( visibility ) ? ' is-public' : '' ) +
				// Next to a short text there's room for Publish.
				( kind === VISIBILITY_PRIVATE && lines.length === 1
					? ' is-short'
					: '' )
			}
			role="group"
			aria-labelledby={ titleId }
			aria-describedby={ textId }
			tabIndex={ -1 }
		>
			<Icon icon={ globe } />
			<div className="cortext-share__web-text">
				<h3 id={ titleId }>{ __( 'Anyone on the web', 'cortext' ) }</h3>
				<div id={ textId }>
					{ isPublic && isConfirming ? (
						<UnpublishQuestion postId={ record.id } />
					) : (
						lines.map( ( line ) => <p key={ line }>{ line }</p> )
					) }
				</div>
			</div>
			<div className="cortext-share__actions">{ buttons }</div>
		</div>
	);
}

function UnpublishQuestion( { postId } ) {
	const { isLoading, dependentPages, error } = useCollectionDependentPages(
		postId,
		{ enabled: true }
	);
	let shownIn = null;
	if ( error ) {
		shownIn = __( "Couldn't check which documents show it.", 'cortext' );
	} else if ( isLoading ) {
		shownIn = __( 'Checking which public documents show it…', 'cortext' );
	} else if ( dependentPages?.length > 0 ) {
		shownIn = sprintf(
			/* translators: %s: names of public documents, separated by commas */
			__(
				'These public documents show it, and will show nothing in its place: %s.',
				'cortext'
			),
			dependentPages
				.map( ( { title } ) => title || __( '(untitled)', 'cortext' ) )
				.join( ', ' )
		);
	}
	return (
		<>
			<p>
				{ __(
					'Unpublish it? Visitors will stop seeing it and its documents.',
					'cortext'
				) }
			</p>
			<p role="status">{ shownIn }</p>
		</>
	);
}
