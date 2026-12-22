import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';
import {
	Button,
	CheckboxControl,
	Dropdown,
	SearchControl,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { chevronDown, chevronUp, funnel } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import './GraphPane.scss';

import useGraph, { GRAPH_LINK_TYPES } from '../../hooks/useGraph';
import { DOCUMENT_POST_TYPE } from '../../collections';
import { useDocumentPeekActions } from '../DocumentPeekProvider';
import { GRAPH_URI } from '../../router/useResolveEntity';
import GraphCanvas from './GraphCanvas';
import GraphLegend from './GraphLegend';
import {
	buildGroups,
	groupColor,
	groupIds,
	searchMatches,
	subtitlesOf,
	visibleGraph,
} from './graphFilters';

const GRAPH_LINK_LABELS = {
	mention: __( 'Mentions', 'cortext' ),
	relation: __( 'Relations', 'cortext' ),
	parent: __( 'Subpages', 'cortext' ),
};

// Every linked document in the workspace as one map: mentions, relations
// and subpages. Opening a document goes there.
export default function GraphPane( {
	isActive,
	focusId: requestedFocusId = null,
} ) {
	const navigate = useNavigate();
	const [ types, setTypes ] = useState( GRAPH_LINK_TYPES );
	const [ hiddenGroups, setHiddenGroups ] = useState( () => new Set() );
	const [ focusId, setFocusId ] = useState( null );
	const [ search, setSearch ] = useState( '' );
	// Bumped to bring the focused document back to the middle.
	const [ focusKey, setFocusKey ] = useState( 0 );
	const {
		graph: fullGraph,
		hasResolved,
		error,
	} = useGraph( {
		enabled: isActive,
		types,
	} );
	// Arriving at `graph/<id>` brings that document into focus. Filters are
	// cleared so it's on the map, and the address goes back to `graph`, so
	// Back doesn't ask for it again.
	useEffect( () => {
		if ( ! requestedFocusId ) {
			return;
		}
		setSearch( '' );
		setHiddenGroups( new Set() );
		setTypes( GRAPH_LINK_TYPES );
		setFocusId( requestedFocusId );
		setFocusKey( ( key ) => key + 1 );
		navigate( { to: '/$', params: { _splat: GRAPH_URI }, replace: true } );
	}, [ requestedFocusId, navigate ] );
	const groups = useMemo( () => buildGroups( fullGraph ), [ fullGraph ] );
	const graph = useMemo(
		() => visibleGraph( fullGraph, hiddenGroups ),
		[ fullGraph, hiddenGroups ]
	);
	// Collections hidden earlier may not be on this map, so count only the
	// ones it has.
	const hiddenCount = groups.filter( ( group ) =>
		hiddenGroups.has( group.key )
	).length;
	const [ showLinkCounts, setShowLinkCounts ] = useState( false );
	const [ showRelationNames, setShowRelationNames ] = useState( true );
	const [ showIcons, setShowIcons ] = useState( true );
	const [ showProperties, setShowProperties ] = useState( true );
	const subtitles = useMemo(
		() => subtitlesOf( graph, { linkCounts: showLinkCounts } ),
		[ graph, showLinkCounts ]
	);
	const { matches, lit: found } = useMemo(
		() => searchMatches( graph, search ),
		[ graph, search ]
	);
	const [ showLegend, setShowLegend ] = useState( true );
	const [ pressedGroup, setPressedGroup ] = useState( null );
	const [ pointedGroup, setPointedGroup ] = useState( null );
	const legendGroups = useMemo(
		() => groups.filter( ( group ) => ! hiddenGroups.has( group.key ) ),
		[ groups, hiddenGroups ]
	);
	const litGroup =
		showLegend &&
		legendGroups.find(
			( group ) => group.key === ( pointedGroup ?? pressedGroup )
		)?.key;
	// A color pointed at in the legend wins over the search, and the search
	// over a color pressed earlier.
	const highlightIds = useMemo( () => {
		const fromGroup = litGroup ? groupIds( graph, litGroup ) : null;
		return pointedGroup ? fromGroup : found ?? fromGroup;
	}, [ graph, litGroup, pointedGroup, found ] );

	const toggleGroup = ( key, checked ) =>
		setHiddenGroups( ( current ) => {
			const next = new Set( current );
			if ( checked ) {
				next.delete( key );
			} else {
				next.add( key );
			}
			return next;
		} );

	const toggleType = ( type, checked ) =>
		setTypes( ( current ) =>
			GRAPH_LINK_TYPES.filter( ( item ) =>
				item === type ? checked : current.includes( item )
			)
		);

	const open = useCallback(
		( node ) => {
			navigate( { to: '/$', params: { _splat: node.path } } );
		},
		[ navigate ]
	);
	// A click on the map opens the document in a peek, so the map stays.
	const { openDocument } = useDocumentPeekActions();
	const peek = useCallback(
		( node ) =>
			openDocument( {
				id: node.id,
				postType: DOCUMENT_POST_TYPE,
				collectionId: node.collection ?? null,
			} ),
		[ openDocument ]
	);

	const focused = graph.nodes.find( ( node ) => node.id === focusId );
	const matchIndex = matches.findIndex( ( node ) => node.id === focusId );

	// Enter, or the arrows, bring each match to the middle in turn.
	const stepMatch = ( direction ) => {
		if ( ! matches.length ) {
			return;
		}
		let next = direction > 0 ? 0 : matches.length - 1;
		if ( matchIndex !== -1 ) {
			next = ( matchIndex + direction + matches.length ) % matches.length;
		}
		setFocusId( matches[ next ].id );
		setFocusKey( ( key ) => key + 1 );
	};

	const activeFilters = GRAPH_LINK_TYPES.length - types.length + hiddenCount;

	let content;
	if ( ! hasResolved ) {
		content = (
			<div className="cortext-graph-pane__message">
				<Spinner />
			</div>
		);
	} else if ( error && ! graph.nodes.length ) {
		content = (
			<Text className="cortext-graph-pane__message">
				{ __( "Couldn't load the graph.", 'cortext' ) }
			</Text>
		);
	} else if ( ! graph.nodes.length ) {
		let message = __(
			'Nothing links up yet. Mention a document with @, relate two documents or add a subpage, and they show up here.',
			'cortext'
		);
		if ( fullGraph.nodes.length && hiddenCount ) {
			message = __(
				'Nothing links up among the collections shown. Show another one in Filters.',
				'cortext'
			);
		} else if ( types.length < GRAPH_LINK_TYPES.length ) {
			message = __(
				'No links of these kinds. Turn another kind back on in Filters.',
				'cortext'
			);
		}
		content = (
			<Text variant="muted" className="cortext-graph-pane__message">
				{ message }
			</Text>
		);
	} else {
		content = (
			<GraphCanvas
				nodes={ graph.nodes }
				edges={ graph.edges }
				focusId={ focused ? focusId : null }
				focusKey={ focusKey }
				highlightIds={ highlightIds }
				subtitles={ subtitles }
				relationNames={ showRelationNames }
				showIcons={ showIcons }
				showProperties={ showProperties }
				showControls
				onOpen={ peek }
				label={ __( 'Graph of linked documents', 'cortext' ) }
			/>
		);
	}

	let searchStatus = __( 'Nothing matches.', 'cortext' );
	if ( matches.length && matchIndex !== -1 ) {
		searchStatus = sprintf(
			/* translators: 1: position of the match shown, 2: number of matches. */
			__( '%1$d of %2$d', 'cortext' ),
			matchIndex + 1,
			matches.length
		);
	} else if ( matches.length ) {
		searchStatus = sprintf(
			/* translators: %d: number of documents found. */
			_n( '%d found', '%d found', matches.length, 'cortext' ),
			matches.length
		);
	}

	return (
		<VStack
			className="cortext-graph-pane"
			spacing={ 4 }
			justify="flex-start"
		>
			<VStack spacing={ 1 }>
				<Heading level={ 2 }>{ __( 'Graph', 'cortext' ) }</Heading>
				<Text className="cortext-graph-pane__description">
					{ __(
						'Every document that links to another, and what it links to. Hover a document to see its links, or click it to take a peek.',
						'cortext'
					) }
				</Text>
			</VStack>
			<div className="cortext-graph-pane__stage">
				{ content }

				<div
					className={
						search.trim()
							? 'cortext-graph-pane__search is-searching'
							: 'cortext-graph-pane__search'
					}
				>
					<SearchControl
						__nextHasNoMarginBottom
						label={ __( 'Find a document', 'cortext' ) }
						placeholder={ __( 'Find a document', 'cortext' ) }
						value={ search }
						onChange={ ( value ) => {
							setSearch( value );
							setFocusId( null );
						} }
						onKeyDown={ ( event ) => {
							if ( event.key === 'Enter' ) {
								event.preventDefault();
								stepMatch( event.shiftKey ? -1 : 1 );
							} else if ( event.key === 'Escape' && search ) {
								setSearch( '' );
								setFocusId( null );
							}
						} }
					/>
					{ search.trim() ? (
						<HStack
							className="cortext-graph-pane__search-results"
							spacing={ 1 }
						>
							<Text
								variant="muted"
								aria-live="polite"
								className="cortext-graph-pane__search-status"
							>
								{ searchStatus }
							</Text>
							<Button
								size="small"
								icon={ chevronUp }
								label={ __( 'Previous match', 'cortext' ) }
								shortcut={ __( 'Shift+Enter', 'cortext' ) }
								disabled={ ! matches.length }
								onClick={ () => stepMatch( -1 ) }
							/>
							<Button
								size="small"
								icon={ chevronDown }
								label={ __( 'Next match', 'cortext' ) }
								shortcut={ __( 'Enter', 'cortext' ) }
								disabled={ ! matches.length }
								onClick={ () => stepMatch( 1 ) }
							/>
						</HStack>
					) : null }
					{ focused ? (
						<Button
							className="cortext-graph-pane__open"
							variant="secondary"
							size="compact"
							onClick={ () => open( focused ) }
						>
							<span className="cortext-graph-pane__open-title">
								{ sprintf(
									/* translators: %s: document title. */
									__( 'Open “%s”', 'cortext' ),
									focused.title
								) }
							</span>
						</Button>
					) : null }
				</div>

				<div className="cortext-graph-pane__filters">
					<Dropdown
						popoverProps={ { placement: 'bottom-end' } }
						renderToggle={ ( { isOpen, onToggle } ) => (
							<Button
								variant="secondary"
								size="compact"
								icon={ funnel }
								aria-expanded={ isOpen }
								onClick={ onToggle }
							>
								{ activeFilters
									? sprintf(
											/* translators: %d: number of filters that hide something. */
											_n(
												'%d filter on',
												'%d filters on',
												activeFilters,
												'cortext'
											),
											activeFilters
									  )
									: __( 'Filters', 'cortext' ) }
							</Button>
						) }
						renderContent={ () => (
							<VStack
								className="cortext-graph-pane__filter-menu"
								spacing={ 4 }
							>
								<VStack spacing={ 2 }>
									<Heading level={ 3 } size={ 11 } upperCase>
										{ __( 'Links', 'cortext' ) }
									</Heading>
									{ GRAPH_LINK_TYPES.map( ( type ) => (
										<CheckboxControl
											key={ type }
											__nextHasNoMarginBottom
											checked={ types.includes( type ) }
											onChange={ ( checked ) =>
												toggleType( type, checked )
											}
											label={
												<span className="cortext-graph-pane__filter-row">
													<span
														className={ `cortext-graph-pane__line cortext-graph-pane__line--${ type }` }
														aria-hidden="true"
													/>
													<span className="cortext-graph-pane__filter-name">
														{
															GRAPH_LINK_LABELS[
																type
															]
														}
													</span>
												</span>
											}
										/>
									) ) }
								</VStack>
								{ groups.length ? (
									<VStack spacing={ 2 }>
										<HStack>
											<Heading
												level={ 3 }
												size={ 11 }
												upperCase
											>
												{ __(
													'Collections',
													'cortext'
												) }
											</Heading>
											{ hiddenCount ? (
												<Button
													variant="link"
													onClick={ () =>
														setHiddenGroups(
															new Set()
														)
													}
												>
													{ __(
														'Show all',
														'cortext'
													) }
												</Button>
											) : null }
										</HStack>
										<VStack
											className="cortext-graph-pane__groups"
											spacing={ 2 }
										>
											{ groups.map( ( group ) => (
												<CheckboxControl
													key={ group.key }
													__nextHasNoMarginBottom
													checked={
														! hiddenGroups.has(
															group.key
														)
													}
													onChange={ ( checked ) =>
														toggleGroup(
															group.key,
															checked
														)
													}
													label={
														<span className="cortext-graph-pane__filter-row">
															<span
																className="cortext-graph-pane__swatch"
																style={ {
																	background:
																		groupColor(
																			group.color
																		),
																} }
																aria-hidden="true"
															/>
															<span className="cortext-graph-pane__filter-name">
																{ group.label }
															</span>
															<span className="cortext-graph-pane__filter-count">
																{ group.count }
															</span>
														</span>
													}
												/>
											) ) }
										</VStack>
									</VStack>
								) : null }
								<VStack spacing={ 2 }>
									<Heading level={ 3 } size={ 11 } upperCase>
										{ __( 'Display', 'cortext' ) }
									</Heading>
									<CheckboxControl
										__nextHasNoMarginBottom
										label={ __( 'Icons', 'cortext' ) }
										help={ __(
											'Show the icons documents have, next to their titles and up close.',
											'cortext'
										) }
										checked={ showIcons }
										onChange={ setShowIcons }
									/>
									<CheckboxControl
										__nextHasNoMarginBottom
										label={ __( 'Properties', 'cortext' ) }
										help={ __(
											'Show the first properties of the document you point at.',
											'cortext'
										) }
										checked={ showProperties }
										onChange={ setShowProperties }
									/>
									<CheckboxControl
										__nextHasNoMarginBottom
										label={ __(
											'Relation names',
											'cortext'
										) }
										help={ __(
											'Name the relations of the document you point at.',
											'cortext'
										) }
										checked={ showRelationNames }
										onChange={ setShowRelationNames }
									/>
									<CheckboxControl
										__nextHasNoMarginBottom
										label={ __( 'Link counts', 'cortext' ) }
										help={ __(
											'Show how many links a document has when you point at it.',
											'cortext'
										) }
										checked={ showLinkCounts }
										onChange={ setShowLinkCounts }
									/>
									<CheckboxControl
										__nextHasNoMarginBottom
										label={ __( 'Color key', 'cortext' ) }
										help={ __(
											'List the color of each collection on the map.',
											'cortext'
										) }
										checked={ showLegend }
										onChange={ setShowLegend }
									/>
								</VStack>
							</VStack>
						) }
					/>
				</div>

				<div className="cortext-graph-pane__corner">
					{ showLegend && legendGroups.length > 1 ? (
						<GraphLegend
							groups={ legendGroups }
							pressed={ pressedGroup }
							onPress={ setPressedGroup }
							onPoint={ setPointedGroup }
						/>
					) : null }
					{ fullGraph.truncated ? (
						<Text
							variant="muted"
							className="cortext-graph-pane__note"
						>
							{ sprintf(
								/* translators: %d: number of documents shown. */
								__(
									'Showing the %d most linked documents.',
									'cortext'
								),
								fullGraph.nodes.length
							) }
						</Text>
					) : null }
				</div>
			</div>
		</VStack>
	);
}
