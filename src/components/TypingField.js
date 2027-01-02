import { useLayoutEffect } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import './TypingField.scss';

/*
 * Takes the cursor while a document about to be written in gets ready, so what
 * is typed meanwhile isn't lost. It's a real field for the browser to handle
 * accents, emoji, pasting and phone keyboards.
 */
export default function TypingField( { fieldRef, title, onComposing } ) {
	useLayoutEffect( () => {
		fieldRef.current.focus( { preventScroll: true } );
	}, [ fieldRef ] );

	return (
		<textarea
			ref={ fieldRef }
			className="cortext-typing-field"
			aria-label={
				title
					? sprintf(
							/* translators: %s: title of the document. */
							__( 'Text for “%s”', 'cortext' ),
							title
					  )
					: __( 'Text for the new document', 'cortext' )
			}
			onCompositionStart={ () => onComposing( true ) }
			onCompositionEnd={ () => onComposing( false ) }
		/>
	);
}
