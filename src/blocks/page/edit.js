import { __ } from '@wordpress/i18n';
import { createBlock } from '@wordpress/blocks';
import {
	useBlockProps,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import { Spinner } from '@wordpress/components';
import { useDispatch, useRegistry } from '@wordpress/data';
import { useEffect, useRef } from '@wordpress/element';
import { store as editorStore } from '@wordpress/editor';
import { store as noticesStore } from '@wordpress/notices';
import { useNavigate } from '@tanstack/react-router';

import { useCreateDocument } from '../../documents/actions';
import { documentUri } from '../../documents/uri';
import { getMentionHtml } from '../../components/mention/options';
import { useSurfaceFocusIntent } from '../../components/SurfaceFocusContext';
import {
	useDocumentPeekActions,
	useOpenDocumentId,
} from '../../components/DocumentPeekProvider';

export default function PageEdit( { clientId } ) {
	const blockProps = useBlockProps();
	const registry = useRegistry();
	const create = useCreateDocument();
	const {
		removeBlock,
		replaceBlocks,
		__unstableMarkNextChangeAsNotPersistent,
	} = useDispatch( blockEditorStore );
	const { createErrorNotice } = useDispatch( noticesStore );
	const navigate = useNavigate();
	const { requestForDocument } = useSurfaceFocusIntent();
	const { openDocument } = useDocumentPeekActions();
	const peekDocumentId = useOpenDocumentId();
	const startedRef = useRef( false );

	useEffect( () => {
		if ( startedRef.current ) {
			return;
		}
		startedRef.current = true;

		// Only a block someone just picked creates a page. One that comes back
		// from saved content or an undo steps aside instead, so opening a page
		// never creates another. Leaving undo history alone lets Undo carry on
		// past it; saved content loses it with the next edit.
		const blockEditor = registry.select( blockEditorStore );
		if ( ! blockEditor.wasBlockJustInserted( clientId ) ) {
			__unstableMarkNextChangeAsNotPersistent();
			removeBlock( clientId, false );
			return;
		}

		const parentId = registry.select( editorStore ).getCurrentPostId();
		create( { parent: parentId } ).then(
			( created ) => {
				// Someone who moved on while the page was being made stays
				// where they are.
				if (
					! blockEditor.getBlock( clientId ) ||
					registry.select( editorStore ).getCurrentPostId() !==
						parentId
				) {
					return;
				}
				replaceBlocks(
					clientId,
					createBlock( 'core/paragraph', {
						content: getMentionHtml( {
							id: created.id,
							title: '',
							url: created.link,
						} ),
					} )
				);
				// The document is saved before it switches to the new one, so
				// the link is kept. The new page opens with its title focused:
				// in the peek, in place of the document, as the peek's
				// previous and next do, or on its own.
				requestForDocument( created.id );
				if ( peekDocumentId === parentId ) {
					openDocument( {
						id: created.id,
						slug: created.slug,
						postType: created.type,
					} );
					return;
				}
				navigate( {
					to: '/$',
					params: { _splat: documentUri( created ) },
				} );
			},
			() => {
				// Give back the empty line the block took, caret included.
				if ( blockEditor.getBlock( clientId ) ) {
					replaceBlocks( clientId, createBlock( 'core/paragraph' ) );
				}
				createErrorNotice(
					__( "Couldn't create the page.", 'cortext' ),
					{
						type: 'snackbar',
					}
				);
			}
		);
	}, [
		clientId,
		create,
		createErrorNotice,
		navigate,
		openDocument,
		peekDocumentId,
		registry,
		removeBlock,
		replaceBlocks,
		requestForDocument,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	return (
		<div { ...blockProps }>
			<p>
				<Spinner /> { __( 'Creating page…', 'cortext' ) }
			</p>
		</div>
	);
}
