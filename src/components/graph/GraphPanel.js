import { __ } from '@wordpress/i18n';
import { lazy, Suspense, useState } from '@wordpress/element';
import { PanelBody } from '@wordpress/components';

import { isExperimentEnabled } from '../../settings';

// The map pulls in a layout library, so it loads when the panel first opens.
const LocalGraph = lazy( () =>
	import( /* webpackChunkName: "graph" */ './LocalGraph' )
);

// Inspector panel with the documents around this one. Closed by default; the
// graph is only fetched while the panel is open.
export default function GraphPanel( { documentId } ) {
	const [ isOpen, setIsOpen ] = useState( false );

	if ( ! documentId || ! isExperimentEnabled( 'graph' ) ) {
		return null;
	}

	return (
		<PanelBody
			title={ __( 'Graph', 'cortext' ) }
			opened={ isOpen }
			onToggle={ () => setIsOpen( ( open ) => ! open ) }
		>
			{ isOpen ? (
				<Suspense fallback={ null }>
					{ /* A fresh map per document, so nothing carries over from the last one. */ }
					<LocalGraph key={ documentId } documentId={ documentId } />
				</Suspense>
			) : null }
		</PanelBody>
	);
}
