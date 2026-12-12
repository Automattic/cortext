import {
	createContext,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import {
	Button,
	ComboboxControl,
	Popover,
	VisuallyHidden,
} from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { speak } from '@wordpress/a11y';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import { closeSmall, plus } from '@wordpress/icons';

import { getReadOnlyState } from '../../documents/readOnly';
import { joinDateRange } from '../../utils/dateRange';
import { addDays } from '../../utils/siteDay';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import {
	canMoveOnCalendar,
	dateValueForDay,
	shiftDateEdge,
	shiftDatePair,
	shiftDateValue,
} from '../dateLayouts/dateMoves';
import {
	dateFieldType,
	resolveDateField,
	resolveEndField,
	rowDays,
} from '../dateLayouts/dateRows';
import TimelineView, {
	barClassName,
	barShowsTitle,
	isMilestone,
	rangeLabel,
} from './TimelineView';
import { barGeometry, dayAtOffset } from './timelineGeometry';
import { blockedMoves, blockersOf } from './timelineDependencies';
import { colorStyle } from '../dateLayouts/colorBy';

// A pointer that moves less than this opens the row instead of moving it.
const CLICK_DISTANCE = 4;

const TimelineEditContext = createContext( {} );

// A range with its start, its end or both (`mode` 'move') moved by `days`,
// never with its start past its end.
export function moveRange( entry, mode, days ) {
	const start = mode === 'end' ? entry.start : addDays( entry.start, days );
	const end = mode === 'start' ? entry.end : addDays( entry.end, days );
	if ( start > end ) {
		return mode === 'start'
			? { ...entry, start: entry.end }
			: { ...entry, end: entry.start };
	}
	return { ...entry, start, end };
}

// How far along the track a pointer is, from the first day on screen.
function trackOffset( event, rect ) {
	return isRTL() ? rect.right - event.clientX : event.clientX - rect.left;
}

// What a document waits on, by keyboard or pointer: the documents it waits
// on, each with a button to stop waiting on it, and a list of the others on
// the timeline to add.
function DependencyPopover( { row, anchor, onClose } ) {
	const { dependencyField, rowsById, titleOf, link, unlink } =
		useContext( TimelineEditContext );
	const labelId = useInstanceId(
		DependencyPopover,
		'cortext-timeline-dependencies'
	);
	const blockers = blockersOf( row, dependencyField );
	const options = [ ...rowsById.values() ]
		.filter(
			( other ) =>
				other.id !== row.id &&
				! blockers.some( ( ref ) => ref.id === other.id )
		)
		.map( ( other ) => ( {
			value: String( other.id ),
			label: titleOf( other ),
		} ) );
	return (
		<Popover
			anchor={ anchor }
			placement="bottom-start"
			onClose={ onClose }
			focusOnMount="firstElement"
			className="cortext-timeline__dependencies"
		>
			<div className="cortext-timeline__dependencies-body">
				<h3 className="cortext-timeline__dependencies-title">
					{ titleOf( row ) }
				</h3>
				{ blockers.length ? (
					<p
						id={ labelId }
						className="cortext-timeline__dependencies-label"
					>
						{ dependencyField.label }
					</p>
				) : null }
				{ blockers.length ? (
					<ul
						className="cortext-timeline__dependencies-list"
						aria-labelledby={ labelId }
					>
						{ blockers.map( ( ref ) => {
							const blockerTitle =
								ref.title?.raw?.trim() ||
								__( '(untitled)', 'cortext' );
							return (
								<li key={ ref.id }>
									<span>{ blockerTitle }</span>
									<Button
										size="small"
										icon={ closeSmall }
										label={ sprintf(
											/* translators: %s: document title */
											__( 'Remove %s', 'cortext' ),
											blockerTitle
										) }
										onClick={ () => unlink( row, ref.id ) }
									/>
								</li>
							);
						} ) }
					</ul>
				) : null }
				<ComboboxControl
					label={ __( 'Add a document it waits on', 'cortext' ) }
					options={ options }
					value={ null }
					onChange={ ( value ) => {
						const blocker = rowsById.get( Number( value ) );
						if ( blocker ) {
							link( row, blocker );
						}
					} }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
			</div>
		</Popover>
	);
}

// The menu of an arrow between two bars: what waits on what, and a button
// to stop it.
function ArrowMenu( { link: arrow, anchor, onClose } ) {
	const { rowsById, titleOf, canLink, unlink } =
		useContext( TimelineEditContext );
	const blocked = rowsById.get( arrow.to );
	const blocker = rowsById.get( arrow.from );
	if ( ! blocked || ! blocker ) {
		return null;
	}
	return (
		<Popover
			anchor={ anchor }
			placement="bottom"
			onClose={ onClose }
			className="cortext-timeline__dependencies"
		>
			<div className="cortext-timeline__dependencies-body">
				<p>
					{ sprintf(
						/* translators: 1: document title, 2: the title of the document it waits on */
						__( '%1$s waits on %2$s.', 'cortext' ),
						titleOf( blocked ),
						titleOf( blocker )
					) }
				</p>
				{ canLink( blocked ) ? (
					<Button
						variant="secondary"
						size="compact"
						isDestructive
						onClick={ () => {
							unlink( blocked, blocker.id );
							onClose();
						} }
					>
						{ __( 'Remove', 'cortext' ) }
					</Button>
				) : null }
			</div>
		</Popover>
	);
}

// The dot at the end of a bar. Dragged onto another bar, that one waits on
// this one; clicked, or with Enter, it lists what this one waits on.
function LinkHandle( { row, title, style } ) {
	const { canLink, link, rowsById } = useContext( TimelineEditContext );
	const [ drag, setDrag ] = useState( null );
	const [ anchor, setAnchor ] = useState( null );
	const buttonRef = useRef();

	const end = ( event ) => {
		if ( ! drag ) {
			return;
		}
		setDrag( null );
		const moved = Math.hypot( drag.x - drag.fromX, drag.y - drag.fromY );
		if ( moved < CLICK_DISTANCE ) {
			setAnchor( buttonRef.current );
			return;
		}
		const target = event.currentTarget.ownerDocument
			.elementFromPoint( event.clientX, event.clientY )
			?.closest( '[data-row-id]' );
		// The one dropped on is the one written: it waits on this one.
		const blocked = rowsById.get( Number( target?.dataset.rowId ) );
		if ( blocked && blocked.id !== row.id && canLink( blocked ) ) {
			link( blocked, row );
		}
	};

	return (
		<>
			<button
				ref={ buttonRef }
				type="button"
				className={
					'cortext-timeline__link' + ( drag ? ' is-linking' : '' )
				}
				aria-label={ sprintf(
					/* translators: %s: document title */
					__( 'What %s waits on', 'cortext' ),
					title
				) }
				style={ style }
				aria-expanded={ Boolean( anchor ) }
				onPointerDown={ ( event ) => {
					if ( event.button !== 0 ) {
						return;
					}
					event.stopPropagation();
					event.preventDefault();
					event.currentTarget.setPointerCapture?.( event.pointerId );
					setDrag( {
						fromX: event.clientX,
						fromY: event.clientY,
						x: event.clientX,
						y: event.clientY,
					} );
				} }
				onPointerMove={ ( event ) =>
					drag &&
					setDrag( { ...drag, x: event.clientX, y: event.clientY } )
				}
				onPointerUp={ end }
				onPointerCancel={ () => setDrag( null ) }
				onClick={ ( event ) => {
					// A pointer opens the list on release; Enter and Space
					// open it here.
					if ( event.detail === 0 ) {
						setAnchor( buttonRef.current );
					}
				} }
			/>
			{ drag ? (
				<svg
					className="cortext-timeline__link-preview"
					aria-hidden="true"
				>
					<line
						x1={ drag.fromX }
						y1={ drag.fromY }
						x2={ drag.x }
						y2={ drag.y }
					/>
				</svg>
			) : null }
			{ anchor ? (
				<DependencyPopover
					row={ row }
					anchor={ anchor }
					onClose={ () => setAnchor( null ) }
				/>
			) : null }
		</>
	);
}

// A bar that moves when dragged, and whose ends change the start and the
// end. With the keyboard, the arrows move it or its ends a day at a time,
// or a week with Shift.
function EditableBar( { entry, span, title, label, row, onOpen, color } ) {
	const { canMove, canLink, change, instructionsId } =
		useContext( TimelineEditContext );
	const [ drag, setDrag ] = useState( null );
	const movable = canMove( row );
	const shown = drag?.days ? moveRange( entry, drag.mode, drag.days ) : entry;
	const { offset, width } = barGeometry( span, shown );
	const fits = barShowsTitle( entry, width );
	// A milestone has no start to drag; its end stretches it into a range.
	const resizable = movable && ! isMilestone( entry );
	const direction = isRTL() ? -1 : 1;

	const startDrag = ( mode ) => ( event ) => {
		if ( event.button !== 0 ) {
			return;
		}
		event.stopPropagation();
		event.currentTarget.setPointerCapture?.( event.pointerId );
		setDrag( { mode, x: event.clientX, days: 0, distance: 0 } );
	};
	const onPointerMove = ( event ) => {
		if ( ! drag || ! movable ) {
			return;
		}
		const distance = event.clientX - drag.x;
		const days = Math.round( ( distance * direction ) / span.dayWidth );
		if ( days !== drag.days || Math.abs( distance ) > drag.distance ) {
			setDrag( {
				...drag,
				days,
				distance: Math.max( drag.distance, Math.abs( distance ) ),
			} );
		}
	};
	const endDrag = () => {
		if ( ! drag ) {
			return;
		}
		setDrag( null );
		if ( drag.days ) {
			change( row, drag.mode, drag.days );
		} else if ( drag.distance < CLICK_DISTANCE && drag.mode === 'move' ) {
			onOpen?.( row );
		}
	};
	const onKeyDown = ( mode ) => ( event ) => {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[ event.key ];
		if ( ! step ) {
			return;
		}
		// The editor's arrow keys move the caret to the next block unless
		// the key is taken first, in the capture phase.
		event.preventDefault();
		change( row, mode, step * direction * ( event.shiftKey ? 7 : 1 ) );
	};

	// A milestone being stretched shows as the bar it becomes.
	let className = barClassName(
		shown.end > entry.end ? { ...shown, hasEnd: true } : entry,
		color
	);
	if ( movable ) {
		className += ' is-editable';
	}
	if ( drag?.days ) {
		className += ' is-moving';
	}

	return (
		<>
			<div
				className={ className }
				style={ {
					insetInlineStart: offset,
					width,
					...colorStyle( color ),
				} }
				onPointerMove={ onPointerMove }
				onPointerUp={ endDrag }
				onPointerCancel={ () => setDrag( null ) }
			>
				{ resizable ? (
					<button
						type="button"
						className="cortext-timeline__handle is-start"
						aria-label={ sprintf(
							/* translators: %s: document title */
							__( 'Start of %s', 'cortext' ),
							title
						) }
						aria-describedby={ instructionsId }
						onPointerDown={ startDrag( 'start' ) }
						onKeyDownCapture={ onKeyDown( 'start' ) }
					/>
				) : null }
				<button
					type="button"
					className="cortext-timeline__bar-body"
					// A bar that can't move only repeats the title on the side,
					// which opens the row for keyboards and screen readers.
					aria-hidden={ movable ? undefined : true }
					tabIndex={ movable ? undefined : -1 }
					aria-label={
						movable
							? sprintf(
									/* translators: %s: document title */
									__( 'Move %s', 'cortext' ),
									title
							  )
							: undefined
					}
					aria-describedby={ movable ? instructionsId : undefined }
					onPointerDown={ startDrag( 'move' ) }
					onKeyDownCapture={
						movable ? onKeyDown( 'move' ) : undefined
					}
					onClick={ ( event ) => {
						// A pointer opens the row on release; Enter and Space
						// open it here.
						if ( event.detail === 0 ) {
							onOpen?.( row );
						}
					} }
				>
					{ fits ? (
						<span className="cortext-timeline__bar-title">
							{ label }
						</span>
					) : null }
				</button>
				{ movable ? (
					<button
						type="button"
						className="cortext-timeline__handle is-end"
						aria-label={ sprintf(
							/* translators: %s: document title */
							__( 'End of %s', 'cortext' ),
							title
						) }
						aria-describedby={ instructionsId }
						onPointerDown={ startDrag( 'end' ) }
						onKeyDownCapture={ onKeyDown( 'end' ) }
					/>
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
			{ canLink( row ) ? (
				<LinkHandle
					row={ row }
					title={ title }
					style={ { insetInlineStart: offset + width } }
				/>
			) : null }
		</>
	);
}

// Draws a range on a track by pressing on one day and letting go on another.
function useDrawing( span, onDraw ) {
	const [ drawing, setDrawing ] = useState( null );
	const dayAt = ( event ) =>
		dayAtOffset(
			span,
			trackOffset( event, event.currentTarget.getBoundingClientRect() )
		);
	const handlers = {
		onPointerDown: ( event ) => {
			if ( event.button !== 0 || event.target !== event.currentTarget ) {
				return;
			}
			// Otherwise the browser starts dragging the block the timeline is
			// in, and cancels the pointer.
			event.preventDefault();
			event.currentTarget.setPointerCapture?.( event.pointerId );
			const day = dayAt( event );
			setDrawing( { from: day, to: day } );
		},
		onPointerMove: ( event ) => {
			if ( drawing ) {
				const day = dayAt( event );
				if ( day !== drawing.to ) {
					setDrawing( { ...drawing, to: day } );
				}
			}
		},
		onPointerUp: () => {
			if ( drawing ) {
				setDrawing( null );
				const [ start, end ] = [ drawing.from, drawing.to ].sort();
				onDraw( start, end );
			}
		},
		onPointerCancel: () => setDrawing( null ),
	};
	const [ start, end ] = drawing ? [ drawing.from, drawing.to ].sort() : [];
	const preview = drawing ? (
		<div
			className="cortext-timeline__bar is-drawing"
			style={ ( ( { offset, width } ) => ( {
				insetInlineStart: offset,
				width,
			} ) )( barGeometry( span, { start, end } ) ) }
			aria-hidden="true"
		/>
	) : null;
	return { handlers, preview };
}

// The track of a row. One without dates gets them by drawing on it.
function DrawableTrack( { row, entry, span, children } ) {
	const { canMove, giveDates } = useContext( TimelineEditContext );
	const { handlers, preview } = useDrawing( span, ( start, end ) =>
		giveDates( row, start, end )
	);
	const canDraw = ! entry && canMove( row );
	return (
		<div
			className={
				'cortext-timeline__track' + ( canDraw ? ' is-drawable' : '' )
			}
			{ ...( canDraw ? handlers : {} ) }
		>
			{ children }
			{ preview }
		</div>
	);
}

// The row at the end of a group: New makes a document in the group, and
// drawing on its track makes one with those dates.
function NewTimelineRow( { group, span } ) {
	const { create, canCreate } = useContext( TimelineEditContext );
	const { handlers, preview } = useDrawing( span, ( start, end ) =>
		create( group, start, end )
	);
	if ( ! canCreate ) {
		return null;
	}
	return (
		<div className="cortext-timeline__row is-new">
			<div className="cortext-timeline__cell">
				<Button
					size="small"
					variant="tertiary"
					icon={ plus }
					onClick={ () => create( group ) }
				>
					{ __( 'New', 'cortext' ) }
				</Button>
			</div>
			<div
				className="cortext-timeline__track is-drawable"
				{ ...handlers }
			>
				{ preview }
			</div>
		</div>
	);
}

const COMPONENTS = {
	Bar: EditableBar,
	Track: DrawableTrack,
	NewRow: NewTimelineRow,
	ArrowMenu,
};

// The timeline in the app. With `onMoveRow`, bars move, their ends change
// the start and the end (in one property, or in two with `endField`), and rows without dates get them by drawing on
// their track. With `onCreateRow`, each group ends with a row that creates
// documents in it, with dates when drawn on. Rows that are locked, archived
// or in the trash stay, and so does every row when the timeline shows a
// date nobody edits, like Created.
export default function TimelineLayout( {
	onMoveRow,
	onCreateRow,
	onChangeDependencies,
	...props
} ) {
	const {
		fields,
		layout,
		view,
		rows,
		dependencyField,
		dependencyShift,
		showArrows = true,
	} = props;
	const dateField = resolveDateField( fields, layout?.dateField );
	const endField = resolveEndField( fields, layout?.endField, dateField );
	const type = dateFieldType( dateField );
	const endType = dateFieldType( endField );
	const editable =
		canMoveOnCalendar( dateField ) &&
		( ! endField || canMoveOnCalendar( endField ) );
	const titleField = useMemo(
		() => fields.find( ( field ) => field.id === TITLE_FIELD_ID ),
		[ fields ]
	);
	const groupField = useMemo(
		() => fields.find( ( field ) => field.id === view?.groupBy?.field ),
		[ fields, view?.groupBy?.field ]
	);
	const instructionsId = useInstanceId(
		TimelineLayout,
		'cortext-timeline-instructions'
	);

	const rowsById = useMemo(
		() => new Map( rows.map( ( row ) => [ row.id, row ] ) ),
		[ rows ]
	);
	const titleOf = useCallback(
		( row ) =>
			titleField?.getValue?.( { item: row } )?.trim?.() ||
			__( '(untitled)', 'cortext' ),
		[ titleField ]
	);
	// Documents wait on others, by a pointer or a keyboard, when the
	// collection has dependencies, the view shows them and the document can
	// be edited.
	const canLink = useCallback(
		( row ) =>
			Boolean( onChangeDependencies && dependencyField && showArrows ) &&
			getReadOnlyState( row ) === null,
		[ dependencyField, onChangeDependencies, showArrows ]
	);
	const link = useCallback(
		( blocked, blocker ) => {
			const refs = blockersOf( blocked, dependencyField );
			if ( refs.some( ( ref ) => ref.id === blocker.id ) ) {
				return;
			}
			const blockerTitle = titleOf( blocker );
			onChangeDependencies( blocked, dependencyField.id, [
				// A relation limited to one document takes the new one.
				...( dependencyField.relationMultiple === false ? [] : refs ),
				{
					id: blocker.id,
					title: { raw: blockerTitle, rendered: blockerTitle },
				},
			] );
			speak(
				sprintf(
					/* translators: 1: document title, 2: the title of the document it waits on */
					__( '%1$s waits on %2$s.', 'cortext' ),
					titleOf( blocked ),
					blockerTitle
				)
			);
		},
		[ dependencyField, onChangeDependencies, titleOf ]
	);
	const unlink = useCallback(
		( blocked, blockerId ) => {
			const refs = blockersOf( blocked, dependencyField );
			onChangeDependencies(
				blocked,
				dependencyField.id,
				refs.filter( ( ref ) => ref.id !== blockerId )
			);
			const blocker = rowsById.get( blockerId );
			speak(
				sprintf(
					/* translators: 1: document title, 2: the title of the document it waited on */
					__( '%1$s no longer waits on %2$s.', 'cortext' ),
					titleOf( blocked ),
					blocker
						? titleOf( blocker )
						: refs.find( ( ref ) => ref.id === blockerId )?.title
								?.raw ?? ''
				)
			);
		},
		[ dependencyField, onChangeDependencies, rowsById, titleOf ]
	);
	const canMove = useCallback(
		( row ) =>
			Boolean( onMoveRow ) &&
			editable &&
			getReadOnlyState( row ) === null,
		[ editable, onMoveRow ]
	);
	// Saves the values that changed, one property at a time, and says the
	// row's new dates, then `also`. A `quiet` save says nothing.
	const save = useCallback(
		( row, values, { quiet = false, also = '' } = {} ) => {
			const changed = Object.entries( values ).filter(
				( [ fieldId, value ] ) => row.meta?.[ fieldId ] !== value
			);
			if ( changed.length === 0 ) {
				return;
			}
			for ( const [ fieldId, value ] of changed ) {
				onMoveRow( row, fieldId, value );
			}
			if ( quiet ) {
				return;
			}
			const days = rowDays(
				{ ...row, meta: { ...row.meta, ...values } },
				dateField,
				endField
			);
			const title =
				titleField?.getValue?.( { item: row } )?.trim?.() ||
				__( '(untitled)', 'cortext' );
			if ( days ) {
				speak(
					[
						sprintf(
							/* translators: 1: document title, 2: its dates */
							__( '%1$s: %2$s.', 'cortext' ),
							title,
							rangeLabel( days )
						),
						also,
					]
						.filter( Boolean )
						.join( ' ' )
				);
			}
		},
		[ dateField, endField, onMoveRow, titleField ]
	);
	// The values of a row moved by `days`, or with one of its ends moved
	// (`mode` 'start' or 'end').
	const movedValues = useCallback(
		( row, mode, days ) => {
			const start = dateField.getValue( { item: row } );
			if ( ! endField ) {
				return {
					[ dateField.id ]:
						mode === 'move'
							? shiftDateValue( start, type, days )
							: shiftDateEdge( start, type, mode, days ),
				};
			}
			const next = shiftDatePair(
				{ start, end: endField.getValue( { item: row } ) },
				{ startType: type, endType },
				rowDays( row, dateField, endField ),
				mode,
				days
			);
			return { [ dateField.id ]: next.start, [ endField.id ]: next.end };
		},
		[ dateField, endField, endType, type ]
	);
	// Each row's days, for the bars that move with the one moved.
	const entries = useMemo( () => {
		const byRow = new Map();
		for ( const row of rows ) {
			const days = dateField && rowDays( row, dateField, endField );
			if ( days ) {
				byRow.set( row.id, days );
			}
		}
		return byRow;
	}, [ rows, dateField, endField ] );
	// The values for a range from `start` to `end`.
	const rangeValues = useCallback(
		( start, end ) =>
			endField
				? {
						[ dateField.id ]: dateValueForDay( start, type ),
						[ endField.id ]: dateValueForDay( end, endType ),
				  }
				: {
						[ dateField.id ]: joinDateRange(
							dateValueForDay( start, type ),
							dateValueForDay( end, type )
						),
				  },
		[ dateField, endField, endType, type ]
	);
	const context = useMemo(
		() => ( {
			canMove,
			canLink,
			dependencyField,
			rowsById,
			titleOf,
			link,
			unlink,
			instructionsId,
			canCreate: Boolean( onCreateRow ),
			// Moves a bar or one of its ends, and the bars that wait on it
			// as the collection's dependencies say.
			change: ( row, mode, days ) => {
				const values = movedValues( row, mode, days );
				const moves = blockedMoves( {
					rows,
					entries,
					field: dependencyField,
					movedId: row.id,
					moved: rowDays(
						{ ...row, meta: { ...row.meta, ...values } },
						dateField,
						endField
					),
					mode: dependencyShift,
					canMove,
				} );
				for ( const move of moves ) {
					const blocked = rowsById.get( move.id );
					save( blocked, movedValues( blocked, 'move', move.days ), {
						quiet: true,
					} );
				}
				save( row, values, {
					also: moves.length
						? sprintf(
								/* translators: %d: how many documents moved */
								_n(
									'Moved %d document that waits on it.',
									'Moved %d documents that wait on it.',
									moves.length,
									'cortext'
								),
								moves.length
						  )
						: '',
				} );
			},
			giveDates: ( row, start, end ) =>
				save( row, rangeValues( start, end ) ),
			create: ( group, start, end ) => {
				const meta = {};
				if (
					groupField &&
					groupField.editable !== false &&
					group.value !== null &&
					group.value !== undefined
				) {
					meta[ groupField.id ] = group.value;
				}
				if ( start && editable ) {
					Object.assign( meta, rangeValues( start, end ) );
				}
				onCreateRow( meta );
			},
		} ),
		[
			canLink,
			canMove,
			dateField,
			dependencyField,
			dependencyShift,
			entries,
			movedValues,
			link,
			rows,
			rowsById,
			titleOf,
			unlink,
			editable,
			endField,
			groupField,
			instructionsId,
			onCreateRow,
			rangeValues,
			save,
		]
	);

	return (
		<TimelineEditContext.Provider value={ context }>
			<VisuallyHidden id={ instructionsId }>
				{ __(
					'Use the left and right arrows to move by a day, or by a week with Shift.',
					'cortext'
				) }
			</VisuallyHidden>
			<TimelineView { ...props } components={ COMPONENTS } />
		</TimelineEditContext.Provider>
	);
}
