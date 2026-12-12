import { Button, Modal } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { plus } from '@wordpress/icons';

import './TemplatesManagerModal.scss';

import ShellStyleProvider from './ShellStyleProvider';
import {
	ROW_DETAIL_MODE_ICONS,
	ROW_DETAIL_MODE_LABELS,
} from './rowDetailUtils';
import TemplatesList from './TemplatesList';
import {
	useCreateTemplate,
	useOpenTemplate,
	useOpenTemplatesList,
} from '../templates';

/**
 * The templates list in a modal, over the screen it was opened from. Opening
 * a template, starting one or going full screen closes it.
 *
 * @param {Object}   props
 * @param {string}   props.kind         Template kind, page or row.
 * @param {?number}  props.collectionId Collection, for row templates.
 * @param {Function} props.onClose      Closes the list.
 */
export default function TemplatesManagerModal( {
	kind,
	collectionId = null,
	onClose,
} ) {
	const openTemplate = useOpenTemplate();
	const openTemplatesList = useOpenTemplatesList();
	const createTemplate = useCreateTemplate();
	const [ error, setError ] = useState( null );
	const [ isCreating, setIsCreating ] = useState( false );

	const edit = ( templateId ) => {
		onClose();
		openTemplate( templateId, { collectionId } );
	};
	const create = async () => {
		setError( null );
		setIsCreating( true );
		try {
			await createTemplate( { kind, collectionId } );
			onClose();
		} catch ( caught ) {
			setError(
				caught?.message ??
					__( "Couldn't create the template.", 'cortext' )
			);
			setIsCreating( false );
		}
	};

	return (
		<ShellStyleProvider>
			<Modal
				className="cortext-templates-manager"
				title={ __( 'Templates', 'cortext' ) }
				onRequestClose={ onClose }
				size="large"
				headerActions={
					<>
						<Button
							icon={ plus }
							variant="secondary"
							size="compact"
							onClick={ create }
							isBusy={ isCreating }
							disabled={ isCreating }
						>
							{ __( 'New template', 'cortext' ) }
						</Button>
						<Button
							icon={ ROW_DETAIL_MODE_ICONS.full }
							size="compact"
							label={ ROW_DETAIL_MODE_LABELS.full }
							onClick={ () => {
								onClose();
								openTemplatesList( collectionId );
							} }
						/>
					</>
				}
			>
				<TemplatesList
					kind={ kind }
					collectionId={ collectionId }
					onEdit={ edit }
					error={ error }
					onDismissError={ () => setError( null ) }
				/>
			</Modal>
		</ShellStyleProvider>
	);
}
