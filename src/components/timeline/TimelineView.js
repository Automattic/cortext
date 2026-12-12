import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { Button, Icon, VisuallyHidden } from '@wordpress/components';
import { chevronLeft, chevronRight } from '@wordpress/icons';
import { getSettings } from '@wordpress/date';
import { __, isRTL, sprintf } from '@wordpress/i18n';

import './timeline.scss';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import CardTitle from '../board/CardTitle';
import { TIMELINE_SCALES } from '../dataViewAdapter';
import {
	resolveDateField,
	resolveEndField,
	rowDays,
} from '../dateLayouts/dateRows';
import { daysBetween, formatDay, siteToday } from '../../utils/siteDay';
import {
	colorStyle,
	resolveColorField,
	rowColor,
} from '../dateLayouts/colorBy';
import {
	barGeometry,
	dayOffset,
	timelineGroups,
	timelineHeader,
	timelineSpan,
	timelineWeekends,
} from './timelineGeometry';
import TimelineArrows from './TimelineArrows';
import {
	blockersOf,
	dependencyLinks,
	startsTooSoon,
} from './timelineDependencies';

const SCALE_LABELS = {
	week: () => __( 'Week', 'cortext' ),
	month: () => __( 'Month', 'cortext' ),
	quarter: () => __( 'Quarter', 'cortext' ),
};

// How each scale labels the days or weeks under the months.
const UNIT_FORMATS = {
	/* translators: PHP date format for a day on the timeline's week scale */
	week: () => __( 'D j', 'cortext' ),
	/* translators: PHP date format for the start of a week on the timeline's month scale */
	month: () => __( 'M j', 'cortext' ),
	quarter: () => 'j',
};

export function rangeLabel( entry ) {
	/* translators: PHP date format for a day on the timeline */
	const format = __( 'F j, Y', 'cortext' );
	if ( entry.end === entry.start ) {
		return formatDay( format, entry.start );
	}
	return sprintf(
		/* translators: 1: first day of a date range, 2: last day */
		__( '%1$s to %2$s', 'cortext' ),
		formatDay( format, entry.start ),
		formatDay( format, entry.end )
	);
}

// Bars narrower than this show their title beside them.
const BAR_TITLE_MIN_WIDTH = 80;

// A date with no end is a milestone: a diamond on its day, with its title
// beside it.
export function isMilestone( entry ) {
	return entry.hasEnd === false;
}

export function barShowsTitle( entry, width ) {
	return ! isMilestone( entry ) && width >= BAR_TITLE_MIN_WIDTH;
}

export function barClassName( entry, color ) {
	return (
		'cortext-timeline__bar' +
		( isMilestone( entry ) ? ' is-milestone' : '' ) +
		( color ? ' is-colored' : '' )
	);
}

function samePlaces( first, second ) {
	return (
		first.size === second.size &&
		[ ...second ].every( ( [ id, place ] ) => {
			const other = first.get( id );
			return (
				other?.center === place.center && other?.height === place.height
			);
		} )
	);
}

// What a row waits on, for screen readers: the documents its dependencies
// property lists, and which of them it starts before they end.
function dependencyLabel( row, entry, field, entries ) {
	const blockers = blockersOf( row, field );
	if ( ! blockers.length ) {
		return null;
	}
	const titleOf = ( ref ) =>
		ref.title?.raw?.trim() || __( '(untitled)', 'cortext' );
	const late = entry
		? blockers.filter( ( ref ) => {
				const blocker = entries.get( ref.id );
				return blocker && startsTooSoon( blocker, entry );
		  } )
		: [];
	return [
		sprintf(
			/* translators: 1: name of the dependencies property, like "Blocked by", 2: titles of the documents it lists */
			__( '%1$s: %2$s.', 'cortext' ),
			field.label,
			blockers.map( titleOf ).join( ', ' )
		),
		late.length
			? sprintf(
					/* translators: %s: titles of the documents a document waits on */
					__( 'Starts before %s ends.', 'cortext' ),
					late.map( titleOf ).join( ', ' )
			  )
			: null,
	]
		.filter( Boolean )
		.join( ' ' );
}

// A row's bar, with its title inside or, when it doesn't fit, beside it.
// Screen readers get the row and its dates from the list on the side.
function TimelineBar( { entry, span, label, color } ) {
	const { offset, width } = barGeometry( span, entry );
	const fits = barShowsTitle( entry, width );
	return (
		<>
			<div
				className={ barClassName( entry, color ) }
				style={ {
					insetInlineStart: offset,
					width,
					...colorStyle( color ),
				} }
				aria-hidden="true"
			>
				{ fits ? (
					<span className="cortext-timeline__bar-title">
						{ label }
					</span>
				) : null }
			</div>
			{ fits ? null : (
				<span
					className="cortext-timeline__bar-beside"
					style={ { insetInlineStart: offset + width } }
					aria-hidden="true"
				>
					{ label }
				</span>
			) }
		</>
	);
}

// Whether today falls in a header unit: a day on the week scale, a week on
// the others.
function isTodayIn( day, scale, today ) {
	const offset = daysBetween( day, today );
	return offset >= 0 && offset < ( scale === 'week' ? 1 : 7 );
}

function TimelineTrack( { children } ) {
	return <div className="cortext-timeline__track">{ children }</div>;
}

// The pieces the app swaps for bars that move and resize, tracks to draw
// dates on, and a row at the end of each group to draw new rows in.
// `ArrowMenu`, when there is one, opens on a click on an arrow between bars.
const DEFAULT_COMPONENTS = {
	Bar: TimelineBar,
	Track: TimelineTrack,
	NewRow: null,
	ArrowMenu: null,
};

// An arrow at the edge of the days on screen, toward a bar outside them,
// that scrolls to it. The bar is reachable by keyboard already, so the
// arrow is for pointers only.
function OffscreenArrow( { side, title, onClick, visible } ) {
	const towardStart = side === 'start';
	return (
		<button
			type="button"
			className={ `cortext-timeline__offscreen is-${ side }` }
			style={ {
				insetInlineStart: towardStart ? visible.from + 4 : undefined,
				insetInlineEnd: towardStart
					? undefined
					: `calc(100% - ${ visible.to - 4 }px)`,
			} }
			tabIndex={ -1 }
			aria-hidden="true"
			title={ title }
			onClick={ onClick }
		>
			<Icon
				icon={ towardStart === ! isRTL() ? chevronLeft : chevronRight }
				size={ 16 }
			/>
		</button>
	);
}

function TimelineRow( {
	row,
	entry,
	span,
	cardProps,
	components,
	visible,
	onScrollTo,
} ) {
	const {
		titleField,
		cardFields,
		onOpen,
		colorField,
		dependencyField,
		entries,
	} = cardProps;
	const savedTitle = titleField?.getValue?.( { item: row } )?.trim?.();
	const title = savedTitle || __( '(untitled)', 'cortext' );
	const titleContent = <CardTitle item={ row } titleField={ titleField } />;
	const { Bar, Track } = components;
	const waitsOn = dependencyField
		? dependencyLabel( row, entry, dependencyField, entries )
		: null;
	let offscreen = null;
	if ( entry && visible ) {
		const { offset, width } = barGeometry( span, entry );
		if ( offset + width < visible.from ) {
			offscreen = 'start';
		} else if ( offset > visible.to ) {
			offscreen = 'end';
		}
	}

	return (
		<div
			className="cortext-timeline__row"
			role="listitem"
			data-row-id={ row.id }
		>
			<div className="cortext-timeline__cell">
				{ onOpen ? (
					<button
						type="button"
						className="cortext-timeline__title"
						onClick={ () => onOpen( row ) }
					>
						{ titleContent }
					</button>
				) : (
					<span className="cortext-timeline__title">
						{ titleContent }
					</span>
				) }
				<VisuallyHidden>
					{ entry
						? rangeLabel( entry )
						: __( 'No dates', 'cortext' ) }
					{ waitsOn ? ` ${ waitsOn }` : null }
				</VisuallyHidden>
				{ cardFields.map( ( field ) => {
					const Render = field.render;
					return Render ? (
						<span
							key={ field.id }
							className="cortext-timeline__field dataviews-view-grid__field-value"
							title={ field.label }
						>
							<Render item={ row } field={ field } />
						</span>
					) : null;
				} ) }
			</div>
			<Track row={ row } entry={ entry } span={ span }>
				{ entry ? (
					<Bar
						entry={ entry }
						span={ span }
						title={ title }
						label={ titleContent }
						row={ row }
						onOpen={ onOpen }
						color={ rowColor( row, colorField ) }
					/>
				) : null }
				{ offscreen ? (
					<OffscreenArrow
						side={ offscreen }
						title={ title }
						visible={ visible }
						onClick={ () => onScrollTo( entry ) }
					/>
				) : null }
			</Track>
		</div>
	);
}

// Cortext's timeline layout: a row per document with a bar from the first
// to the last day of its date property, or from its date property to its
// `endField`, on a week, month or quarter scale,
// in the groups of the view's group by. `view` is the DataViews view the
// toolbar edits (properties in the side column, density, sort); `layout`
// holds the timeline's own settings.
//
// Where it's scrolled to is not part of the view: it opens on today.
// `components` swaps in bars that move and resize. With `dependencyField`,
// the collection's relation property that lists what each document waits
// on, arrows run from each bar to the bars that wait on it, unless
// `showArrows` is false.
export default function TimelineView( {
	view,
	layout,
	fields,
	rows,
	onOpenRow,
	onChangeSettings,
	components = DEFAULT_COMPONENTS,
	dependencyField = null,
	showArrows = true,
} ) {
	const today = siteToday();
	const scrollerRef = useRef();
	const cellRef = useRef();
	const scale = TIMELINE_SCALES.includes( layout?.scale )
		? layout.scale
		: TIMELINE_SCALES[ 1 ];
	const weekStartsOn = getSettings()?.l10n?.startOfWeek ?? 0;
	const dateField = resolveDateField( fields, layout?.dateField );
	const endField = resolveEndField( fields, layout?.endField, dateField );
	const fieldsById = useMemo(
		() => new Map( fields.map( ( field ) => [ field.id, field ] ) ),
		[ fields ]
	);
	const groupField = fieldsById.get( view?.groupBy?.field );
	const entries = useMemo( () => {
		const byRow = new Map();
		if ( dateField ) {
			for ( const row of rows ) {
				const days = rowDays( row, dateField, endField );
				if ( days ) {
					byRow.set( row.id, { row, ...days } );
				}
			}
		}
		return byRow;
	}, [ rows, dateField, endField ] );
	const span = useMemo(
		() =>
			timelineSpan( [ ...entries.values() ], today, scale, weekStartsOn ),
		[ entries, today, scale, weekStartsOn ]
	);
	const header = useMemo(
		() => timelineHeader( span, scale, weekStartsOn ),
		[ span, scale, weekStartsOn ]
	);
	const weekends = useMemo(
		() => ( scale === 'quarter' ? [] : timelineWeekends( span ) ),
		[ span, scale ]
	);
	const groups = useMemo(
		() => timelineGroups( rows, groupField, view?.groupBy?.direction ),
		[ rows, groupField, view?.groupBy?.direction ]
	);
	const cardProps = {
		titleField: fieldsById.get( TITLE_FIELD_ID ),
		cardFields: ( view?.fields ?? [] )
			.map( ( id ) => fieldsById.get( id ) )
			.filter( Boolean ),
		onOpen: onOpenRow,
		colorField: resolveColorField( fields, layout?.colorField ),
		dependencyField,
		entries,
	};
	const links = useMemo(
		() =>
			showArrows ? dependencyLinks( rows, entries, dependencyField ) : [],
		[ rows, entries, dependencyField, showArrows ]
	);
	const width = span.days * span.dayWidth;
	const todayOffset = dayOffset( span, today );

	// Brings today into view, a third of the way across the days.
	const scrollToToday = useCallback( () => {
		const scroller = scrollerRef.current;
		if ( ! scroller?.clientWidth ) {
			return false;
		}
		const visible =
			scroller.clientWidth - ( cellRef.current?.offsetWidth ?? 0 );
		const left = Math.max( 0, todayOffset - visible / 3 );
		scroller.scrollLeft = isRTL() ? -left : left;
		return true;
	}, [ todayOffset ] );
	// The days on screen, as offsets from the first day, for the arrows
	// toward bars outside them.
	const [ visible, setVisible ] = useState( null );
	const measureVisible = useCallback( () => {
		const scroller = scrollerRef.current;
		if ( ! scroller ) {
			return;
		}
		const from = Math.abs( scroller.scrollLeft );
		const days =
			scroller.clientWidth - ( cellRef.current?.offsetWidth ?? 0 );
		setVisible( ( current ) =>
			current?.from === from && current?.to === from + days
				? current
				: { from, to: from + days }
		);
	}, [] );
	useEffect( () => {
		const scroller = scrollerRef.current;
		if ( ! scroller ) {
			return;
		}
		let frame = null;
		const onScroll = () => {
			if ( frame === null ) {
				frame = window.requestAnimationFrame( () => {
					frame = null;
					measureVisible();
				} );
			}
		};
		scroller.addEventListener( 'scroll', onScroll );
		const observer = window.ResizeObserver
			? new window.ResizeObserver( onScroll )
			: null;
		observer?.observe( scroller );
		measureVisible();
		return () => {
			scroller.removeEventListener( 'scroll', onScroll );
			observer?.disconnect();
			if ( frame !== null ) {
				window.cancelAnimationFrame( frame );
			}
		};
	}, [ measureVisible, dateField ] );
	// Scrolls a bar into view, a little in from the edge.
	const scrollToEntry = useCallback(
		( entry ) => {
			const scroller = scrollerRef.current;
			const left = Math.max( 0, barGeometry( span, entry ).offset - 48 );
			scroller?.scrollTo( {
				left: isRTL() ? -left : left,
				behavior: 'smooth',
			} );
		},
		[ span ]
	);
	// Where each row sits, for the arrows, measured once the rows are laid
	// out and again when their size changes: group titles, density and the
	// editor's frame laying out late all move them.
	const bodyRef = useRef();
	const [ rowPlaces, setRowPlaces ] = useState( () => new Map() );
	// The arrow clicked on, with the line to open its menu at.
	const [ selectedArrow, setSelectedArrow ] = useState( null );
	const hasLinks = links.length > 0;
	useLayoutEffect( () => {
		const body = bodyRef.current;
		if ( ! hasLinks || ! body ) {
			return;
		}
		const measure = () => {
			const places = new Map();
			for ( const element of body.querySelectorAll( '[data-row-id]' ) ) {
				places.set( Number( element.dataset.rowId ), {
					center: element.offsetTop + element.offsetHeight / 2,
					height: element.offsetHeight,
				} );
			}
			setRowPlaces( ( current ) =>
				samePlaces( current, places ) ? current : places
			);
		};
		measure();
		const frameWindow = body.ownerDocument.defaultView;
		const observer = frameWindow?.ResizeObserver
			? new frameWindow.ResizeObserver( measure )
			: null;
		observer?.observe( body );
		return () => observer?.disconnect();
	}, [ hasLinks, groups, view?.layout?.density ] );
	// Today comes into view once the timeline is on screen, and again when
	// the scale changes. When the span grows or shrinks at its start, as a
	// bar moves past it, the days on screen stay where they are.
	const scrolledTo = useRef( null );
	useLayoutEffect( () => {
		const previous = scrolledTo.current;
		if ( previous?.scale !== scale ) {
			if ( scrollToToday() ) {
				scrolledTo.current = { scale, start: span.start };
			}
			return;
		}
		if ( previous.start !== span.start ) {
			const shift =
				daysBetween( previous.start, span.start ) * span.dayWidth;
			scrollerRef.current.scrollLeft -= isRTL() ? -shift : shift;
			scrolledTo.current = { scale, start: span.start };
		}
	} );

	const density = view?.layout?.density;
	const unitFormat = UNIT_FORMATS[ scale ]();

	return (
		<div
			className={
				'cortext-timeline' +
				` cortext-timeline--${ scale }` +
				( density ? ` cortext-timeline--${ density }` : '' )
			}
		>
			<div className="cortext-timeline__header">
				<Button
					size="compact"
					variant="secondary"
					onClick={ scrollToToday }
				>
					{ __( 'Today', 'cortext' ) }
				</Button>
				<div
					className="cortext-timeline__scale"
					role="group"
					aria-label={ __( 'Show', 'cortext' ) }
				>
					{ TIMELINE_SCALES.map( ( value ) => (
						<Button
							key={ value }
							size="compact"
							isPressed={ scale === value }
							onClick={ () =>
								onChangeSettings?.( { scale: value } )
							}
						>
							{ SCALE_LABELS[ value ]() }
						</Button>
					) ) }
				</div>
			</div>
			<div
				className="cortext-timeline__scroller"
				ref={ scrollerRef }
				style={ { '--cortext-timeline-width': `${ width }px` } }
			>
				<div className="cortext-timeline__head" aria-hidden="true">
					<div className="cortext-timeline__cell" ref={ cellRef } />
					<div className="cortext-timeline__axis">
						<div className="cortext-timeline__months">
							{ header.months.map( ( month ) => (
								<span
									key={ month.day }
									style={ {
										insetInlineStart: month.offset,
										width: month.width,
									} }
								>
									<span className="cortext-timeline__month-label">
										{ formatDay( 'F Y', month.day ) }
									</span>
								</span>
							) ) }
						</div>
						<div className="cortext-timeline__units">
							{ header.units.map( ( unit ) => (
								<span
									key={ unit.day }
									className={
										isTodayIn( unit.day, scale, today )
											? 'is-today'
											: ''
									}
									style={ {
										insetInlineStart: unit.offset,
										width: unit.width,
									} }
								>
									{ formatDay( unitFormat, unit.day ) }
								</span>
							) ) }
						</div>
					</div>
				</div>
				<div className="cortext-timeline__body" ref={ bodyRef }>
					<div className="cortext-timeline__lines" aria-hidden="true">
						{ weekends.map( ( weekend ) => (
							<span
								key={ weekend.day }
								className="cortext-timeline__weekend"
								style={ {
									insetInlineStart: weekend.offset,
									width: weekend.width,
								} }
							/>
						) ) }
						{ header.units.map( ( unit ) => (
							<span
								key={ unit.day }
								style={ { insetInlineStart: unit.offset } }
							/>
						) ) }
						<span
							className="cortext-timeline__today"
							style={ {
								insetInlineStart:
									todayOffset + span.dayWidth / 2,
							} }
						/>
					</div>
					{ links.length ? (
						<TimelineArrows
							links={ links }
							entries={ entries }
							rows={ rowPlaces }
							span={ span }
							hiddenUntil={ visible?.from }
							onSelect={
								components.ArrowMenu
									? ( link, anchor ) =>
											setSelectedArrow( { link, anchor } )
									: undefined
							}
						/>
					) : null }
					{ selectedArrow && components.ArrowMenu ? (
						<components.ArrowMenu
							link={ selectedArrow.link }
							anchor={ selectedArrow.anchor }
							onClose={ () => setSelectedArrow( null ) }
						/>
					) : null }
					{ groups.map( ( group ) => (
						<section
							key={ group.key }
							className="cortext-timeline__group"
							aria-label={
								group.label === null
									? undefined
									: group.label || __( 'No value', 'cortext' )
							}
						>
							{ group.label === null ? null : (
								<h3 className="cortext-timeline__group-title">
									<span className="cortext-timeline__cell">
										{ group.label ||
											__( 'No value', 'cortext' ) }
										<span className="cortext-timeline__group-count">
											{ group.rows.length }
										</span>
									</span>
								</h3>
							) }
							<div role="list">
								{ group.rows.map( ( row ) => (
									<TimelineRow
										key={ row.id }
										row={ row }
										entry={ entries.get( row.id ) }
										span={ span }
										cardProps={ cardProps }
										components={ components }
										visible={ visible }
										onScrollTo={ scrollToEntry }
									/>
								) ) }
							</div>
							{ components.NewRow ? (
								<components.NewRow
									group={ group }
									span={ span }
								/>
							) : null }
						</section>
					) ) }
				</div>
			</div>
		</div>
	);
}
