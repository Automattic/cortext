import apiFetch from '@wordpress/api-fetch';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { useDebounce } from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';

import './missingDocumentFormat';
import './MissingDocuments.scss';

import { DOCUMENT_POST_TYPE } from '../collections';
import { selectCurrentPostReadOnlyState } from '../documents/readOnlyStore';
import missingDocumentsStore from './missingDocumentsStore';
import { FOLDER_CHANGED_EVENT } from './useFolderChanges';
import { collectTargets } from './wikiLinks';

// Blocks that didn't change keep their reference, so typing in one only
// reads that one again.
const targetsByBlock = new WeakMap();

function blockTargets( block ) {
	if ( ! targetsByBlock.has( block ) ) {
		targetsByBlock.set( block, collectTargets( [ block ] ) );
	}
	return targetsByBlock.get( block );
}

/**
 * Finds out which wiki links in the open document find no document, for the
 * editor to offer creating them. Only when documents are kept in a folder,
 * the document can be edited, and the person can create documents.
 */
export default function MissingDocuments() {
	const { documentId, targets } = useSelect( ( select ) => {
		const editor = select( editorStore );
		const id = editor.getCurrentPostId();
		if (
			! editor.getCurrentPost()?.cortext_file ||
			selectCurrentPostReadOnlyState( select )
		) {
			return { documentId: id, targets: '' };
		}
		const found = [
			...new Set(
				select( blockEditorStore ).getBlocks().flatMap( blockTargets )
			),
		];
		const canCreate =
			found.length > 0 &&
			select( coreStore ).canUser( 'create', {
				kind: 'postType',
				name: DOCUMENT_POST_TYPE,
			} );
		return {
			documentId: id,
			targets: canCreate ? found.sort().join( '\n' ) : '',
		};
	}, [] );
	const { setMissing } = useDispatch( missingDocumentsStore );
	const [ changes, setChanges ] = useState( 0 );

	// A file added or taken away can change what a link finds.
	useEffect( () => {
		const onChange = () => setChanges( ( count ) => count + 1 );
		window.addEventListener( FOLDER_CHANGED_EVENT, onChange );
		return () =>
			window.removeEventListener( FOLDER_CHANGED_EVENT, onChange );
	}, [] );

	const check = useDebounce( async ( id, list, isCurrent ) => {
		try {
			const { missing } = await apiFetch( {
				path: addQueryArgs( `/cortext/v1/folder/links/${ id }`, {
					targets: list,
				} ),
			} );
			if ( isCurrent() ) {
				setMissing( id, missing );
			}
		} catch {
			// Without an answer the links stay as text.
		}
	}, 300 );

	useEffect( () => {
		if ( ! documentId ) {
			return undefined;
		}
		if ( ! targets ) {
			setMissing( documentId, [] );
			return undefined;
		}
		let current = true;
		check( documentId, targets.split( '\n' ), () => current );
		return () => {
			current = false;
		};
	}, [ documentId, targets, changes, check, setMissing ] );

	return null;
}
