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
import useTraits from '../hooks/useTraits';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';

// The two counts are short, so they get narrow columns and the text columns
// keep the room.
const TABLE_LAYOUT = {
	density: 'compact',
	styles: {
		documents: { width: 120, align: 'end' },
		properties: { width: 120, align: 'end' },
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
	fields: [ 'documents', 'properties', 'shared', 'ancestors' ],
	titleField: 'title',
	sort: { field: 'documents', direction: 'desc' },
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

function buildItems( traits ) {
	const byId = new Map( traits.map( ( trait ) => [ trait.id, trait ] ) );
	return traits.map( ( trait ) => ( {
		...trait,
		// The server only lists overlaps with traits it also returns.
		shared: ( trait.shared ?? [] ).map( ( entry ) => ( {
			...entry,
			title: byId.get( entry.id ).title,
			icon: byId.get( entry.id ).icon,
		} ) ),
	} ) );
}

// Every trait in the workspace, with how many documents carry it. Opening one
// goes to its collection.
export default function TraitsPane( { isActive } ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const navigate = useNavigate();
	const { traits, hasResolved, error } = useTraits( { enabled: isActive } );

	const openTrait = useCallback(
		( item ) => {
			navigate( { to: '/$', params: { _splat: item.path } } );
		},
		[ navigate ]
	);

	const items = useMemo( () => buildItems( traits ), [ traits ] );

	const fields = useMemo(
		() => [
			{
				id: 'title',
				label: __( 'Trait', 'cortext' ),
				enableHiding: false,
				enableGlobalSearch: true,
				getValue: ( { item } ) => item.title,
				render: ( { item } ) => (
					<Button
						className="cortext-traits-pane__title"
						onClick={ () => openTrait( item ) }
					>
						<span
							className="cortext-traits-pane__title-icon"
							aria-hidden="true"
						>
							{ traitIcon( item ) }
						</span>
						<span className="cortext-traits-pane__title-text">
							{ item.title }
						</span>
					</Button>
				),
			},
			{
				id: 'documents',
				label: __( 'Documents', 'cortext' ),
				type: 'integer',
				enableHiding: false,
				getValue: ( { item } ) => item.documents,
			},
			{
				id: 'properties',
				label: __( 'Properties', 'cortext' ),
				type: 'integer',
				getValue: ( { item } ) => item.properties,
			},
			{
				id: 'shared',
				label: __( 'Most shared with', 'cortext' ),
				enableSorting: false,
				getValue: ( { item } ) =>
					item.shared.map( ( entry ) => entry.title ).join( ', ' ),
				render: ( { item } ) => {
					if ( ! item.shared.length ) {
						return null;
					}
					return (
						<span className="cortext-traits-pane__shared">
							{ item.shared.map( ( entry ) => (
								<span
									key={ entry.id }
									className="cortext-traits-pane__shared-item"
									title={ sprintf(
										/* translators: 1: number of documents, 2: trait name. */
										_n(
											'%1$d document also carries %2$s',
											'%1$d documents also carry %2$s',
											entry.documents,
											'cortext'
										),
										entry.documents,
										entry.title
									) }
								>
									{ traitIcon( entry ) }
									<span>{ entry.title }</span>
									<Text variant="muted">
										{ entry.documents }
									</Text>
								</span>
							) ) }
						</span>
					);
				},
			},
			{
				id: 'ancestors',
				label: __( 'Lives in', 'cortext' ),
				getValue: ( { item } ) => item.ancestors.join( ' › ' ),
				render: ( { item } ) =>
					item.ancestors.length ? (
						<Text variant="muted">
							{ item.ancestors.join( ' › ' ) }
						</Text>
					) : null,
			},
		],
		[ openTrait ]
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
						{ __(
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
						'Every trait in the workspace. Open one to go to its collection.',
						'cortext'
					) }
				</Text>
			</VStack>
			{ content }
		</VStack>
	);
}
