import apiFetch from '@wordpress/api-fetch';
import { Notice } from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { useState } from '@wordpress/element';
import { store as coreStore } from '@wordpress/core-data';
import { __, sprintf } from '@wordpress/i18n';

import './FolderConflictNotice.scss';

import { DOCUMENT_POST_TYPE } from '../collections';
import { reloadDocument } from './useFolderChanges';

/**
 * The banner over a document that changed both here and in its Markdown
 * file since they last agreed. Neither side was overwritten; picking one
 * keeps it and replaces the other.
 *
 * @param {Object} props
 * @param {number} props.postId Document id.
 * @param {Object} props.record Document record, with `cortext_file`.
 */
export default function FolderConflictNotice( { postId, record } ) {
	const [ isBusy, setIsBusy ] = useState( false );
	const [ error, setError ] = useState( null );
	const {
		clearEntityRecordEdits,
		receiveEntityRecords,
		saveEditedEntityRecord,
	} = useDispatch( coreStore );

	const file = record?.cortext_file;
	if ( ! file?.conflict ) {
		return null;
	}

	const keep = async ( side ) => {
		setIsBusy( true );
		setError( null );
		try {
			if ( side === 'cortext' ) {
				// Unsaved edits are part of this version: save them first.
				await saveEditedEntityRecord(
					'postType',
					DOCUMENT_POST_TYPE,
					postId
				);
			}
			await apiFetch( {
				path: `/cortext/v1/folder/resolve/${ postId }`,
				method: 'POST',
				data: { keep: side },
			} );
			await reloadDocument( postId, {
				clear: clearEntityRecordEdits,
				receive: receiveEntityRecords,
			} );
		} catch ( err ) {
			setError(
				err?.message ??
					__( 'Couldn’t keep that version. Try again.', 'cortext' )
			);
		} finally {
			setIsBusy( false );
		}
	};

	return (
		<Notice
			className="cortext-canvas__notice cortext-folder-conflict-notice"
			status="warning"
			isDismissible={ false }
			actions={ [
				{
					label: __( 'Use the file', 'cortext' ),
					onClick: () => keep( 'file' ),
					disabled: isBusy,
					variant: 'primary',
				},
				{
					label: __( 'Keep this version', 'cortext' ),
					onClick: () => keep( 'cortext' ),
					disabled: isBusy,
					variant: 'secondary',
				},
			] }
		>
			<p className="cortext-folder-conflict-notice__title">
				{ error ??
					__(
						'This document changed here and in its file at the same time.',
						'cortext'
					) }
			</p>
			<p className="cortext-folder-conflict-notice__path">
				{ sprintf(
					/* translators: %s: path of the document's Markdown file in the folder. */
					__( 'Pick the one to keep: %s', 'cortext' ),
					file.path
				) }
			</p>
		</Notice>
	);
}
