import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useMemo, useState } from '@wordpress/element';
import {
	Button,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { DataViews, filterSortAndPaginate } from '@wordpress/dataviews/wp';
import { useNavigate } from '@tanstack/react-router';

import './TraitsPane.scss';

import { listIconForRecord } from '../documents';
import { traitLabel } from '../documents/traits';
import useTraits from '../hooks/useTraits';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';

// The two counts are short, so they get narrow columns and the text columns
// keep the room.
const TABLE_LAYOUT = {
	density: 'compact',
	styles: {
		properties: { width: 120, align: 'end' },
		documents: { width: 120, align: 'end' },
	},
};

const DEFAULT_LAYOUTS = {
	table: { layout: TABLE_LAYOUT },
};

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 50,
	page: 1,
	search: '',
	fields: [ 'properties', 'kindOf', 'related', 'documents' ],
	titleField: 'name',
	sort: { field: 'name', direction: 'asc' },
	filters: [],
	layout: TABLE_LAYOUT,
};

// Every trait is a collection, so one without a custom icon shows the
// collection glyph, as in the sidebar.
function traitIcon( trait ) {
	return listIconForRecord( {
		icon: trait.icon,
		cortext_defines_trait: true,
	} );
}

// How many connected traits a cell shows; the rest are counted.
const CHIPS_SHOWN = 2;

// Names each trait the way a document carrying it does, and turns the ids in
// `kind_of` and `related` into the traits they point at. The server only
// lists ids of traits it also returns.
function buildItems( traits ) {
	const byId = new Map(
		traits.map( ( trait ) => [
			trait.id,
			{ ...trait, name: traitLabel( trait.singular_name, trait.title ) },
		] )
	);
	return [ ...byId.values() ].map( ( trait ) => ( {
		...trait,
		kindOf: ( trait.kind_of ?? [] ).map( ( id ) => byId.get( id ) ),
		related: ( trait.related ?? [] ).map( ( entry ) => ( {
			...byId.get( entry.id ),
			properties: entry.properties,
		} ) ),
	} ) );
}

const LIST_FILTER = {
	operators: [ 'isAny', 'isAll', 'isNone' ],
};

// The traits a cell connects to, each opening its collection. `labelFor`
// gives a trait a longer label, shown as a tooltip.
function TraitChips( { traits, openPath, labelFor } ) {
	if ( ! traits.length ) {
		return null;
	}
	const hidden = traits.length - CHIPS_SHOWN;
	return (
		<span className="cortext-traits-pane__chips">
			{ traits.slice( 0, CHIPS_SHOWN ).map( ( trait ) => (
				<Button
					key={ trait.id }
					className="cortext-traits-pane__link"
					label={ labelFor?.( trait ) }
					showTooltip={ !! labelFor }
					onClick={ () => openPath( trait.path ) }
				>
					{ traitIcon( trait ) }
					<span>{ trait.name }</span>
				</Button>
			) ) }
			{ hidden > 0 && (
				<span className="cortext-traits-pane__muted">
					{ sprintf(
						/* translators: %d: number of other traits. */
						__( '+%d more', 'cortext' ),
						hidden
					) }
				</span>
			) }
		</span>
	);
}

function relatedLabel( trait ) {
	return sprintf(
		/* translators: 1: trait name, 2: names of the properties that link to it, each in quotes. */
		__( '%1$s, linked by %2$s', 'cortext' ),
		trait.name,
		trait.properties.map( ( property ) => `“${ property }”` ).join( ', ' )
	);
}

// Every trait in the workspace: what it brings to a document and the traits
// it connects to. Opening one goes to its collection.
export default function TraitsPane( { isActive } ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const navigate = useNavigate();
	const { traits, hasResolved, error } = useTraits( { enabled: isActive } );

	const openPath = useCallback(
		( path ) => {
			navigate( { to: '/$', params: { _splat: path } } );
		},
		[ navigate ]
	);

	const items = useMemo( () => buildItems( traits ), [ traits ] );
	const traitElements = useMemo(
		() =>
			items.map( ( item ) => ( {
				value: `${ item.id }`,
				label: item.name,
			} ) ),
		[ items ]
	);

	const fields = useMemo(
		() => [
			{
				id: 'name',
				label: __( 'Trait', 'cortext' ),
				enableHiding: false,
				enableGlobalSearch: true,
				// Both names, so a search finds the trait by either.
				getValue: ( { item } ) =>
					item.name === item.title
						? item.name
						: `${ item.name } ${ item.title }`,
				render: ( { item } ) => (
					<span className="cortext-traits-pane__name">
						<Button
							className="cortext-traits-pane__title"
							onClick={ () => openPath( item.path ) }
						>
							<span
								className="cortext-traits-pane__title-icon"
								aria-hidden="true"
							>
								{ traitIcon( item ) }
							</span>
							<span className="cortext-traits-pane__title-text">
								{ item.name }
							</span>
						</Button>
						{ item.name !== item.title && (
							<span className="cortext-traits-pane__muted">
								{ item.title }
							</span>
						) }
					</span>
				),
			},
			{
				id: 'properties',
				label: __( 'Properties', 'cortext' ),
				type: 'integer',
				getValue: ( { item } ) => item.properties,
			},
			{
				id: 'kindOf',
				label: __( 'Kind of', 'cortext' ),
				type: 'array',
				elements: traitElements,
				filterBy: LIST_FILTER,
				getValue: ( { item } ) =>
					item.kindOf.map( ( trait ) => `${ trait.id }` ),
				// The ids it filters on carry no order worth offering.
				enableSorting: false,
				render: ( { item } ) => (
					<TraitChips traits={ item.kindOf } openPath={ openPath } />
				),
			},
			{
				id: 'related',
				label: __( 'Related to', 'cortext' ),
				type: 'array',
				elements: traitElements,
				filterBy: LIST_FILTER,
				getValue: ( { item } ) =>
					item.related.map( ( trait ) => `${ trait.id }` ),
				enableSorting: false,
				render: ( { item } ) => (
					<TraitChips
						traits={ item.related }
						openPath={ openPath }
						labelFor={ relatedLabel }
					/>
				),
			},
			{
				id: 'documents',
				label: __( 'Documents', 'cortext' ),
				type: 'integer',
				enableHiding: false,
				getValue: ( { item } ) => item.documents,
				render: ( { item } ) => (
					<Button
						className="cortext-traits-pane__link"
						label={ sprintf(
							/* translators: 1: number of documents, 2: collection title. */
							_n(
								'%1$d document in %2$s',
								'%1$d documents in %2$s',
								item.documents,
								'cortext'
							),
							item.documents,
							item.title
						) }
						onClick={ () => openPath( item.path ) }
					>
						{ item.documents }
					</Button>
				),
			},
		],
		[ traitElements, openPath ]
	);

	const isAwaitingFirstLoad = ! hasResolved;
	// Gated on `isActive` so the hidden pane doesn't raise the flag early and
	// show the spinner the moment the pane opens.
	const showSpinner = useDelayedFlag(
		isActive && isAwaitingFirstLoad,
		120,
		SKELETON_MIN_VISIBLE_MS
	);

	const { data: filteredItems, paginationInfo } = useMemo(
		() => filterSortAndPaginate( items, view, fields ),
		[ items, view, fields ]
	);

	let content;
	if ( isAwaitingFirstLoad || showSpinner ) {
		content = showSpinner && <Spinner />;
	} else if ( error && ! traits.length ) {
		content = <Text>{ __( "Couldn't load traits.", 'cortext' ) }</Text>;
	} else {
		content = (
			<DataViews
				data={ filteredItems }
				fields={ fields }
				view={ view }
				onChangeView={ setView }
				paginationInfo={ paginationInfo }
				defaultLayouts={ DEFAULT_LAYOUTS }
				getItemId={ ( item ) => `${ item.id }` }
				empty={
					<Text variant="muted">
						{ items.length > 0
							? __( 'No traits match.', 'cortext' )
							: __(
									'No traits yet. Add a collection and its trait shows up here.',
									'cortext'
							  ) }
					</Text>
				}
			/>
		);
	}

	return (
		<VStack
			className="cortext-traits-pane"
			spacing={ 5 }
			justify="flex-start"
		>
			<VStack spacing={ 1 }>
				<Heading level={ 2 }>{ __( 'Traits', 'cortext' ) }</Heading>
				<Text className="cortext-traits-pane__description">
					{ __(
						"A trait puts a document in a collection and gives it that collection's properties. A document can have several. Open one to go to its collection.",
						'cortext'
					) }
				</Text>
			</VStack>
			{ content }
		</VStack>
	);
}
