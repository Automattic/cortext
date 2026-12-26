import { __, _x } from '@wordpress/i18n';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { store as coreStore, useEntityRecords } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import {
	Button,
	ExternalLink,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews/wp';
import { dateI18n, getSettings as getDateSettings } from '@wordpress/date';
import { useNavigate } from '@tanstack/react-router';

import './PublishedDocumentsPane.scss';

import { DEFAULT_GRID_PREVIEW_SIZE } from './dataViewAdapter';
import {
	POST_TYPE as DOCUMENT_POST_TYPE,
	publishedDocumentsQuery,
} from './page-queries';
import { computeDocumentUri } from '../router/useResolveEntity';
import { definesTrait } from '../documents/capabilities';
import { iconForRecord } from '../documents/icons';
import { documentTypeLabel } from '../documents/labels';
import { useDocumentArchiveInvalidation } from '../hooks/documentArchiveInvalidation';
import { useDocumentPublishInvalidation } from '../hooks/documentPublishInvalidation';
import useCollectionDependentPages from '../hooks/useCollectionDependentPages';
import { useDocumentTrashInvalidation } from '../hooks/documentTrashInvalidation';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';

const DEFAULT_LAYOUTS = {
	table: { layout: { density: 'compact' } },
	grid: { layout: { previewSize: DEFAULT_GRID_PREVIEW_SIZE } },
	list: { layout: {} },
};

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	search: '',
	fields: [ 'title', 'type', 'modified', 'link' ],
	sort: { field: 'modified', direction: 'desc' },
	filters: [],
	layout: { density: 'compact' },
};

const TYPE_DOCUMENT = 'document';
const TYPE_COLLECTION = 'collection';

function titleText( entity ) {
	const title = entity?.title;
	if ( typeof title === 'string' ) {
		return title.trim();
	}
	return title?.raw?.trim() || title?.rendered?.trim() || '';
}

function documentTypeValue( record ) {
	if ( definesTrait( record ) ) {
		return TYPE_COLLECTION;
	}
	return TYPE_DOCUMENT;
}

function buildItems( documents ) {
	const untitled = __( '(untitled)', 'cortext' );
	return ( documents ?? [] ).map( ( document ) => ( {
		key: `document-${ document.id }`,
		id: document.id,
		title: titleText( document ) || untitled,
		modified: document.modified ?? document.modified_gmt ?? '',
		link: document.link ?? '',
		source: document,
	} ) );
}

function PublicLink( { href } ) {
	return (
		<ExternalLink href={ href } rel="noopener noreferrer">
			{ _x( 'View', 'verb', 'cortext' ) }
		</ExternalLink>
	);
}

// A collection that's public only in the pages that show it links to the
// first of them.
function PageLink( { collectionId } ) {
	const { dependentPages } = useCollectionDependentPages( collectionId, {
		enabled: true,
	} );
	const page = dependentPages?.find( ( { link } ) => link );
	return page ? <PublicLink href={ page.link } /> : null;
}

function formatModified( value ) {
	if ( ! value ) {
		return '';
	}
	const dateSettings = getDateSettings();
	const format = `${ dateSettings.formats.date } ${ dateSettings.formats.time }`;
	return dateI18n( format, value );
}

// The server tells collections from the rest with a param for each. Picking
// both types is the same as picking none.
function collectionFlag( filters ) {
	const value = filters?.find( ( { field } ) => field === 'type' )?.value;
	const types = [ value ?? [] ].flat();
	if ( types.length !== 1 ) {
		return null;
	}
	return types[ 0 ] === TYPE_COLLECTION
		? 'cortext_collections'
		: 'cortext_no_collections';
}

/**
 * A page of the published documents, the last one loaded while the next loads.
 *
 * @param {Object}  view     DataViews view.
 * @param {boolean} isActive Whether the pane is showing.
 */
function usePublishedDocuments( view, isActive ) {
	const query = useMemo(
		() =>
			publishedDocumentsQuery( {
				page: view.page,
				perPage: view.perPage,
				search: view.search,
				sort: view.sort,
				collectionFlag: collectionFlag( view.filters ),
			} ),
		[ view.page, view.perPage, view.search, view.sort, view.filters ]
	);
	// The pane stays mounted on every route. Query only while it's showing, so
	// page saves elsewhere don't refetch the list.
	const { records, hasResolved, totalItems, totalPages } = useEntityRecords(
		'postType',
		DOCUMENT_POST_TYPE,
		query,
		{ enabled: isActive }
	);

	// Publishing changes any page of the list, under any search or sort.
	const { invalidateResolution } = useDispatch( coreStore );
	const askedRef = useRef( new Map() );
	useEffect( () => {
		if ( isActive ) {
			askedRef.current.set( JSON.stringify( query ), query );
		}
	}, [ isActive, query ] );
	const invalidate = useCallback( () => {
		askedRef.current.forEach( ( asked ) =>
			invalidateResolution( 'getEntityRecords', [
				'postType',
				DOCUMENT_POST_TYPE,
				asked,
			] )
		);
		askedRef.current.clear();
	}, [ invalidateResolution ] );
	useDocumentTrashInvalidation( invalidate );
	useDocumentArchiveInvalidation( invalidate );
	useDocumentPublishInvalidation( invalidate );

	const loadedRef = useRef( null );
	if ( records ) {
		loadedRef.current = {
			documents: records,
			totalItems: totalItems ?? 0,
			totalPages: totalPages ?? 0,
		};
	}
	return {
		...( loadedRef.current ?? {
			documents: null,
			totalItems: 0,
			totalPages: 0,
		} ),
		isLoading: ! hasResolved,
		// core-data resolves a list that failed without records or an error.
		hasFailed: isActive && hasResolved && ! records,
	};
}

export default function PublishedDocumentsPane( { isActive } ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const navigate = useNavigate();

	const { documents, totalItems, totalPages, isLoading, hasFailed } =
		usePublishedDocuments( view, isActive );

	// The last page is gone once the documents on it are unpublished, and the
	// server refuses to list it.
	useEffect( () => {
		if ( hasFailed && view.page > 1 ) {
			setView( ( current ) => ( { ...current, page: 1 } ) );
		}
	}, [ hasFailed, view.page ] );

	const openItem = useCallback(
		( item ) => {
			navigate( {
				to: '/$',
				params: { _splat: computeDocumentUri( item.source ) },
			} );
		},
		[ navigate ]
	);

	const items = useMemo( () => buildItems( documents ), [ documents ] );

	const fields = useMemo(
		() => [
			{
				id: 'title',
				label: __( 'Title', 'cortext' ),
				enableHiding: false,
				enableGlobalSearch: true,
				getValue: ( { item } ) => item.title,
				render: ( { item } ) => (
					<span className="cortext-published-pane__name">
						<Button
							className="cortext-published-pane__title"
							onClick={ () => openItem( item ) }
						>
							<span
								className="cortext-published-pane__title-icon"
								aria-hidden="true"
							>
								{ iconForRecord( item.source ) }
							</span>
							<span className="cortext-published-pane__title-text">
								{ item.title }
							</span>
						</Button>
						{ item.source.password ? (
							<span className="cortext-published-pane__muted">
								{ __( 'Asks for a password', 'cortext' ) }
							</span>
						) : null }
					</span>
				),
			},
			{
				id: 'type',
				label: __( 'Type', 'cortext' ),
				elements: [
					{
						value: TYPE_DOCUMENT,
						label: __( 'Document', 'cortext' ),
					},
					{
						value: TYPE_COLLECTION,
						label: __( 'Collection', 'cortext' ),
					},
				],
				filterBy: { operators: [ 'is', 'isAny' ] },
				enableSorting: false,
				getValue: ( { item } ) => documentTypeValue( item.source ),
				render: ( { item } ) => documentTypeLabel( item.source ),
			},
			{
				id: 'modified',
				label: __( 'Modified', 'cortext' ),
				getValue: ( { item } ) => item.modified,
				render: ( { item } ) => formatModified( item.modified ),
			},
			{
				id: 'link',
				label: __( 'Public link', 'cortext' ),
				enableSorting: false,
				enableGlobalSearch: false,
				getValue: ( { item } ) => item.link,
				render: ( { item } ) => {
					if ( item.source.cortext_published_on_pages ) {
						return <PageLink collectionId={ item.id } />;
					}
					if ( ! item.link ) {
						return (
							<Text variant="muted">
								{ __( 'N/A', 'cortext' ) }
							</Text>
						);
					}
					return <PublicLink href={ item.link } />;
				},
			},
		],
		[ openItem ]
	);

	const isAwaitingFirstLoad = isLoading && ! documents;
	// Gated on `isActive` so the hidden pane doesn't raise the flag early and
	// show the spinner the moment the pane opens.
	const showSpinner = useDelayedFlag(
		isActive && isAwaitingFirstLoad,
		120,
		SKELETON_MIN_VISIBLE_MS
	);

	const paginationInfo = useMemo(
		() => ( { totalItems, totalPages } ),
		[ totalItems, totalPages ]
	);
	const isNarrowed = view.search || view.filters?.length > 0;

	let content;
	if ( isAwaitingFirstLoad || showSpinner ) {
		content = showSpinner && <Spinner />;
	} else if ( hasFailed && view.page === 1 ) {
		content = (
			<Text>
				{ __( "Couldn't load the published documents.", 'cortext' ) }
			</Text>
		);
	} else {
		content = (
			<DataViews
				data={ items }
				fields={ fields }
				view={ view }
				onChangeView={ setView }
				paginationInfo={ paginationInfo }
				defaultLayouts={ DEFAULT_LAYOUTS }
				getItemId={ ( item ) => item.key }
				isLoading={ isLoading }
				empty={
					<Text variant="muted">
						{ isNarrowed
							? __( 'No published documents match.', 'cortext' )
							: __( 'Nothing is public yet.', 'cortext' ) }
					</Text>
				}
			/>
		);
	}

	return (
		<VStack
			className="cortext-published-pane"
			spacing={ 5 }
			justify="flex-start"
		>
			<VStack spacing={ 1 }>
				<Heading level={ 2 }>{ __( 'Published', 'cortext' ) }</Heading>
				<Text
					className="cortext-published-pane__description"
					variant="muted"
				>
					{ __(
						'Documents in your workspace with a public page.',
						'cortext'
					) }
				</Text>
			</VStack>
			{ content }
		</VStack>
	);
}
