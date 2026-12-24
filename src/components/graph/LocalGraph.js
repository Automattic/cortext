import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';
import {
	Button,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useNavigate } from '@tanstack/react-router';

import './GraphPane.scss';

import useGraph from '../../hooks/useGraph';
import { DOCUMENT_POST_TYPE } from '../../collections';
import { useDocumentPeekActions } from '../DocumentPeekProvider';
import { GRAPH_URI } from '../../router/useResolveEntity';
import GraphCanvas from './GraphCanvas';
import { subtitlesOf } from './graphFilters';

// The documents linked to this one, and optionally theirs, with this one held
// in the middle. `onReady` runs once there's something to see.
export default function LocalGraph( { documentId, onReady } ) {
	const navigate = useNavigate();
	const [ depth, setDepth ] = useState( 1 );
	const { graph, hasResolved, error } = useGraph( {
		enabled: true,
		center: documentId,
		depth,
	} );

	useEffect( () => {
		if ( hasResolved ) {
			onReady?.();
		}
	}, [ hasResolved, onReady ] );

	const subtitles = useMemo( () => subtitlesOf( graph ), [ graph ] );
	const { openDocument } = useDocumentPeekActions();
	const go = useCallback(
		( path ) => navigate( { to: '/$', params: { _splat: path } } ),
		[ navigate ]
	);

	let content;
	if ( ! hasResolved ) {
		content = <Spinner />;
	} else if ( error ) {
		content = <Text>{ __( "Couldn't load the graph.", 'cortext' ) }</Text>;
	} else if ( graph.nodes.length === 0 ) {
		content = (
			<Text variant="muted">
				{ __(
					'Archived and trashed documents stay off the graph.',
					'cortext'
				) }
			</Text>
		);
	} else if ( graph.edges.length === 0 ) {
		content = (
			<Text variant="muted">
				{ __(
					'Nothing links here yet. Mention a document, relate it to another one or add a subpage to see it here.',
					'cortext'
				) }
			</Text>
		);
	} else {
		content = (
			<GraphCanvas
				nodes={ graph.nodes }
				subtitles={ subtitles }
				edges={ graph.edges }
				centerId={ documentId }
				relationNames
				onOpen={ ( node ) =>
					node.id === documentId
						? null
						: openDocument( {
								id: node.id,
								postType: DOCUMENT_POST_TYPE,
								collectionId: node.collection ?? null,
						  } )
				}
				label={ __(
					'Graph of documents linked to this one',
					'cortext'
				) }
			/>
		);
	}

	return (
		<VStack className="cortext-local-graph" spacing={ 2 }>
			<ToggleGroupControl
				label={ __( 'Show', 'cortext' ) }
				hideLabelFromVision
				value={ depth }
				onChange={ ( value ) => setDepth( Number( value ) ) }
				isBlock
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			>
				<ToggleGroupControlOption
					value={ 1 }
					label={ __( 'Direct links', 'cortext' ) }
				/>
				<ToggleGroupControlOption
					value={ 2 }
					label={ __( 'Two steps', 'cortext' ) }
				/>
			</ToggleGroupControl>
			{ content }
			<Button
				variant="link"
				className="cortext-local-graph__open-all"
				onClick={ () => go( `${ GRAPH_URI }/${ documentId }` ) }
			>
				{ __( 'Open the full graph', 'cortext' ) }
			</Button>
		</VStack>
	);
}
