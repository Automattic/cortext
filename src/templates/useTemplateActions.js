import { store as coreStore } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useCallback, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { useActiveEditor } from '../components/ActiveEditorContext';
import { deleteTemplate, duplicateTemplate } from './actions';
import { TEMPLATE_POST_TYPE } from './constants';

/**
 * Duplicating and deleting the open template, for the sidebar's Template tab
 * and the peek's toolbar. Both wait while one runs and report what failed.
 *
 * @param {?number}  templateId             Template ID.
 * @param {Object}   callbacks              What happens after an action.
 * @param {Function} callbacks.onDuplicated Called with the copy.
 * @param {Function} callbacks.onDeleted    Called once it's gone.
 * @return {Object} `run`, `duplicate`, `remove`, `isBusy`, `error` and
 *                  `dismissError`.
 */
export default function useTemplateActions(
	templateId,
	{ onDuplicated, onDeleted }
) {
	const { flushActiveEditor } = useActiveEditor();
	const { clearEntityRecordEdits } = useDispatch( coreStore );
	const [ isBusy, setIsBusy ] = useState( false );
	const [ error, setError ] = useState( null );

	// Runs one action at a time; a failure shows `message`.
	const run = useCallback( async ( action, message ) => {
		setError( null );
		setIsBusy( true );
		try {
			await action();
		} catch {
			setError( message );
		} finally {
			setIsBusy( false );
		}
	}, [] );

	// Saves first, so the copy has what's on screen.
	const duplicate = useCallback(
		() =>
			run(
				async () => {
					if ( ( await flushActiveEditor() ) === false ) {
						throw new Error();
					}
					const copied = await duplicateTemplate( templateId );
					if ( copied?.id ) {
						onDuplicated( copied );
					}
				},
				__( "Couldn't duplicate the template.", 'cortext' )
			),
		[ flushActiveEditor, onDuplicated, run, templateId ]
	);

	const remove = useCallback(
		() =>
			run(
				async () => {
					await deleteTemplate( templateId );
					// Nothing left to save once the template is gone.
					clearEntityRecordEdits(
						'postType',
						TEMPLATE_POST_TYPE,
						templateId
					);
					onDeleted();
				},
				__( "Couldn't delete the template.", 'cortext' )
			),
		[ clearEntityRecordEdits, onDeleted, run, templateId ]
	);

	const dismissError = useCallback( () => setError( null ), [] );

	return { run, duplicate, remove, isBusy, error, dismissError };
}
