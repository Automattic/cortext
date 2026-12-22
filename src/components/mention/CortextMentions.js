import { store as blockEditorStore } from '@wordpress/block-editor';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { useEffect, useReducer } from '@wordpress/element';
import { create, toHTMLString } from '@wordpress/rich-text';
import { store as editorStore } from '@wordpress/editor';
import { useNavigate } from '@tanstack/react-router';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { documentTitle } from '../../documents/title';
import { propertyKey } from '../../utils/propertyText';
import { selectRowPropertyState } from '../../utils/rowPropertyFields';
import { TEMPLATE_POST_TYPE } from '../../templates/actions';
import {
	MENTION_ATTRIBUTE,
	MENTION_TARGET_QUERY as TARGET_QUERY,
	PROPERTY_ATTRIBUTE,
	PROPERTY_EMPTY_ATTRIBUTE,
	PROPERTY_MISSING_ATTRIBUTE,
} from './constants';
import { propertySnapshot } from './propertySnapshot';
import {
	selectRevisionPropertyValues,
	withRevisionPropertyValues,
} from '../../hooks/revisionProperties';
import { retainCaretOutsideNonEditable } from './caret';
import { retainMentionIconHydrator } from './icon';
import {
	retainLinkMentionClicks,
	retainLinkMentionIconStyles,
} from './linkMention';
import { handleMentionNavigationEvent } from './navigation';
import {
	collectPersonIdsFromHTML,
	retainPersonAvatarStyles,
	rewritePersonSnapshots,
} from './people';
import { getPerson, loadPeople, subscribeToPeople } from './peopleDirectory';

const MENTION_PATTERN = /data-crtxt-mention=(["'])(\d+)\1/g;
const PROPERTY_PATTERN = /data-crtxt-property=(["'])([\w-]+)\1/g;
const SNAPSHOT_ICON_ATTRIBUTES = [
	'data-crtxt-icon-emoji',
	'data-crtxt-icon-image',
	'data-crtxt-icon-wp',
	'data-crtxt-icon-color',
	'data-crtxt-icon-hydrated-for',
	'data-crtxt-collection-color',
];
const SNAPSHOT_ICON_STYLE_PROPERTIES = [
	'--cortext-mention-icon-image',
	'--cortext-mention-icon-color',
	'--cortext-mention-icon-mask',
];

function targetForId( targets, id ) {
	if ( targets instanceof Map ) {
		return targets.get( id );
	}
	return targets?.[ id ];
}

export function collectMentionIdsFromHTML( html ) {
	if ( typeof html !== 'string' || ! html.includes( MENTION_ATTRIBUTE ) ) {
		return [];
	}

	const ids = new Set();
	for ( const match of html.matchAll( MENTION_PATTERN ) ) {
		ids.add( Number.parseInt( match[ 2 ], 10 ) );
	}
	return [ ...ids ].filter( ( id ) => id > 0 );
}

export function collectPropertyKeysFromHTML( html ) {
	if ( typeof html !== 'string' || ! html.includes( PROPERTY_ATTRIBUTE ) ) {
		return [];
	}
	return [
		...new Set(
			[ ...html.matchAll( PROPERTY_PATTERN ) ].map(
				( match ) => match[ 2 ]
			)
		),
	];
}

// Rich text attributes are `RichTextData` objects once the block is parsed,
// not strings. Read them as HTML so mentions in paragraphs are found.
function attributeHTML( value ) {
	return typeof value?.toHTMLString === 'function'
		? value.toHTMLString()
		: value;
}

// Property references ride along with mentions: they're keyed by field id
// (or a system key) rather than a document or user id.
const MENTION_KINDS = [ 'documents', 'people', 'properties' ];
const NO_MENTIONS = { documents: [], people: [], properties: [] };
const mentionIdsByValue = new WeakMap();

function mentionIdsInHTML( html ) {
	const ids = {
		documents: collectMentionIdsFromHTML( html ),
		people: collectPersonIdsFromHTML( html ),
		properties: collectPropertyKeysFromHTML( html ),
	};
	return MENTION_KINDS.some( ( kind ) => ids[ kind ].length )
		? ids
		: NO_MENTIONS;
}

function isPlainObject( value ) {
	return Object.getPrototypeOf( value ) === Object.prototype;
}

function mergeMentionIds( list ) {
	const sets = Object.fromEntries(
		MENTION_KINDS.map( ( kind ) => [ kind, new Set() ] )
	);
	list.forEach( ( ids ) =>
		MENTION_KINDS.forEach( ( kind ) =>
			ids[ kind ].forEach( ( id ) => sets[ kind ].add( id ) )
		)
	);
	return MENTION_KINDS.some( ( kind ) => sets[ kind ].size )
		? Object.fromEntries(
				MENTION_KINDS.map( ( kind ) => [ kind, [ ...sets[ kind ] ] ] )
		  )
		: NO_MENTIONS;
}

// Rich text can also sit deeper in an attribute, like table cells
// (`body[].cells[].content`), so arrays and plain objects are walked too.
//
// The selectors below run on every editor change. An edited `RichTextData`
// serializes again on each `toHTMLString()`, so remember the ids per value:
// attribute values are never changed in place, and blocks nobody touched keep
// theirs.
function mentionIdsInValue( value ) {
	if ( typeof value === 'string' ) {
		return mentionIdsInHTML( value );
	}
	if ( ! value || typeof value !== 'object' ) {
		return NO_MENTIONS;
	}
	let ids = mentionIdsByValue.get( value );
	if ( ids ) {
		return ids;
	}
	if ( typeof value.toHTMLString === 'function' ) {
		ids = mentionIdsInHTML( value.toHTMLString() );
	} else if ( Array.isArray( value ) ) {
		ids = mergeMentionIds( value.map( mentionIdsInValue ) );
	} else if ( isPlainObject( value ) ) {
		ids = mergeMentionIds(
			Object.values( value ).map( mentionIdsInValue )
		);
	} else {
		ids = NO_MENTIONS;
	}
	mentionIdsByValue.set( value, ids );
	return ids;
}

// Rewrites the rich text inside `value` that holds a mention of `kind`, and
// returns the value untouched when nothing changed.
function rewriteMentionValue( value, kind, rewriteHTML ) {
	if ( ! mentionIdsInValue( value )[ kind ].length ) {
		return { value, changed: false };
	}
	if (
		typeof value === 'string' ||
		typeof value.toHTMLString === 'function'
	) {
		const result = rewriteHTML( attributeHTML( value ) );
		return result.changed
			? { value: result.html, changed: true }
			: { value, changed: false };
	}
	const entries = Object.entries( value ).map( ( [ key, child ] ) => [
		key,
		rewriteMentionValue( child, kind, rewriteHTML ),
	] );
	if ( ! entries.some( ( [ , result ] ) => result.changed ) ) {
		return { value, changed: false };
	}
	if ( Array.isArray( value ) ) {
		return {
			value: entries.map( ( [ , result ] ) => result.value ),
			changed: true,
		};
	}
	return {
		value: Object.fromEntries(
			entries.map( ( [ key, result ] ) => [ key, result.value ] )
		),
		changed: true,
	};
}

export function rewriteBlockMentions( blocks, kind, rewriteHTML ) {
	return blocks
		.map( ( block ) => {
			const attributes = {};
			Object.entries( block.attributes ?? {} ).forEach(
				( [ key, value ] ) => {
					const result = rewriteMentionValue(
						value,
						kind,
						rewriteHTML
					);
					if ( result.changed ) {
						attributes[ key ] = result.value;
					}
				}
			);
			return { clientId: block.clientId, attributes };
		} )
		.filter( ( { attributes } ) => Object.keys( attributes ).length > 0 );
}

export function collectEditorMentionIds( blocks ) {
	const ids = mergeMentionIds(
		blocks.map( ( block ) => mentionIdsInValue( block.attributes ?? {} ) )
	);
	const sorted = ( list ) => [ ...list ].sort( ( a, b ) => a - b );
	return {
		documents: sorted( ids.documents ),
		people: sorted( ids.people ),
		properties: [ ...ids.properties ].sort(),
	};
}

function collectBlocks( blocks, out = [] ) {
	blocks.forEach( ( block ) => {
		out.push( block );
		if ( Array.isArray( block.innerBlocks ) ) {
			collectBlocks( block.innerBlocks, out );
		}
	} );
	return out;
}

function serializeHTML( html ) {
	return toHTMLString( { value: create( { html } ) } );
}

function updateAttribute( element, name, value ) {
	if ( value ) {
		if ( element.getAttribute( name ) !== value ) {
			element.setAttribute( name, value );
			return true;
		}
		return false;
	}
	if ( element.hasAttribute( name ) ) {
		element.removeAttribute( name );
		return true;
	}
	return false;
}

function removeInlineStyleProperties( element, properties ) {
	let changed = false;
	properties.forEach( ( property ) => {
		if ( element.style.getPropertyValue( property ) ) {
			element.style.removeProperty( property );
			changed = true;
		}
	} );
	if ( changed && element.getAttribute( 'style' ) === '' ) {
		element.removeAttribute( 'style' );
	}
	return changed;
}

function sameOriginIframeDocument( iframe ) {
	try {
		return iframe.contentDocument;
	} catch {
		return null;
	}
}

const editorDocumentBindings = new WeakMap();

function setUpEditorDocumentBindings( rootDocument, navigate ) {
	const releases = new Map();
	const iframeListeners = new Map();

	function attachDocument( ownerDocument ) {
		if ( ! ownerDocument?.body || releases.has( ownerDocument ) ) {
			return;
		}
		const releaseIconHydrator = retainMentionIconHydrator( ownerDocument );
		const releaseAvatarStyles = retainPersonAvatarStyles( ownerDocument );
		const releaseLinkIcons = retainLinkMentionIconStyles( ownerDocument );
		const releaseLinkClicks = retainLinkMentionClicks( ownerDocument );
		const releaseCaret = retainCaretOutsideNonEditable( ownerDocument );
		const releaseNavigation = navigate
			? retainMentionNavigationHandler( ownerDocument, navigate )
			: () => {};
		releases.set( ownerDocument, () => {
			releaseIconHydrator();
			releaseAvatarStyles();
			releaseLinkIcons();
			releaseLinkClicks();
			releaseCaret();
			releaseNavigation();
		} );
	}

	function attachIframe( iframe ) {
		const iframeDocument = sameOriginIframeDocument( iframe );
		if ( iframeDocument?.body ) {
			attachDocument( iframeDocument );
		}
		if ( iframeListeners.has( iframe ) ) {
			return;
		}
		const onLoad = () => {
			const loadedDocument = sameOriginIframeDocument( iframe );
			if ( loadedDocument?.body ) {
				attachDocument( loadedDocument );
			}
		};
		iframe.addEventListener( 'load', onLoad );
		iframeListeners.set( iframe, onLoad );
	}

	function attachAll() {
		attachDocument( rootDocument );
		rootDocument.querySelectorAll( 'iframe' ).forEach( attachIframe );
	}

	attachAll();

	const MutationObserver = rootDocument.defaultView?.MutationObserver;
	const observer = MutationObserver
		? new MutationObserver( attachAll )
		: null;
	observer?.observe( rootDocument.body, {
		childList: true,
		subtree: true,
	} );

	return () => {
		observer?.disconnect();
		iframeListeners.forEach( ( listener, iframe ) => {
			iframe.removeEventListener( 'load', listener );
		} );
		releases.forEach( ( release ) => release() );
	};
}

// Canvas and RowEditor can mount CortextMentions at the same time. Share one
// observer/navigation binding per document and release it after the last mount
// unmounts.
export function retainMentionIconHydratorsForEditorDocument(
	rootDocument = document,
	navigate = null
) {
	if ( ! rootDocument?.body ) {
		return () => {};
	}

	let binding = editorDocumentBindings.get( rootDocument );
	if ( ! binding ) {
		binding = {
			count: 0,
			release: setUpEditorDocumentBindings( rootDocument, navigate ),
		};
		editorDocumentBindings.set( rootDocument, binding );
	}

	binding.count += 1;
	let released = false;
	return () => {
		if ( released ) {
			return;
		}
		released = true;
		binding.count -= 1;
		if ( binding.count <= 0 ) {
			binding.release();
			editorDocumentBindings.delete( rootDocument );
		}
	};
}

function retainMentionNavigationHandler( ownerDocument, navigate ) {
	function onClick( event ) {
		handleMentionNavigationEvent( event, navigate );
	}

	ownerDocument.addEventListener( 'click', onClick, true );
	return () => {
		ownerDocument.removeEventListener( 'click', onClick, true );
	};
}

export function rewriteMentionSnapshots( html, targets ) {
	if ( typeof html !== 'string' || ! html.includes( MENTION_ATTRIBUTE ) ) {
		return { html, changed: false };
	}
	if ( typeof document === 'undefined' ) {
		return { html, changed: false };
	}

	const template = document.createElement( 'template' );
	template.innerHTML = html;
	let changed = false;

	template.content
		.querySelectorAll( `a[${ MENTION_ATTRIBUTE }]` )
		.forEach( ( anchor ) => {
			const id = Number.parseInt(
				anchor.getAttribute( MENTION_ATTRIBUTE ) ?? '',
				10
			);
			const target = targetForId( targets, id );
			if ( ! target?.title ) {
				return;
			}

			if ( anchor.textContent !== target.title ) {
				anchor.textContent = target.title;
				changed = true;
			}
			if (
				target.href &&
				anchor.getAttribute( 'href' ) !== target.href
			) {
				anchor.setAttribute( 'href', target.href );
				changed = true;
			}
			if ( updateAttribute( anchor, 'data-crtxt-path', '' ) ) {
				changed = true;
			}
			SNAPSHOT_ICON_ATTRIBUTES.forEach( ( name ) => {
				if ( updateAttribute( anchor, name, '' ) ) {
					changed = true;
				}
			} );
			if (
				removeInlineStyleProperties(
					anchor,
					SNAPSHOT_ICON_STYLE_PROPERTIES
				)
			) {
				changed = true;
			}
		} );

	if ( ! changed ) {
		return { html, changed: false };
	}

	return {
		html: serializeHTML( template.innerHTML ),
		changed: true,
	};
}

function normalizedMarkup( template, html ) {
	const scratch = template.ownerDocument.createElement( 'template' );
	scratch.innerHTML = html;
	return scratch.innerHTML;
}

export function rewritePropertySnapshots( html, snapshots ) {
	if ( typeof html !== 'string' || ! html.includes( PROPERTY_ATTRIBUTE ) ) {
		return { html, changed: false };
	}
	if ( typeof document === 'undefined' ) {
		return { html, changed: false };
	}

	const template = document.createElement( 'template' );
	template.innerHTML = html;
	let changed = false;

	template.content
		.querySelectorAll( `span[${ PROPERTY_ATTRIBUTE }]` )
		.forEach( ( span ) => {
			const snapshot = snapshots.get(
				span.getAttribute( PROPERTY_ATTRIBUTE )
			);
			if ( ! snapshot ) {
				return;
			}
			// A missing property keeps its last text so the reference stays
			// recognizable; the flag strikes it out. Compare markup the way
			// the browser writes it, or the rewrite would never settle.
			if ( ! snapshot.missing ) {
				const next = normalizedMarkup( template, snapshot.html );
				if ( span.innerHTML !== next ) {
					span.innerHTML = next;
					changed = true;
				}
			}
			const flags = {
				[ PROPERTY_EMPTY_ATTRIBUTE ]: snapshot.empty,
				[ PROPERTY_MISSING_ATTRIBUTE ]: snapshot.missing,
			};
			Object.entries( flags ).forEach( ( [ name, isSet ] ) => {
				if ( updateAttribute( span, name, isSet ? 'true' : '' ) ) {
					changed = true;
				}
			} );
		} );

	if ( ! changed ) {
		return { html, changed: false };
	}

	return {
		html: serializeHTML( template.innerHTML ),
		changed: true,
	};
}

// Snapshots for every property a row's blocks reference. Empty until the
// row's properties load; then a reference to a property the row lacks gets a
// `missing` snapshot. When a collection is left out because this user can't
// read it, an unknown property may just live there, so those references stay
// as they are rather than being struck out for everyone.
export function selectRowPropertySnapshots(
	select,
	blocks,
	postId,
	revisionValues = null
) {
	const snapshots = new Map();
	const keys = collectEditorMentionIds( collectBlocks( blocks ) ).properties;
	if ( keys.length === 0 ) {
		return snapshots;
	}
	const state = selectRowPropertyState( select, postId );
	if ( ! state ) {
		return snapshots;
	}
	const { fields, isPartial } = state;
	const record = withRevisionPropertyValues(
		select( coreStore ).getEditedEntityRecord(
			'postType',
			DOCUMENT_POST_TYPE,
			postId
		),
		revisionValues
	);
	keys.forEach( ( key ) => {
		const field = fields.find( ( entry ) => propertyKey( entry ) === key );
		if ( field ) {
			snapshots.set( key, propertySnapshot( field, record ) );
		} else if ( ! isPartial ) {
			snapshots.set( key, { missing: true } );
		}
	} );
	return snapshots;
}

const NO_SNAPSHOTS = new Map();

// Snapshots for the row open in the editor, with a previewed revision's
// values while one is shown. A template's references stay the blanks they
// were inserted as: each row made from it fills in its own.
export function selectPropertySnapshots( select ) {
	const editor = select( editorStore );
	if ( editor.getCurrentPostType() === TEMPLATE_POST_TYPE ) {
		return NO_SNAPSHOTS;
	}
	const postId = editor.getCurrentPostId();
	return selectRowPropertySnapshots(
		select,
		select( blockEditorStore ).getBlocks(),
		postId,
		selectRevisionPropertyValues( select, DOCUMENT_POST_TYPE, postId )
	);
}

// A string that changes only when the snapshots do, for `useSelect`.
export function propertySnapshotsSignature( snapshots ) {
	return [ ...snapshots ]
		.map(
			( [ key, snapshot ] ) =>
				`${ key }:${ snapshot.missing ? 'missing' : '' }:${
					snapshot.empty ? 1 : 0
				}:${ snapshot.html ?? '' }`
		)
		.join( '|' );
}

/**
 * Returns parsed blocks with their property references showing `snapshots`,
 * for blocks shown outside an editor, such as a preview.
 *
 * @param {Object[]} blocks    Parsed blocks.
 * @param {Map}      snapshots From `selectRowPropertySnapshots`.
 * @return {Object[]} The same blocks, or copies where a reference changed.
 */
export function withPropertySnapshots( blocks, snapshots ) {
	if ( snapshots.size === 0 ) {
		return blocks;
	}
	const changes = new Map(
		rewriteBlockMentions( collectBlocks( blocks ), 'properties', ( html ) =>
			rewritePropertySnapshots( html, snapshots )
		).map( ( { clientId, attributes } ) => [ clientId, attributes ] )
	);
	if ( changes.size === 0 ) {
		return blocks;
	}
	const apply = ( list ) =>
		list.map( ( block ) => ( {
			...block,
			attributes: changes.has( block.clientId )
				? { ...block.attributes, ...changes.get( block.clientId ) }
				: block.attributes,
			innerBlocks: apply( block.innerBlocks ),
		} ) );
	return apply( blocks );
}

// Keeps person mentions showing each person's current name.
function usePersonMentionRefresh( {
	personIds,
	registry,
	updateBlockAttributes,
	__unstableMarkNextChangeAsNotPersistent,
} ) {
	const [ peopleVersion, bumpPeopleVersion ] = useReducer(
		( version ) => version + 1,
		0
	);
	useEffect( () => subscribeToPeople( bumpPeopleVersion ), [] );

	useEffect( () => {
		if ( ! personIds ) {
			return;
		}
		void loadPeople( personIds.split( ',' ).map( Number ) );
	}, [ personIds ] );

	useEffect( () => {
		if ( ! personIds ) {
			return;
		}
		rewriteBlockMentions(
			collectBlocks( registry.select( blockEditorStore ).getBlocks() ),
			'people',
			( html ) => rewritePersonSnapshots( html, getPerson )
		).forEach( ( { clientId, attributes } ) => {
			__unstableMarkNextChangeAsNotPersistent();
			updateBlockAttributes( clientId, attributes );
		} );
	}, [
		personIds,
		peopleVersion,
		registry,
		updateBlockAttributes,
		__unstableMarkNextChangeAsNotPersistent,
	] );
}

export default function CortextMentions() {
	const navigate = useNavigate();
	const registry = useRegistry();

	useEffect( () => {
		if ( typeof document === 'undefined' ) {
			return undefined;
		}
		return retainMentionIconHydratorsForEditorDocument(
			document,
			navigate
		);
	}, [ navigate ] );

	// Track the mention ids plus each document's title/link. The selector
	// still runs on store changes, but these strings only change when the
	// mentions change or a document is renamed.
	const { signature, personIds } = useSelect( ( select ) => {
		const ids = collectEditorMentionIds(
			collectBlocks( select( blockEditorStore ).getBlocks() )
		);
		const core = select( coreStore );
		return {
			signature: ids.documents
				.map( ( id ) => {
					const record = core.getEntityRecord(
						'postType',
						DOCUMENT_POST_TYPE,
						id,
						TARGET_QUERY
					);
					if ( ! record ) {
						return `${ id }:`;
					}
					const link = record.link ?? '';
					return `${ id }:${ documentTitle( record ) }:${ link }`;
				} )
				.join( '|' ),
			personIds: ids.people.join( ',' ),
		};
	}, [] );

	const { updateBlockAttributes, __unstableMarkNextChangeAsNotPersistent } =
		useDispatch( blockEditorStore );

	usePersonMentionRefresh( {
		personIds,
		registry,
		updateBlockAttributes,
		__unstableMarkNextChangeAsNotPersistent,
	} );

	useEffect( () => {
		if ( ! signature ) {
			return;
		}

		const core = registry.select( coreStore );
		const blocks = collectBlocks(
			registry.select( blockEditorStore ).getBlocks()
		);
		const targets = new Map();
		collectEditorMentionIds( blocks ).documents.forEach( ( id ) => {
			const record = core.getEntityRecord(
				'postType',
				DOCUMENT_POST_TYPE,
				id,
				TARGET_QUERY
			);
			if ( record ) {
				targets.set( id, {
					title: documentTitle( record ),
					href: record.link,
				} );
			}
		} );

		if ( targets.size === 0 ) {
			return;
		}

		rewriteBlockMentions( blocks, 'documents', ( html ) =>
			rewriteMentionSnapshots( html, targets )
		).forEach( ( { clientId, attributes } ) => {
			__unstableMarkNextChangeAsNotPersistent();
			updateBlockAttributes( clientId, attributes );
		} );
	}, [
		signature,
		registry,
		updateBlockAttributes,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	// Property references follow the row's values the same way.
	const propertySignature = useSelect(
		( select ) =>
			propertySnapshotsSignature( selectPropertySnapshots( select ) ),
		[]
	);

	useEffect( () => {
		if ( ! propertySignature ) {
			return;
		}
		const snapshots = selectPropertySnapshots( registry.select );
		rewriteBlockMentions(
			collectBlocks( registry.select( blockEditorStore ).getBlocks() ),
			'properties',
			( html ) => rewritePropertySnapshots( html, snapshots )
		).forEach( ( { clientId, attributes } ) => {
			__unstableMarkNextChangeAsNotPersistent();
			updateBlockAttributes( clientId, attributes );
		} );
	}, [
		propertySignature,
		registry,
		updateBlockAttributes,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	return null;
}
