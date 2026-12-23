import { renderToString } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import {
	PERSON_ATTRIBUTE,
	PERSON_CLASS,
	PROPERTY_ATTRIBUTE,
	PROPERTY_CLASS,
	PROPERTY_EMPTY_ATTRIBUTE,
} from './constants';
import { primeMentionTargetIcon } from './icon';

// What a picked `@` option saves, and how it reads in the list. Kept apart
// from the completer so other completers can reuse it without loading the
// editor.
export function getMentionCompletion( option ) {
	// Trailing space so the caret lands on a text position after the atomic
	// mention. Without it the caret cannot sit after a `contentEditable=false`
	// node at the end of a block, and typing stops.
	if ( option?.kind === 'property' ) {
		return (
			<>
				<span
					className={ PROPERTY_CLASS }
					{ ...{
						[ PROPERTY_ATTRIBUTE ]: option.key,
						...( option.empty
							? { [ PROPERTY_EMPTY_ATTRIBUTE ]: 'true' }
							: {} ),
					} }
					// Markup built by `propertyMarkup`, which escapes values.
					dangerouslySetInnerHTML={ { __html: option.html } }
				/>{ ' ' }
			</>
		);
	}

	if ( option?.kind === 'person' ) {
		return (
			<>
				<span
					className={ PERSON_CLASS }
					{ ...{ [ PERSON_ATTRIBUTE ]: String( option.id ) } }
				>
					{ option.name }
				</span>{ ' ' }
			</>
		);
	}

	if ( option?.kind !== 'document' ) {
		return '';
	}

	const { id, title, url } = option;
	// A picked option already carries the icon, so the new mention shows it
	// at once. Callers that only know the title leave it to the lookup.
	if ( option.icon !== undefined ) {
		primeMentionTargetIcon( option );
	}
	const label = title || __( '(untitled)', 'cortext' );
	return (
		<>
			<a
				className="cortext-mention"
				data-crtxt-mention={ String( id ) }
				href={ url }
			>
				{ label }
			</a>{ ' ' }
		</>
	);
}

// The same document mention as HTML, for blocks that build paragraph content.
export function getMentionHtml( document ) {
	return renderToString(
		getMentionCompletion( { ...document, kind: 'document' } )
	);
}

export function getMentionOptionLabel( option ) {
	return option?.title || __( '(untitled)', 'cortext' );
}

export function getMentionOptionKeywords( option ) {
	return getMentionOptionLabel( option ).split( /\s+/ );
}
