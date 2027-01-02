import {
	Button,
	Icon,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { external } from '@wordpress/icons';

import useAppearance from '../../hooks/useAppearance';
import { isPublicWebAffordancesEnabled } from '../../settings';
import { updateAppearanceState } from '../../theming/appearanceStore';
import { styleLabel } from '../../theming/looks';
import PreviewSwitch from '../app-preview/PreviewSwitch';
import { colorSchemeOptions, moonIcon, sunIcon } from '../colorSchemeOptions';
import { isInSiteTheme, useDocumentLink, useSiteTheme } from './ReadersPreview';

// The sides the preview bar switches between, named as the color scheme
// menu names them, with the sun and moon it shows.
const previewSchemes = () =>
	colorSchemeOptions()
		.filter( ( option ) => option.value !== 'auto' )
		.map( ( option ) => ( {
			...option,
			icon: option.value === 'dark' ? moonIcon : sunIcon,
		} ) );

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
			<span className="cortext-appearance-preview__label">
				{ __( 'View published', 'cortext' ) }
			</span>
			<span className="screen-reader-text">
				{ __( '(opens in a new tab)', 'cortext' ) }
			</span>
		</Button>
	);
}

// The bar over the app in Appearance, in three parts: what the preview shows,
// whose view it is (yours, or readers' on the Readers tab) in which style, and
// which side, light or dark, whatever the mode.
export default function AppearancePreview() {
	const { store, resolved, style } = useAppearance();
	const theme = useSiteTheme( store.isOpen );
	const { link, isPublished } = useDocumentLink( store.isOpen );
	// The desktop app has no public pages, so nothing to open as published.
	const canViewPublished = isPublished && isPublicWebAffordancesEnabled();

	const scheme = store.previewScheme ?? store.pickedScheme ?? resolved;
	const forReaders = store.asPublished;
	const inSiteTheme = isInSiteTheme( store );
	// The switch beside it says which side shows.
	const shownAs = inSiteTheme
		? theme?.name?.rendered ?? __( 'Your theme', 'cortext' )
		: styleLabel( forReaders ? store.published?.style : style );

	return (
		<div
			className={ `cortext-appearance-preview${
				forReaders ? ' is-for-readers' : ''
			}` }
		>
			<div className="cortext-appearance-preview__start">
				{ inSiteTheme ? null : <PreviewSwitch /> }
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
										<span className="cortext-appearance-preview__label">
											{ option.label }
										</span>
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
	);
}
