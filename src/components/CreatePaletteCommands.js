/**
 * Command palette actions that create documents.
 */

import { useCommand } from '@wordpress/commands';
import { useCallback } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { plus as newIcon } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import { documentTitle, useCreateDocument } from '../documents';
import { documentFeatures } from '../documents/capabilities';
import { computeDocumentUri } from '../router/useResolveEntity';
import { ACTIVE_STATUSES, CONTEXT, PromptItem } from './paletteCommandUtils';

// Asks for the title of a new document, creates it under `parent` (0 for the
// top level) and opens it.
function useNewDocumentPrompt( run, openPrompt ) {
	const navigate = useNavigate();
	const create = useCreateDocument();

	return useCallback(
		( parent ) =>
			openPrompt( {
				placeholder: __( 'Title of the new document', 'cortext' ),
				renderItems: ( { search, close } ) => {
					const newTitle = search.trim();
					return (
						<PromptItem
							value="create"
							icon={ newIcon }
							label={
								newTitle
									? sprintf(
											/* translators: %s: title of the new document */
											__( 'Create “%s”', 'cortext' ),
											newTitle
									  )
									: __(
											'Create an untitled document',
											'cortext'
									  )
							}
							onSelect={ () =>
								run( close, async () => {
									const created = await create( {
										...( newTitle
											? { title: newTitle }
											: {} ),
										...( parent ? { parent } : {} ),
									} );
									navigate( {
										to: '/$',
										params: {
											_splat: computeDocumentUri(
												created
											),
										},
									} );
								} )
							}
						/>
					);
				},
			} ),
		[ create, navigate, openPrompt, run ]
	);
}

function NewDocumentInsideCommand( { record, canCreate, run, openPrompt } ) {
	const promptForNewDocument = useNewDocumentPrompt( run, openPrompt );
	const title = documentTitle( record );
	const features = documentFeatures( record );
	const isActive = ACTIVE_STATUSES.includes( record.status );

	useCommand( {
		name: 'cortext/action/new-document-inside',
		// Matched without the title, so searching for the open document
		// finds the document, not this action.
		searchLabel: __( 'Add a document inside', 'cortext' ),
		label: sprintf(
			/* translators: %s: title of the open document */
			__( 'Add a document inside “%s”…', 'cortext' ),
			title
		),
		context: CONTEXT,
		category: 'action',
		icon: newIcon,
		disabled: ! canCreate || ! isActive || ! features.canCreateChild,
		callback: () => promptForNewDocument( record.id ),
	} );

	return null;
}

function NewDocumentCommand( { canCreate, run, openPrompt } ) {
	const promptForNewDocument = useNewDocumentPrompt( run, openPrompt );

	useCommand( {
		name: 'cortext/action/new-document',
		label: __( 'New document…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: newIcon,
		disabled: ! canCreate,
		callback: () => promptForNewDocument( 0 ),
	} );

	return null;
}

export default function CreatePaletteCommands( {
	record,
	canCreate,
	run,
	openPrompt,
} ) {
	return (
		<>
			<NewDocumentCommand
				canCreate={ canCreate }
				run={ run }
				openPrompt={ openPrompt }
			/>
			{ record?.id && (
				<NewDocumentInsideCommand
					record={ record }
					canCreate={ canCreate }
					run={ run }
					openPrompt={ openPrompt }
				/>
			) }
		</>
	);
}
