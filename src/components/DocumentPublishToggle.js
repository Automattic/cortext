import { __, sprintf } from '@wordpress/i18n';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { store as coreStore } from '@wordpress/core-data';
import { store as noticesStore } from '@wordpress/notices';
import { useCallback, useState } from '@wordpress/element';

import PublishToggle from './PublishToggle';
import useCollectionDependentPages from '../hooks/useCollectionDependentPages';
import { DocumentsProvider, useDocumentActions } from '../documents';
import { PUBLISH_NOTICE_ID } from '../documents/actions';
import { definesTrait, isInTree } from '../documents/capabilities';
import { getReadOnlyState } from '../documents/readOnly';
import { isPublicWebAffordancesEnabled } from '../settings';

export default function DocumentPublishToggle( props ) {
	return (
		<DocumentsProvider>
			<DocumentPublishToggleContent { ...props } />
		</DocumentsProvider>
	);
}

function DocumentPublishToggleContent( { disabled = false, postId } ) {
	const publicWebAffordances = isPublicWebAffordancesEnabled();
	const actions = useDocumentActions();
	const { createErrorNotice } = useDispatch( noticesStore );
	const [ isBusy, setIsBusy ] = useState( false );

	const { status, link, title, isSaving, isLocked, isCollection, inTree } =
		useSelect(
			( select ) => {
				const editor = select( editorStore );
				const record = select( coreStore ).getEntityRecord(
					'postType',
					'crtxt_document',
					postId
				);
				return {
					status: editor.getEditedPostAttribute( 'status' ),
					link: editor.getEditedPostAttribute( 'link' ),
					title: editor.getEditedPostAttribute( 'title' ),
					isSaving: editor.isSavingPost(),
					isLocked: editor.isPostLocked?.() ?? false,
					isCollection: definesTrait( record ),
					inTree: isInTree( record ),
				};
			},
			[ postId ]
		);

	const isPublic = status === 'publish';
	const isDisabled =
		disabled || isLocked || getReadOnlyState( { status } ) !== null;
	// A collection can be embedded in other documents through a data-view block,
	// so unpublishing it may strand public dependents. Identity is the mirror
	// term (`cortext_defines_trait`), true even for a collection with no custom
	// fields, so the dependency check keys off that, not a field count.
	const isReferenceable = isCollection;
	// A row (lives only in its collections) has no public properties render
	// yet, so publishing one strands a page with no fields. Hide the publish
	// affordance for a not-yet-public row. A row that is already public keeps
	// the control so it can still be unpublished.
	const isRow = ! inTree && ! isCollection;

	const [ isConfirming, setIsConfirming ] = useState( false );
	const { isLoading, dependentPages, error } = useCollectionDependentPages(
		postId,
		{ enabled: isConfirming && isReferenceable }
	);

	// Same action as the command palette's: the open editor saves first, and
	// publishing also publishes the collections the document shows.
	const togglePublishStatus = useCallback( async () => {
		if ( isDisabled ) {
			return;
		}
		setIsBusy( true );
		try {
			await ( isPublic ? actions.unpublish : actions.publish )( {
				id: postId,
			} );
		} catch ( toggleError ) {
			createErrorNotice(
				toggleError?.message ??
					( isPublic
						? __( "Couldn't unpublish the document.", 'cortext' )
						: __( "Couldn't publish the document.", 'cortext' ) ),
				{ id: PUBLISH_NOTICE_ID, type: 'snackbar' }
			);
		} finally {
			setIsBusy( false );
		}
	}, [ actions, createErrorNotice, isDisabled, isPublic, postId ] );

	const confirmUnpublish = useCallback( () => {
		setIsConfirming( false );
		togglePublishStatus();
	}, [ togglePublishStatus ] );

	if (
		! publicWebAffordances ||
		status === 'draft' ||
		( isRow && ! isPublic )
	) {
		return null;
	}

	return (
		<>
			<PublishToggle
				isPublic={ isPublic }
				isSaving={ isSaving || isBusy }
				disabled={ isDisabled }
				link={ link }
				onToggle={ togglePublishStatus }
				onRequestUnpublish={
					isReferenceable
						? () => {
								if ( ! isDisabled ) {
									setIsConfirming( true );
								}
						  }
						: undefined
				}
			/>
			{ isConfirming && isReferenceable ? (
				<ConfirmDialog
					style={ { maxWidth: '40rem' } }
					onConfirm={ confirmUnpublish }
					onCancel={ () => setIsConfirming( false ) }
					confirmButtonText={ __( 'Unpublish', 'cortext' ) }
				>
					<h2>
						{ sprintf(
							/* translators: %s: document title */
							__( 'Unpublish “%s”?', 'cortext' ),
							title || __( '(untitled)', 'cortext' )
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
										{ page.title ||
											__( '(untitled)', 'cortext' ) }
									</li>
								) ) }
							</ul>
						</>
					) }
				</ConfirmDialog>
			) : null }
		</>
	);
}
