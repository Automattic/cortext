import { Button, Dropdown, Spinner } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Icon, external, globe } from '@wordpress/icons';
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
import { hiddenCount, useDocumentPeople } from './documentVisibility';
import { InitialsAvatar } from './fields/PersonChips';
import { useCopyToClipboard } from './paletteCommandUtils';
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
			<Share
				key={ postId }
				record={ record }
				disabled={ disabled }
				unavailable={ unavailable }
			/>
		</DocumentsProvider>
	);
}

function Share( { record, disabled, unavailable } ) {
	const { id } = record;
	const visibility = useVisibility( record );
	const isSeen = isSeenByVisitors( visibility );
	const titleId = useInstanceId( Share, 'cortext-share-title' );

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
			// Focus starts on the panel, away from Publish, so pressing Enter
			// twice doesn't publish.
			focusOnMount
			popoverProps={ {
				placement: 'bottom-end',
				shift: true,
				className: 'cortext-share__popover',
				role: 'dialog',
				'aria-labelledby': titleId,
			} }
			renderToggle={ ( { isOpen, onToggle } ) => (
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
			) }
			renderContent={ ( { onClose } ) => (
				<div className="cortext-share__panel">
					<h2 id={ titleId } className="cortext-share__title">
						{ __( 'Share', 'cortext' ) }
					</h2>
					<p className="cortext-share__lead">
						{ definesTrait( record )
							? __( 'Who can see this collection', 'cortext' )
							: __( 'Who can see this document', 'cortext' ) }
					</p>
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
					<People postId={ id } />
				</div>
			) }
		/>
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

function People( { postId } ) {
	const { status, data } = useDocumentPeople( postId );
	let content = null;
	if ( status === 'loading' ) {
		content = <Spinner />;
	} else if ( status === 'error' ) {
		content = (
			<p>
				{ __( "Couldn't load who can see this document.", 'cortext' ) }
			</p>
		);
	} else {
		content = <PeopleList data={ data } />;
	}
	return (
		<section className="cortext-share__people">
			<h3>{ __( 'People in this workspace', 'cortext' ) }</h3>
			{ content }
		</section>
	);
}

function PeopleList( { data } ) {
	const people = data.groups
		.flatMap( ( group ) => group.users )
		.sort(
			( a, b ) =>
				Number( b.isCurrentUser ) - Number( a.isCurrentUser ) ||
				a.name.localeCompare( b.name )
		);
	const hidden = data.groups.reduce(
		( total, group ) => total + hiddenCount( group ),
		0
	);
	if (
		people.length === 1 &&
		people[ 0 ].isCurrentUser &&
		hidden === 0 &&
		! data.truncated
	) {
		return <p>{ __( 'Only you', 'cortext' ) }</p>;
	}

	// Some roles open only the documents they create.
	const others = people.filter( ( person ) => ! person.seesWorkspace );
	let access = __(
		'They have access to the whole workspace, not only this document.',
		'cortext'
	);
	if ( others.length === 1 && others[ 0 ].isCurrentUser ) {
		access = __(
			'Everyone else has access to the whole workspace, not only this document.',
			'cortext'
		);
	} else if ( others.length > 0 ) {
		access = sprintf(
			/* translators: %s: names of people, separated by commas */
			__(
				'Everyone except %s has access to the whole workspace, not only this document.',
				'cortext'
			),
			others.map( ( { name } ) => name ).join( ', ' )
		);
	}

	return (
		<>
			<p>{ access }</p>
			<ul>
				{ people.map( ( person ) => (
					<li key={ person.id }>
						<InitialsAvatar name={ person.name } />
						<span className="cortext-share__name">
							{ person.name }
							{ person.isCurrentUser ? (
								<>
									{ ' ' }
									<span>{ __( '(You)', 'cortext' ) }</span>
								</>
							) : null }
						</span>
						{ /* The list only has people who can edit it. */ }
						<span>{ __( 'Can edit', 'cortext' ) }</span>
					</li>
				) ) }
			</ul>
			{ hidden > 0 ? (
				<p>
					{ sprintf(
						/* translators: %d: number of people not listed */
						_n( 'And %d more.', 'And %d more.', hidden, 'cortext' ),
						hidden
					) }
				</p>
			) : null }
			{ data.truncated ? (
				<p>
					{ __(
						'This site has a lot of people, so the list only covers some of them.',
						'cortext'
					) }
				</p>
			) : null }
		</>
	);
}
