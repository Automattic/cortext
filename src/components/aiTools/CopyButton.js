import { Button } from '@wordpress/components';
import { useCopyToClipboard } from '@wordpress/compose';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

// Says that it copied for a moment, then goes back to its label.
export default function CopyButton( {
	value,
	variant = 'secondary',
	children,
	...props
} ) {
	const [ copied, setCopied ] = useState( false );
	const ref = useCopyToClipboard( value, () => setCopied( true ) );

	useEffect( () => {
		if ( ! copied ) {
			return undefined;
		}
		const timer = setTimeout( () => setCopied( false ), 2000 );
		return () => clearTimeout( timer );
	}, [ copied ] );

	return (
		<Button ref={ ref } variant={ variant } { ...props }>
			{ copied ? __( 'Copied!', 'cortext' ) : children }
		</Button>
	);
}
