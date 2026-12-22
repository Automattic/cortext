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
					postId,
					{ throwOnError: true }
				);
			}
			await apiFetch( {
				path: `/cortext/v1/folder/resolve/${ postId }`,
				method: 'POST',
				data: { keep: side },
			} );
			await reloadDocument( postId, {
				// Saving already cleared this version's edits; any left were
				// typed since.
				clear: side === 'file' ? clearEntityRecordEdits : () => {},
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

	// A file Git couldn't merge can't be read until it's fixed, so only
	// this version can be kept.
	const isMerge = file.reason === 'git';
	const keepThis = {
		label: __( 'Keep this version', 'cortext' ),
		onClick: () => keep( 'cortext' ),
		disabled: isBusy,
		variant: isMerge ? 'primary' : 'secondary',
	};
	const actions = isMerge
		? [ keepThis ]
		: [
				{
					label: __( 'Use the file', 'cortext' ),
					onClick: () => keep( 'file' ),
					disabled: isBusy,
					variant: 'primary',
				},
				keepThis,
		  ];

	return (
		<Notice
			className="cortext-canvas__notice cortext-folder-conflict-notice"
			status="warning"
			isDismissible={ false }
			actions={ actions }
		>
			<p className="cortext-folder-conflict-notice__title">
				{ error ??
					( isMerge
						? __(
								'Its file has a Git merge to finish, so changes in it wait here until the conflict markers are gone.',
								'cortext'
						  )
						: __(
								'This document changed here and in its file at the same time.',
								'cortext'
						  ) ) }
			</p>
			<p className="cortext-folder-conflict-notice__path">
				{ isMerge
					? sprintf(
							/* translators: %s: path of the document's Markdown file in the folder. */
							__(
								'Fix it in %s, or write this version over it.',
								'cortext'
							),
							file.path
					  )
					: sprintf(
							/* translators: %s: path of the document's Markdown file in the folder. */
							__( 'Pick the one to keep: %s', 'cortext' ),
							file.path
					  ) }
			</p>
		</Notice>
	);
}
