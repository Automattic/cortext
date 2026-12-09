import apiFetch from '@wordpress/api-fetch';
import { __, _x } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';
import {
	Button,
	ExternalLink,
	Notice,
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
import { people as peopleIcon } from '@wordpress/icons';
import { addQueryArgs } from '@wordpress/url';
import { useNavigate } from '@tanstack/react-router';

import './VisibilityPane.scss';

import DocumentIcon from './DocumentIcon';
import { openDocumentVisibility } from './DocumentVisibilityHost';
import { DEFAULT_GRID_PREVIEW_SIZE } from './dataViewAdapter';
import { visibilityLabel } from './documentVisibility';
import { computeDocumentUri } from '../router/useResolveEntity';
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
	fields: [ 'title', 'type', 'visibility', 'modified', 'link' ],
	sort: { field: 'modified', direction: 'desc' },
	filters: [],
	layout: { density: 'compact' },
};

const NO_ITEMS = [];

/**
 * Overview query for a DataViews view. The server pages, searches, sorts and
 * filters, so the table can cover every document.
 *
 * @param {Object} view DataViews view.
 * @return {string} REST path.
 */
export function visibilityPath( view ) {
	const filter = view.filters?.find(
		( { field, value } ) => field === 'visibility' && value
	);
	return addQueryArgs( '/cortext/v1/visibility', {
		page: view.page,
		per_page: view.perPage,
		search: view.search || undefined,
		visibility: filter?.value,
		orderby: view.sort?.field === 'title' ? 'title' : 'modified',
		order: view.sort?.direction ?? 'desc',
	} );
}

function formatModified( value ) {
	if ( ! value ) {
		return '';
	}
	const dateSettings = getDateSettings();
	const format = `${ dateSettings.formats.date } ${ dateSettings.formats.time }`;
	return dateI18n( format, value );
}

/**
 * Every document the user can open, with how the web sees it.
 *
 * @param {Object}  props
 * @param {boolean} props.isActive Whether the pane is showing. It stays
 *                                 mounted on every route, so it only asks the
 *                                 server while it shows.
 */
export default function VisibilityPane( { isActive } ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const [ result, setResult ] = useState( null );
	const [ isLoading, setIsLoading ] = useState( false );
	const [ hasError, setHasError ] = useState( false );
	const navigate = useNavigate();
	const path = visibilityPath( view );

	// Asks again each time the pane opens, so changes made elsewhere show up.
	useEffect( () => {
		if ( ! isActive ) {
			return;
		}
		let isCurrent = true;
		setIsLoading( true );
		apiFetch( { path } )
			.then( ( data ) => {
				if ( isCurrent ) {
					setResult( data );
					setHasError( false );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setHasError( true );
				}
			} )
			.finally( () => {
				if ( isCurrent ) {
					setIsLoading( false );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ isActive, path ] );

	const openItem = useCallback(
		( item ) => {
			navigate( {
				to: '/$',
				params: { _splat: computeDocumentUri( item ) },
			} );
		},
		[ navigate ]
	);

	const fields = useMemo(
		() => [
			{
				id: 'title',
				label: __( 'Title', 'cortext' ),
				enableHiding: false,
				enableGlobalSearch: true,
				getValue: ( { item } ) => item.title,
				render: ( { item } ) => (
					<Button
						className="cortext-visibility-pane__title"
						onClick={ () => openItem( item ) }
					>
						<span
							className="cortext-visibility-pane__title-icon"
							aria-hidden="true"
						>
							<DocumentIcon icon={ item.icon } size={ 16 } />
						</span>
						<span className="cortext-visibility-pane__title-text">
							{ item.title || __( '(untitled)', 'cortext' ) }
						</span>
					</Button>
				),
			},
			{
				id: 'type',
				label: __( 'Type', 'cortext' ),
				enableSorting: false,
				getValue: ( { item } ) => item.type,
				render: ( { item } ) =>
					item.type === 'collection'
						? __( 'Collection', 'cortext' )
						: __( 'Document', 'cortext' ),
			},
			{
				id: 'visibility',
				label: __( 'On the web', 'cortext' ),
				enableSorting: false,
				elements: [
					{ value: 'public', label: __( 'Public', 'cortext' ) },
					{
						value: 'through',
						label: __( 'Public as a row', 'cortext' ),
					},
					{ value: 'private', label: __( 'Private', 'cortext' ) },
				],
				filterBy: { operators: [ 'is' ] },
				getValue: ( { item } ) => item.visibility,
				render: ( { item } ) => visibilityLabel( item ),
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
					if ( ! item.link ) {
						return (
							<Text variant="muted">
								{ __( 'N/A', 'cortext' ) }
							</Text>
						);
					}
					return (
						<ExternalLink
							href={ item.link }
							rel="noopener noreferrer"
						>
							{ _x( 'View', 'verb', 'cortext' ) }
						</ExternalLink>
					);
				},
			},
		],
		[ openItem ]
	);

	const actions = useMemo(
		() => [
			{
				id: 'visibility',
				label: __( 'Who can see this document?', 'cortext' ),
				icon: peopleIcon,
				callback: ( items ) => openDocumentVisibility( items[ 0 ].id ),
			},
		],
		[]
	);

	const isAwaitingFirstLoad = result === null && ! hasError;
	// Gated on `isActive` so the hidden pane doesn't raise the flag early and
	// show the spinner the moment the pane opens.
	const showSpinner = useDelayedFlag(
		isActive && isAwaitingFirstLoad,
		120,
		SKELETON_MIN_VISIBLE_MS
	);

	return (
		<VStack
			className="cortext-visibility-pane"
			spacing={ 5 }
			justify="flex-start"
		>
			<VStack spacing={ 1 }>
				<Heading level={ 2 }>{ __( 'Visibility', 'cortext' ) }</Heading>
				<Text
					className="cortext-visibility-pane__description"
					variant="muted"
				>
					{ __( 'What anyone on the web can see.', 'cortext' ) }
				</Text>
			</VStack>
			{ hasError && (
				<Notice status="error" isDismissible={ false }>
					{ __( "Couldn't load your documents.", 'cortext' ) }
				</Notice>
			) }
			{ isAwaitingFirstLoad ? (
				showSpinner && <Spinner />
			) : (
				<DataViews
					data={ result?.items ?? NO_ITEMS }
					fields={ fields }
					actions={ actions }
					view={ view }
					onChangeView={ setView }
					paginationInfo={ {
						totalItems: result?.total ?? 0,
						totalPages: result?.totalPages ?? 0,
					} }
					defaultLayouts={ DEFAULT_LAYOUTS }
					getItemId={ ( item ) => String( item.id ) }
					isLoading={ isLoading }
					empty={
						<Text variant="muted">
							{ __( 'No documents match.', 'cortext' ) }
						</Text>
					}
				/>
			) }
		</VStack>
	);
}
