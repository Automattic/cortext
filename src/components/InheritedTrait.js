import { __, sprintf } from '@wordpress/i18n';

import Infotip from './Infotip';
import { traitLabel } from '../documents/traits';

/**
 * Whether a trait summary from `withInheritedFrom` comes with another trait.
 *
 * @param {?Object} collection Trait summary.
 * @return {boolean} True when it can't be removed on its own.
 */
export function isInheritedTrait( collection ) {
	return typeof collection?.inheritedFrom === 'string';
}

// "inherited from Author" next to a trait that comes with another one, or just
// "inherited" when the user can't read the one that brings it.
export function InheritedTraitSource( { className, collection } ) {
	return (
		<span className={ className }>
			{ collection.inheritedFrom
				? sprintf(
						/* translators: %s: name of the trait that brings this one. */
						__( 'inherited from %s', 'cortext' ),
						collection.inheritedFrom
				  )
				: __( 'inherited', 'cortext' ) }
		</span>
	);
}

// Says why an inherited trait has no way to remove it, and how to take it off.
export function InheritedTraitInfotip( { collection, placement } ) {
	const name = traitLabel( collection.singular_name, collection.title );
	return (
		<Infotip
			label={ sprintf(
				/* translators: %s: name of the trait. */
				__( 'About %s', 'cortext' ),
				name
			) }
			description={
				collection.inheritedFrom
					? sprintf(
							/* translators: 1: name of the trait that brings this one, 2: name of this trait. */
							__(
								'Every %1$s is also a %2$s, so this trait comes with %1$s. To take it off, remove %1$s first, then remove %2$s.',
								'cortext'
							),
							collection.inheritedFrom,
							name
					  )
					: __(
							"This trait comes with another trait this document has, so it can't be removed on its own.",
							'cortext'
					  )
			}
			placement={ placement }
		/>
	);
}
