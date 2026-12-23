// Copies the files of blocks pasted from Notion into the media library. A
// paste doesn't wait for them: its blocks show each file at Notion's address
// first, and this swaps the address once there's a copy.
//
// The document itself says what's left, since any block still at one of those
// addresses is. So a block can be edited, moved or deleted while its file is
// on the way, undo can bring an old address back, and a document closed
// halfway picks up where it was when it's opened again.
import apiFetch from '@wordpress/api-fetch';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { store as editorStore } from '@wordpress/editor';
import { store as noticesStore } from '@wordpress/notices';

import {
	FILE_ATTRIBUTES,
	getCopyAttributes,
	isNotionFile,
} from './notionClipboard';

// One array, so the store can remember what it found with it.
const FILE_BLOCKS = Object.keys( FILE_ATTRIBUTES );

// Requests under way by address. They outlive the editor that made them, so
// coming back to a document doesn't copy a file twice.
const requests = new Map();

function copyFile( url, postId ) {
	if ( ! requests.has( url ) ) {
		requests.set(
			url,
			apiFetch( {
				path: '/cortext/v1/notion/paste/file',
				method: 'POST',
				data: { url, document_id: postId },
			} )
				.catch( () => null )
				.finally( () => requests.delete( url ) )
		);
	}
	return requests.get( url );
}

// The blocks whose file is only in Notion.
function getWaitingBlocks( {
	getBlocksByName,
	getBlockName,
	getBlockAttributes,
} ) {
	return getBlocksByName( FILE_BLOCKS )
		.map( ( clientId ) => {
			const name = getBlockName( clientId );
			const url =
				getBlockAttributes( clientId )[ FILE_ATTRIBUTES[ name ] ];
			return { clientId, name, url };
		} )
		.filter( ( { url } ) => isNotionFile( url ) );
}

export default function useNotionFiles( postId ) {
	const registry = useRegistry();
	// A peek has its own editor, and its own notices.
	const filesNoticeId = `cortext-notion-files-${ postId }`;
	const leftNoticeId = `cortext-notion-files-left-${ postId }`;
	const { createInfoNotice, createWarningNotice, removeNotice } =
		useDispatch( noticesStore );
	const { updateBlockAttributes, __unstableMarkNextChangeAsNotPersistent } =
		useDispatch( blockEditorStore );
	const { editPost } = useDispatch( editorStore );

	// The copy of each address, or null for one that failed.
	const [ copies, setCopies ] = useState( {} );
	const isCopyingRef = useRef( false );
	// How many were settled before the batch under way.
	const settledBeforeRef = useRef( 0 );

	// A string, so the component only renders when the list changes. Moving
	// between documents, the blocks are the previous one's for a moment.
	const waiting = useSelect(
		( select ) =>
			select( editorStore ).getCurrentPostId() === postId
				? [
						...new Set(
							getWaitingBlocks( select( blockEditorStore ) ).map(
								( { url } ) => url
							)
						),
				  ].join( '\n' )
				: '',
		[ postId ]
	);
	const urls = useMemo(
		() => ( waiting ? waiting.split( '\n' ) : [] ),
		[ waiting ]
	);
	const next = urls.find( ( url ) => copies[ url ] === undefined );
	const failed = urls.filter( ( url ) => copies[ url ] === null ).length;
	const settled = Object.keys( copies ).length;
	const left = urls.filter( ( url ) => copies[ url ] === undefined ).length;

	// One file at a time, in document order.
	useEffect( () => {
		if ( ! next || isCopyingRef.current ) {
			return;
		}
		isCopyingRef.current = true;
		copyFile( next, postId ).then( ( file ) => {
			isCopyingRef.current = false;
			setCopies( ( current ) => ( { ...current, [ next ]: file } ) );
		} );
	}, [ next, copies, postId ] );

	// Swapping an address isn't something to undo. It isn't an edit to save
	// either, as far as core can tell, so the content is set along with it.
	useEffect( () => {
		const ready = getWaitingBlocks(
			registry.select( blockEditorStore )
		).filter( ( { url } ) => copies[ url ] );
		if ( ! waiting || ! ready.length ) {
			return;
		}
		registry.batch( () => {
			ready.forEach( ( { clientId, name, url } ) => {
				__unstableMarkNextChangeAsNotPersistent( {
					history: 'ignore',
				} );
				updateBlockAttributes(
					clientId,
					getCopyAttributes( name, copies[ url ] )
				);
			} );
		} );
		editPost(
			{ content: registry.select( editorStore ).getEditedPostContent() },
			{ undoIgnore: true }
		);
	}, [
		registry,
		copies,
		waiting,
		editPost,
		updateBlockAttributes,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	useEffect( () => {
		if ( left ) {
			const done = settled - settledBeforeRef.current;
			createInfoNotice(
				sprintf(
					/* translators: 1: number of the file being copied, 2: number of files. */
					__( 'Copying files from Notion: %1$d of %2$d…', 'cortext' ),
					done + 1,
					done + left
				),
				{
					id: filesNoticeId,
					type: 'snackbar',
					explicitDismiss: true,
					// Read out once, not for every file.
					speak: done === 0,
				}
			);
			return;
		}
		settledBeforeRef.current = settled;
		if ( failed ) {
			createWarningNotice(
				sprintf(
					/* translators: %d: number of files. */
					_n(
						"%d file couldn't be copied. It still loads from Notion, and could stop working.",
						"%d files couldn't be copied. They still load from Notion, and could stop working.",
						failed,
						'cortext'
					),
					failed
				),
				{
					id: filesNoticeId,
					type: 'snackbar',
					explicitDismiss: true,
					actions: [
						{
							label: __( 'Try again', 'cortext' ),
							onClick: () => {
								settledBeforeRef.current -= failed;
								setCopies( ( current ) =>
									Object.fromEntries(
										Object.entries( current ).filter(
											( [ url, file ] ) =>
												file || ! urls.includes( url )
										)
									)
								);
							},
						},
					],
				}
			);
		} else {
			removeNotice( filesNoticeId );
		}
	}, [
		left,
		failed,
		settled,
		urls,
		filesNoticeId,
		createInfoNotice,
		createWarningNotice,
		removeNotice,
	] );

	// Closing the document halfway leaves files in Notion until it's opened
	// again, so it says so: with the browser's own question when the whole
	// page goes, and with a notice otherwise.
	const isWaiting = left > 0;
	const isWaitingRef = useRef( false );
	useEffect( () => {
		isWaitingRef.current = isWaiting;
		if ( ! isWaiting ) {
			return;
		}
		removeNotice( leftNoticeId );
		const onBeforeUnload = ( event ) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener( 'beforeunload', onBeforeUnload );
		return () =>
			window.removeEventListener( 'beforeunload', onBeforeUnload );
	}, [ isWaiting, leftNoticeId, removeNotice ] );
	useEffect(
		() => () => {
			removeNotice( filesNoticeId );
			if ( isWaitingRef.current ) {
				createWarningNotice(
					__(
						'Some files are still only in Notion. Open the document again to finish copying them.',
						'cortext'
					),
					{
						id: leftNoticeId,
						type: 'snackbar',
						explicitDismiss: true,
					}
				);
			}
		},
		[ createWarningNotice, removeNotice, filesNoticeId, leftNoticeId ]
	);
}
