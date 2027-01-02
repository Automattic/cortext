import { lazy, Suspense } from '@wordpress/element';

import {
	isSampleShown,
	useAppearanceState,
} from '../../theming/appearanceStore';

const SamplePage = lazy( () => import( '../appearance/SamplePage' ) );

// Covers the document area, and the document details beside it, while the app
// is a preview that shows something else there.
export default function PreviewStage() {
	const state = useAppearanceState();

	if ( ! isSampleShown( state ) ) {
		return null;
	}
	return (
		<div className="cortext-app-preview-stage">
			<Suspense fallback={ null }>
				<SamplePage />
			</Suspense>
		</div>
	);
}
