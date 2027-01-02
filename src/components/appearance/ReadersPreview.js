import { useParams } from '@tanstack/react-router';
import { Spinner } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { hasPublicAddress } from '../../documents/capabilities';
import { parseTarget } from '../../router/entityRouteReducer';
import { useAppearanceState } from '../../theming/appearanceStore';

// The document the main area shows, when it shows one: its link, and whether
// it's published, so readers can open it. Only while Appearance is open.
export function useDocumentLink( isOpen ) {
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

// The name and picture of the site's theme. Only while Appearance is open.
export function useSiteTheme( isOpen ) {
	return useSelect(
		( select ) => ( isOpen ? select( coreStore ).getCurrentTheme() : null ),
		[ isOpen ]
	);
}

// Readers of a site that keeps its theme see what Cortext can't show.
export const isInSiteTheme = ( { asPublished, published } ) =>
	asPublished && published?.mode !== 'cortext';

// The page stays hidden over a spinner until it has loaded, so its blank
// start doesn't flash.
function showWhenLoaded( event ) {
	event.currentTarget.classList.add( 'is-ready' );
}

// What readers see, over the main area, when published documents show in the
// site's theme: the page itself, as WordPress shows it to you, published or
// not.
export default function ReadersPreview() {
	const store = useAppearanceState();
	const isShown = store.isPreviewing && isInSiteTheme( store );
	const theme = useSiteTheme( isShown );
	const { link } = useDocumentLink( isShown );
	const themeName = theme?.name?.rendered;

	if ( ! isShown ) {
		return null;
	}
	return (
		<div className="cortext-app-preview-stage">
			{ link ? (
				<>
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
				</>
			) : (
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
			) }
		</div>
	);
}
