import { useInstanceId } from '@wordpress/compose';

import { barGeometry } from './timelineGeometry';

// How far an arrow runs out of a bar before it turns.
const ARROW_GAP = 8;

// The path of an arrow from the end of one bar, `from`, to the start of
// another, `to`, each `{ x, y }` with `y` the middle of its row. It turns
// down or up to the other row and runs into the bar's start. When the
// second bar starts too close or before the first ends, it turns back along
// the line between the rows. `rowHeight` is how tall a row is.
export function arrowPath( from, to, rowHeight ) {
	const out = from.x + ARROW_GAP;
	if ( to.x - out >= ARROW_GAP ) {
		return `M ${ from.x } ${ from.y } H ${ out } V ${ to.y } H ${ to.x }`;
	}
	const between = to.y - ( Math.sign( to.y - from.y ) * rowHeight ) / 2;
	return (
		`M ${ from.x } ${ from.y } H ${ out } V ${ between }` +
		` H ${ to.x - ARROW_GAP } V ${ to.y } H ${ to.x }`
	);
}

// Arrows from each bar to the bars that wait on it, drawn over the days.
// `links` come from `dependencyLinks`, `entries` hold each row's days and
// `rows` where each row sits, `{ center, height }` from the top of the
// days. An arrow is red when the bar it points to starts too soon. The days
// before `hiddenUntil` are scrolled under the side column, which the arrows
// are cut at.
//
// With `onSelect`, a click on an arrow passes it on, `( link, element )`.
// The arrows only repeat what each row's label says, so they're hidden from
// screen readers, and each row has its own way to change them by keyboard.
export default function TimelineArrows( {
	links,
	entries,
	rows,
	span,
	hiddenUntil = 0,
	onSelect,
} ) {
	const markerId = useInstanceId( TimelineArrows, 'cortext-timeline-arrow' );
	const paths = links
		.map( ( link ) => {
			const fromRow = rows.get( link.from );
			const toRow = rows.get( link.to );
			if ( ! fromRow || ! toRow ) {
				return null;
			}
			const fromBar = barGeometry( span, entries.get( link.from ) );
			const toBar = barGeometry( span, entries.get( link.to ) );
			return {
				...link,
				d: arrowPath(
					{ x: fromBar.offset + fromBar.width, y: fromRow.center },
					{ x: toBar.offset, y: toRow.center },
					toRow.height
				),
			};
		} )
		.filter( Boolean );
	if ( ! paths.length ) {
		return null;
	}

	return (
		<svg
			className="cortext-timeline__arrows"
			width={ span.days * span.dayWidth }
			style={ { clipPath: `inset(0 0 0 ${ hiddenUntil }px)` } }
			aria-hidden="true"
			focusable="false"
		>
			<defs>
				{ [ 'on-time', 'late' ].map( ( kind ) => (
					<marker
						key={ kind }
						id={ `${ markerId }-${ kind }` }
						className={ `cortext-timeline__arrowhead is-${ kind }` }
						viewBox="0 0 6 6"
						refX="6"
						refY="3"
						markerWidth="6"
						markerHeight="6"
						orient="auto"
					>
						<path d="M 0 0 L 6 3 L 0 6 z" />
					</marker>
				) ) }
			</defs>
			{ paths.map( ( path ) => (
				<g key={ `${ path.from }:${ path.to }` }>
					<path
						className={
							'cortext-timeline__arrow' +
							( path.late ? ' is-late' : '' )
						}
						d={ path.d }
						markerEnd={ `url(#${ markerId }-${
							path.late ? 'late' : 'on-time'
						})` }
					/>
					{ onSelect ? (
						// A wider line to click on than the one drawn.
						<path
							className="cortext-timeline__arrow-target"
							d={ path.d }
							onClick={ ( event ) =>
								onSelect(
									{ from: path.from, to: path.to },
									event.currentTarget
								)
							}
						/>
					) : null }
				</g>
			) ) }
		</svg>
	);
}
