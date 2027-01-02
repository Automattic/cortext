import { __, sprintf } from '@wordpress/i18n';

import { prepareTraitRemovals } from '../hooks/traitRemovalRequests';
import { undoAction } from './actions';
import { traitLabel } from './traits';
import { undoTraitChange } from './writeTraits';
import { siteLocale } from '../utils/siteDate';
import { titleText } from './title';

export const TRAIT_NOTICE_ID = 'cortext-trait-change';

const quoted = ( name ) =>
	/* translators: %s: name of a trait. */
	sprintf( __( '“%s”', 'cortext' ), name );

function nameOf( collection ) {
	return traitLabel( collection.singular_name, collection.title );
}

// Says which trait came on and which ones a Kind of link brought with it,
// leaving out the ones the user can't read.
function addedMessage( picked, response ) {
	const memberships = response?.collections ?? [];
	// The membership summary names the trait the way the document shows it.
	const collection =
		memberships.find( ( { id } ) => id === picked.id ) ?? picked;
	const name = nameOf( collection );
	const extras = memberships.filter(
		( membership ) =>
			membership.id !== collection.id &&
			membership.readable !== false &&
			( response?.added ?? [] ).includes( membership.id )
	);
	if ( extras.length === 0 ) {
		/* translators: %s: name of the trait. */
		return sprintf( __( 'Added “%s”.', 'cortext' ), name );
	}
	if ( extras.length === 1 ) {
		return sprintf(
			/* translators: 1: name of the trait added. 2: name of the trait it comes with. 3: collection added, plural. 4: collection it is a kind of, plural. */
			__(
				'Added “%1$s”. It comes with “%2$s”, since %3$s are a kind of %4$s.',
				'cortext'
			),
			name,
			nameOf( extras[ 0 ] ),
			titleText( collection.title ),
			titleText( extras[ 0 ].title )
		);
	}
	return sprintf(
		/* translators: 1: name of the trait added. 2: list of the traits it comes with. */
		__( 'Added “%1$s”. It comes with %2$s too.', 'cortext' ),
		name,
		new Intl.ListFormat( siteLocale(), {
			style: 'long',
			type: 'conjunction',
		} ).format( extras.map( ( extra ) => quoted( nameOf( extra ) ) ) )
	);
}

/**
 * Snackbar for a trait that was added, with an Undo that takes off it and
 * every trait that came with it. An add that changed nothing, like a trait
 * the document already had, says nothing.
 *
 * @param {Object}    ctx                       `createSuccessNotice` and `createErrorNotice`.
 * @param {Object}    args
 * @param {number}    args.documentId           Document that got the trait.
 * @param {Object}    args.collection           Collection that was added.
 * @param {Object}    args.response             What the traits endpoint answered.
 * @param {Function}  args.invalidateResolution core-data's `invalidateResolution`.
 * @param {?Function} [args.afterUndo]          Runs once the Undo has landed.
 */
export function notifyTraitAdded(
	ctx,
	{ documentId, collection, response, invalidateResolution, afterUndo }
) {
	if ( ! response?.added?.includes( collection.id ) ) {
		return;
	}
	// Property edits still pending for the traits the Undo takes off are
	// saved first, as with any removal.
	const undo = async () => {
		const release = await prepareTraitRemovals(
			documentId,
			response.added
		);
		try {
			await undoTraitChange( documentId, response, invalidateResolution );
		} finally {
			release();
		}
		afterUndo?.();
	};
	ctx.createSuccessNotice( addedMessage( collection, response ), {
		id: TRAIT_NOTICE_ID,
		type: 'snackbar',
		actions: undoAction( ctx, undo, TRAIT_NOTICE_ID ),
	} );
}

/**
 * Snackbar for a trait that was removed. Its values stay on the document, so
 * the Undo brings them back with it. A removal that changed nothing, like a
 * trait another one brings along, says nothing.
 *
 * @param {Object}   ctx                       `createSuccessNotice` and `createErrorNotice`.
 * @param {Object}   args
 * @param {number}   args.documentId           Document that lost the trait.
 * @param {Object}   args.collection           Collection that was removed.
 * @param {Object}   args.response             What the traits endpoint answered.
 * @param {Function} args.invalidateResolution core-data's `invalidateResolution`.
 */
export function notifyTraitRemoved(
	ctx,
	{ documentId, collection, response, invalidateResolution }
) {
	if ( ! response?.removed?.includes( collection.id ) ) {
		return;
	}
	// Only a page in the tree can end up without a live trait.
	const isPageAgain = ! ( response?.collections ?? [] ).some(
		( membership ) => membership.active !== false
	);
	const message = isPageAgain
		? /* translators: %s: name of the trait. */
		  __(
				'Removed “%s”. Its values are saved and come back if you add it again. It’s a regular page again.',
				'cortext'
		  )
		: /* translators: %s: name of the trait. */
		  __(
				'Removed “%s”. Its values are saved and come back if you add it again.',
				'cortext'
		  );
	ctx.createSuccessNotice( sprintf( message, nameOf( collection ) ), {
		id: TRAIT_NOTICE_ID,
		type: 'snackbar',
		actions: undoAction(
			ctx,
			() => undoTraitChange( documentId, response, invalidateResolution ),
			TRAIT_NOTICE_ID
		),
	} );
}
