import { __ } from '@wordpress/i18n';
import {
	store as coreStore,
	useEntityRecord,
	useEntityRecords,
} from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useMemo } from '@wordpress/element';

import { COLLECTION_QUERY, DOCUMENT_POST_TYPE } from '../collections';
import { computeDocumentUri } from '../router/useResolveEntity';
import { isInTree } from '../documents/capabilities';
import { rowSourceCollectionSearch } from '../router/rowSourceCollection';
import { TEMPLATE_POST_TYPE, templateCollectionId } from '../templates/actions';
import { templatesListUri } from '../templates/uris';
import useAncestors from './useAncestors';

const TRAIT_TAXONOMY = 'crtxt_trait';
const TRAIT_TERMS_QUERY = { per_page: 100, context: 'view' };

// Prefer `title.raw` over `title.rendered`: WordPress runs rendered titles
// through its formatting pipeline, so `&` becomes `&#038;` etc. React would
// then show the literal entity text in the bar (we don't use
// `dangerouslySetInnerHTML`). Both fields are available under edit context.
function titleOf( entity ) {
	return (
		entity?.title?.raw?.trim() ||
		entity?.title?.rendered?.trim() ||
		__( '(untitled)', 'cortext' )
	);
}

function termIdsOf( record ) {
	return Array.isArray( record?.crtxt_trait ) ? record.crtxt_trait : [];
}

const RETIRED_STATUSES = [ 'trash', 'crtxt_archived' ];

// An archived or trashed collection keeps its rows' membership for restore,
// but it is not a place a live row lives in, so it shows neither in the path
// nor in the collections menu while the row has a live collection.
function liveCollectionForTerm( termId, lookup ) {
	const collection = lookup.collectionForTerm( Number( termId ) );
	return collection && ! RETIRED_STATUSES.includes( collection.status )
		? collection
		: null;
}

// Every live collection a row belongs to, deduplicated and in term order.
function collectionsOfRecord( record, lookup ) {
	const collections = [];
	const seen = new Set();
	termIdsOf( record ).forEach( ( termId ) => {
		const collection = liveCollectionForTerm( termId, lookup );
		if ( collection && ! seen.has( collection.id ) ) {
			seen.add( collection.id );
			collections.push( collection );
		}
	} );
	return collections;
}

// Walks one step up the breadcrumb chain. A document in the page tree climbs
// through its `post_parent`, whatever traits it carries. A row's parent is the
// first live collection among its trait terms, or the first collection at all
// when the row was retired together with them. `lookup` answers from the
// loaded lists first and falls back to a single-record fetch for what they
// leave out, such as a parent in Trash.
function parentOf( record, lookup ) {
	if ( isInTree( record ) ) {
		return record?.parent ? lookup.document( record.parent ) : null;
	}
	const termIds = termIdsOf( record );
	for ( const termId of termIds ) {
		const collection = liveCollectionForTerm( termId, lookup );
		if ( collection ) {
			return collection;
		}
	}
	for ( const termId of termIds ) {
		const collection = lookup.collectionForTerm( Number( termId ) );
		if ( collection ) {
			return collection;
		}
	}
	return null;
}

function createLookup( select, documentsById, termsById, hasLoadedAncestors ) {
	const { getEntityRecord } = select( coreStore );
	// Until the ancestors arrive, a missing one is most likely on its way.
	const lookupDocument = ( id ) =>
		documentsById.get( id ) ??
		( hasLoadedAncestors
			? getEntityRecord( 'postType', DOCUMENT_POST_TYPE, id )
			: null ) ??
		null;
	return {
		document: lookupDocument,
		collectionForTerm: ( termId ) => {
			const term =
				termsById.get( termId ) ??
				getEntityRecord( 'taxonomy', TRAIT_TAXONOMY, termId, {
					context: TRAIT_TERMS_QUERY.context,
				} );
			const collectionId = Number( term?.slug );
			return collectionId > 0 ? lookupDocument( collectionId ) : null;
		},
	};
}

// Returns the breadcrumb segments for the currently mounted document.
// Driven by `paintedDocumentId` (from EntityRoute) rather than the URL so the
// breadcrumb updates in lockstep with the document-actions Fill.
//
// `openedFromCollectionId` is the collection the painted row was opened from,
// if any. It only counts while it is one of the row's live collections.
//
// A template, or a list of templates, follows its collection's path (none for
// the templates of the sidebar's New menu) with "Templates" and the template's
// title after it.
export default function useBreadcrumbSegments(
	paintedDocumentId,
	openedFromCollectionId = null,
	{ postType = null, templatesList = null } = {}
) {
	const navigate = useNavigate();
	const templateId =
		postType === TEMPLATE_POST_TYPE ? paintedDocumentId ?? null : null;
	const { record: template } = useEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		templateId ?? 0,
		{ enabled: Boolean( templateId ) }
	);
	const isTemplateTrail = Boolean( templateId || templatesList );
	let trailCollectionId = templatesList?.collectionId ?? null;
	if ( templateId ) {
		trailCollectionId = templateCollectionId( template );
	}
	const documentId = isTemplateTrail
		? trailCollectionId
		: paintedDocumentId ?? null;

	const { record: document } = useEntityRecord(
		'postType',
		DOCUMENT_POST_TYPE,
		documentId ?? 0,
		{ enabled: Boolean( documentId ) }
	);

	// `EntityRoute` asks for the same ancestors as the document starts to open,
	// and the sidebar already subscribes to the collections, so the whole path
	// is usually there by the time the document paints.
	const { ancestors, hasLoaded: hasLoadedAncestors } =
		useAncestors( documentId );
	const { records: allCollections } = useEntityRecords(
		'postType',
		DOCUMENT_POST_TYPE,
		COLLECTION_QUERY
	);
	// Pull the mirror terms separately so we can resolve a row's
	// `crtxt_trait` term IDs back to the collections they mirror. The taxonomy
	// uses the collection's post ID as the term slug, so the join is
	// deterministic: term.slug parses back to collection.id.
	const { records: traitTerms } = useEntityRecords(
		'taxonomy',
		TRAIT_TAXONOMY,
		TRAIT_TERMS_QUERY
	);

	const documentsById = useMemo( () => {
		const map = new Map();
		( ancestors ?? [] ).forEach( ( page ) => map.set( page.id, page ) );
		( allCollections ?? [] ).forEach( ( collection ) =>
			map.set( collection.id, collection )
		);
		return map;
	}, [ ancestors, allCollections ] );

	const termsById = useMemo(
		() =>
			new Map(
				( traitTerms ?? [] ).map( ( term ) => [ term.id, term ] )
			),
		[ traitTerms ]
	);

	const goToDocument = useCallback(
		( target ) => {
			navigate( {
				to: '/$',
				params: { _splat: computeDocumentUri( target ) },
			} );
		},
		[ navigate ]
	);

	// Walk the chain inside `useSelect` so a hop missing from the loaded lists
	// (a retired parent, or a term past the first 100) resolves by id. Those
	// single-record fetches are not invalidated by document saves, unlike the
	// lists, so they stay cached once loaded.
	// Every live collection the current row belongs to. With more than one,
	// the row has no single owning collection, so the chain climbs into the
	// one it was opened from, if any, and the others are offered as a switch.
	// A page in the tree shows only its path; its traits head its property
	// groups instead.
	const itemCollections = useSelect(
		( select ) => {
			if ( ! documentId || ! document || isInTree( document ) ) {
				return [];
			}
			const collections = collectionsOfRecord(
				documentsById.get( documentId ) ?? document,
				createLookup(
					select,
					documentsById,
					termsById,
					hasLoadedAncestors
				)
			);
			return collections.length > 1 ? collections : [];
		},
		[ documentId, document, documentsById, termsById, hasLoadedAncestors ]
	);
	const isMultiCollection = itemCollections.length > 1;
	const contextCollection =
		itemCollections.find(
			( collection ) => collection.id === openedFromCollectionId
		) ?? null;

	const chain = useSelect(
		( select ) => {
			if ( ! documentId || ! document ) {
				return [];
			}
			const lookup = createLookup(
				select,
				documentsById,
				termsById,
				hasLoadedAncestors
			);

			const nodes = [];
			const seen = new Set();
			let cursor = documentsById.get( documentId ) ?? document;
			let isStart = true;
			while ( cursor && ! seen.has( cursor.id ) ) {
				seen.add( cursor.id );
				nodes.unshift( cursor );
				// A multi-collection item only climbs into the collection it
				// was opened from, never an arbitrary one. Without that
				// context, any page hierarchy above it (via `post_parent`)
				// still shows.
				if ( isStart && isMultiCollection ) {
					if ( contextCollection ) {
						cursor = contextCollection;
					} else {
						cursor = cursor?.parent
							? lookup.document( cursor.parent )
							: null;
					}
				} else {
					cursor = parentOf( cursor, lookup );
				}
				isStart = false;
			}
			return nodes;
		},
		[
			documentId,
			document,
			documentsById,
			termsById,
			hasLoadedAncestors,
			isMultiCollection,
			contextCollection,
		]
	);

	// Reopens the current row from another of its collections, so the
	// breadcrumb and the properties panel both follow that collection. The
	// path stays as it is, so a row opened from Trash or Archived stays there.
	const openFromCollection = useCallback(
		( collectionId ) => {
			navigate( {
				to: '.',
				search: rowSourceCollectionSearch( documentId, collectionId ),
			} );
		},
		[ navigate, documentId ]
	);

	return useMemo( () => {
		const segments = chain.map( ( node, index ) => {
			const isCurrent = ! isTemplateTrail && index === chain.length - 1;
			return {
				key: `document:${ node.id }`,
				label: titleOf( node ),
				onClick: isCurrent ? null : () => goToDocument( node ),
				isCurrent,
				isContextCollection: node.id === contextCollection?.id,
			};
		} );
		if ( isTemplateTrail ) {
			const listUri = templatesListUri(
				chain.at( -1 ) ?? trailCollectionId
			);
			segments.push( {
				key: 'templates',
				label: __( 'Templates', 'cortext' ),
				onClick: templateId
					? () =>
							navigate( {
								to: '/$',
								params: { _splat: listUri },
							} )
					: null,
				isCurrent: ! templateId,
			} );
			if ( templateId ) {
				segments.push( {
					key: `template:${ templateId }`,
					label:
						template?.title?.raw?.trim() ||
						__( 'Untitled template', 'cortext' ),
					onClick: null,
					isCurrent: true,
				} );
			}
		}
		const collections = itemCollections
			.map( ( collection ) => ( {
				key: `collection:${ collection.id }`,
				id: collection.id,
				label: titleOf( collection ),
				icon: collection.meta?.cortext_document_icon ?? '',
				isCurrent: collection.id === contextCollection?.id,
				onClick: () => openFromCollection( collection.id ),
			} ) )
			.sort( ( a, b ) => a.label.localeCompare( b.label ) );
		return { segments, collections };
	}, [
		chain,
		goToDocument,
		itemCollections,
		contextCollection,
		openFromCollection,
		isTemplateTrail,
		navigate,
		template?.title?.raw,
		templateId,
		trailCollectionId,
	] );
}
