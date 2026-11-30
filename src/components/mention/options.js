import { __ } from '@wordpress/i18n';

import { PERSON_ATTRIBUTE, PERSON_CLASS } from './constants';

// What a picked `@` option saves, and how it reads in the list. Kept apart
// from the completer so other completers can reuse it without loading the
// editor.
export function getMentionCompletion( option ) {
	// Trailing space so the caret lands on a text position after the atomic
	// mention. Without it the caret cannot sit after a `contentEditable=false`
	// node at the end of a block, and typing stops.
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

export function getMentionOptionLabel( option ) {
	if ( option?.kind === 'person' ) {
		return option.name;
	}
	return option?.title || __( '(untitled)', 'cortext' );
}

export function getMentionOptionKeywords( option ) {
	return getMentionOptionLabel( option ).split( /\s+/ );
}
