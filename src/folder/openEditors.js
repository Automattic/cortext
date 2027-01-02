import { store as coreStore } from '@wordpress/core-data';
import { useRegistry } from '@wordpress/data';
import { useEffect } from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../collections';
import { propertyIdOfMetaKey } from '../hooks/fieldIds';
import isSame from '../utils/isSame';

// The editors on screen, by document id. The last one opened comes first.
const editors = new Map();

// The post type of what has been open, by id. Documents and templates share
// their ids, so an id is enough to tell them apart.
const postTypes = new Map();

// What unsaved edits started from in documents that aren't open, by id.
const left = new Map();

// Saves that got no answer, by document id. The server may have made them.
const unanswered = new Map();

// Values of properties that a save made here replaced, by document id and
// part. Other edits of the document can still carry them, since a change of the
// icon goes with every property as it was when it was picked.
const replaced = new Map();

// Called once a document's edits are on top of the stored version, by id.
const listeners = new Map();

const rawValue = ( value ) => value?.raw ?? value;

/**
 * The value of a part of a document, by its name in `cortext_seen`.
 *
 * @param {Object} data Record, or what a save sends.
 * @param {string} part Name of the part.
 * @return {*} Value.
 */
export function partValue( data, part ) {
	return part.startsWith( 'meta.' )
		? data?.meta?.[ part.slice( 'meta.'.length ) ]
		: rawValue( data?.[ part ] );
}

/**
 * The post type of a document, or of a template, that has been open.
 *
 * @param {number} id Its id.
 * @return {string} Post type.
 */
export function getEditedPostType( id ) {
	return postTypes.get( Number( id ) ) ?? DOCUMENT_POST_TYPE;
}

/**
 * The editor that has a document open.
 *
 * @param {number} id Document id.
 * @return {{registry: Object, base: Object}|undefined} Its registry, and the
 *         record what it shows started from.
 */
export function getOpenEditor( id ) {
	return editors.get( Number( id ) )?.[ 0 ];
}

// `base` with some parts as another record has them.
function withParts( base, record, parts ) {
	const next = { ...base, cortext_seen: { ...base.cortext_seen } };
	for ( const part of parts ) {
		next.cortext_seen[ part ] = record.cortext_seen[ part ];
		if ( part.startsWith( 'meta.' ) ) {
			const key = part.slice( 'meta.'.length );
			next.meta = { ...next.meta, [ key ]: record.meta?.[ key ] };
		} else {
			next[ part ] = record[ part ];
		}
	}
	return next;
}

function noteReplaced( key, base, record, parts ) {
	for ( const part of parts ) {
		const value = partValue( base, part );
		if (
			propertyIdOfMetaKey( part.replace( 'meta.', '' ) ) &&
			! isSame( value, partValue( record, part ) )
		) {
			const values = replaced.get( key ) ?? {};
			values[ part ] = [ ...( values[ part ] ?? [] ), value ];
			replaced.set( key, values );
		}
	}
}

/**
 * Whether a value of a property is one that a save made here replaced.
 *
 * @param {number} id    Document id.
 * @param {string} part  Name of the part.
 * @param {*}      value Value.
 * @return {boolean} Whether it is.
 */
export function isReplaced( id, part, value ) {
	return Boolean(
		replaced
			.get( Number( id ) )
			?.[ part ]?.some( ( old ) => isSame( old, value ) )
	);
}

/**
 * Notes what parts of a document are like after a save made here, so what
 * comes back from the server isn't taken for someone else's change.
 *
 * @param {number}   id     Document id.
 * @param {Object}   record Document as the server returned it.
 * @param {string[]} parts  Parts that were saved.
 */
export function noteSaved( id, record, parts ) {
	const key = Number( id );
	unanswered.delete( key );
	noteReplaced( key, getEditedDocument( key ), record, parts );
	editors.get( key )?.forEach( ( editor ) => {
		if ( editor.base?.cortext_seen ) {
			editor.base = withParts( editor.base, record, parts );
		}
	} );
	if ( left.get( key )?.cortext_seen ) {
		left.set( key, withParts( left.get( key ), record, parts ) );
	}
}

/**
 * Notes a save that got no answer, which the server may have made.
 *
 * @param {number} id   Document id.
 * @param {Object} data What it sent.
 */
export function noteUnanswered( id, data ) {
	const key = Number( id );
	const sent = unanswered.get( key ) ?? [];
	// Saves that are tried again send the same each time.
	if ( ! sent.some( ( earlier ) => isSame( earlier, data ) ) ) {
		unanswered.set( key, [ ...sent, data ] );
	}
}

export const hasUnanswered = ( id ) => unanswered.has( Number( id ) );

/**
 * Whether all that changed in a document is what a save without an answer sent.
 *
 * @param {Object} registry Data registry.
 * @param {Object} post     Document as it's stored now.
 * @return {boolean} Whether that was all.
 */
export function isUnansweredSave( registry, post ) {
	const base = getEditedFrom( registry, post.id );
	const sent = unanswered.get( Number( post.id ) );
	if ( ! sent || ! base?.cortext_seen ) {
		return false;
	}
	const parts = Object.keys( post.cortext_seen ).filter(
		( part ) => post.cortext_seen[ part ] !== base.cortext_seen[ part ]
	);
	const isOwn = ( part ) =>
		sent.some( ( data ) =>
			isSame( partValue( data, part ), partValue( post, part ) )
		);
	return parts.every( isOwn );
}

// The record edits started from, once the store has another one. Parts that
// aren't being edited show what the new one has. The rest stay as they were
// until the person chooses.
//
// Lists that load only some fields can bring in a new title or property
// without its version, which then isn't known.
function rebase( base, record, edits, previous ) {
	const isPartial = previous?.cortext_seen === record.cortext_seen;
	const next = { ...record, cortext_seen: { ...record.cortext_seen } };
	let isBehind = false;
	const parts = new Set( [
		...Object.keys( base.cortext_seen ),
		...Object.keys( record.cortext_seen ),
	] );
	for ( const part of parts ) {
		const isMeta = part.startsWith( 'meta.' );
		const isEdited =
			( isMeta ? 'meta' : part ) in edits ||
			( part === 'content' && 'blocks' in edits );
		const isOld =
			base.cortext_seen[ part ] !== next.cortext_seen[ part ] ||
			( isPartial &&
				! isSame(
					partValue( base, part ),
					partValue( record, part )
				) );
		if ( ! isOld ) {
			continue;
		}
		if ( isEdited ) {
			isBehind = true;
			Object.assign( next, withParts( next, base, [ part ] ) );
		} else if ( isPartial ) {
			next.cortext_seen[ part ] = undefined;
		}
	}
	if ( isBehind ) {
		next.cortext_fingerprint = base.cortext_fingerprint;
	}
	return next;
}

/**
 * The record that what's edited in a document started from. It isn't always
 * the one Core Data has: a list can load the document again, with a change
 * made somewhere else that the editor doesn't show yet.
 *
 * @param {Object} registry Data registry.
 * @param {number} id       Document id.
 * @return {Object|undefined} Record, with its raw values.
 */
export function getEditedFrom( registry, id ) {
	return (
		getOpenEditor( id )?.base ??
		left.get( Number( id ) ) ??
		registry
			.select( coreStore )
			.getRawEntityRecord( 'postType', getEditedPostType( id ), id )
	);
}

/**
 * The version of each part that a document's editor started from, or nothing
 * when it isn't being edited: a table shows values that Core Data may not have.
 *
 * @param {number} id Document id.
 * @return {Object|undefined} Record.
 */
export function getEditedDocument( id ) {
	return getOpenEditor( id )?.base ?? left.get( Number( id ) );
}

/**
 * Notes that a document's edits are now on top of the record Core Data has.
 *
 * @param {Object} registry Data registry.
 * @param {number} id       Document id.
 */
export function noteUpToDate( registry, id ) {
	const key = Number( id );
	const record = registry
		.select( coreStore )
		.getRawEntityRecord( 'postType', getEditedPostType( key ), key );
	left.delete( key );
	unanswered.delete( key );
	replaced.delete( key );
	editors.get( key )?.forEach( ( editor ) => {
		editor.base = record;
		editor.record = record;
	} );
	listeners.get( key )?.forEach( ( callback ) => callback() );
}

/**
 * Listens for a document's editor taking in a newer version of it.
 *
 * @param {number}   id       Document id.
 * @param {Function} callback Called after.
 * @return {Function} Stops listening.
 */
export function onUpToDate( id, callback ) {
	const key = Number( id );
	const callbacks = listeners.get( key ) ?? new Set();
	listeners.set( key, callbacks.add( callback ) );
	return () => {
		callbacks.delete( callback );
		if ( ! callbacks.size ) {
			listeners.delete( key );
		}
	};
}

// Keeps `base` up to date as the document is saved.
function followSaves( registry, id, editor ) {
	const entity = [ 'postType', getEditedPostType( id ), id ];
	const core = registry.select( coreStore );
	const follow = () => {
		const { base, record: previous } = editor;
		const record = core.getRawEntityRecord( ...entity );
		if ( record === previous ) {
			return;
		}
		editor.record = record;
		editor.base =
			base?.cortext_seen && record?.cortext_seen
				? rebase(
						base,
						record,
						core.getEntityRecordEdits( ...entity ) ?? {},
						previous
				  )
				: record;
	};
	editor.base = left.get( id );
	left.delete( id );
	follow();
	return registry.subscribe( follow, coreStore );
}

/**
 * Goes in a document's editor, and follows which version of the document
 * what's edited there started from.
 *
 * @param {Object} props
 * @param {number} props.postId   Document id.
 * @param {string} props.postType Post type, a document unless it says so.
 */
export default function OpenEditor( {
	postId,
	postType = DOCUMENT_POST_TYPE,
} ) {
	const registry = useRegistry();

	useEffect( () => {
		const id = Number( postId );
		postTypes.set( id, postType );
		const editor = { registry };
		const stopFollowing = followSaves( registry, id, editor );
		editors.set( id, [ editor, ...( editors.get( id ) ?? [] ) ] );
		return () => {
			stopFollowing();
			if (
				registry
					.select( coreStore )
					.hasEditsForEntityRecord( 'postType', postType, id )
			) {
				left.set( id, editor.base );
			} else {
				replaced.delete( id );
			}
			const others = editors
				.get( id )
				.filter( ( other ) => other !== editor );
			if ( others.length ) {
				editors.set( id, others );
			} else {
				editors.delete( id );
			}
		};
	}, [ postId, postType, registry ] );

	return null;
}
