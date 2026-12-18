/**
 * Paints the WordPress icons of the mentions in `container`, such as a
 * collection's, which only script can draw. Loads the icon set only when
 * one is there.
 *
 * @param {Element} container Where the mentions are.
 */
export function hydrateMentionIcons( container ) {
	if (
		! container?.querySelector( '.cortext-mention[data-crtxt-icon-wp]' )
	) {
		return;
	}
	import( /* webpackChunkName: "mention-icon-wp" */ './icon' ).then(
		( { hydrateMentionWpIconMasks } ) => {
			hydrateMentionWpIconMasks( container );
		}
	);
}
