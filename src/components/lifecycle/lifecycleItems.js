import { __, _n, sprintf } from '@wordpress/i18n';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { humanTimeDiff } from '@wordpress/date';

import { buildBreadcrumb, optionalTitleText } from './useLifecycleList';
import { documentTitle } from '../../documents';
import { definesTrait } from '../../documents/capabilities';

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export function typeFilters() {
	return [
		{ value: 'all', label: __( 'All', 'cortext' ) },
		{ value: 'documents', label: __( 'Documents', 'cortext' ) },
		{ value: 'collections', label: __( 'Collections', 'cortext' ) },
	];
}

function typeFilterValue( record ) {
	if ( definesTrait( record ) ) {
		return 'collections';
	}
	return 'documents';
}

function matchesSearch( record, query ) {
	return documentTitle( record ).toLowerCase().includes( query );
}

/**
 * Roots of the selected type whose title matches the search, plus roots that
 * bring back a matching nested document. Actions always apply to the root,
 * since nested documents come back with it.
 *
 * @param {Array}  roots           Cascade roots in the view.
 * @param {Map}    descendantsById Nested documents of each root.
 * @param {string} search          Search text.
 * @param {string} typeFilter      One of the `typeFilters()` values.
 * @return {Array<{record: Object, match: ?Object}>} Items to list.
 */
export function filterLifecycleItems(
	roots,
	descendantsById,
	search,
	typeFilter
) {
	const query = search.trim().toLowerCase();
	return roots
		.filter(
			( record ) =>
				typeFilter === 'all' || typeFilterValue( record ) === typeFilter
		)
		.map( ( record ) => {
			if ( ! query || matchesSearch( record, query ) ) {
				return { record, match: null };
			}
			const match = ( descendantsById.get( record.id ) ?? [] ).find(
				( descendant ) => matchesSearch( descendant, query )
			);
			return match ? { record, match } : null;
		} )
		.filter( Boolean );
}

// Titles of the documents a trashed or archived one hung from, outermost first: its
// collection for rows, its parent pages otherwise. Empty at the top level.
export function originalPath( record, ancestorById ) {
	if ( record.collection?.id ) {
		return [ optionalTitleText( record.collection.title ) ];
	}
	return buildBreadcrumb( record, ancestorById ).map(
		( crumb ) => crumb.title
	);
}

/**
 * Whether the document's collection or parent is nested in it, so it comes
 * back with the document instead of being where the document goes back to.
 *
 * @param {Object} record      Trashed or archived document.
 * @param {Array}  descendants Documents that come back with it.
 * @return {boolean} True when the document holds its own collection or parent.
 */
export function holdsItsContainer( record, descendants ) {
	const containerId = record.collection?.id ?? record.parent;
	return descendants.some( ( { id } ) => id === containerId );
}

function daysUntilPurge( record ) {
	if ( ! record.purge_at ) {
		return null;
	}
	const remaining = new Date( record.purge_at ).getTime() - Date.now();
	return Math.max( 0, Math.ceil( remaining / DAY_IN_MS ) );
}

function trashedByLabel( ago, byName, days ) {
	if ( days === null ) {
		return sprintf(
			/* translators: 1: how long ago the document was moved to Trash, e.g. "2 hours ago", 2: name of who moved it */
			__( 'Moved to Trash %1$s by %2$s', 'cortext' ),
			ago,
			byName
		);
	}
	if ( days === 0 ) {
		return sprintf(
			/* translators: 1: how long ago the document was moved to Trash, e.g. "2 hours ago", 2: name of who moved it */
			__(
				'Moved to Trash %1$s by %2$s, deleted for good within a day',
				'cortext'
			),
			ago,
			byName
		);
	}
	return sprintf(
		/* translators: 1: how long ago the document was moved to Trash, e.g. "2 hours ago", 2: name of who moved it, 3: days left before it is deleted for good */
		_n(
			'Moved to Trash %1$s by %2$s, deleted for good in %3$d day',
			'Moved to Trash %1$s by %2$s, deleted for good in %3$d days',
			days,
			'cortext'
		),
		ago,
		byName,
		days
	);
}

function trashedLabel( ago, days ) {
	if ( days === null ) {
		return sprintf(
			/* translators: %s: how long ago the document was moved to Trash, e.g. "2 hours ago" */
			__( 'Moved to Trash %s', 'cortext' ),
			ago
		);
	}
	if ( days === 0 ) {
		return sprintf(
			/* translators: %s: how long ago the document was moved to Trash, e.g. "2 hours ago" */
			__( 'Moved to Trash %s, deleted for good within a day', 'cortext' ),
			ago
		);
	}
	return sprintf(
		/* translators: 1: how long ago the document was moved to Trash, e.g. "2 hours ago", 2: days left before it is deleted for good */
		_n(
			'Moved to Trash %1$s, deleted for good in %2$d day',
			'Moved to Trash %1$s, deleted for good in %2$d days',
			days,
			'cortext'
		),
		ago,
		days
	);
}

/**
 * When a trashed document was moved to Trash and when it goes away for good,
 * e.g. "Moved to Trash 2 hours ago by maria, deleted for good in 28 days".
 *
 * @param {Object} record Trashed document from the Trash list.
 * @param {string} byName Who moved it to Trash, or empty to leave it out.
 * @return {string} The label, or empty when the time it was trashed is unknown.
 */
export function deletionLabel( record, byName ) {
	if ( ! record.trashed_at ) {
		return '';
	}
	const ago = humanTimeDiff( record.trashed_at );
	const days = daysUntilPurge( record );
	return byName
		? trashedByLabel( ago, byName, days )
		: trashedLabel( ago, days );
}

/**
 * When an archived document was archived and by whom, e.g. "Archived 2 hours
 * ago by maria". Archived documents stay until someone unarchives or trashes
 * them, so there is no purge date.
 *
 * @param {Object} record Archived document from the Archived list.
 * @param {string} byName Who archived it, or empty to leave it out.
 * @return {string} The label, or empty when the archive time is unknown.
 */
export function archivedLabel( record, byName ) {
	if ( ! record.archived_at ) {
		return '';
	}
	const ago = humanTimeDiff( record.archived_at );
	return byName
		? sprintf(
				/* translators: 1: how long ago the document was archived, e.g. "2 hours ago", 2: name of who archived it */
				__( 'Archived %1$s by %2$s', 'cortext' ),
				ago,
				byName
		  )
		: sprintf(
				/* translators: %s: how long ago the document was archived, e.g. "2 hours ago" */
				__( 'Archived %s', 'cortext' ),
				ago
		  );
}

/**
 * Name of whoever moved each document into a lifecycle state, unless it was
 * the current user: in a workspace of one, "by you" on every item is noise.
 *
 * @param {string} byKey Record key holding the user, e.g. `trashed_by`.
 * @return {Function} `( record ) => string`, empty when there is nobody to name.
 */
export function useLifecycleByName( byKey ) {
	const currentUserId = useSelect(
		( select ) => select( coreStore ).getCurrentUser()?.id ?? null,
		[]
	);
	return ( record ) => {
		const user = record[ byKey ];
		if ( ! user?.name || user.id === currentUserId ) {
			return '';
		}
		return user.name;
	};
}
