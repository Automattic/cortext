import { store as coreStore } from '@wordpress/core-data';
import { select, subscribe } from '@wordpress/data';

/*
 * Live collaboration shares only a document's content.
 *
 * Gutenberg syncs author, dates, status, terms and meta along with the
 * content. For Cortext documents those hold IDs that differ between a
 * desktop app and the site it syncs with (term IDs, `field-<id>` meta), so a
 * live update carrying them would corrupt the other site. Core has no hook
 * for the synced properties, so this wraps the document type's sync config
 * once core-data registers it. Unknown shapes are left alone: live editing
 * between sites then stays off, and everything else keeps working.
 */
const POST_TYPE = 'crtxt_document';
const CONTENT_ONLY = Symbol.for( 'cortext.contentOnlyCollaboration' );

export const SHARED_PROPERTIES = new Set( [
	'blocks',
	'content',
	'title',
	'excerpt',
	// Cursor placement travels with block edits.
	'selection',
] );

function sharedOnly( changes ) {
	return Object.fromEntries(
		Object.entries( changes ?? {} ).filter( ( [ key ] ) =>
			SHARED_PROPERTIES.has( key )
		)
	);
}

/**
 * Returns a sync config that only reads and writes shared properties, or null
 * when the config doesn't have the shape this was written against.
 *
 * @param {Object} syncConfig Gutenberg's sync config for a post type.
 * @return {Object|null} Restricted config.
 */
export function contentOnlySyncConfig( syncConfig ) {
	if ( syncConfig?.[ CONTENT_ONLY ] ) {
		return syncConfig;
	}
	if (
		typeof syncConfig?.applyChangesToCRDTDoc !== 'function' ||
		typeof syncConfig?.getChangesFromCRDTDoc !== 'function'
	) {
		return null;
	}
	return {
		...syncConfig,
		[ CONTENT_ONLY ]: true,
		applyChangesToCRDTDoc: ( doc, changes ) =>
			syncConfig.applyChangesToCRDTDoc( doc, sharedOnly( changes ) ),
		getChangesFromCRDTDoc: ( doc, record ) =>
			sharedOnly( syncConfig.getChangesFromCRDTDoc( doc, record ) ),
	};
}

/**
 * Whether Cortext documents share only their content in live collaboration.
 *
 * @return {boolean} True once the restriction is in place.
 */
export function isContentOnlyCollaboration() {
	return Boolean(
		select( coreStore ).getEntityConfig( 'postType', POST_TYPE )
			?.syncConfig?.[ CONTENT_ONLY ]
	);
}

// Core-data registers post types on first use. Subscribers run during that
// registration, before any document's collaboration state loads.
const unsubscribe = subscribe( () => {
	const config = select( coreStore ).getEntityConfig( 'postType', POST_TYPE );
	if ( ! config ) {
		return;
	}
	unsubscribe();
	if ( ! config.syncConfig ) {
		return;
	}
	const restricted = contentOnlySyncConfig( config.syncConfig );
	if ( restricted ) {
		config.syncConfig = restricted;
	}
}, coreStore );
