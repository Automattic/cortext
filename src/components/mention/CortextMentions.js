import { store as blockEditorStore } from '@wordpress/block-editor';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { useCallback, useEffect } from '@wordpress/element';
import { RichTextData, create, toHTMLString } from '@wordpress/rich-text';
import { useNavigate } from '@tanstack/react-router';

import { store as editorStore } from '@wordpress/editor';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { documentTitle } from '../../documents/title';
import { propertyKey } from '../../utils/propertyText';
import { selectRowPropertyState } from '../../utils/rowPropertyFields';
import {
	MENTION_ATTRIBUTE,
	PROPERTY_ATTRIBUTE,
	PROPERTY_EMPTY_ATTRIBUTE,
	PROPERTY_MISSING_ATTRIBUTE,
} from './constants';
import { propertySnapshot } from './propertySnapshot';
import { retainMentionIconHydrator } from './icon';
import { handleMentionNavigationEvent } from './navigation';

const MENTION_PATTERN = /data-crtxt-mention=(["'])(\d+)\1/g;
const PROPERTY_PATTERN = /data-crtxt-property=(["'])([\w-]+)\1/g;
const TARGET_QUERY = {
	context: 'edit',
	_fields: 'id,link,title',
};
const SNAPSHOT_ICON_ATTRIBUTES = [
	'data-crtxt-icon-emoji',
	'data-crtxt-icon-image',
	'data-crtxt-icon-wp',
	'data-crtxt-icon-color',
	'data-crtxt-icon-hydrated-for',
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

// Rich text keeps non-editable formats, like mentions, as this character.
const OBJECT_REPLACEMENT_CHARACTER = '\ufffc';

// Rich text attributes hold `RichTextData`; other attributes hold plain HTML.
// Returns null for rich text without non-editable formats: it can't hold a
// mention, and serializing every edited block on each store change adds up.
export function attributeHTML( value ) {
	if ( typeof value === 'string' ) {
		return value;
	}
	if (
		! ( value instanceof RichTextData ) ||
		! value.text.includes( OBJECT_REPLACEMENT_CHARACTER )
	) {
		return null;
	}
	return value.toHTMLString();
}

// Writes rewritten HTML back in the same shape the attribute had.
function withAttributeHTML( value, html ) {
	return value instanceof RichTextData
		? RichTextData.fromHTMLString( html )
		: html;
}

export function collectMentionIdsFromHTML( value ) {
	const html = attributeHTML( value );
	if ( typeof html !== 'string' || ! html.includes( MENTION_ATTRIBUTE ) ) {
		return [];
	}

	const ids = new Set();
	for ( const match of html.matchAll( MENTION_PATTERN ) ) {
		ids.add( Number.parseInt( match[ 2 ], 10 ) );
	}
	return [ ...ids ].filter( ( id ) => id > 0 );
}

export function collectPropertyKeysFromHTML( value ) {
	const html = attributeHTML( value );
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
		const releaseNavigation = navigate
			? retainMentionNavigationHandler( ownerDocument, navigate )
			: () => {};
		releases.set( ownerDocument, () => {
			releaseIconHydrator();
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

// Snapshots for every property the open row's text references. Empty until
// the row's properties load; then a reference to a property the row lacks
// gets a `missing` snapshot. When a collection is left out because this user
// can't read it, an unknown property may just live there, so those references
// stay as they are rather than being struck out for everyone.
export function selectPropertySnapshots( select ) {
	const snapshots = new Map();
	const keys = new Set();
	collectBlocks( select( blockEditorStore ).getBlocks() ).forEach(
		( block ) => {
			Object.values( block.attributes ?? {} ).forEach( ( value ) => {
				collectPropertyKeysFromHTML( value ).forEach( ( key ) =>
					keys.add( key )
				);
			} );
		}
	);
	if ( keys.size === 0 ) {
		return snapshots;
	}
	const { getCurrentPostId, getCurrentPostType } = select( editorStore );
	const postId = getCurrentPostId();
	const state = selectRowPropertyState( select, postId );
	if ( ! state ) {
		return snapshots;
	}
	const { fields, isPartial } = state;
	const record = select( coreStore ).getEditedEntityRecord(
		'postType',
		getCurrentPostType(),
		postId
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

// Rewrites every block attribute `rewrite` changes, without adding an undo
// step: the snapshots follow other edits, they aren't edits of their own.
function useRewriteBlocks() {
	const registry = useRegistry();
	const { updateBlockAttributes, __unstableMarkNextChangeAsNotPersistent } =
		useDispatch( blockEditorStore );

	return useCallback(
		( rewrite ) => {
			collectBlocks(
				registry.select( blockEditorStore ).getBlocks()
			).forEach( ( block ) => {
				const nextAttributes = {};
				Object.entries( block.attributes ?? {} ).forEach(
					( [ key, value ] ) => {
						const result = rewrite( attributeHTML( value ) );
						if ( result.changed ) {
							nextAttributes[ key ] = withAttributeHTML(
								value,
								result.html
							);
						}
					}
				);
				if ( Object.keys( nextAttributes ).length > 0 ) {
					__unstableMarkNextChangeAsNotPersistent();
					updateBlockAttributes( block.clientId, nextAttributes );
				}
			} );
		},
		[
			registry,
			updateBlockAttributes,
			__unstableMarkNextChangeAsNotPersistent,
		]
	);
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

	// Track the mention ids plus each target's title/link. The selector still
	// runs on store changes, but this string only changes when the mention set
	// changes or a target is renamed.
	const signature = useSelect( ( select ) => {
		const mentionedIds = new Set();
		collectBlocks( select( blockEditorStore ).getBlocks() ).forEach(
			( block ) => {
				Object.values( block.attributes ?? {} ).forEach( ( value ) => {
					collectMentionIdsFromHTML( value ).forEach( ( id ) =>
						mentionedIds.add( id )
					);
				} );
			}
		);
		const core = select( coreStore );
		return [ ...mentionedIds ]
			.sort( ( a, b ) => a - b )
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
			.join( '|' );
	}, [] );

	const rewriteBlocks = useRewriteBlocks();

	useEffect( () => {
		if ( ! signature ) {
			return;
		}

		const core = registry.select( coreStore );
		const targets = new Map();
		collectBlocks(
			registry.select( blockEditorStore ).getBlocks()
		).forEach( ( block ) => {
			Object.values( block.attributes ?? {} ).forEach( ( value ) => {
				collectMentionIdsFromHTML( value ).forEach( ( id ) => {
					if ( targets.has( id ) ) {
						return;
					}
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
			} );
		} );

		if ( targets.size > 0 ) {
			rewriteBlocks( ( html ) =>
				rewriteMentionSnapshots( html, targets )
			);
		}
	}, [ signature, registry, rewriteBlocks ] );

	// Property references follow the row's values the same way.
	const propertySignature = useSelect(
		( select ) =>
			[ ...selectPropertySnapshots( select ) ]
				.map(
					( [ key, snapshot ] ) =>
						`${ key }:${ snapshot.missing ? 'missing' : '' }:${
							snapshot.empty ? 1 : 0
						}:${ snapshot.html ?? '' }`
				)
				.join( '|' ),
		[]
	);

	useEffect( () => {
		if ( ! propertySignature ) {
			return;
		}
		const snapshots = selectPropertySnapshots( registry.select );
		rewriteBlocks( ( html ) =>
			rewritePropertySnapshots( html, snapshots )
		);
	}, [ propertySignature, registry, rewriteBlocks ] );

	return null;
}
