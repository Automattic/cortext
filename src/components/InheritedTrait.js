import { __, sprintf } from '@wordpress/i18n';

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
