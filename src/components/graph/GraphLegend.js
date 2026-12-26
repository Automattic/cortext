import { __, _n, sprintf } from '@wordpress/i18n';
import { useState } from '@wordpress/element';
import { Button } from '@wordpress/components';

import { groupColor } from './graphFilters';

const COLLAPSED_COUNT = 6;

// The color of each collection on the map, the biggest first. Pointing at
// one lights its documents, and pressing it keeps them lit.
export default function GraphLegend( { groups, pressed, onPress, onPoint } ) {
	const [ expanded, setExpanded ] = useState( false );
	const sorted = [ ...groups ].sort( ( a, b ) => b.count - a.count );
	// One more fits where the button to show it would go.
	const collapsible = sorted.length > COLLAPSED_COUNT + 1;
	const shown =
		collapsible && ! expanded ? sorted.slice( 0, COLLAPSED_COUNT ) : sorted;
	const rest = sorted.length - COLLAPSED_COUNT;

	return (
		<div
			className="cortext-graph-legend"
			role="group"
			aria-label={ __( 'Collection colors', 'cortext' ) }
		>
			<div className="cortext-graph-legend__groups">
				{ shown.map( ( group ) => (
					<Button
						key={ group.key }
						size="small"
						className="cortext-graph-legend__group"
						isPressed={ pressed === group.key }
						onClick={ () =>
							onPress( pressed === group.key ? null : group.key )
						}
						onMouseEnter={ () => onPoint( group.key ) }
						onMouseLeave={ () => onPoint( null ) }
						onFocus={ () => onPoint( group.key ) }
						onBlur={ () => onPoint( null ) }
					>
						<span
							className="cortext-graph-pane__swatch"
							style={ {
								background: groupColor( group.color ),
							} }
							aria-hidden="true"
						/>
						<span className="cortext-graph-legend__name">
							{ group.label }
						</span>
					</Button>
				) ) }
			</div>
			{ collapsible ? (
				<Button
					size="small"
					variant="tertiary"
					aria-expanded={ expanded }
					onClick={ () => setExpanded( ! expanded ) }
				>
					{ expanded
						? __( 'Show fewer', 'cortext' )
						: sprintf(
								/* translators: %d: number of collections not shown. */
								_n( '%d more', '%d more', rest, 'cortext' ),
								rest
						  ) }
				</Button>
			) : null }
		</div>
	);
}
