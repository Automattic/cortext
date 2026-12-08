/**
 * Command palette actions that publish the open document on the site. They
 * run the same actions as the editor's publish toggle and show up only when
 * the public web features are on and the user can publish the document.
 * Unpublishing a collection stays in the toggle, which first confirms what
 * happens to the pages that show it.
 */

import { useCommand } from '@wordpress/commands';
import { __ } from '@wordpress/i18n';
import { globe, link as linkIcon } from '@wordpress/icons';

import { useDocumentActions } from '../documents';
import { definesTrait, isInTree } from '../documents/capabilities';
import { isPublicWebAffordancesEnabled } from '../settings';
import { CONTEXT, useCopyToClipboard } from './paletteCommandUtils';

export default function PublishPaletteCommands( { record, canUpdate, run } ) {
	const actions = useDocumentActions();
	const copyToClipboard = useCopyToClipboard();
	const isEnabled = isPublicWebAffordancesEnabled();
	// Core links the publish action only for users who can publish, which
	// is also what it asks for to make a document private again. A document
	// published before can still be unpublished where the public web
	// features are off, as on desktop.
	const canChangeStatus =
		canUpdate &&
		Boolean( record._links?.[ 'wp:action-publish' ] ) &&
		! record.cortext_frozen;
	const canPublish = isEnabled && canChangeStatus;
	const isPublic = record.status === 'publish';
	// Drafts are untitled, and a row has no public page for its properties
	// yet, so neither is offered, like in the editor's publish toggle.
	const isRow = ! isInTree( record ) && ! definesTrait( record );

	useCommand( {
		name: 'cortext/action/publish',
		label: __( 'Publish', 'cortext' ),
		keywords: [ __( 'public', 'cortext' ) ],
		context: CONTEXT,
		category: 'action',
		icon: globe,
		disabled: ! canPublish || record.status !== 'private' || isRow,
		callback: ( { close } ) =>
			run( close, () => actions.publish( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/unpublish',
		label: __( 'Unpublish', 'cortext' ),
		keywords: [ __( 'private', 'cortext' ) ],
		context: CONTEXT,
		category: 'action',
		icon: globe,
		disabled: ! canChangeStatus || ! isPublic || definesTrait( record ),
		callback: ( { close } ) =>
			run( close, () => actions.unpublish( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/copy-public-link',
		label: __( 'Copy public link', 'cortext' ),
		keywords: [ __( 'share', 'cortext' ) ],
		context: CONTEXT,
		category: 'action',
		icon: linkIcon,
		disabled: ! isEnabled || ! isPublic || ! record.link,
		callback: ( { close } ) =>
			run( close, () =>
				copyToClipboard(
					record.link,
					__( 'Public link copied.', 'cortext' )
				)
			),
	} );

	return null;
}
