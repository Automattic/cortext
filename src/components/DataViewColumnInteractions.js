import { __, sprintf } from '@wordpress/i18n';
import {
	createPortal,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import {
	DndContext,
	DragOverlay,
	PointerSensor,
	useDraggable,
	useSensor,
	useSensors,
} from '@dnd-kit/core';

import './DataViewColumnInteractions.scss';

import useDropLanding from '../hooks/useDropLanding';
import dragAnnouncements from './dragAnnouncements';
import {
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
	DROP_WATCHDOG_TIMEOUT,
} from './dropLanding';

import {
	GHOST_FIELD_ID,
	MAX_COLUMN_WIDTH,
	TITLE_FIELD_ID,
	clampWidth,
	getMinWidth,
	withColumnOrder,
	withColumnWidth,
} from './dataViewColumns';

const TABLE_SELECTOR = '.dataviews-view-table';
const HEADER_CELLS_SELECTOR = '.dataviews-view-table thead > tr > th';
// tech-debt.md#td-dataviews-column-interactions: DataViews doesn't expose stable table-column refs. This
// adapter maps `view.fields` onto rendered `<th>` elements and filters out
// library-owned utility columns so resize/reorder controls stay aligned.
const SKIP_HEADER_CLASSES = [
	'dataviews-view-table__checkbox-column',
	'dataviews-view-table__actions-column',
];

// Pointer movement (px) that distinguishes a click from a drag. Below this
// threshold, dnd-kit leaves the column-header menu trigger alone.
const DRAG_ACTIVATION_DISTANCE = 5;
const HEADER_BUTTON_SELECTOR = '.dataviews-view-table-header-button';
const imperativeColumnWidths = new WeakMap();

function fieldTypeFor( fieldId, fieldsById ) {
	if ( fieldId === TITLE_FIELD_ID ) {
		return 'title';
	}
	return fieldsById.get( fieldId )?.type;
}

// The header cells of `view.fields`, in the order they're rendered.
function fieldHeaderElements( table ) {
	if ( ! table ) {
		return [];
	}
	return Array.from( table.querySelectorAll( HEADER_CELLS_SELECTOR ) ).filter(
		( th ) =>
			! SKIP_HEADER_CLASSES.some( ( cls ) =>
				th.classList.contains( cls )
			)
	);
}

function findHeaderCells( wrapper, view, fieldsById ) {
	const table = wrapper?.querySelector( TABLE_SELECTOR );
	if ( ! table ) {
		return [];
	}
	const fields = Array.isArray( view?.fields ) ? view.fields : [];
	const cells = fieldHeaderElements( table );
	return fields
		.map( ( fieldId, index ) => {
			const el = cells[ index ];
			if ( ! el ) {
				return null;
			}
			// Skip the ghost "+ add field" column: empty content means
			// no width to resize, and reordering the trailing add-field
			// affordance would be confusing.
			if ( fieldId === GHOST_FIELD_ID ) {
				return null;
			}
			// Prefer the field's own label over the cell's textContent
			// for the handle's name and the announcements. Custom field columns render their
			// label asynchronously (via `useEntityRecord`), so the cell
			// can briefly contain only the fallback `field-<id>` text.
			const fieldLabel = fieldsById.get( fieldId )?.label;
			return {
				fieldId,
				fieldType: fieldTypeFor( fieldId, fieldsById ),
				index,
				label: fieldLabel || el.textContent?.trim() || fieldId,
				el,
			};
		} )
		.filter( Boolean );
}

function useHeaderCells( wrapperRef, view, fields ) {
	const [ cells, setCells ] = useState( [] );
	const cellsRef = useRef( cells );
	cellsRef.current = cells;

	useEffect( () => {
		const wrapper = wrapperRef.current;
		if ( ! wrapper ) {
			return;
		}

		const fieldsById = new Map(
			( fields ?? [] ).map( ( field ) => [ field.id, field ] )
		);

		// Compare by element, field and label so unchanged scans don't
		// rerender the portal layer, while renames still reach the handles.
		const sync = () => {
			const next = findHeaderCells( wrapper, view, fieldsById );
			const prev = cellsRef.current;
			const same =
				next.length === prev.length &&
				next.every(
					( cell, i ) =>
						cell.el === prev[ i ].el &&
						cell.fieldId === prev[ i ].fieldId &&
						cell.fieldType === prev[ i ].fieldType &&
						cell.label === prev[ i ].label
				);
			if ( ! same ) {
				setCells( next );
			}
		};

		sync();

		const observer = new window.MutationObserver( sync );
		observer.observe( wrapper, { childList: true, subtree: true } );
		return () => observer.disconnect();
	}, [ wrapperRef, view, fields ] );

	return cells;
}

function getColumnBodyCells( headerEl, section = 'tbody' ) {
	const tableEl = headerEl.closest( TABLE_SELECTOR );
	const headerSiblings = headerEl.parentElement
		? Array.from( headerEl.parentElement.children )
		: [];
	const colIndex = headerSiblings.indexOf( headerEl );
	if ( colIndex < 0 || ! tableEl ) {
		return [];
	}
	return Array.from(
		tableEl.querySelectorAll(
			`${ section } > tr > *:nth-child(${ colIndex + 1 })`
		)
	);
}

function getColumnElement( headerEl ) {
	const tableEl = headerEl.closest( TABLE_SELECTOR );
	const headerSiblings = headerEl.parentElement
		? Array.from( headerEl.parentElement.children )
		: [];
	const colIndex = headerSiblings.indexOf( headerEl );
	if ( colIndex < 0 || ! tableEl ) {
		return null;
	}
	// DataViews puts a scroll-fade `col` before the first column; it has no
	// header cell.
	return (
		tableEl.querySelectorAll(
			'colgroup > col:not(.dataviews-view-table__col-scroll-fade)'
		)[ colIndex ] ?? null
	);
}

function toCssSize( width ) {
	if ( typeof width === 'string' && width.trim() !== '' ) {
		return width;
	}
	const numeric = Number( width );
	return Number.isFinite( numeric ) ? `${ numeric }px` : null;
}

function setImperativeColumnWidth( element, cssWidth, constrainWidth ) {
	if ( ! element ) {
		return;
	}
	element.style.width = cssWidth;
	if ( constrainWidth ) {
		element.style.maxWidth = cssWidth;
	}
	imperativeColumnWidths.set( element, {
		width: cssWidth,
		maxWidth: constrainWidth ? cssWidth : null,
	} );
}

function clearImperativeColumnWidth( element ) {
	if ( ! element ) {
		return;
	}
	const applied = imperativeColumnWidths.get( element );
	if ( ! applied ) {
		return;
	}
	if ( element.style.width === applied.width ) {
		element.style.removeProperty( 'width' );
	}
	const appliedMaxWidth =
		applied.maxWidth ??
		( element.tagName === 'COL' ? applied.width : null );
	if ( appliedMaxWidth && element.style.maxWidth === appliedMaxWidth ) {
		element.style.removeProperty( 'max-width' );
	}
	imperativeColumnWidths.delete( element );
}

// Buffer added to autofit measurements (px). Browsers can render text at
// fractional pixel widths, and the copied measurement and live render don't
// always round the same way; a couple of pixels of slack keeps proportional
// digit widths (`2007` is wider than `1939`) from clipping after autofit.
const AUTOFIT_PADDING_BUFFER = 2;

function measureCellNaturalWidth( cell ) {
	const sourceTable = cell.closest( TABLE_SELECTOR );
	const isHeader = cell.tagName === 'TH';
	const table = document.createElement( 'table' );
	const section = document.createElement( isHeader ? 'thead' : 'tbody' );
	const row = document.createElement( 'tr' );
	const clone = cell.cloneNode( true );

	clone.querySelector( '.cortext-column-resizer' )?.remove();
	clone.removeAttribute( 'style' );
	clone.style.width = 'auto';
	clone.style.minWidth = '0';
	clone.style.maxWidth = 'none';

	// Copy the rendered table's classes (including `has-*-density`) so the
	// per-density padding rules apply to the measurement copy too.
	table.className = sourceTable?.className ?? '';
	table.style.width = 'auto';
	table.style.tableLayout = 'auto';

	row.appendChild( clone );
	section.appendChild( row );
	table.appendChild( section );

	// Wrap the copy in `.cortext-data-view` and a real `<tbody>` / `<thead>`
	// so our scoped overrides match it. Without those ancestors the upstream
	// `min-width: 15ch` floor on `.dataviews-view-table__cell-content-wrapper`
	// leaks back in and every column measures at least ~15 characters wide.
	// `display: block` keeps the measurement table out of any flex layout.
	const wrapper = document.createElement( 'div' );
	wrapper.className = 'cortext-data-view';
	wrapper.style.position = 'fixed';
	wrapper.style.left = '-10000px';
	wrapper.style.top = '0';
	wrapper.style.visibility = 'hidden';
	wrapper.style.pointerEvents = 'none';
	wrapper.style.display = 'block';
	wrapper.appendChild( table );

	// Append next to the live table so the copy inherits the same fonts and
	// tokens. Body inheritance differs from `.cortext-root` shell font on the
	// SPA path, and the mismatch produced widths the live render couldn't fit.
	const measurementHost = sourceTable?.parentNode ?? document.body;
	measurementHost.appendChild( wrapper );

	// `getBoundingClientRect` is border-box; `style.width = px` writes as
	// content-box on `<th>` / `<td>`. Subtract the cell's own padding and
	// border so the persisted width round-trips through render at the size we
	// measured. Without this, each autofit grew the column by the chrome on
	// every double-click.
	const bbox = clone.getBoundingClientRect();
	const styles = window.getComputedStyle( clone );
	const chrome =
		( Number.parseFloat( styles.paddingLeft ) || 0 ) +
		( Number.parseFloat( styles.paddingRight ) || 0 ) +
		( Number.parseFloat( styles.borderLeftWidth ) || 0 ) +
		( Number.parseFloat( styles.borderRightWidth ) || 0 );
	wrapper.remove();

	return Math.max( 0, bbox.width - chrome );
}

function getAutoFitColumnWidth( headerEl, fieldType, fieldId ) {
	const cells = [ headerEl, ...getColumnBodyCells( headerEl ) ];
	const naturalWidth = Math.max(
		...cells.map( ( cell ) => measureCellNaturalWidth( cell ) )
	);
	return clampWidth(
		naturalWidth + AUTOFIT_PADDING_BUFFER,
		fieldType,
		fieldId
	);
}

function applyColumnWidth( headerEl, width ) {
	const cssWidth = toCssSize( width );
	const col = getColumnElement( headerEl );
	const bodyCells = getColumnBodyCells( headerEl );
	if ( ! cssWidth ) {
		for ( const element of [ col, headerEl, ...bodyCells ] ) {
			clearImperativeColumnWidth( element );
		}
		return;
	}
	setImperativeColumnWidth( col, cssWidth, false );
	setImperativeColumnWidth( headerEl, cssWidth, true );
	for ( const td of bodyCells ) {
		setImperativeColumnWidth( td, cssWidth, true );
	}
}

function getColumnStyleWidth( headerEl ) {
	const inlineWidth = Number.parseFloat( headerEl.style.width );
	if ( Number.isFinite( inlineWidth ) ) {
		return inlineWidth;
	}

	const styles = window.getComputedStyle( headerEl );
	const rect = headerEl.getBoundingClientRect();
	if ( styles.boxSizing === 'border-box' ) {
		return rect.width;
	}

	const horizontalExtras =
		Number.parseFloat( styles.paddingLeft ) +
		Number.parseFloat( styles.paddingRight ) +
		Number.parseFloat( styles.borderLeftWidth ) +
		Number.parseFloat( styles.borderRightWidth );
	if ( Number.isFinite( horizontalExtras ) ) {
		return Math.max( 0, rect.width - horizontalExtras );
	}

	const computedWidth = Number.parseFloat( styles.width );
	if ( Number.isFinite( computedWidth ) ) {
		return computedWidth;
	}
	return rect.width;
}

// A column drag: every movable column with its cells, header first, and its
// box measured from the table's left edge where the drag started. The drag's
// pointer position counts what the table scrolled since then, so the two
// match while the table scrolls sideways.
function captureColumnDrag( cells, fromIndex ) {
	const table = cells[ 0 ]?.el.closest( TABLE_SELECTOR );
	if ( ! table ) {
		return null;
	}
	const tableLeft = table.getBoundingClientRect().left;
	const columns = cells.map( ( cell ) => {
		const rect = cell.el.getBoundingClientRect();
		return {
			index: cell.index,
			el: cell.el,
			// The calculations footer lines its cells up with the header's,
			// so they move with the column too.
			cells: [
				cell.el,
				...getColumnBodyCells( cell.el ),
				...getColumnBodyCells( cell.el, 'tfoot' ),
			],
			left: rect.left - tableLeft,
			width: rect.width,
			box: rect,
		};
	} );
	const source = columns.find( ( column ) => column.index === fromIndex );
	if ( ! source ) {
		return null;
	}
	// Measured with the headers, in the same layout, for the dragged copy.
	source.rowBoxes = getColumnBodyCells( source.el ).map( ( el ) => ( {
		el,
		rect: el.getBoundingClientRect(),
	} ) );
	return {
		table,
		tableLeft,
		fromIndex,
		targetIndex: fromIndex,
		columns,
		source,
		clientX: null,
	};
}

// The index the dragged column would take in `view.fields`: it goes after
// every other column whose middle the pointer has passed.
function targetIndexAt( drag, clientX ) {
	const x = clientX - drag.tableLeft;
	const others = drag.columns.filter( ( column ) => column !== drag.source );
	const passed = others.filter(
		( column ) => column.left + column.width / 2 < x
	).length;
	if ( others.length === 0 ) {
		return drag.fromIndex;
	}
	// Indexes count the dragged column out, as `withColumnOrder` does.
	const toIndex = ( index ) => ( index > drag.fromIndex ? index - 1 : index );
	return passed < others.length
		? toIndex( others[ passed ].index )
		: toIndex( others[ others.length - 1 ].index ) + 1;
}

// How far a column slides while the dragged one would land at `targetIndex`:
// the dragged column moves to that place, and the columns it passes make room
// on its old side.
function columnShift( drag, column, targetIndex ) {
	const { fromIndex, source } = drag;
	const start = Math.min( fromIndex, targetIndex );
	const end = Math.max( fromIndex, targetIndex );
	if ( column === source ) {
		const passed = drag.columns
			.filter(
				( other ) =>
					other !== source &&
					other.index >= start &&
					other.index <= end
			)
			.reduce( ( sum, other ) => sum + other.width, 0 );
		return targetIndex > fromIndex ? passed : -passed;
	}
	if ( column.index < start || column.index > end ) {
		return 0;
	}
	return targetIndex > fromIndex ? -source.width : source.width;
}

function showColumnOrder( drag, targetIndex ) {
	drag.targetIndex = targetIndex;
	for ( const column of drag.columns ) {
		const shift = columnShift( drag, column, targetIndex );
		const transform = shift ? `translateX(${ shift }px)` : '';
		for ( const el of column.cells ) {
			el.classList.add( 'cortext-column-reorder-preview' );
			el.style.transform = transform;
		}
	}
}

// The dragged column keeps its place in the table as a dashed outline from
// its header to its last row, with its content hidden.
function markDragSource( drag ) {
	for ( const el of drag.source.cells ) {
		el.classList.add( 'cortext-column-drag-source' );
	}
	sizeDragSource( drag );
}

// The header can stick to the top while the rows scroll under it, so the
// outline is measured again whenever the table moves.
function sizeDragSource( drag ) {
	const { cells, el } = drag.source;
	const top = el.getBoundingClientRect().top;
	const bottom = cells[ cells.length - 1 ].getBoundingClientRect().bottom;
	const height = Math.max( el.offsetHeight, bottom - top );
	el.style.setProperty( '--cortext-column-drop-height', `${ height }px` );
}

function unmarkDragSource( drag ) {
	for ( const el of drag.source.cells ) {
		el.classList.remove( 'cortext-column-drag-source' );
	}
	drag.source.el.style.removeProperty( '--cortext-column-drop-height' );
}

// Puts every cell back where the table renders it, at once.
function clearColumnDrag( drag ) {
	unmarkDragSource( drag );
	for ( const column of drag.columns ) {
		for ( const el of column.cells ) {
			el.classList.remove( 'cortext-column-reorder-preview' );
			el.style.transform = '';
		}
	}
}

// Where the dragged header sits once it lands at `targetIndex`, on screen.
function columnSlotRect( drag, targetIndex ) {
	const { source } = drag;
	const tableLeft = drag.table.getBoundingClientRect().left;
	const { top, height } = source.el.getBoundingClientRect();
	return {
		left:
			tableLeft + source.left + columnShift( drag, source, targetIndex ),
		top,
		width: source.width,
		height,
	};
}

// Calls `onRendered` once the table shows the header cells in `expected`
// order. The check runs from a mutation observer, before the browser paints
// the new order, so the cells can drop their slide in the same frame. If the
// order never shows up, it gives up after the watchdog. Returns a function
// that stops waiting and calls `onRendered` right away.
function whenColumnOrderRenders( wrapper, expected, onRendered ) {
	const ownerWindow = wrapper.ownerDocument.defaultView ?? window;
	let done = false;
	let observer = null;
	let timer = null;
	const finish = () => {
		if ( done ) {
			return;
		}
		done = true;
		observer?.disconnect();
		ownerWindow.clearTimeout( timer );
		onRendered();
	};
	const check = () => {
		const rendered = fieldHeaderElements(
			wrapper.querySelector( TABLE_SELECTOR )
		);
		if ( expected.every( ( el, index ) => rendered[ index ] === el ) ) {
			finish();
		}
	};
	observer = new ownerWindow.MutationObserver( check );
	observer.observe( wrapper, { childList: true, subtree: true } );
	timer = ownerWindow.setTimeout( finish, DROP_WATCHDOG_TIMEOUT );
	return finish;
}

function movedElements( elements, fromIndex, toIndex ) {
	const next = elements.slice();
	const [ moved ] = next.splice( fromIndex, 1 );
	next.splice( toIndex, 0, moved );
	return next;
}

function getDragClientX( event ) {
	const activator = event.activatorEvent;
	if ( typeof activator?.clientX === 'number' ) {
		return activator.clientX + event.delta.x;
	}
	const translated = event.active.rect.current.translated;
	if ( translated ) {
		return translated.left + translated.width / 2;
	}
	return null;
}

function suppressNextClick() {
	const suppressClick = ( clickEvent ) => {
		clickEvent.preventDefault();
		clickEvent.stopPropagation();
		window.removeEventListener( 'click', suppressClick, true );
	};
	window.addEventListener( 'click', suppressClick, true );
	setTimeout( () => {
		window.removeEventListener( 'click', suppressClick, true );
	}, 0 );
}

// A cell copied for the dragged copy, without what ties it to the table: ids,
// the drag and resize handles, the drag marks, and the marker the header
// actions find their headers by (it would mount a second menu in the copy).
function copyCell( cell ) {
	const copy = cell.cloneNode( true );
	copy.querySelectorAll(
		'.cortext-column-drag-handle, .cortext-column-resizer'
	).forEach( ( el ) => el.remove() );
	for ( const el of [ copy, ...copy.querySelectorAll( '[id]' ) ] ) {
		el.removeAttribute( 'id' );
	}
	copy.querySelectorAll( '[data-cortext-field-marker]' ).forEach( ( el ) =>
		el.removeAttribute( 'data-cortext-field-marker' )
	);
	copy.classList.remove(
		'cortext-column-drag-source',
		'cortext-column-reorder-preview'
	);
	copy.style.transform = '';
	return copy;
}

// The dragged copy: the column as it shows on screen, its header and the rows
// in view, copied into a table with the same classes, so the table's styles
// dress it as they dress the column and the copy lands on it without a shift.
// The drag measures the header only, so the rows hang below it. Empty cells
// around each copied cell keep the first- and last-column rules of the
// original.
function ColumnDragCopy( { headerEl, headerBox, rowBoxes = [], onShown } ) {
	const ref = useRef( null );

	useLayoutEffect( () => {
		const host = ref.current;
		if ( ! host || ! headerEl ) {
			return;
		}
		const ownerDocument = host.ownerDocument;
		const create = ( tag ) => ownerDocument.createElement( tag );
		const spacer = ( tag ) => {
			const cell = create( tag );
			cell.hidden = true;
			return cell;
		};
		const copyRow = ( cell, tag, height ) => {
			const row = create( 'tr' );
			row.className = cell.parentElement?.className ?? '';
			row.style.height = `${ height }px`;
			if ( cell.previousElementSibling ) {
				row.appendChild( spacer( tag ) );
			}
			row.appendChild( copyCell( cell ) );
			if ( cell.nextElementSibling ) {
				row.appendChild( spacer( tag ) );
			}
			return row;
		};

		const table = create( 'table' );
		table.className = headerEl.closest( TABLE_SELECTOR )?.className ?? '';
		const header = headerBox ?? headerEl.getBoundingClientRect();
		const thead = create( 'thead' );
		thead.appendChild( copyRow( headerEl, 'th', header.height ) );
		table.appendChild( thead );

		// Only the rows on screen below the header: a row the sticky header
		// covers leaves its visible part as a gap, so the rest line up.
		const viewBottom =
			headerEl.ownerDocument.defaultView?.innerHeight ?? Infinity;
		const tbody = create( 'tbody' );
		let top = header.bottom;
		const addGap = ( height ) => {
			const gap = create( 'tr' );
			gap.style.height = `${ height }px`;
			tbody.appendChild( gap );
		};
		for ( const { el: cell, rect } of rowBoxes ) {
			if ( rect.bottom <= top ) {
				continue;
			}
			if ( rect.top >= viewBottom ) {
				break;
			}
			if ( rect.top < top ) {
				addGap( rect.bottom - top );
			} else {
				if ( rect.top > top ) {
					addGap( rect.top - top );
				}
				tbody.appendChild( copyRow( cell, 'td', rect.height ) );
			}
			top = rect.bottom;
		}
		table.appendChild( tbody );
		host.replaceChildren( table );
		onShown?.();
	}, [ headerEl, headerBox, rowBoxes, onShown ] );

	return (
		<div
			ref={ ref }
			className="cortext-drag-lift cortext-column-drag-copy"
			aria-hidden="true"
		/>
	);
}

function ColumnDragHandle( { cell } ) {
	const data = {
		fieldId: cell.fieldId,
		index: cell.index,
		label: cell.label,
	};
	const {
		attributes,
		listeners,
		setActivatorNodeRef,
		setNodeRef: setDraggableNodeRef,
	} = useDraggable( {
		id: `column:${ cell.fieldId }`,
		data,
		attributes: {
			role: 'button',
			roleDescription: __( 'draggable column', 'cortext' ),
			tabIndex: -1,
		},
	} );

	// The header cell is what's dragged, so the copy takes
	// its full width; the handle, which leaves the resizer free, starts it.
	useLayoutEffect( () => {
		setDraggableNodeRef( cell.el );
	}, [ cell.el, setDraggableNodeRef ] );

	const onClick = useCallback(
		( event ) => {
			event.preventDefault();
			event.stopPropagation();
			// Forward to the visible header button. On custom field
			// columns, Cortext hides DataViews' built-in trigger and
			// portals its own combined dropdown trigger in (same class,
			// later in DOM order); `offsetParent` rules out the hidden
			// one. tech-debt.md#td-dataviews-header-extension-slots.
			const buttons = cell.el.querySelectorAll( HEADER_BUTTON_SELECTOR );
			for ( const btn of buttons ) {
				if ( btn.offsetParent !== null ) {
					btn.click();
					return;
				}
			}
		},
		[ cell.el ]
	);

	return (
		<button
			type="button"
			ref={ setActivatorNodeRef }
			className="cortext-column-drag-handle"
			aria-label={ cell.label }
			{ ...attributes }
			{ ...listeners }
			onClick={ onClick }
		/>
	);
}

function ColumnResizer( { fieldId, fieldType, headerEl, view, onChangeView } ) {
	const cleanupRef = useRef( null );

	useEffect( () => {
		return () => {
			cleanupRef.current?.();
			cleanupRef.current = null;
		};
	}, [] );

	const autoFitColumn = useCallback( () => {
		const nextWidth = getAutoFitColumnWidth( headerEl, fieldType, fieldId );
		applyColumnWidth( headerEl, nextWidth );
		onChangeView( withColumnWidth( view, fieldId, nextWidth, fieldType ) );
	}, [ fieldId, fieldType, headerEl, onChangeView, view ] );

	const onDoubleClick = useCallback(
		( event ) => {
			event.preventDefault();
			event.stopPropagation();
			autoFitColumn();
		},
		[ autoFitColumn ]
	);

	const onPointerDown = useCallback(
		( event ) => {
			if ( event.button !== 0 ) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();

			if ( event.detail >= 2 ) {
				autoFitColumn();
				return;
			}

			const startX = event.clientX;
			const startWidth = getColumnStyleWidth( headerEl );
			const handle = event.currentTarget;
			const activePointerId = event.pointerId;
			const ownerDocument = handle.ownerDocument;
			const minWidth = getMinWidth( fieldType, fieldId );
			// Capture the pointer and listen on the owner document so resizing
			// continues after it leaves the narrow handle or crosses the editor iframe.
			handle.setPointerCapture?.( activePointerId );
			headerEl.classList.add( 'cortext-column-resizing' );
			ownerDocument.body.classList.add( 'cortext-column-resizing' );

			// tech-debt.md#td-dataviews-column-interactions: DataViews doesn't provide a live resize hook, so
			// we mutate the rendered cells during pointer movement and commit
			// the same width into `view.layout.styles` on pointerup.
			// Find every cell in this column so the live drag mutates body
			// `<td>`s alongside the header. Keeping both header and body
			// cells in sync avoids a transient mismatch until React commits
			// the persisted width back through DataViews.
			const bodyCells = getColumnBodyCells( headerEl );
			const col = getColumnElement( headerEl );

			const computeWidth = ( clientX ) => {
				const next = startWidth + ( clientX - startX );
				return Math.max(
					minWidth,
					Math.min( MAX_COLUMN_WIDTH, Math.round( next ) )
				);
			};

			const applyLiveWidth = ( width ) => {
				const px = `${ width }px`;
				setImperativeColumnWidth( col, px, false );
				setImperativeColumnWidth( headerEl, px, true );
				for ( const td of bodyCells ) {
					setImperativeColumnWidth( td, px, true );
				}
			};

			const onPointerMove = ( moveEvent ) => {
				if ( moveEvent.pointerId !== activePointerId ) {
					return;
				}
				// Direct DOM mutation during the drag: the library's render
				// pass writes inline width from `view.layout.styles`, but
				// it isn't running while the pointer is held. Writing
				// `style.width` and `style.maxWidth` here on every cell in
				// the column gives live feedback without churning React
				// state on every frame; the pointerup commit through
				// `onChangeView` lets the next render take over and the
				// inline styles get overwritten by the library's render.
				const nextWidth = computeWidth( moveEvent.clientX );
				applyLiveWidth( nextWidth );
			};

			const onPointerUp = ( upEvent ) => {
				if ( upEvent.pointerId !== activePointerId ) {
					return;
				}
				cleanupRef.current?.();
				cleanupRef.current = null;
				const nextWidth = computeWidth( upEvent.clientX );
				if ( nextWidth === Math.round( startWidth ) ) {
					return;
				}
				onChangeView(
					withColumnWidth( view, fieldId, nextWidth, fieldType )
				);
			};

			ownerDocument.addEventListener( 'pointermove', onPointerMove );
			ownerDocument.addEventListener( 'pointerup', onPointerUp );
			ownerDocument.addEventListener( 'pointercancel', onPointerUp );
			cleanupRef.current = () => {
				ownerDocument.removeEventListener(
					'pointermove',
					onPointerMove
				);
				ownerDocument.removeEventListener( 'pointerup', onPointerUp );
				ownerDocument.removeEventListener(
					'pointercancel',
					onPointerUp
				);
				if ( handle.hasPointerCapture?.( activePointerId ) ) {
					handle.releasePointerCapture?.( activePointerId );
				}
				headerEl.classList.remove( 'cortext-column-resizing' );
				ownerDocument.body.classList.remove(
					'cortext-column-resizing'
				);
			};
		},
		[ autoFitColumn, fieldId, fieldType, headerEl, onChangeView, view ]
	);

	return (
		<div
			className="cortext-column-resizer"
			role="separator"
			aria-orientation="vertical"
			aria-label={ __( 'Resize column', 'cortext' ) }
			onDoubleClick={ onDoubleClick }
			onPointerDown={ onPointerDown }
		/>
	);
}

export default function DataViewColumnInteractions( {
	wrapperRef,
	view,
	fields,
	onChangeView,
} ) {
	const cells = useHeaderCells( wrapperRef, view, fields );
	const [ activeColumn, setActiveColumn ] = useState( null );
	const sensors = useSensors(
		useSensor( PointerSensor, {
			activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
		} )
	);

	useEffect( () => {
		for ( const cell of cells ) {
			const width = view?.layout?.styles?.[ cell.fieldId ]?.width;
			applyColumnWidth( cell.el, width );
		}
	}, [ cells, view ] );

	const viewRef = useRef( view );
	viewRef.current = view;
	const onChangeViewRef = useRef( onChangeView );
	onChangeViewRef.current = onChangeView;
	const cellsRef = useRef( cells );
	cellsRef.current = cells;
	const dragRef = useRef( null );
	// The box the dropped copy slides to.
	const landingRef = useRef( null );
	// Stops waiting for a saved order to render, and lets the cells go.
	const stopWaitingRef = useRef( null );
	const dragBodyRef = useRef( null );
	const getDragBody = useCallback( () => {
		const body = wrapperRef.current?.ownerDocument?.body ?? document.body;
		dragBodyRef.current = body;
		return body;
	}, [ wrapperRef ] );
	const getOwnerWindow = useCallback(
		() => wrapperRef.current?.ownerDocument?.defaultView ?? window,
		[ wrapperRef ]
	);

	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding( {
		getTarget: () => landingRef.current,
	} );

	// Columns by name, for screen readers.
	// Columns by name and place, for screen readers. The place comes from
	// where the column would land, which is what a drop applies.
	const announcedIndexRef = useRef( null );
	const accessibility = useMemo( () => {
		const generic = dragAnnouncements(
			( item ) => item.data?.current?.label
		);
		const label = ( active ) => active.data?.current?.label ?? '';
		const count = () => viewRef.current?.fields?.length ?? 0;
		return {
			announcements: {
				onDragStart: ( event ) => {
					announcedIndexRef.current = dragRef.current?.fromIndex;
					return generic.onDragStart( event );
				},
				onDragOver: () => undefined,
				onDragMove: ( { active } ) => {
					const targetIndex = dragRef.current?.targetIndex;
					if (
						targetIndex === undefined ||
						targetIndex === announcedIndexRef.current
					) {
						return undefined;
					}
					announcedIndexRef.current = targetIndex;
					return sprintf(
						/* translators: 1: column name, 2: position, 3: number of columns */
						__(
							'%1$s would go to position %2$d of %3$d.',
							'cortext'
						),
						label( active ),
						targetIndex + 1,
						count()
					);
				},
				onDragEnd: ( { active } ) => {
					const drag = dragRef.current;
					if ( ! drag || drag.targetIndex === drag.fromIndex ) {
						return generic.onDragEnd( { active, over: null } );
					}
					return sprintf(
						/* translators: 1: column name, 2: position, 3: number of columns */
						__(
							'%1$s was moved to position %2$d of %3$d.',
							'cortext'
						),
						label( active ),
						drag.targetIndex + 1,
						count()
					);
				},
				onDragCancel: generic.onDragCancel,
			},
		};
	}, [] );

	const followPointer = useCallback( ( clientX ) => {
		const drag = dragRef.current;
		if ( ! drag || drag.dropped ) {
			return;
		}
		if ( typeof clientX === 'number' ) {
			drag.clientX = clientX;
		}
		if ( drag.clientX === null ) {
			return;
		}
		const targetIndex = targetIndexAt( drag, drag.clientX );
		if ( targetIndex !== drag.targetIndex ) {
			showColumnOrder( drag, targetIndex );
		}
	}, [] );

	// Marks the dragged column once its copy is on screen, so the header
	// never shows empty without the copy over it.
	const onCopyShown = useCallback( () => {
		const drag = dragRef.current;
		if ( drag && ! drag.dropped ) {
			markDragSource( drag );
		}
	}, [] );

	const endDrag = useCallback(
		( drag ) => {
			getDragBody().classList.remove( 'cortext-column-dragging' );
			setActiveColumn( null );
			if ( ! drag ) {
				return;
			}
			drag.dropped = true;
			drag.table.ownerDocument.removeEventListener(
				'scroll',
				drag.onScroll,
				true
			);
		},
		[ getDragBody ]
	);

	// The dragged column goes back to its place, and the columns it passed
	// slide back with it.
	const returnColumn = useCallback(
		( drag ) => {
			showColumnOrder( drag, drag.fromIndex );
			landingRef.current = columnSlotRect( drag, drag.fromIndex );
			prepareLanding( () => clearColumnDrag( drag ), {
				duration: DROP_RETURN_DURATION,
				ownerWindow: getOwnerWindow(),
			} );
		},
		[ getOwnerWindow, prepareLanding ]
	);

	const onDragStart = useCallback(
		( event ) => {
			finishLanding();
			stopWaitingRef.current?.();
			const drag = captureColumnDrag(
				cellsRef.current,
				event.active.data.current?.index
			);
			dragRef.current = drag;
			if ( drag ) {
				// A table that scrolls moves the outline's bottom edge. The
				// landing place follows from the drag's next move.
				drag.onScroll = () => sizeDragSource( drag );
				drag.table.ownerDocument.addEventListener(
					'scroll',
					drag.onScroll,
					{ capture: true, passive: true }
				);
			}
			getDragBody().classList.add( 'cortext-column-dragging' );
			setActiveColumn(
				drag
					? {
							...event.active.data.current,
							el: drag.source.el,
							box: drag.source.box,
							rowBoxes: drag.source.rowBoxes,
					  }
					: null
			);
		},
		[ finishLanding, getDragBody ]
	);

	const onDragMove = useCallback(
		( event ) => {
			followPointer( getDragClientX( event ) );
		},
		[ followPointer ]
	);

	const onDragEnd = useCallback(
		( event ) => {
			followPointer( getDragClientX( event ) );
			const drag = dragRef.current;
			endDrag( drag );
			suppressNextClick();
			if ( ! drag ) {
				return;
			}
			const { fromIndex, targetIndex } = drag;
			if ( targetIndex === fromIndex ) {
				returnColumn( drag );
				return;
			}

			// The cells stay where the drag put them until the table renders
			// the saved order, which puts them in the same places.
			landingRef.current = columnSlotRect( drag, targetIndex );
			prepareLanding(
				() => {
					unmarkDragSource( drag );
					const wrapper = wrapperRef.current;
					if ( ! wrapper ) {
						clearColumnDrag( drag );
						return;
					}
					const stop = whenColumnOrderRenders(
						wrapper,
						movedElements(
							fieldHeaderElements( drag.table ),
							fromIndex,
							targetIndex
						),
						() => {
							clearColumnDrag( drag );
							if ( stopWaitingRef.current === stop ) {
								stopWaitingRef.current = null;
							}
						}
					);
					stopWaitingRef.current = stop;
					onChangeViewRef.current(
						withColumnOrder(
							viewRef.current,
							fromIndex,
							targetIndex
						)
					);
				},
				{ duration: DROP_MOVE_DURATION, ownerWindow: getOwnerWindow() }
			);
		},
		[
			endDrag,
			followPointer,
			getOwnerWindow,
			prepareLanding,
			returnColumn,
			wrapperRef,
		]
	);

	const onDragCancel = useCallback( () => {
		const drag = dragRef.current;
		endDrag( drag );
		if ( drag ) {
			returnColumn( drag );
		}
	}, [ endDrag, returnColumn ] );

	useEffect( () => {
		return () => {
			stopWaitingRef.current?.();
			( dragBodyRef.current ?? document.body ).classList.remove(
				'cortext-column-dragging',
				'cortext-column-resizing'
			);
			const drag = dragRef.current;
			if ( drag ) {
				drag.table.ownerDocument.removeEventListener(
					'scroll',
					drag.onScroll,
					true
				);
				clearColumnDrag( drag );
			}
		};
	}, [] );

	if ( cells.length === 0 ) {
		return null;
	}

	return (
		<DndContext
			sensors={ sensors }
			accessibility={ accessibility }
			onDragStart={ onDragStart }
			onDragMove={ onDragMove }
			onDragEnd={ onDragEnd }
			onDragCancel={ onDragCancel }
			autoScroll={ false }
		>
			{ cells.map( ( cell ) =>
				createPortal(
					<>
						<ColumnDragHandle cell={ cell } />
						<ColumnResizer
							fieldId={ cell.fieldId }
							fieldType={ cell.fieldType }
							headerEl={ cell.el }
							view={ view }
							onChangeView={ onChangeView }
						/>
					</>,
					cell.el,
					cell.fieldId
				)
			) }
			<DragOverlay dropAnimation={ dropAnimation }>
				{ activeColumn ? (
					<ColumnDragCopy
						headerEl={ activeColumn.el }
						headerBox={ activeColumn.box }
						rowBoxes={ activeColumn.rowBoxes }
						onShown={ onCopyShown }
					/>
				) : null }
			</DragOverlay>
		</DndContext>
	);
}
