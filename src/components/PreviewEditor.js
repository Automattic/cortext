import {
	privateApis as blockEditorPrivateApis,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import { useSelect } from '@wordpress/data';

import { unlock } from '../lock-unlock';

// The public provider drops the theme and layout settings a preview needs to
// match the canvas.
const { ExperimentalBlockEditorProvider } = unlock( blockEditorPrivateApis );
const NO_BLOCKS = [];

// `BlockPreview` copies its settings from the editor around it, which only has
// them after it mounts. Without them, WordPress takes the preview for an editor
// with no uploads and clears the page's upload queue settings.
function WhenReady( { children } ) {
	const isReady = useSelect(
		( select ) => select( blockEditorStore ).getSettings().isPreviewMode,
		[]
	);
	return isReady ? children : null;
}

// Holds the blocks of a read-only preview. `settings` come from
// `getPreviewSettings`.
export default function PreviewEditor( { settings, children } ) {
	return (
		<ExperimentalBlockEditorProvider
			value={ NO_BLOCKS }
			settings={ settings }
		>
			<WhenReady>{ children }</WhenReady>
		</ExperimentalBlockEditorProvider>
	);
}
