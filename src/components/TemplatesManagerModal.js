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
	useTemplatesTitles,
} from '../templates';

/**
 * The templates list in a modal, over the screen it was opened from. Opening
 * a template, starting one, using one or going full screen closes it.
 *
 * @param {Object}    props
 * @param {string}    props.kind         Template kind, page or row.
 * @param {?number}   props.collectionId Collection, for row templates.
 * @param {Function}  props.onClose      Closes the list.
 * @param {Function}  props.onUse        Creates a document from a template,
 *                                       or a blank one for null. The list
 *                                       stays open, saying so, if it throws.
 * @param {boolean}   props.isPicking    Whether the list is there to pick a
 *                                       template rather than manage them.
 * @param {?Function} props.onReopen     Opens the list again. A collection's
 *                                       template opened from it offers to
 *                                       go back to it.
 */
export default function TemplatesManagerModal( {
	kind,
	collectionId = null,
	onClose,
	onUse,
	isPicking = false,
	onReopen = null,
} ) {
	const openTemplate = useOpenTemplate();
	const openTemplatesList = useOpenTemplatesList();
	const createTemplate = useCreateTemplate();
	const titles = useTemplatesTitles( collectionId );
	const [ error, setError ] = useState( null );
	const [ isCreating, setIsCreating ] = useState( false );

	const back = onReopen
		? { label: __( 'Templates', 'cortext' ), onBack: onReopen }
		: null;
	const edit = ( templateId ) => {
		onClose();
		openTemplate( templateId, { collectionId, back } );
	};
	const create = async () => {
		setError( null );
		setIsCreating( true );
		try {
			await createTemplate( { kind, collectionId, back } );
			onClose();
		} catch ( caught ) {
			setError(
				caught?.message ??
					__( "Couldn't create the template.", 'cortext' )
			);
			setIsCreating( false );
		}
	};
	const use = async ( template ) => {
		setError( null );
		try {
			await onUse( template );
			onClose();
		} catch ( caught ) {
			setError(
				caught?.message ??
					__( "Couldn't create a document.", 'cortext' )
			);
		}
	};

	return (
		<ShellStyleProvider>
			<Modal
				className="cortext-templates-manager"
				title={ isPicking ? titles.pick : titles.manage }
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
						{ /* The full-screen list only edits templates. */ }
						{ isPicking ? null : (
							<Button
								icon={ ROW_DETAIL_MODE_ICONS.full }
								size="compact"
								label={ ROW_DETAIL_MODE_LABELS.full }
								onClick={ () => {
									onClose();
									openTemplatesList( collectionId );
								} }
							/>
						) }
					</>
				}
			>
				<TemplatesList
					kind={ kind }
					collectionId={ collectionId }
					onEdit={ edit }
					onUse={ use }
					isPicking={ isPicking }
					error={ error }
					onDismissError={ () => setError( null ) }
				/>
			</Modal>
		</ShellStyleProvider>
	);
}
