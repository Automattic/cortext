import { useParams } from '@tanstack/react-router';
import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOptionIcon as ToggleGroupControlOptionIcon,
} from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { lazy, Suspense } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { external } from '@wordpress/icons';

import { DOCUMENT_POST_TYPE } from '../../collections';
import useAppearance from '../../hooks/useAppearance';
import { parseIdFromUri, parseSplatUri } from '../../router/useResolveEntity';
import { updateAppearanceState } from '../../theming/appearanceStore';
import { styleLabel } from '../../theming/looks';
import { moonIcon, sunIcon } from '../colorSchemeOptions';

const SamplePage = lazy( () => import( './SamplePage' ) );

// The published document the main area shows, when it shows one: its link
// opens it as readers see it.
function usePublishedLink() {
	const params = useParams( { strict: false } );
	const { prefix, tail } = parseSplatUri( params._splat ?? '' );
	const id =
		prefix === 'page' || prefix === null ? parseIdFromUri( tail ) : null;
	return useSelect(
		( select ) => {
			if ( ! id ) {
				return null;
			}
			const record = select( coreStore ).getEntityRecord(
				'postType',
				DOCUMENT_POST_TYPE,
				id
			);
			return record?.status === 'publish' ? record.link : null;
		},
		[ id ]
	);
}

function ViewPublished( { link, variant = 'tertiary' } ) {
	return (
		<Button
			variant={ variant }
			href={ link }
			target="_blank"
			rel="noreferrer"
			icon={ external }
			iconPosition="right"
			size="compact"
		>
			{ __( 'View published', 'cortext' ) }
			<span className="screen-reader-text">
				{ __( '(opens in a new tab)', 'cortext' ) }
			</span>
		</Button>
	);
}

// While the Appearance view is open, the main area is its preview, framed,
// with a bar over it in three parts: what it shows (the page you were on, or
// a sample document with something of everything a palette or style
// touches), whose view it is (yours, or readers' on Appearance's Readers
// tab) and which side, light or dark, whatever the mode.
export default function AppearancePreview() {
	const { store, resolved, style } = useAppearance();
	const theme = useSelect(
		( select ) =>
			store.isOpen ? select( coreStore ).getCurrentTheme() : null,
		[ store.isOpen ]
	);
	const link = usePublishedLink();

	if ( ! store.isOpen ) {
		return null;
	}

	const scheme = store.previewScheme ?? store.pickedScheme ?? resolved;
	const forReaders = store.asPublished;
	// Readers of a site that keeps its theme see what Cortext can't show.
	const inSiteTheme = forReaders && store.published?.mode !== 'cortext';
	const themeName = theme?.name?.rendered;
	const schemeName =
		scheme === 'dark' ? __( 'dark', 'cortext' ) : __( 'light', 'cortext' );

	let shownAs = sprintf(
		/* translators: 1: document style name, like "Editorial", 2: "light" or "dark". */
		__( '%1$s, %2$s', 'cortext' ),
		styleLabel( forReaders ? store.published?.style : style ),
		schemeName
	);
	if ( inSiteTheme ) {
		shownAs = themeName ?? __( 'Your theme', 'cortext' );
	}

	return (
		<>
			<div
				className={ `cortext-appearance-preview${
					forReaders ? ' is-for-readers' : ''
				}` }
			>
				<div className="cortext-appearance-preview__start">
					{ inSiteTheme ? null : (
						<ToggleGroupControl
							label={ __( 'Preview', 'cortext' ) }
							hideLabelFromVision
							value={ store.previewTarget }
							onChange={ ( previewTarget ) =>
								updateAppearanceState( { previewTarget } )
							}
							size="__unstable-large"
							__nextHasNoMarginBottom
						>
							<ToggleGroupControlOption
								value="page"
								label={ __( 'This page', 'cortext' ) }
							/>
							<ToggleGroupControlOption
								value="sample"
								label={ __( 'Sample', 'cortext' ) }
							/>
						</ToggleGroupControl>
					) }
				</div>
				<p className="cortext-appearance-preview__who">
					<span
						className="cortext-appearance-preview__dot"
						aria-hidden="true"
					/>
					<strong>
						{ forReaders
							? __( 'Readers', 'cortext' )
							: __( 'You', 'cortext' ) }
					</strong>
					<span aria-hidden="true">·</span>
					<span>{ shownAs }</span>
				</p>
				<div className="cortext-appearance-preview__end">
					{ inSiteTheme ? null : (
						<ToggleGroupControl
							label={ __( 'Preview light or dark', 'cortext' ) }
							hideLabelFromVision
							value={ scheme }
							onChange={ ( picked ) =>
								updateAppearanceState( {
									pickedScheme:
										picked === resolved ? null : picked,
									previewScheme: null,
								} )
							}
							size="__unstable-large"
							__nextHasNoMarginBottom
						>
							<ToggleGroupControlOptionIcon
								value="light"
								icon={ sunIcon }
								label={ __( 'Light', 'cortext' ) }
							/>
							<ToggleGroupControlOptionIcon
								value="dark"
								icon={ moonIcon }
								label={ __( 'Dark', 'cortext' ) }
							/>
						</ToggleGroupControl>
					) }
					{ link && ! inSiteTheme ? (
						<ViewPublished link={ link } />
					) : null }
				</div>
			</div>
			{ inSiteTheme ? (
				<div className="cortext-appearance-preview__stage">
					<div className="cortext-appearance-preview__theme">
						{ theme?.screenshot ? (
							<img src={ theme.screenshot } alt="" />
						) : null }
						<h2>
							{ themeName
								? sprintf(
										/* translators: %s: the site's WordPress theme, like "Twenty Twenty-Five". */
										__(
											'Readers see published documents in %s',
											'cortext'
										),
										themeName
								  )
								: __(
										'Readers see published documents in your theme',
										'cortext'
								  ) }
						</h2>
						<p>
							{ __(
								'Your theme decides how they look, so Cortext can’t show them here.',
								'cortext'
							) }
						</p>
						{ link ? (
							<ViewPublished link={ link } variant="primary" />
						) : null }
					</div>
				</div>
			) : null }
			{ ! inSiteTheme && store.previewTarget === 'sample' ? (
				<div className="cortext-appearance-preview__stage">
					<Suspense fallback={ null }>
						<SamplePage />
					</Suspense>
				</div>
			) : null }
		</>
	);
}
