import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useState } from '@wordpress/element';
import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { trash as trashIcon } from '@wordpress/icons';

import { useDocumentActions } from '../../documents';

/**
 * The Trash header action: empties Trash after a confirmation. The dialog and
 * the snackbar both count the items listed in Trash; the documents nested in
 * them go too.
 *
 * @param {Object}        props
 * @param {Array<Object>} props.roots Items listed in Trash.
 */
export default function EmptyTrashButton( { roots } ) {
	const count = roots.length;
	const { emptyTrash } = useDocumentActions();
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( 'core/notices' );
	const [ isConfirming, setIsConfirming ] = useState( false );
	const [ isEmptying, setIsEmptying ] = useState( false );

	const handleEmptyTrash = useCallback( async () => {
		setIsConfirming( false );
		setIsEmptying( true );
		try {
			const response = await emptyTrash();
			const deletedIds = new Set( response?.deleted ?? [] );
			const deleted = roots.filter( ( root ) =>
				deletedIds.has( root.id )
			).length;
			createSuccessNotice(
				sprintf(
					/* translators: %d: number of items in Trash deleted for good, not counting the documents nested in them */
					_n(
						'%d document deleted permanently.',
						'%d documents deleted permanently.',
						deleted,
						'cortext'
					),
					deleted
				),
				{ id: 'cortext-trash-emptied', type: 'snackbar' }
			);
		} catch ( error ) {
			createErrorNotice(
				error?.message ?? __( "Couldn't empty Trash.", 'cortext' ),
				{ id: 'cortext-trash-emptied', type: 'snackbar' }
			);
		} finally {
			setIsEmptying( false );
		}
	}, [ createErrorNotice, createSuccessNotice, emptyTrash, roots ] );

	return (
		<>
			<Button
				className="cortext-sidebar__section-action cortext-lifecycle__empty-button"
				icon={ trashIcon }
				size="small"
				label={ __( 'Empty Trash…', 'cortext' ) }
				disabled={ isEmptying }
				onClick={ () => setIsConfirming( true ) }
			/>
			{ isConfirming && (
				<ConfirmDialog
					onConfirm={ handleEmptyTrash }
					onCancel={ () => setIsConfirming( false ) }
					confirmButtonText={ __( 'Empty Trash', 'cortext' ) }
				>
					{ sprintf(
						/* translators: %d: number of documents in Trash */
						_n(
							"Delete %d document in Trash permanently? This can't be undone.",
							"Delete all %d documents in Trash permanently? This can't be undone.",
							count,
							'cortext'
						),
						count
					) }
				</ConfirmDialog>
			) }
		</>
	);
}
