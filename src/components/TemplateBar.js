import { createInterpolateElement } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { Icon, layout } from '@wordpress/icons';

import './TemplateBar.scss';

import DocumentBar from './DocumentBar';
import DocumentIcon from './DocumentIcon';
import { titleText } from '../documents/title';

/**
 * The bar over a template, saying what it's a template for.
 *
 * @param {Object}  props
 * @param {?Object} props.collection The row template's collection, or null
 *                                   for a template of the sidebar's New menu.
 */
export default function TemplateBar( { collection } ) {
	const icon = collection?.meta?.cortext_document_icon;
	const message = collection
		? createInterpolateElement(
				/* translators: <collection /> is the collection's icon and title. */
				__(
					"You're editing a template for <collection />.",
					'cortext'
				),
				{
					collection: (
						<span className="cortext-template-bar__collection">
							{ icon ? (
								<DocumentIcon icon={ icon } size={ 16 } />
							) : null }
							{ titleText( collection.title ) ||
								__( 'Untitled', 'cortext' ) }
						</span>
					),
				}
		  )
		: __(
				"You're editing a template. New documents can start from it.",
				'cortext'
		  );

	return (
		<DocumentBar className="cortext-template-bar">
			<Icon icon={ layout } size={ 20 } />
			<p className="cortext-document-bar__message">{ message }</p>
		</DocumentBar>
	);
}
