import { useParams } from '@tanstack/react-router';
import {
	Button,
	Icon,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { lazy, Suspense } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { external } from '@wordpress/icons';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { hasPublicAddress } from '../../documents/capabilities';
import useAppearance from '../../hooks/useAppearance';
import { parseTarget } from '../../router/entityRouteReducer';
import { isPublicWebAffordancesEnabled } from '../../settings';
import { updateAppearanceState } from '../../theming/appearanceStore';
import { styleLabel } from '../../theming/looks';
import { colorSchemeOptions, moonIcon, sunIcon } from '../colorSchemeOptions';

const SamplePage = lazy( () => import( './SamplePage' ) );

// The sides the preview bar switches between, named as the color scheme
// menu names them, with the sun and moon it shows.
const previewSchemes = () =>
	colorSchemeOptions()
		.filter( ( option ) => option.value !== 'auto' )
		.map( ( option ) => ( {
			...option,
			icon: option.value === 'dark' ? moonIcon : sunIcon,
		} ) );

// The document the main area shows, when it shows one: its link, and whether
// it's published, so readers can open it. Only while Appearance is open.
function useDocumentLink( isOpen ) {
	const params = useParams( { strict: false } );
	const target = parseTarget( params._splat ?? '' );
	const id =
		isOpen &&
		target.kind === 'document' &&
		! target.postType &&
		! target.fromLifecycle
			? target.id
			: null;
	return useSelect(
		( select ) => {
			const record = id
				? select( coreStore ).getEntityRecord(
						'postType',
						DOCUMENT_POST_TYPE,
						id
				  )
				: null;
			return {
				link: record?.link ?? null,
				isPublished: hasPublicAddress( record ),
			};
		},
		[ id ]
	);
}

// The page stays hidden over a spinner until it has loaded, so its blank
// start doesn't flash.
function showWhenLoaded( event ) {
	event.currentTarget.classList.add( 'is-ready' );
}

function ViewPublished( { link } ) {
	return (
		<Button
			variant="tertiary"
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
// tab) in which style, and which side, light or dark, whatever the mode. When readers see
// published documents in the site's theme, the page itself shows, as
// WordPress shows it to you, published or not.
export default function AppearancePreview() {
	const { store, resolved, style } = useAppearance();
	const theme = useSelect(
		( select ) =>
			store.isOpen ? select( coreStore ).getCurrentTheme() : null,
		[ store.isOpen ]
	);
	const { link, isPublished } = useDocumentLink( store.isOpen );
	// The desktop app has no public pages, so nothing to open as published.
	const canViewPublished = isPublished && isPublicWebAffordancesEnabled();

	if ( ! store.isOpen ) {
		return null;
	}

	const scheme = store.previewScheme ?? store.pickedScheme ?? resolved;
	const forReaders = store.asPublished;
	// Readers of a site that keeps its theme see what Cortext can't show.
	const inSiteTheme = forReaders && store.published?.mode !== 'cortext';
	const themeName = theme?.name?.rendered;
	// The switch beside it says which side shows.
	const shownAs = inSiteTheme
		? themeName ?? __( 'Your theme', 'cortext' )
		: styleLabel( forReaders ? store.published?.style : style );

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
							label={ __( 'Preview in', 'cortext' ) }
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
							{ previewSchemes().map( ( option ) => (
								<ToggleGroupControlOption
									key={ option.value }
									value={ option.value }
									aria-label={ option.label }
									label={
										<span className="cortext-appearance-preview__scheme">
											<Icon
												icon={ option.icon }
												size={ 16 }
											/>
											{ option.label }
										</span>
									}
								/>
							) ) }
						</ToggleGroupControl>
					) }
					{ canViewPublished &&
					( inSiteTheme || store.previewTarget === 'page' ) ? (
						<ViewPublished link={ link } />
					) : null }
				</div>
			</div>
			{ inSiteTheme && link ? (
				<div className="cortext-appearance-preview__stage">
					<Spinner className="cortext-appearance-preview__loading" />
					<iframe
						// A new page starts hidden again.
						key={ link }
						className="cortext-appearance-preview__site"
						src={ link }
						title={ __(
							'The document as readers see it',
							'cortext'
						) }
						onLoad={ showWhenLoaded }
					/>
				</div>
			) : null }
			{ inSiteTheme && ! link ? (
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
								'Open a document to see it here as they would.',
								'cortext'
							) }
						</p>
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
