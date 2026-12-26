import { __ } from '@wordpress/i18n';
import {
	lazy,
	Suspense,
	useCallback,
	useRef,
	useState,
} from '@wordpress/element';
import { PanelBody, Spinner } from '@wordpress/components';

// The map pulls in a layout library, so it loads when the panel first opens.
// If it can't load, only the panel says so: React would take the app down.
const LocalGraph = lazy( () =>
	import( /* webpackChunkName: "graph" */ './LocalGraph' ).catch( () => ( {
		default: GraphLoadError,
	} ) )
);

function GraphLoadError() {
	return <p>{ __( "Couldn't load the graph.", 'cortext' ) }</p>;
}

// Inspector panel with the documents around this one. Closed by default; the
// graph is only fetched while the panel is open.
export default function GraphPanel( { documentId } ) {
	const [ isOpen, setIsOpen ] = useState( false );
	const panelRef = useRef( null );
	const hasJustOpenedRef = useRef( false );

	// WordPress scrolls to a panel as it opens, but this one is still empty
	// then: at the bottom of the window its content would land out of sight.
	const showContent = useCallback( () => {
		if ( hasJustOpenedRef.current ) {
			hasJustOpenedRef.current = false;
			panelRef.current?.scrollIntoView?.( { block: 'nearest' } );
		}
	}, [] );

	if ( ! documentId ) {
		return null;
	}

	return (
		<PanelBody
			ref={ panelRef }
			title={ __( 'Graph', 'cortext' ) }
			opened={ isOpen }
			onToggle={ () => {
				hasJustOpenedRef.current = ! isOpen;
				setIsOpen( ! isOpen );
			} }
		>
			{ isOpen ? (
				<Suspense fallback={ <Spinner /> }>
					{ /* A fresh map per document, so nothing carries over from the last one. */ }
					<LocalGraph
						key={ documentId }
						documentId={ documentId }
						onReady={ showContent }
					/>
				</Suspense>
			) : null }
		</PanelBody>
	);
}
