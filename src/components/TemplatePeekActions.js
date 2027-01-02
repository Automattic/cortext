import { Button } from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { copy, trash } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import TemplateDeleteDialog from './TemplateDeleteDialog';
import { useDocumentPeekActions } from './DocumentPeekProvider';
import { TEMPLATE_POST_TYPE } from '../templates/constants';
import useTemplateActions from '../templates/useTemplateActions';
import { titleText } from '../documents/title';

/**
 * Duplicate and Delete in the peek's toolbar, for a template. The copy opens
 * in the peek; deleting closes it.
 *
 * @param {Object}  props
 * @param {Object}  props.template     Template record.
 * @param {?number} props.collectionId The template's collection.
 */
export default function TemplatePeekActions( { template, collectionId } ) {
	const { openDocument, closeDocument } = useDocumentPeekActions();
	const { createErrorNotice } = useDispatch( noticesStore );
	const [ isConfirmingDelete, setIsConfirmingDelete ] = useState( false );
	const { duplicate, remove, isBusy, error, dismissError } =
		useTemplateActions( template.id, {
			onDuplicated: useCallback(
				( copied ) =>
					// In the original's place, over whatever it was over.
					openDocument( {
						id: copied.id,
						postType: TEMPLATE_POST_TYPE,
						collectionId,
						over: true,
					} ),
				[ collectionId, openDocument ]
			),
			onDeleted: closeDocument,
		} );

	// The toolbar has no room for a notice, so a failure shows as a snackbar.
	useEffect( () => {
		if ( error ) {
			createErrorNotice( error, {
				id: 'cortext-template-action',
				type: 'snackbar',
			} );
			dismissError();
		}
	}, [ createErrorNotice, dismissError, error ] );

	return (
		<>
			<Button
				className="cortext-row-detail__toolbar-button cortext-row-detail__toolbar-button--icon"
				icon={ copy }
				label={ __( 'Duplicate template', 'cortext' ) }
				onClick={ duplicate }
				disabled={ isBusy }
			/>
			<Button
				className="cortext-row-detail__toolbar-button cortext-row-detail__toolbar-button--icon"
				icon={ trash }
				label={ __( 'Delete template', 'cortext' ) }
				onClick={ () => setIsConfirmingDelete( true ) }
				disabled={ isBusy }
				isDestructive
			/>
			{ isConfirmingDelete ? (
				<TemplateDeleteDialog
					title={ titleText( template.title ) }
					onConfirm={ () => {
						setIsConfirmingDelete( false );
						remove();
					} }
					onCancel={ () => setIsConfirmingDelete( false ) }
				/>
			) : null }
		</>
	);
}
