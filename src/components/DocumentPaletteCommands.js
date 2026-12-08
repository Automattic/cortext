/**
 * Command palette actions on the document open in the canvas. Most run the
 * same document action as the sidebar menu, through its Cortext ability;
 * Copy link only uses the clipboard. Each one shows up only when it applies
 * to the document and the user is allowed to run it.
 */

import { useCommand } from '@wordpress/commands';
import { store as coreStore, useEntityRecords } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { useCallback, useLayoutEffect, useMemo } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import {
	backup as restoreIcon,
	box as archiveIcon,
	copy as duplicateIcon,
	link as linkIcon,
	lock as lockIcon,
	moveTo as moveIcon,
	pencil as renameIcon,
	starEmpty,
	starFilled,
	trash as trashIcon,
	unlock as unlockIcon,
} from '@wordpress/icons';

import { DOCUMENT_POST_TYPE } from '../collections';
import {
	DocumentsProvider,
	documentTitle,
	listIconForRecord,
	useDocumentActions,
	useFavoriteToggle,
} from '../documents';
import { documentFeatures } from '../documents/capabilities';
import useDebouncedValue from '../hooks/useDebouncedValue';
import { revealRestoredDocument } from '../hooks/sidebarTreeInvalidation';
import CreatePaletteCommands from './CreatePaletteCommands';
import {
	ACTIVE_STATUSES,
	CONTEXT,
	PromptItem,
	promptValue,
	useCopyToClipboard,
	useLastResults,
	useOpenDocument,
	useRunFromPalette,
} from './paletteCommandUtils';
import PublishPaletteCommands from './PublishPaletteCommands';
import DocumentIdentityCommands from './palette/DocumentIdentityCommands';
import { rowHref } from './relations/relationUtils';

const ARCHIVED_STATUS = 'crtxt_archived';
const TRASH_STATUS = 'trash';

function MoveDestinations( {
	record,
	search: typedSearch,
	onMove,
	selectValue,
} ) {
	const search = useDebouncedValue( typedSearch, 150 );
	const query = useMemo(
		() => ( {
			search,
			...( search ? { orderby: 'relevance' } : {} ),
			per_page: 20,
			status: ACTIVE_STATUSES,
			context: 'edit',
			cortext_in_tree: 1,
			cortext_no_collections: 1,
			exclude: [ record.id ],
			// The list shows pages only, so the icon needs just the meta:
			// records without the trait and tree flags count as pages.
			_fields: 'id,parent,title,meta',
		} ),
		[ search, record.id ]
	);
	const { records: fetched } = useEntityRecords(
		'postType',
		DOCUMENT_POST_TYPE,
		query
	);
	const records = useLastResults( fetched );
	const destinations = useMemo(
		() => ( records ?? [] ).filter( ( page ) => page.id !== record.parent ),
		[ records, record.parent ]
	);
	const showTopLevel = record.parent > 0 && ! typedSearch;

	// New results take the highlight to the first one, so Enter picks the
	// best match instead of whatever was first before the search changed.
	useLayoutEffect( () => {
		if ( showTopLevel ) {
			selectValue( promptValue( 'top-level' ) );
		} else if ( destinations.length > 0 ) {
			selectValue( promptValue( destinations[ 0 ].id ) );
		}
	}, [ destinations, showTopLevel, selectValue ] );

	return (
		<>
			{ showTopLevel && (
				<PromptItem
					value="top-level"
					icon={ moveIcon }
					label={ __( 'Top level', 'cortext' ) }
					onSelect={ () => onMove( 0 ) }
				/>
			) }
			{ destinations.map( ( page ) => (
				<PromptItem
					key={ page.id }
					value={ `${ page.id }` }
					icon={ listIconForRecord( page ) }
					label={ documentTitle( page ) }
					onSelect={ () => onMove( page.id ) }
				/>
			) ) }
		</>
	);
}

function OpenDocumentCommands( { record, permissions, run, openPrompt } ) {
	const actions = useDocumentActions();
	const { createErrorNotice } = useDispatch( 'core/notices' );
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
	const features = documentFeatures( record );
	const isActive = ACTIVE_STATUSES.includes( record.status );
	const isArchived = record.status === ARCHIVED_STATUS;
	const isLocked = Boolean( record.cortext_frozen );

	useCommand( {
		name: 'cortext/action/rename',
		label: __( 'Rename…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: renameIcon,
		disabled: ! permissions.canUpdate || ! isActive || isLocked,
		callback: () =>
			openPrompt( {
				placeholder: __( 'New title', 'cortext' ),
				initialSearch: record.title?.raw ?? '',
				renderItems: ( { search, close } ) => {
					const newTitle = search.trim();
					if ( ! newTitle || newTitle === record.title?.raw ) {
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
									actions.rename( record, newTitle )
								)
							}
						/>
					);
				},
			} ),
	} );

	useCommand( {
		name: 'cortext/action/move',
		label: __( 'Move to…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: moveIcon,
		disabled: ! permissions.canUpdate || ! isActive || ! features.hierarchy,
		callback: () =>
			openPrompt( {
				placeholder: __(
					'Search for a document to move it into',
					'cortext'
				),
				renderItems: ( { search, close, selectValue } ) => (
					<MoveDestinations
						record={ record }
						search={ search }
						selectValue={ selectValue }
						onMove={ ( parentId ) =>
							run( close, () => actions.move( record, parentId ) )
						}
					/>
				),
			} ),
	} );

	useCommand( {
		name: 'cortext/action/duplicate',
		label: __( 'Duplicate', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: duplicateIcon,
		disabled:
			! permissions.canCreate || ! permissions.canUpdate || ! isActive,
		callback: ( { close } ) =>
			run( close, () => actions.duplicate( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/lock',
		label: isLocked ? __( 'Unlock', 'cortext' ) : __( 'Lock', 'cortext' ),
		context: CONTEXT,
		category: 'action',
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
		category: 'action',
		icon: isFavorite ? starFilled : starEmpty,
		disabled: favorites.disabled || ! isActive,
		callback: ( { close } ) =>
			run( close, () => favorites.toggle( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/copy-link',
		label: __( 'Copy link', 'cortext' ),
		context: CONTEXT,
		category: 'action',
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
		category: 'action',
		icon: archiveIcon,
		disabled: ! permissions.canUpdate || ! isActive,
		callback: ( { close } ) =>
			run( close, () => actions.archive( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/unarchive',
		label: __( 'Unarchive', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: archiveIcon,
		disabled: ! permissions.canUpdate || ! isArchived,
		callback: ( { close } ) =>
			run( close, () => actions.unarchive( record ) ),
	} );

	useCommand( {
		name: 'cortext/action/trash',
		label: __( 'Move to Trash', 'cortext' ),
		context: CONTEXT,
		category: 'action',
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
		category: 'action',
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
				canUpdate={ Boolean( canUpdate ) }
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
