import { Button, TextControl } from '@wordpress/components';
import { useCopyToClipboard } from '@wordpress/compose';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

export default function CopyField( {
	label,
	value,
	help,
	action = __( 'Copy', 'cortext' ),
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
		<div className="cortext-ai-tools-pane__copy">
			<TextControl
				label={ label }
				value={ value }
				help={ help }
				readOnly
				onChange={ () => {} }
				onFocus={ ( event ) => event.target.select() }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			<Button ref={ ref } variant="secondary" __next40pxDefaultSize>
				{ copied ? __( 'Copied!', 'cortext' ) : action }
			</Button>
		</div>
	);
}
