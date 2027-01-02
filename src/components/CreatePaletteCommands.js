/**
 * Command palette actions that create documents: pages and collections at
 * the top level or inside the open document, and documents in the open
 * collection or the open document's one.
 */

import { useCommand } from '@wordpress/commands';
import { useCallback } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { plus as newIcon } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import {
	documentTitle,
	useCreateCollectionDocument,
	useCreateDocument,
} from '../documents';
import { useCreateRowDocument } from '../documents/actions';
import { definesTrait, documentFeatures } from '../documents/capabilities';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import { rowSourceCollectionSearch } from '../router/rowSourceCollection';
import { computeDocumentUri } from '../router/useResolveEntity';
import { collectionIcon } from './cortextIcons';
import {
	ACTIVE_STATUSES,
	CONTEXT,
	PromptItem,
	useDocumentAccess,
} from './paletteCommandUtils';
import { useSurfaceFocusIntent } from './SurfaceFocusContext';

// Asks for a title, runs `create( title )` and opens what it returns with the
// cursor in it, and with `search` for the address when given.
function useCreatePrompt(
	run,
	openPrompt,
	{ create, search, icon, placeholder, untitledLabel }
) {
	const navigate = useNavigate();
	const { requestForCreation } = useSurfaceFocusIntent();

	return useCallback(
		() =>
			openPrompt( {
				placeholder,
				renderItems: ( { search: typed, close } ) => {
					const newTitle = typed.trim();
					return (
						<PromptItem
							value="create"
							icon={ icon }
							label={
								newTitle
									? sprintf(
											/* translators: %s: title of the new document or collection */
											__( 'Create “%s”', 'cortext' ),
											newTitle
									  )
									: untitledLabel
							}
							onSelect={ () =>
								run(
									close,
									async () => {
										const created =
											await requestForCreation(
												() => create( newTitle ),
												newTitle
											);
										navigate( {
											to: '/$',
											params: {
												_splat: computeDocumentUri(
													created
												),
											},
											...( search
												? { search: search( created ) }
												: {} ),
										} );
									},
									{ takesFocus: true }
								)
							}
						/>
					);
				},
			} ),
		[
			create,
			icon,
			navigate,
			openPrompt,
			placeholder,
			requestForCreation,
			run,
			search,
			untitledLabel,
		]
	);
}

function titleAndParent( title, parent ) {
	return {
		...( title ? { title } : {} ),
		...( parent ? { parent } : {} ),
	};
}

// Asks for the title of a new document, creates it under `parent` (0 for the
// top level) and opens it.
function useNewDocumentPrompt( run, openPrompt, parent ) {
	const createDocument = useCreateDocument();
	const create = useCallback(
		( title ) => createDocument( titleAndParent( title, parent ) ),
		[ createDocument, parent ]
	);

	return useCreatePrompt( run, openPrompt, {
		create,
		icon: newIcon,
		placeholder: __( 'Title of the new document', 'cortext' ),
		untitledLabel: __( 'Create an untitled document', 'cortext' ),
	} );
}

// Same for a new collection.
function useNewCollectionPrompt( run, openPrompt, parent ) {
	const createCollection = useCreateCollectionDocument();
	const create = useCallback(
		( title ) => createCollection( titleAndParent( title, parent ) ),
		[ createCollection, parent ]
	);

	return useCreatePrompt( run, openPrompt, {
		create,
		icon: collectionIcon,
		placeholder: __( 'Title of the new collection', 'cortext' ),
		untitledLabel: __( 'Create an untitled collection', 'cortext' ),
	} );
}

// Same for a new document in a collection. The open collection's table
// refreshes, and the new document opens with that collection's properties.
function useNewRowPrompt( run, openPrompt, collectionId ) {
	const createRowDocument = useCreateRowDocument();
	const create = useCallback(
		async ( title ) => {
			const created = await createRowDocument( {
				collectionId,
				title,
				recordRecent: false,
			} );
			notifyCollectionRowsChanged();
			return created;
		},
		[ createRowDocument, collectionId ]
	);
	const search = useCallback(
		( created ) => rowSourceCollectionSearch( created.id, collectionId ),
		[ collectionId ]
	);

	return useCreatePrompt( run, openPrompt, {
		create,
		search,
		icon: newIcon,
		placeholder: __( 'Title of the new document', 'cortext' ),
		untitledLabel: __( 'Create an untitled document', 'cortext' ),
	} );
}

function OpenDocumentCreateCommands( { record, canCreate, run, openPrompt } ) {
	const promptForDocument = useNewDocumentPrompt(
		run,
		openPrompt,
		record.id
	);
	const promptForCollection = useNewCollectionPrompt(
		run,
		openPrompt,
		record.id
	);
	const canCreateInside =
		canCreate &&
		ACTIVE_STATUSES.includes( record.status ) &&
		documentFeatures( record ).canCreateChild;

	useCommand( {
		name: 'cortext/action/new-document-inside',
		label: __( 'New document inside…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: newIcon,
		disabled: ! canCreateInside,
		callback: promptForDocument,
	} );

	useCommand( {
		name: 'cortext/action/new-collection-inside',
		label: __( 'New collection inside…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: collectionIcon,
		disabled: ! canCreateInside,
		callback: promptForCollection,
	} );

	return null;
}

// Creates a document in a collection: the open one, or the one the open
// document is in, so an album offers another album.
function NewInCollectionCommand( {
	collection,
	canCreate,
	canUpdate,
	run,
	openPrompt,
} ) {
	const promptForRow = useNewRowPrompt( run, openPrompt, collection.id );
	const singularName = collection.meta?.cortext_singular_name?.trim();

	// Adding a document changes the collection, so it takes being able to
	// edit it, as in the table.
	useCommand( {
		name: 'cortext/action/new-row',
		label: singularName
			? sprintf(
					/* translators: %s: what a collection calls one of its documents, like "Album" */
					__( 'New %s…', 'cortext' ),
					singularName
			  )
			: sprintf(
					/* translators: %s: title of a collection */
					__( 'New document in “%s”…', 'cortext' ),
					documentTitle( collection )
			  ),
		// Without a singular name it's matched without the title, so
		// searching for the collection finds the collection.
		searchLabel: singularName
			? undefined
			: __( 'New document in', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: newIcon,
		disabled:
			! canCreate ||
			! canUpdate ||
			! ACTIVE_STATUSES.includes( collection.status ),
		callback: promptForRow,
	} );

	return null;
}

function TopLevelCreateCommands( { canCreate, run, openPrompt } ) {
	const promptForDocument = useNewDocumentPrompt( run, openPrompt, 0 );
	const promptForCollection = useNewCollectionPrompt( run, openPrompt, 0 );

	useCommand( {
		name: 'cortext/action/new-document',
		label: __( 'New document…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: newIcon,
		disabled: ! canCreate,
		callback: promptForDocument,
	} );

	useCommand( {
		name: 'cortext/action/new-collection',
		label: __( 'New collection…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: collectionIcon,
		disabled: ! canCreate,
		callback: promptForCollection,
	} );

	return null;
}

export default function CreatePaletteCommands( {
	record,
	canCreate,
	run,
	openPrompt,
} ) {
	const collectionId = definesTrait( record )
		? record.id
		: Number( record?.cortext_row_collection ) || null;
	const { record: collection, canUpdate } = useDocumentAccess( collectionId );

	return (
		<>
			<TopLevelCreateCommands
				canCreate={ canCreate }
				run={ run }
				openPrompt={ openPrompt }
			/>
			{ record?.id && (
				<OpenDocumentCreateCommands
					record={ record }
					canCreate={ canCreate }
					run={ run }
					openPrompt={ openPrompt }
				/>
			) }
			{ collection && (
				<NewInCollectionCommand
					collection={ collection }
					canCreate={ canCreate }
					canUpdate={ Boolean( canUpdate ) }
					run={ run }
					openPrompt={ openPrompt }
				/>
			) }
		</>
	);
}
