import { ToggleControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

// Turns reading on and off for every AI app at once.
export default function AiSwitch( { enabled, help, onChange } ) {
	return (
		<div className="cortext-ai-tools-pane__switch">
			<ToggleControl
				label={ __( 'Let AI apps read your documents', 'cortext' ) }
				help={ help }
				checked={ enabled }
				onChange={ onChange }
				__nextHasNoMarginBottom
			/>
		</div>
	);
}
