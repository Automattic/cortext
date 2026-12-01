import { __, sprintf } from '@wordpress/i18n';

/**
 * The collections a row shows as traits and as property groups.
 *
 * A row keeps its membership in archived and trashed collections so a restore
 * can bring it back, and in collections the user cannot read. None of those
 * show while the row lives somewhere else, but all of them stay in every
 * write. A row retired together with all of its collections still lists the
 * ones the user can read.
 *
 * @param {Array} collections Membership summaries from the traits endpoint.
 * @return {Array} Summaries to render.
 */
export function visibleTraits( collections ) {
	const readable = collections.filter(
		( collection ) => collection.readable !== false
	);
	const live = readable.filter(
		( collection ) => collection.active !== false
	);
	return live.length > 0 ? live : readable;
}

/**
 * Marks the traits a document has because another of its traits is a kind of
 * them. Each such summary gets `inheritedFrom`: the name of the trait that
 * brings it, or an empty string when the user can't read that one.
 *
 * @param {Array} collections Membership summaries from the traits endpoint.
 * @return {Array} The same summaries, inherited ones marked.
 */
export function withInheritedFrom( collections ) {
	return collections.map( ( collection ) => {
		const sourceId = collection.implied_by?.[ 0 ];
		if ( ! sourceId ) {
			return collection;
		}
		const source = collections.find( ( { id } ) => id === sourceId );
		return {
			...collection,
			inheritedFrom: source?.title
				? traitLabel( source.singular_name, source.title )
				: '',
		};
	} );
}

/**
 * What a trait is called on one document: the collection's singular name
 * ("Author"), or its title ("Authors") when it has none.
 *
 * @param {?string} singularName The collection's `cortext_singular_name`.
 * @param {string}  title        The collection's title.
 * @return {string} Label for the trait.
 */
export function traitLabel( singularName, title ) {
	return singularName?.trim() || title;
}

/**
 * Says who gets a property added to a collection: every document carrying its
 * trait, not only the one it was added from.
 *
 * @param {?string} singularName The collection's `cortext_singular_name`.
 * @param {string}  title        The collection's title.
 * @return {string} One sentence for the add-property popover.
 */
export function newPropertyScope( singularName, title ) {
	const singular = singularName?.trim();
	if ( singular ) {
		return sprintf(
			/* translators: %s: singular name of a collection's documents, like "Author". */
			__( 'Every %s gets this property.', 'cortext' ),
			singular
		);
	}
	return sprintf(
		/* translators: %s: collection title, like "Authors". */
		__( 'Every document in %s gets this property.', 'cortext' ),
		title
	);
}

/**
 * Why a document outside the sidebar can't lose its last trait.
 *
 * @return {string} The reason, for the disabled remove action.
 */
export function lastTraitReason() {
	return __(
		'This document lives only in its collections, so it keeps at least one trait.',
		'cortext'
	);
}
