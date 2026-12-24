import {
	Button,
	Dropdown,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { external, globe, people as peopleIcon } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';
import { useNavigate } from '@tanstack/react-router';

import { DOCUMENT_POST_TYPE } from '../collections';
import { DocumentsProvider, useDocumentActions } from '../documents';
import { PUBLISH_NOTICE_ID } from '../documents/actions';
import { definesTrait } from '../documents/capabilities';
import {
	VISIBILITY_PRIVATE,
	VISIBILITY_PUBLIC,
	VISIBILITY_THROUGH,
	untitledPublishWarning,
	useVisibility,
	visibilityDescription,
	visibilityLabel,
} from '../documents/publicStatus';
import { getReadOnlyState } from '../documents/readOnly';
import useCollectionDependentPages from '../hooks/useCollectionDependentPages';
import { isPublicWebAffordancesEnabled } from '../settings';
import { PUBLISHED_DOCUMENTS_URI } from '../router/useResolveEntity';
import { openDocumentVisibility } from './DocumentVisibilityHost';
import { useCopyToClipboard } from './paletteCommandUtils';
import './DocumentStatusButton.scss';

/**
 * Says whether visitors see a document. Pressing it explains what they see
 * and offers to publish or unpublish it.
 *
 * @param {Object}  props
 * @param {number}  props.postId   Document.
 * @param {boolean} props.disabled Whether the document can't change now.
 */
export default function DocumentStatusButton( { postId, disabled = false } ) {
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

	if ( ! record || ! isPublicWebAffordancesEnabled() ) {
		return null;
	}
	return (
		<DocumentsProvider>
			<DocumentStatus
				key={ postId }
				record={ record }
				disabled={ disabled }
			/>
		</DocumentsProvider>
	);
}

function DocumentStatus( { record, disabled } ) {
	const { id, status } = record;
	const visibility = useVisibility( record );
	const label = visibilityLabel( visibility );
	const isPublic = visibility.kind === VISIBILITY_PUBLIC;
	const isSeen = isPublic || visibility.kind === VISIBILITY_THROUGH;
	const isCollection = definesTrait( record );

	const actions = useDocumentActions();
	const { createErrorNotice } = useDispatch( noticesStore );
	const isLockedByOther = useSelect(
		( select ) =>
			select( editorStore ).getCurrentPostId() === id &&
			select( editorStore ).isPostLocked(),
		[ id ]
	);
	const [ isBusy, setIsBusy ] = useState( false );
	const [ isConfirming, setIsConfirming ] = useState( false );
	const buttonRef = useRef( null );
	const headingRef = useRef( null );

	const setPublished = async ( published ) => {
		setIsBusy( true );
		try {
			await ( published ? actions.publish : actions.unpublish )( { id } );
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
			// The pressed button gives way to others. The heading says how
			// the document is now, so focus goes there.
			headingRef.current?.focus();
		}
	};

	return (
		<>
			<Dropdown
				popoverProps={ {
					placement: 'bottom-end',
					shift: true,
					className: 'cortext-document-status__popover',
				} }
				renderToggle={ ( { isOpen, onToggle } ) => (
					<Button
						ref={ buttonRef }
						className={
							'cortext-document-status' +
							( isSeen ? ' is-public' : '' )
						}
						size="compact"
						icon={ isSeen ? globe : undefined }
						aria-label={ sprintf(
							/* translators: %s: how a document is, such as "Private" or "Public" */
							__( 'Visibility: %s', 'cortext' ),
							label
						) }
						aria-haspopup="dialog"
						aria-expanded={ isOpen }
						onClick={ onToggle }
					>
						<span className="cortext-document-status__label">
							{ label }
						</span>
						{ /* Takes its place where the bar is narrow. */ }
						<span className="cortext-document-status__short-label">
							{ isSeen
								? __( 'Public', 'cortext' )
								: __( 'Private', 'cortext' ) }
						</span>
					</Button>
				) }
				renderContent={ ( { onClose } ) => (
					<StatusDetails
						record={ record }
						visibility={ visibility }
						isCollection={ isCollection }
						headingRef={ headingRef }
						isBusy={ isBusy }
						disabled={ disabled || isLockedByOther }
						onPublish={ () => setPublished( true ) }
						onUnpublish={ () => {
							// Documents that show the collection may need it
							// public, so that one asks first.
							if ( isCollection ) {
								onClose();
								setIsConfirming( true );
							} else {
								setPublished( false );
							}
						} }
						onClose={ onClose }
					/>
				) }
			/>
			{ isConfirming && status === 'publish' ? (
				<UnpublishCollectionDialog
					record={ record }
					onConfirm={ () => {
						setIsConfirming( false );
						buttonRef.current?.focus();
						setPublished( false );
					} }
					onCancel={ () => {
						setIsConfirming( false );
						buttonRef.current?.focus();
					} }
				/>
			) : null }
		</>
	);
}

function StatusDetails( {
	record,
	visibility,
	isCollection,
	headingRef,
	isBusy,
	disabled,
	onPublish,
	onUnpublish,
	onClose,
} ) {
	const { id, status, link } = record;
	const { kind, isUntitled, publicIn } = visibility;
	const headingId = useInstanceId(
		StatusDetails,
		'cortext-document-status-heading'
	);
	const navigate = useNavigate();
	const copyToClipboard = useCopyToClipboard();
	const { createErrorNotice } = useDispatch( noticesStore );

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

	return (
		<div
			className="cortext-document-status__details"
			role="dialog"
			aria-labelledby={ headingId }
		>
			<h2
				id={ headingId }
				className="cortext-document-status__heading"
				ref={ headingRef }
				tabIndex={ -1 }
			>
				{ kind === VISIBILITY_THROUGH && publicIn.length === 1
					? sprintf(
							/* translators: %s: name of the public collection where visitors see the document */
							__( 'Public through the collection %s', 'cortext' ),
							publicIn[ 0 ].title
					  )
					: visibilityLabel( visibility ) }
			</h2>
			{ lines.map( ( line ) => (
				<p key={ line }>{ line }</p>
			) ) }
			{ isRetired ? null : (
				<div className="cortext-document-status__actions">
					{ isPublic && link ? (
						<>
							<Button
								variant="secondary"
								size="compact"
								onClick={ copyLink }
							>
								{ __( 'Copy link', 'cortext' ) }
							</Button>
							<Button
								variant="secondary"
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
					{ isPublic && canChange ? (
						<Button
							variant="secondary"
							size="compact"
							isBusy={ isBusy }
							disabled={ disabled || isBusy }
							accessibleWhenDisabled
							onClick={ onUnpublish }
						>
							{ __( 'Unpublish', 'cortext' ) }
						</Button>
					) : null }
					{ kind === VISIBILITY_THROUGH
						? publicIn.map( ( collection ) => (
								<Button
									key={ collection.id }
									variant="secondary"
									size="compact"
									onClick={ () => {
										onClose();
										navigate( {
											to: '/$',
											params: {
												_splat: collection.path,
											},
										} );
									} }
								>
									{ sprintf(
										/* translators: %s: name of a collection */
										__( 'Open %s', 'cortext' ),
										collection.title
									) }
								</Button>
						  ) )
						: null }
					{ ! isPublic && canChange ? (
						<Button
							variant={
								kind === VISIBILITY_PRIVATE
									? 'primary'
									: 'secondary'
							}
							size="compact"
							isBusy={ isBusy }
							disabled={ disabled || isBusy }
							accessibleWhenDisabled
							onClick={ onPublish }
						>
							{ kind === VISIBILITY_THROUGH
								? __( 'Publish its own page', 'cortext' )
								: __( 'Publish', 'cortext' ) }
						</Button>
					) : null }
				</div>
			) }
			<Button
				className="cortext-document-status__people"
				size="compact"
				icon={ peopleIcon }
				onClick={ () => {
					onClose();
					openDocumentVisibility( id );
				} }
			>
				{ __( 'Who can see and edit it', 'cortext' ) }
			</Button>
			{ isPublic ? (
				<Button
					className="cortext-document-status__people"
					size="compact"
					icon={ globe }
					onClick={ () => {
						onClose();
						navigate( {
							to: '/$',
							params: { _splat: PUBLISHED_DOCUMENTS_URI },
						} );
					} }
				>
					{ __( 'See all published documents', 'cortext' ) }
				</Button>
			) : null }
		</div>
	);
}

function UnpublishCollectionDialog( { record, onConfirm, onCancel } ) {
	const { isLoading, dependentPages, error } = useCollectionDependentPages(
		record.id,
		{ enabled: true }
	);

	return (
		<ConfirmDialog
			style={ { maxWidth: '40rem' } }
			onConfirm={ onConfirm }
			onCancel={ onCancel }
			confirmButtonText={ __( 'Unpublish', 'cortext' ) }
		>
			<h2>
				{ sprintf(
					/* translators: %s: document title */
					__( 'Unpublish “%s”?', 'cortext' ),
					record.title?.raw || __( '(untitled)', 'cortext' )
				) }
			</h2>
			{ isLoading && (
				<p>
					{ __(
						'Checking for public dependent documents…',
						'cortext'
					) }
				</p>
			) }
			{ error && (
				<p>
					{ __(
						"Couldn't check for public dependent documents.",
						'cortext'
					) }
				</p>
			) }
			{ dependentPages && dependentPages.length > 0 && (
				<>
					<p>
						{ __(
							'The following documents are currently public and reference this document.',
							'cortext'
						) }
					</p>
					<ul
						style={ {
							listStyle: 'disc',
							paddingInlineStart: '1.5em',
						} }
					>
						{ dependentPages.map( ( page ) => (
							<li key={ page.id }>
								{ page.title || __( '(untitled)', 'cortext' ) }
							</li>
						) ) }
					</ul>
				</>
			) }
		</ConfirmDialog>
	);
}
