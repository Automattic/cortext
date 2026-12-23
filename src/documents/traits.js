import { __, sprintf } from '@wordpress/i18n';

/**
 * The collections a document shows as traits and as property groups.
 *
 * A document keeps its membership in archived and trashed collections so a
 * restore can bring it back, and in collections the user cannot read. None of
 * those show while the document lives somewhere else, but all of them stay in
 * every write. A row retired together with all of its collections still lists
 * the ones the user can read. A page in the tree lives there on its own, so it
 * never shows a retired one.
 *
 * @param {Array}   collections Membership summaries from the traits endpoint.
 * @param {boolean} isInTree    Whether the document lives in the page tree.
 * @return {Array} Summaries to render.
 */
export function visibleTraits( collections, isInTree = false ) {
	const live = liveTraits( collections );
	return live.length > 0 || isInTree
		? live
		: collections.filter( ( collection ) => collection.readable !== false );
}

/**
 * The collections a document still lives in that the user can read: neither
 * archived nor trashed.
 *
 * @param {Array} collections Membership summaries from the traits endpoint.
 * @return {Array} Live, readable summaries.
 */
export function liveTraits( collections ) {
	return collections.filter(
		( collection ) =>
			collection.readable !== false && collection.active !== false
	);
}

/**
 * The hidden traits that bring an inherited one along, when every one of them
 * is archived or trashed and the user can read it. Taking the inherited trait
 * off then takes those off too, or the server would bring it right back.
 *
 * @param {number} collectionId Trait to take off.
 * @param {Array}  collections  Every membership summary of the document.
 * @return {?Array<number>} Ids to drop along with it: empty for a trait the
 *                          document holds in its own right, null when a live or
 *                          unreadable trait brings it.
 */
export function retiredCarrierIds( collectionId, collections ) {
	const byId = new Map(
		collections.map( ( collection ) => [ collection.id, collection ] )
	);
	const carriers = new Set();
	const pending = [ ...( byId.get( collectionId )?.implied_by ?? [] ) ];
	while ( pending.length > 0 ) {
		const id = pending.pop();
		if ( carriers.has( id ) ) {
			continue;
		}
		const carrier = byId.get( id );
		if (
			! carrier ||
			carrier.readable === false ||
			carrier.active !== false
		) {
			return null;
		}
		carriers.add( id );
		pending.push( ...( carrier.implied_by ?? [] ) );
	}
	return [ ...carriers ];
}

// The closest trait bringing this one that the document still shows: a live
// one the user can read, reached through any archived or trashed ones between
// them.
function nearestLiveCarrier( collectionId, byId ) {
	const seen = new Set();
	const pending = [ ...( byId.get( collectionId )?.implied_by ?? [] ) ];
	while ( pending.length > 0 ) {
		const id = pending.shift();
		if ( seen.has( id ) ) {
			continue;
		}
		seen.add( id );
		const carrier = byId.get( id );
		if ( ! carrier || carrier.readable === false ) {
			continue;
		}
		if ( carrier.active !== false ) {
			return carrier;
		}
		pending.push( ...( carrier.implied_by ?? [] ) );
	}
	return null;
}

/**
 * Marks the traits a document has because another of its traits is a kind of
 * them. Each such summary gets `inheritedFrom`: the name of the trait to remove
 * first, or an empty string when the user can't read that one. On a live trait
 * that is the closest live trait bringing it; a live trait brought only by
 * archived or trashed ones isn't marked, since it comes off with them. A
 * retired trait, shown only on a row retired with all of its collections,
 * names the trait that brings it directly.
 *
 * @param {Array} collections Membership summaries from the traits endpoint.
 * @return {Array} The same summaries, inherited ones marked.
 */
export function withInheritedFrom( collections ) {
	const byId = new Map(
		collections.map( ( collection ) => [ collection.id, collection ] )
	);
	return collections.map( ( collection ) => {
		const sourceId = collection.implied_by?.[ 0 ];
		if ( ! sourceId ) {
			return collection;
		}
		const isLive = collection.active !== false;
		if (
			isLive &&
			retiredCarrierIds( collection.id, collections ) !== null
		) {
			return collection;
		}
		const source = isLive
			? nearestLiveCarrier( collection.id, byId )
			: byId.get( sourceId );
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

/**
 * Why the trait a document got from its source can't be removed.
 *
 * @param {Object} source      Where the document comes from.
 * @param {string} source.name Source name, like "GitHub".
 * @return {string} The reason, for the disabled remove action.
 */
export function syncedTraitReason( { name } ) {
	return sprintf(
		/* translators: %s: source name, like "GitHub". */
		__( 'This document comes from %s, so it keeps this trait.', 'cortext' ),
		name
	);
}

/**
 * What "Add trait" says over its search on a synced document.
 *
 * @param {?Object} origin The document's `cortext_synced_from`.
 * @return {string|undefined} The line, or undefined for the usual one.
 */
export function addTraitHelp( origin ) {
	return origin?.name
		? sprintf(
				/* translators: %s: source name, like "GitHub". */
				__(
					"Pick a trait. It stays in Cortext; %s won't see it.",
					'cortext'
				),
				origin.name
		  )
		: undefined;
}

/**
 * Why an inherited trait can't be removed on its own.
 *
 * @param {Object} collection Trait summary marked by `withInheritedFrom`.
 * @return {string} The reason, for the disabled remove action.
 */
export function inheritedTraitReason( collection ) {
	if ( ! collection.inheritedFrom ) {
		return __(
			'Inherited from another trait on this document.',
			'cortext'
		);
	}
	return sprintf(
		/* translators: 1: name of the trait that brings this one. */
		__( 'Inherited from %1$s. Remove %1$s first.', 'cortext' ),
		collection.inheritedFrom
	);
}
