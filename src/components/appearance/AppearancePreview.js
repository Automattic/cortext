import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { lazy, Suspense } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import useAppearance from '../../hooks/useAppearance';
import { updateAppearanceState } from '../../theming/appearanceStore';

const SamplePage = lazy( () => import( './SamplePage' ) );

// While the Appearance view is open, the main area is its preview: the page
// you were on, or a sample document with something of everything a palette
// or style touches, in light or dark. Showing the scheme Cortext isn't in
// is a preview, and the bar says so. When published documents have the
// Cortext look, "As published" shows the document as readers see it.
export default function AppearancePreview() {
	const { shown, resolved, store } = useAppearance();

	if ( ! store.isOpen ) {
		return null;
	}

	return (
		<>
			<div className="cortext-appearance-preview">
				<ToggleGroupControl
					label={ __( 'Preview', 'cortext' ) }
					hideLabelFromVision
					value={ store.previewTarget }
					onChange={ ( previewTarget ) =>
						updateAppearanceState( { previewTarget } )
					}
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				>
					<ToggleGroupControlOption
						value="page"
						label={ __( 'Current document', 'cortext' ) }
					/>
					<ToggleGroupControlOption
						value="sample"
						label={ __( 'Sample document', 'cortext' ) }
					/>
				</ToggleGroupControl>
				{ store.published?.mode === 'cortext' ? (
					<Button
						variant="secondary"
						isPressed={ store.asPublished }
						onClick={ () =>
							updateAppearanceState( {
								asPublished: ! store.asPublished,
							} )
						}
						__next40pxDefaultSize
					>
						{ __( 'As published', 'cortext' ) }
					</Button>
				) : null }
				<div className="cortext-appearance-preview__scheme">
					{ shown.scheme !== resolved ? (
						<span className="cortext-appearance-preview__note">
							{ resolved === 'dark'
								? __( 'Cortext is dark now', 'cortext' )
								: __( 'Cortext is light now', 'cortext' ) }
						</span>
					) : null }
					<ToggleGroupControl
						label={ __( 'Scheme to preview', 'cortext' ) }
						hideLabelFromVision
						value={ shown.scheme }
						onChange={ ( previewScheme ) =>
							updateAppearanceState( {
								previewScheme:
									previewScheme === resolved
										? null
										: previewScheme,
							} )
						}
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					>
						<ToggleGroupControlOption
							value="light"
							label={ __( 'Light', 'cortext' ) }
						/>
						<ToggleGroupControlOption
							value="dark"
							label={ __( 'Dark', 'cortext' ) }
						/>
					</ToggleGroupControl>
				</div>
			</div>
			{ store.previewTarget === 'sample' ? (
				<div className="cortext-appearance-preview__sample">
					<Suspense fallback={ null }>
						<SamplePage />
					</Suspense>
				</div>
			) : null }
		</>
	);
}
