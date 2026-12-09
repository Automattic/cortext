// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
import { __experimentalConfirmDialog as ConfirmDialog } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';

/**
 * Asks before deleting a template.
 *
 * @param {Object}   props
 * @param {string}   props.title     Template title.
 * @param {Function} props.onConfirm Deletes it.
 * @param {Function} props.onCancel  Keeps it.
 */
export default function TemplateDeleteDialog( { title, onConfirm, onCancel } ) {
	return (
		<ConfirmDialog
			size="small"
			onConfirm={ onConfirm }
			onCancel={ onCancel }
			confirmButtonText={ __( 'Delete', 'cortext' ) }
		>
			{ sprintf(
				/* translators: %s: template title */
				__(
					'Delete “%s”? It disappears from every New menu, and documents created from it keep their content. This can’t be undone.',
					'cortext'
				),
				title || __( 'Untitled template', 'cortext' )
			) }
		</ConfirmDialog>
	);
}
