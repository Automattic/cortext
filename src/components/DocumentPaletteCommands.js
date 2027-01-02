/**
 * Command palette actions on the document open in the canvas. Most run the
 * same document action as the sidebar menu, through its Cortext ability;
 * Copy link only uses the clipboard. Each one shows up only when it applies
 * to the document and the user is allowed to run it.
 */

import { useCommand } from '@wordpress/commands';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { useCallback, useMemo } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import {
	backup as restoreIcon,
	box as archiveIcon,
	copy as duplicateIcon,
	link as linkIcon,
	lock as lockIcon,
	pencil as renameIcon,
	people as peopleIcon,
	share as graphIcon,
	starEmpty,
	starFilled,
	trash as trashIcon,
	unlock as unlockIcon,
} from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import { DOCUMENT_POST_TYPE } from '../collections';
import {
	DocumentsProvider,
	useDocumentActions,
	useFavoriteToggle,
} from '../documents';
import { undoAction } from '../documents/actions';
import { revealRestoredDocument } from '../hooks/sidebarTreeInvalidation';
import { computeDocumentUri, GRAPH_URI } from '../router/useResolveEntity';
import CreatePaletteCommands from './CreatePaletteCommands';
import { openDocumentVisibility } from './DocumentVisibilityHost';
import {
	ACTIVE_STATUSES,
	CONTEXT,
	PromptItem,
	useCopyToClipboard,
	useOpenDocument,
	useRunFromPalette,
} from './paletteCommandUtils';
import PublishPaletteCommands from './PublishPaletteCommands';
import DocumentIdentityCommands from './palette/DocumentIdentityCommands';
import { rowHref } from './relations/relationUtils';
import { editedTitle, titleText } from '../documents/title';

const ARCHIVED_STATUS = 'crtxt_archived';
const TRASH_STATUS = 'trash';

function OpenDocumentCommands( { record, permissions, run, openPrompt } ) {
	const actions = useDocumentActions();
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( 'core/notices' );
	const navigate = useNavigate();
	const copyToClipboard = useCopyToClipboard();
	const favorites = useFavoriteToggle( {
		onError: ( message ) =>
			message &&
			createErrorNotice( message, {
				id: 'cortext-palette-action-error',
				type: 'snackbar',
			} ),
	} );
	const isFavorite = favorites.isFavorite( record );
	const isActive = ACTIVE_STATUSES.includes( record.status );
	const isArchived = record.status === ARCHIVED_STATUS;
	const isLocked = Boolean( record.cortext_frozen );

	// The sidebar and the inspector show these changes where they are made.
	// From the palette they can happen out of sight, so a snackbar confirms
	// them.
	const confirm = ( id, message, undo ) =>
		createSuccessNotice( message, {
			id,
			type: 'snackbar',
			...( undo
				? { actions: undoAction( { createErrorNotice }, undo, id ) }
				: {} ),
		} );

	const rename = async ( newTitle, previousTitle ) => {
		await actions.rename( record, newTitle );
		confirm(
			'cortext-palette-rename',
			__( 'Document renamed.', 'cortext' ),
			// The action reports its own failure.
			previousTitle &&
				( () => rename( previousTitle, newTitle ).catch( () => {} ) )
		);
	};

	const duplicate = async () => {
		const copy = await actions.duplicate( record );
		confirm(
			'cortext-palette-duplicate',
			__( 'Document duplicated.', 'cortext' ),
			async () => {
				const trashed = await actions.trash( copy ).catch( () => null );
				if ( trashed ) {
					navigate( {
						to: '/$',
						params: { _splat: computeDocumentUri( record ) },
					} );
				}
			}
		);
	};

	const toggleFavorite = async ( adding ) => {
		if ( await favorites.toggle( record ) ) {
			confirm(
				'cortext-palette-favorite',
				adding
					? __( 'Added to favorites.', 'cortext' )
					: __( 'Removed from favorites.', 'cortext' ),
				() => toggleFavorite( ! adding )
			);
		}
	};

	useCommand( {
		name: 'cortext/action/rename',
		label: __( 'Rename…', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: renameIcon,
		disabled: ! permissions.canUpdate || ! isActive || isLocked,
		callback: () =>
			openPrompt( {
				placeholder: __( 'New title', 'cortext' ),
				initialSearch: titleText( record.title ),
				renderItems: ( { search, close } ) => {
					const newTitle = search.trim();
					if (
						! newTitle ||
						newTitle === titleText( record.title )
					) {
						return null;
					}
					return (
						<PromptItem
							value="rename"
							icon={ renameIcon }
							label={ sprintf(
								/* translators: %s: new title of the document */
								__( 'Rename to “%s”', 'cortext' ),
								newTitle
							) }
							onSelect={ () =>
								run( close, () =>
									rename(
										editedTitle( newTitle, record.title ),
										record.title?.raw
									)
								)
							}
						/>
					);
				},
			} ),
	} );

	const visibilityKeywords = useMemo(
		() => [
			__( 'access', 'cortext' ),
			__( 'permissions', 'cortext' ),
			__( 'share', 'cortext' ),
		],
		[]
	);

	const trashKeywords = useMemo( () => [ __( 'delete', 'cortext' ) ], [] );

	const linkKeywords = useMemo(
		() => [
			__( 'connections', 'cortext' ),
			__( 'links', 'cortext' ),
			__( 'backlinks', 'cortext' ),
		],
		[]
	);

	useCommand( {
		name: 'cortext/action/visibility',
		label: __( 'Who can see this document?', 'cortext' ),
		keywords: visibilityKeywords,
		context: CONTEXT,
		category: 'edit',
		icon: peopleIcon,
		disabled: ! permissions.canUpdate,
		callback: ( { close } ) => {
			close();
			openDocumentVisibility( record.id );
		},
	} );

	useCommand( {
		name: 'cortext/action/show-in-graph',
		label: __( 'Show in the graph', 'cortext' ),
		keywords: linkKeywords,
		context: CONTEXT,
		category: 'edit',
		icon: graphIcon,
		disabled: ! isActive,
		callback: ( { close } ) => {
			close();
			navigate( {
				to: '/$',
				params: { _splat: `${ GRAPH_URI }/${ record.id }` },
			} );
		},
	} );

	useCommand( {
		name: 'cortext/action/duplicate',
		label: __( 'Duplicate', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: duplicateIcon,
		disabled:
			! permissions.canCreate || ! permissions.canUpdate || ! isActive,
		callback: ( { close } ) => run( close, duplicate ),
	} );

	useCommand( {
		name: 'cortext/action/lock',
		label: isLocked ? __( 'Unlock', 'cortext' ) : __( 'Lock', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: isLocked ? unlockIcon : lockIcon,
		disabled: ! permissions.canUpdate || ! isActive,
		callback: ( { close } ) =>
			run( close, () =>
				isLocked ? actions.unfreeze( record ) : actions.freeze( record )
			),
	} );

	useCommand( {
		name: 'cortext/action/favorite',
		label: isFavorite
			? __( 'Remove from favorites', 'cortext' )
			: __( 'Add to favorites', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: isFavorite ? starFilled : starEmpty,
		disabled: favorites.disabled || ! isActive,
		callback: ( { close } ) =>
			run( close, () => toggleFavorite( ! isFavorite ) ),
	} );

	useCommand( {
		name: 'cortext/action/copy-link',
		label: __( 'Copy link', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: linkIcon,
		disabled: ! ( isActive || isArchived ),
		callback: ( { close } ) =>
			run( close, () =>
				copyToClipboard(
					new URL( rowHref( record ), window.location.href ).href,
					__( 'Link copied.', 'cortext' )
				)
			),
	} );

	useCommand( {
		name: 'cortext/action/archive',
		label: __( 'Archive', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: archiveIcon,
		disabled: ! permissions.canUpdate || ! isActive,
		callback: ( { close } ) =>
			run( close, () => actions.archive( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/unarchive',
		label: __( 'Unarchive', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: archiveIcon,
		disabled: ! permissions.canUpdate || ! isArchived,
		callback: ( { close } ) =>
			run( close, () => actions.unarchive( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/trash',
		label: __( 'Move to Trash', 'cortext' ),
		keywords: trashKeywords,
		context: CONTEXT,
		category: 'edit',
		icon: trashIcon,
		disabled: ! permissions.canDelete || ! ( isActive || isArchived ),
		callback: ( { close } ) => run( close, () => actions.trash( record ) ),
	} );

	// A document in Trash opens from the Trash view. It comes back where it
	// was, and the sidebar shows it there, as after restoring it from the
	// notice on the document.
	useCommand( {
		name: 'cortext/action/restore',
		label: __( 'Restore', 'cortext' ),
		context: CONTEXT,
		category: 'edit',
		icon: restoreIcon,
		disabled: ! permissions.canDelete || record.status !== TRASH_STATUS,
		callback: ( { close } ) =>
			run( close, async () => {
				const response = await actions.restore( record );
				revealRestoredDocument( record.id, response );
			} ),
	} );

	return (
		<DocumentIdentityCommands
			record={ record }
			canChange={ permissions.canUpdate && isActive && ! isLocked }
			run={ run }
			openPrompt={ openPrompt }
		/>
	);
}

export default function DocumentPaletteCommands( { focusCanvas, openPrompt } ) {
	const { record, canUpdate, canDelete } = useOpenDocument();
	const canCreate = useSelect(
		( select ) =>
			select( coreStore ).canUser( 'create', {
				kind: 'postType',
				name: DOCUMENT_POST_TYPE,
			} ),
		[]
	);
	const run = useRunFromPalette( focusCanvas );
	const { createWarningNotice } = useDispatch( 'core/notices' );
	const onDuplicateNotice = useCallback(
		( message ) =>
			message &&
			createWarningNotice( message, {
				id: 'cortext-palette-duplicate-notice',
				type: 'snackbar',
			} ),
		[ createWarningNotice ]
	);

	// The palette has no sidebar to hand focus back to, so the actions run
	// without the sidebar's focus callbacks, like the inspector's actions
	// panel. What the sidebar shows inline goes to a snackbar instead.
	return (
		<DocumentsProvider onDuplicateNotice={ onDuplicateNotice }>
			<CreatePaletteCommands
				record={ record }
				canCreate={ Boolean( canCreate ) }
				run={ run }
				openPrompt={ openPrompt }
			/>
			{ record?.id && (
				<>
					<OpenDocumentCommands
						record={ record }
						permissions={ {
							canUpdate: Boolean( canUpdate ),
							canDelete: Boolean( canDelete ),
							canCreate: Boolean( canCreate ),
						} }
						run={ run }
						openPrompt={ openPrompt }
					/>
					<PublishPaletteCommands
						record={ record }
						canUpdate={ Boolean( canUpdate ) }
						run={ run }
					/>
				</>
			) }
		</DocumentsProvider>
	);
}
