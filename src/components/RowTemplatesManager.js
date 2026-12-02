import { lazy, Suspense, useCallback, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import {
	createTemplate,
	notifyTemplatesChanged,
	TEMPLATE_KIND_ROW,
} from '../templates';
import TemplatesManagerModal from './TemplatesManagerModal';

const TemplateEditorModal = lazy( () =>
	import( /* webpackChunkName: "editor" */ './TemplateEditorModal' )
);

/**
 * A collection's templates list, with the template editor opening on top of
 * it.
 *
 * @param {Object}   props
 * @param {number}   props.collectionId Collection the templates belong to.
 * @param {Array}    props.fields       The collection's fields.
 * @param {Function} props.onClose      Closes the list.
 */
export default function RowTemplatesManager( {
	collectionId,
	fields,
	onClose,
} ) {
	const [ editingTemplateId, setEditingTemplateId ] = useState( null );

	const createRowTemplate = useCallback( async () => {
		const template = await createTemplate( {
			kind: TEMPLATE_KIND_ROW,
			collection_id: collectionId,
			title: __( 'Untitled template', 'cortext' ),
		} );
		notifyTemplatesChanged( { kind: TEMPLATE_KIND_ROW, collectionId } );
		if ( template?.id ) {
			setEditingTemplateId( template.id );
		}
	}, [ collectionId ] );

	return (
		<TemplatesManagerModal
			kind={ TEMPLATE_KIND_ROW }
			collectionId={ collectionId }
			fields={ fields }
			onEdit={ setEditingTemplateId }
			onCreate={ createRowTemplate }
			onClose={ onClose }
		>
			{ editingTemplateId ? (
				<Suspense fallback={ null }>
					<TemplateEditorModal
						key={ editingTemplateId }
						collectionId={ collectionId }
						fields={ fields }
						kind={ TEMPLATE_KIND_ROW }
						templateId={ editingTemplateId }
						onBack={ () => setEditingTemplateId( null ) }
						onClose={ onClose }
						onOpenTemplate={ setEditingTemplateId }
					/>
				</Suspense>
			) : null }
		</TemplatesManagerModal>
	);
}
