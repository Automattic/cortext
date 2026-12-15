import { useSelect } from '@wordpress/data';

// The interface scope the document inspector lives in.
export const INSPECTOR_SCOPE = 'cortext';

/**
 * Whether the document inspector shows once the editor mounts: it opens by
 * default from medium screens up, until someone closes it. Placeholders hold
 * its column with this, so the content doesn't narrow when it lands.
 *
 * @return {boolean} Whether to keep room for the inspector.
 */
export default function useInspectorExpected() {
	return useSelect(
		( select ) =>
			select( 'core/preferences' ).get(
				INSPECTOR_SCOPE,
				'isComplementaryAreaVisible'
			) !== false &&
			! select( 'core/viewport' ).isViewportMatch( '< medium' ),
		[]
	);
}
