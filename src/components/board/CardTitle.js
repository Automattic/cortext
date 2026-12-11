import { VisuallyHidden } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

// A document's title on a card or a timeline row: its title with its icon,
// its icon alone when it has no title (screen readers hear "(untitled)"), or
// "(untitled)". Only title fields that draw the icon (`rendersIcon`) show
// it alone; the published title field draws the title only.
export default function CardTitle( { item, titleField } ) {
	const savedTitle = titleField?.getValue?.( { item } )?.trim?.();
	const Render = titleField?.render;
	const untitled = __( '(untitled)', 'cortext' );
	const iconOnly =
		titleField?.rendersIcon && item?.meta?.cortext_document_icon;
	if ( Render && ( savedTitle || iconOnly ) ) {
		return (
			<>
				<Render item={ item } field={ titleField } />
				{ savedTitle ? null : (
					<VisuallyHidden>{ untitled }</VisuallyHidden>
				) }
			</>
		);
	}
	return savedTitle || untitled;
}
