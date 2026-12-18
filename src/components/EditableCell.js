import { speak } from '@wordpress/a11y';
import { __, sprintf } from '@wordpress/i18n';
import {
	Button,
	CheckboxControl,
	Dropdown,
	Notice,
	Popover,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalNumberControl as NumberControl,
	TextControl,
	TimePicker,
	ToggleControl,
} from '@wordpress/components';
import { dateI18n, getDate, getSettings } from '@wordpress/date';
import {
	createContext,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { Icon, check, pencil } from '@wordpress/icons';
import { Calendar, RangeCalendar } from '@wordpress/ui';

import MultiselectEdit from './MultiselectEdit';
import Chip from './fields/Chip';
import EditOptionsPopover from './fields/EditOptionsPopover';
import FilesEdit from './fields/FilesEdit';
import FilesPreview, { filesFromValue } from './fields/FilesPreview';
import PersonEdit from './fields/PersonEdit';
import PersonChips, { peopleFromValue } from './fields/PersonChips';
import { resolveFormatColor } from './fields/formatColors';
import { toRecordId } from '../hooks/fieldIds';
import RelationEditor from './relations/RelationEditor';
import { getReadOnlyState } from '../documents/readOnly';
import { formatInSiteTimeZone, siteLocale } from '../utils/siteDate';
import RelationReferences from './relations/RelationReferences';
import { joinDateRange, parseDateRange } from '../utils/dateRange';
import PlaceEditor from './fields/PlaceEditor';
import ValueDescription, {
	useValueDescriptionId,
} from './fields/ValueDescription';
import { parseNumberPropertyValue } from './rowDetailUtils';
import {
	isPlaceValue,
	placeCoordsKey,
	placeMapUrl,
	placeText,
} from '../utils/place';
import { isComposingEvent } from '../utils/keyboard';
import { HANDLES_TAB_ATTRIBUTE } from '../hooks/useClaimEditingKeys';
import { cellInAdjacentRow, focusCell } from '../hooks/useCellGrid';

// tech-debt.md#td-dataviews-inline-editing: DataViews 18 has no inline cell editing in any layout,
// so we mount this component from `field.render` (a display renderer in
// the docs) and treat the click-to-edit + commit/cancel state as our own.
// tech-debt.md#td-rows-not-in-core-data: the save callback comes through context because
// `field.render` only receives `{ item }`, and the view has to patch its own
// rows from the save response.
export const RowMutationContext = createContext( {
	saveRowField: null,
	canEditCells: true,
	layoutType: 'table',
	// `{ rowId, fieldId }` of the cell that should pop into edit mode.
	// Set by the parent when a new row is created (open the title) or
	// when Tab navigation hops between cells.
	editRequest: null,
	clearEditRequest: () => {},
	// Asks the parent to set editRequest to the next/prev editable cell.
	// `direction` is 1 for Tab, -1 for Shift+Tab.
	requestNext: () => {},
	optionOverrides: {},
	updateFieldOptions: () => {},
	formatOverrides: {},
	updateFieldFormat: () => {},
	refreshRows: () => {},
} );

const TEXT_INPUT_TYPES = new Set( [
	'text',
	'email',
	'phone',
	'url',
	'number',
] );
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_PREFIX_PATTERN = /^(\d{4}-\d{2}-\d{2})(?:T|$)/;

export function dateOnlyValue( value ) {
	if ( value === null || value === undefined || value === '' ) {
		return value;
	}
	const text = String( value );
	return DATE_PREFIX_PATTERN.exec( text )?.[ 1 ] ?? text;
}

// A save error floats above its cell, so a row or column that clips its
// content never cuts the message off, and editors that open a dropdown
// below the cell stay uncovered.
function FieldError( { message, anchor } ) {
	if ( ! message ) {
		return null;
	}

	return (
		<Popover
			anchor={ anchor }
			placement="top"
			focusOnMount={ false }
			className="cortext-editable-cell__error-popover"
		>
			<Notice
				className="cortext-editable-cell__error"
				status="error"
				isDismissible={ false }
			>
				{ message }
			</Notice>
		</Popover>
	);
}

// Conservative URL probe: only treat values as links when they parse as
// http(s) URLs. Anything else (relative paths, mailto:, plain strings) is
// rendered as text so we never produce a broken link.
const URL_PATTERN = /^https?:\/\//i;
const NESTED_DISPLAY_INTERACTIVE_SELECTOR =
	'a, button, input, textarea, select, [contenteditable="true"], [role="button"]';
// Links inside a cell (URL, phone, relation chips) handle their own clicks
// and Enter, so they navigate instead of opening the editor.
export const NESTED_LINK_SELECTOR = 'a[href]';
// Everything a cell renders in a collection, editable or not.
export const CELL_SELECTOR = '.cortext-editable-cell, .cortext-cell-checkbox';

// Whether focus went nowhere when an editor closed: to a document's body,
// or to the cell itself. A click on something that takes focus keeps it
// there; a click on empty space counts as focus going nowhere.
function isFocusLostFrom( cell ) {
	const doc = cell.ownerDocument;
	const active = doc.activeElement;
	if ( active && active !== doc.body && ! cell.contains( active ) ) {
		return false;
	}
	// In the editor canvas, popovers render in the parent document.
	const frame = doc.defaultView?.frameElement;
	if ( ! frame ) {
		return true;
	}
	const parentActive = frame.ownerDocument.activeElement;
	return (
		! parentActive ||
		parentActive === frame.ownerDocument.body ||
		parentActive === frame
	);
}

// Clamp decimals to a sane range; Intl.NumberFormat throws above 100.
function clampDecimals( decimals ) {
	const d = Number( decimals );
	if ( ! Number.isFinite( d ) ) {
		return 0;
	}
	return Math.min( 6, Math.max( 0, Math.trunc( d ) ) );
}

// Formats a number value per a stored `number_format` config. Returns
// `String(value)` for non-numeric values so editing partial input ("3.")
// or stale string values doesn't blow up the cell. Only forces a fixed
// decimal count when the user explicitly picks one — otherwise we let
// Intl decide, so a field with no saved format still shows `1.25` as
// `1.25` rather than truncating it to `1`.
export function formatNumberValue( value, format ) {
	const num = typeof value === 'number' ? value : Number( value );
	if ( ! Number.isFinite( num ) ) {
		return String( value );
	}
	const style = format?.style ?? 'plain';
	const hasDecimals =
		format?.decimals !== undefined && format?.decimals !== null;
	const fractionOpts = hasDecimals
		? {
				minimumFractionDigits: clampDecimals( format.decimals ),
				maximumFractionDigits: clampDecimals( format.decimals ),
		  }
		: {};
	const locale = siteLocale();
	try {
		if ( style === 'percent' ) {
			return new Intl.NumberFormat( locale, {
				style: 'percent',
				...fractionOpts,
			} ).format( num );
		}
		if ( style === 'currency' ) {
			return new Intl.NumberFormat( locale, {
				style: 'currency',
				currency: format?.currency || 'USD',
				...fractionOpts,
			} ).format( num );
		}
		return new Intl.NumberFormat( locale, {
			useGrouping: style === 'comma',
			...fractionOpts,
		} ).format( num );
	} catch {
		return String( num );
	}
}

// Formats a date / datetime value per a stored `date_format` config.
// Returns `String(value)` for unparseable input so the cell still shows
// something rather than going blank on bad data.
function dateFormatLocale( format ) {
	const style = format?.style ?? 'locale';
	if ( style === 'us' ) {
		return 'en-US';
	}
	if ( style === 'eu' ) {
		return 'en-GB';
	}
	return siteLocale();
}

export function formatDateValue( value, type, format ) {
	const showTime = format?.time ?? type === 'datetime';
	const hour12 = format?.hour12 ?? true;
	const locale = dateFormatLocale( format );

	// Date-only input (YYYY-MM-DD) builds a local-midnight Date so the
	// calendar day is preserved across time zones. The default `Date`
	// parser would treat it as UTC and shift the day west of GMT.
	if ( type === 'date' ) {
		const match = DATE_ONLY_PATTERN.exec( String( value ) );
		if ( match ) {
			const [ , y, m, d ] = match;
			const date = new Date( Number( y ), Number( m ) - 1, Number( d ) );
			return new Intl.DateTimeFormat( locale, {
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
			} ).format( date );
		}
	}

	// Datetimes are moments shown on the site's clock, like WordPress
	// post dates. `getDate` reads text without an offset in the site's
	// time zone.
	const moment = getDate( String( value ) );
	if ( Number.isNaN( moment.getTime() ) ) {
		return String( value );
	}

	const options = {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	};
	if ( showTime ) {
		options.hour = '2-digit';
		options.minute = '2-digit';
		options.hour12 = hour12;
	}
	return formatInSiteTimeZone( moment, options, locale );
}

// Formats a start and an optional end, collapsing to one date when the
// two read the same. A range with times inside one day names the day once,
// like a meeting from 10:00 AM to 11:00 AM.
export function formatDateRangeValue( start, end, type, format ) {
	const from = start ? formatDateValue( start, type, format ) : '';
	const to = end ? formatDateValue( end, type, format ) : '';
	if ( ! from || ! to || from === to ) {
		return from || to;
	}
	const showTime = format?.time ?? type === 'datetime';
	const dayOnly = { ...format, time: false };
	if (
		showTime &&
		formatDateValue( start, type, dayOnly ) ===
			formatDateValue( end, type, dayOnly )
	) {
		const endTime = formatInSiteTimeZone(
			getDate( String( end ) ),
			{
				hour: '2-digit',
				minute: '2-digit',
				hour12: format?.hour12 ?? true,
			},
			dateFormatLocale( format )
		);
		return `${ from } - ${ endTime }`;
	}
	return `${ from } - ${ to }`;
}

// Maps a numeric value to a 0..1 fill ratio for the bar/ring visuals.
// Percent fields are treated as 0..1 directly; everything else is
// divided by `format.divideBy` (default 100). Out-of-range values clamp,
// so a value beyond the configured max simply pegs the visual at full.
function fillRatio( value, format ) {
	const num = typeof value === 'number' ? value : Number( value );
	if ( ! Number.isFinite( num ) ) {
		return 0;
	}
	if ( format?.style === 'percent' ) {
		return Math.min( 1, Math.max( 0, num ) );
	}
	const divisor = Number( format?.divideBy );
	const safeDivisor =
		Number.isFinite( divisor ) && divisor > 0 ? divisor : 100;
	return Math.min( 1, Math.max( 0, num / safeDivisor ) );
}

function fillStyle( format ) {
	const hex = resolveFormatColor( format?.color );
	return hex ? { background: hex } : undefined;
}

function strokeStyle( format ) {
	const hex = resolveFormatColor( format?.color );
	return hex ? { stroke: hex } : undefined;
}

function NumberBar( { value, format, text } ) {
	const ratio = fillRatio( value, format );
	const showNumber = format?.showNumber !== false;
	return (
		<span className="cortext-cell-bar" title={ text }>
			<span className="cortext-cell-bar__track">
				<span
					className="cortext-cell-bar__fill"
					style={ {
						width: `${ ratio * 100 }%`,
						...fillStyle( format ),
					} }
				/>
			</span>
			{ showNumber ? (
				<span className="cortext-cell-bar__label">{ text }</span>
			) : null }
		</span>
	);
}

function NumberRing( { value, format, text } ) {
	const ratio = fillRatio( value, format );
	const showNumber = format?.showNumber !== false;
	const circumference = 2 * Math.PI * 7;
	return (
		<span className="cortext-cell-ring" title={ text }>
			<svg
				className="cortext-cell-ring__svg"
				viewBox="0 0 20 20"
				aria-hidden="true"
			>
				<circle
					cx="10"
					cy="10"
					r="7"
					fill="none"
					strokeWidth="2.5"
					className="cortext-cell-ring__track"
				/>
				<circle
					cx="10"
					cy="10"
					r="7"
					fill="none"
					strokeWidth="2.5"
					className="cortext-cell-ring__fill"
					style={ strokeStyle( format ) }
					strokeDasharray={ circumference }
					strokeDashoffset={ circumference * ( 1 - ratio ) }
					transform="rotate(-90 10 10)"
				/>
			</svg>
			{ showNumber ? (
				<span className="cortext-cell-ring__label">{ text }</span>
			) : null }
		</span>
	);
}

// Keep the first render after a text→select or text→multiselect change in
// sync with the server: the field type may update before the row data refetches.
function splitTokens( value ) {
	return String( value )
		.split( /[\n,;]/ )
		.map( ( token ) => token.trim() )
		.filter( Boolean );
}

// Returns either '' (empty cell) or a renderable value (string or JSX).
// `display === ''` is the consumer's empty-cell signal — see CellShell's
// `isEmpty` prop. Non-empty values may be JSX (anchor for url, icon for
// checkbox, chip(s) for select / multiselect).
//
// Third arg is a bag of optional rendering hints: `elements` for select
// chips, `format` for number / date config, `linkFiles` to make files open
// in a new tab, `coords` for the row's place coordinates.
export function formatDisplay( value, type, options = {} ) {
	const { elements, format, linkFiles = false, coords } = options;
	if ( value === null || value === undefined || value === '' ) {
		return '';
	}

	if ( type === 'rollup-date-range' ) {
		if ( ! value || typeof value !== 'object' ) {
			return '';
		}
		const dateType =
			format?.rollup_target_type === 'datetime' ? 'datetime' : 'date';
		return formatDateRangeValue( value.start, value.end, dateType, format );
	}

	if ( type === 'unique_id' ) {
		const prefix = format?.id_prefix ?? '';
		return prefix ? `${ prefix }-${ value }` : String( value );
	}

	if ( type === 'checkbox' ) {
		// `false` is a meaningful value but renders as a blank cell.
		// Reaching this branch is rare in practice (interactive checkbox
		// cells skip formatDisplay entirely; this only fires for read-only
		// checkbox columns).
		if ( ! value ) {
			return '';
		}
		return <Icon icon={ check } className="cortext-cell-check" />;
	}

	if ( type === 'phone' ) {
		const text = String( value ).trim();
		const dialable = text.replace( /[^\d+]/g, '' );
		if ( ! /\d/.test( dialable ) ) {
			return text;
		}
		return (
			<a
				href={ `tel:${ dialable }` }
				className="cortext-cell-link"
				onClick={ ( event ) => event.stopPropagation() }
			>
				{ text }
			</a>
		);
	}

	if ( type === 'url' ) {
		const text = String( value ).trim();
		if ( ! URL_PATTERN.test( text ) ) {
			return text;
		}
		return (
			<a
				href={ text }
				target="_blank"
				rel="noopener noreferrer"
				className="cortext-cell-link"
				onClick={ ( event ) => event.stopPropagation() }
			>
				{ text }
			</a>
		);
	}

	if ( type === 'place' ) {
		const text = String( placeText( value ) ).trim();
		if ( text === '' ) {
			return '';
		}
		return (
			<a
				href={ placeMapUrl(
					text,
					isPlaceValue( value ) ? value.coords : coords
				) }
				target="_blank"
				rel="noopener noreferrer"
				className="cortext-cell-link"
				onClick={ ( event ) => event.stopPropagation() }
			>
				{ text }
			</a>
		);
	}

	if ( type === 'select' ) {
		let single = Array.isArray( value ) ? value[ 0 ] : value;
		if ( single === null || single === undefined || single === '' ) {
			return '';
		}
		// The field type can update before the row refetches. If the raw text
		// is not an option yet, show the first split token for now.
		if (
			typeof single === 'string' &&
			elements?.length &&
			! elements.some( ( e ) => e.value === single ) &&
			/[\n,;]/.test( single )
		) {
			const tokens = splitTokens( single );
			if ( tokens.length > 0 ) {
				single = tokens[ 0 ];
			}
		}
		const element = elements?.find( ( e ) => e.value === single );
		return (
			<Chip
				label={ element?.label ?? String( single ) }
				color={ element?.color }
				group={ element?.group }
				statusIcon={ element?.icon }
			/>
		);
	}

	if ( type === 'multiselect' ) {
		let list;
		if ( Array.isArray( value ) ) {
			list = value;
		} else if (
			typeof value === 'string' &&
			/[\n,;]/.test( value ) &&
			elements?.length &&
			! elements.some( ( e ) => e.value === value )
		) {
			// Same early-render case as select, but multi-select keeps every
			// split token.
			list = splitTokens( value );
		} else {
			list = [ value ];
		}
		const populated = list.filter(
			( v ) => v !== null && v !== undefined && v !== ''
		);
		if ( populated.length === 0 ) {
			return '';
		}
		return (
			<span className="cortext-chips">
				{ populated.map( ( v ) => {
					const element = elements?.find( ( e ) => e.value === v );
					return (
						<Chip
							key={ v }
							label={ element?.label ?? String( v ) }
							color={ element?.color }
						/>
					);
				} ) }
			</span>
		);
	}

	if ( type === 'files' ) {
		const files = filesFromValue( value );
		return files.length > 0 ? (
			<FilesPreview files={ files } linked={ linkFiles } />
		) : (
			''
		);
	}

	if ( type === 'person' ) {
		const people = peopleFromValue( value );
		return people.length > 0 ? <PersonChips people={ people } /> : '';
	}

	if ( type === 'relation' ) {
		const refs = Array.isArray( value ) ? value : [ value ];
		const hasReference = refs.some( ( ref ) => ref && ref.id );
		if ( ! hasReference ) {
			return '';
		}
		return <RelationReferences value={ value } />;
	}

	if ( type === 'date' || type === 'datetime' ) {
		const formatOne = ( item ) => {
			const range = parseDateRange( item );
			return range
				? formatDateRangeValue( range.start, range.end, type, format )
				: formatDateValue( item, type, format );
		};
		if ( Array.isArray( value ) ) {
			return value.map( formatOne ).filter( Boolean ).join( ', ' );
		}
		return formatOne( value );
	}

	if ( type === 'number' ) {
		if ( Array.isArray( value ) ) {
			return value
				.map( ( item ) => formatNumberValue( item, format ) )
				.filter( Boolean )
				.join( ', ' );
		}
		const text = formatNumberValue( value, format );
		if ( format?.display === 'bar' ) {
			return (
				<NumberBar value={ value } format={ format } text={ text } />
			);
		}
		if ( format?.display === 'ring' ) {
			return (
				<NumberRing value={ value } format={ format } text={ text } />
			);
		}
		return text;
	}

	if ( Array.isArray( value ) ) {
		return value
			.filter(
				( item ) => item !== null && item !== undefined && item !== ''
			)
			.map( ( item ) => String( item ) )
			.join( ', ' );
	}
	return String( value );
}

// Plain-text content gets the ellipsis wrapper so narrow columns truncate
// cleanly. JSX content (chips, links, icons) carries its own truncation/wrap
// rules and renders directly: `white-space: nowrap` above `flex-wrap: wrap`
// chips made multiselect cells overflow into adjacent columns.
function CellContent( { children, id } ) {
	return (
		<span id={ id } className="cortext-editable-cell__content">
			{ typeof children === 'string' ? (
				<span className="cortext-editable-cell__display">
					{ children }
				</span>
			) : (
				children
			) }
		</span>
	);
}

function isNestedLink( event ) {
	const link = event.target?.closest?.( NESTED_LINK_SELECTOR );
	return (
		!! link &&
		link !== event.currentTarget &&
		event.currentTarget.contains( link )
	);
}

// What typing on a table cell can start editing, as in a spreadsheet: any
// text, or a digit for a number. Other cells open with Enter or F2.
function typeToEditKind( fieldType, layoutType ) {
	if ( layoutType !== 'table' ) {
		return null;
	}
	if ( fieldType === 'number' ) {
		return 'number';
	}
	return TEXT_INPUT_TYPES.has( fieldType ) || fieldType === 'title'
		? 'text'
		: null;
}

// Whether a key press types a character that starts editing a cell.
function isTypingKey( event, kind ) {
	if (
		! kind ||
		event.key.length !== 1 ||
		event.key === ' ' ||
		event.ctrlKey ||
		event.metaKey ||
		event.altKey ||
		isComposingEvent( event )
	) {
		return false;
	}
	// A number input drops a lone "-" or "." set before the rest of the
	// number, so a number starts on a digit.
	return kind === 'text' || /\d/.test( event.key );
}

function CellShell( {
	children,
	onActivate,
	onTab,
	ariaLabel,
	className,
	disabled,
	typeToEdit = null,
} ) {
	const valueId = useValueDescriptionId();
	const activateFromNestedInteractive = ( event ) => {
		if ( disabled || isNestedLink( event ) ) {
			return;
		}
		const target = event.target;
		const nestedInteractive = target?.closest?.(
			NESTED_DISPLAY_INTERACTIVE_SELECTOR
		);
		if (
			! nestedInteractive ||
			nestedInteractive === event.currentTarget ||
			! event.currentTarget.contains( nestedInteractive )
		) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		onActivate();
	};
	return (
		<div
			role={ disabled ? undefined : 'button' }
			tabIndex={ disabled ? -1 : 0 }
			className={ className }
			onClickCapture={ activateFromNestedInteractive }
			onClick={ disabled ? undefined : () => onActivate() }
			onKeyDownCapture={
				disabled
					? undefined
					: ( event ) => {
							if ( event.key === 'Enter' || event.key === ' ' ) {
								activateFromNestedInteractive( event );
							}
					  }
			}
			onKeyDown={
				disabled
					? undefined
					: ( event ) => {
							if (
								event.key === 'Enter' &&
								isNestedLink( event )
							) {
								return;
							}
							if (
								event.key === 'Enter' ||
								event.key === ' ' ||
								event.key === 'F2'
							) {
								event.preventDefault();
								onActivate();
							} else if (
								event.key === 'Tab' &&
								! event.ctrlKey &&
								! event.metaKey &&
								! event.altKey &&
								// At the table's edge there is no next value,
								// so Tab moves on as usual.
								onTab?.( event.shiftKey ? -1 : 1 )
							) {
								event.preventDefault();
							} else if ( isTypingKey( event, typeToEdit ) ) {
								event.preventDefault();
								onActivate( event.key );
							}
					  }
			}
			aria-label={ ariaLabel }
			aria-describedby={
				! disabled && children !== '' ? valueId : undefined
			}
			aria-hidden={ disabled }
		>
			<CellContent id={ valueId }>{ children }</CellContent>
			{ ! disabled && (
				<Icon
					className="cortext-editable-cell__edit-indicator"
					icon={ pencil }
					size={ 14 }
					aria-hidden="true"
				/>
			) }
		</div>
	);
}

function inputTypeFor( type ) {
	if ( type === 'email' ) {
		return 'email';
	}
	if ( type === 'url' ) {
		return 'url';
	}
	if ( type === 'phone' ) {
		return 'tel';
	}
	return 'text';
}

function TextLikeEditor( {
	value,
	type,
	onCommit,
	onCancel,
	onError,
	onTab,
	shouldAutoFocus,
	initialText,
	label,
	compact = false,
} ) {
	// Typing on the cell starts the edit with what was typed.
	const [ local, setLocal ] = useState( initialText ?? value ?? '' );
	const inputRef = useRef( null );

	useEffect( () => {
		const input = inputRef.current;
		if ( ! shouldAutoFocus || ! input ) {
			return;
		}
		input.focus?.();
		if ( initialText === undefined ) {
			input.select?.();
			return;
		}
		// Keep typing after the first character. Number inputs have no
		// caret to place.
		try {
			input.setSelectionRange?.( input.value.length, input.value.length );
		} catch {}
		// Only the first focus counts; `initialText` doesn't change.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ shouldAutoFocus ] );

	// `commit` returns something truthy (or a promise of it) only when the
	// value persisted, so the keyboard handler can chase Tab to the next
	// cell once the current one saved. A number that doesn't parse stays
	// in the input with an error instead of saving, which would empty the
	// stored value.
	const commit = ( options ) => {
		// An untouched number goes through as stored: one that prints in
		// exponent form, like 1e-7, wouldn't parse as typed text.
		if ( type !== 'number' || local === value ) {
			return onCommit( local, options );
		}
		const parsed = parseNumberPropertyValue( String( local ).trim() );
		if ( ! parsed.valid || ! parsed.complete ) {
			onError(
				__(
					"Couldn't save this number. Use digits and a dot for decimals, like 1.5.",
					'cortext'
				)
			);
			return false;
		}
		return onCommit( parsed.value, options );
	};

	const handleKeyDown = async ( event ) => {
		if ( isComposingEvent( event ) ) {
			return;
		}
		if ( event.key === 'Enter' ) {
			event.preventDefault();
			// In a table, Enter saves and moves to the row below.
			await commit( { moveDown: true } );
		} else if ( event.key === 'Escape' ) {
			event.preventDefault();
			onCancel();
		} else if ( event.key === 'Tab' && onTab ) {
			event.preventDefault();
			const direction = event.shiftKey ? -1 : 1;
			const ok = await commit();
			if ( ok ) {
				onTab( direction );
			}
		}
	};

	// The editor's Tab handler opens the next cell.
	const tabProps = onTab ? { [ HANDLES_TAB_ATTRIBUTE ]: '' } : {};

	if ( type === 'number' ) {
		if ( compact ) {
			return (
				<input
					ref={ inputRef }
					className="cortext-editable-cell__compact-input"
					type="text"
					inputMode="decimal"
					value={ local ?? '' }
					onChange={ ( event ) => setLocal( event.target.value ) }
					onBlur={ () => commit() }
					onKeyDown={ handleKeyDown }
					{ ...tabProps }
					aria-label={ label }
				/>
			);
		}

		// `spinControls="none"` drops both NumberControl's custom spin
		// buttons (the default "custom" mode renders them as a suffix
		// inside the input, which widens the cell on focus) and the
		// browser's native arrows. Keyboard arrow keys still work.
		return (
			<NumberControl
				ref={ inputRef }
				value={ local ?? '' }
				onChange={ ( next ) => setLocal( next ?? '' ) }
				onBlur={ () => commit() }
				onKeyDown={ handleKeyDown }
				{ ...tabProps }
				spinControls="none"
				label={ label }
				hideLabelFromVision
			/>
		);
	}

	if ( compact ) {
		return (
			<input
				ref={ inputRef }
				className="cortext-editable-cell__compact-input"
				value={ local ?? '' }
				onChange={ ( event ) => setLocal( event.target.value ) }
				onBlur={ () => commit() }
				onKeyDown={ handleKeyDown }
				{ ...tabProps }
				type={ inputTypeFor( type ) }
				aria-label={ label }
			/>
		);
	}

	return (
		<TextControl
			ref={ inputRef }
			value={ local ?? '' }
			onChange={ setLocal }
			onBlur={ () => commit() }
			onKeyDown={ handleKeyDown }
			{ ...tabProps }
			type={ inputTypeFor( type ) }
			label={ label }
			hideLabelFromVision
			__nextHasNoMarginBottom
		/>
	);
}

// Cell-side select editor: a button trigger plus a controlled `Popover`
// hosting the unified `EditOptionsPopover` in pick mode. We use a
// controlled Popover (rather than `Dropdown`) so the editor's lifetime
// is owned by the cell's `isEditing` flag — option mutations cause the
// entity store to refetch and re-render the cell, and `Dropdown`'s
// outside-click heuristics could close everything mid-interaction
// (creating an option, picking a color in the per-option submenu).
// `Popover` here lets the parent unmount it explicitly when editing
// ends, while still closing on outside click + Escape via `onClose`.
export function SelectEditor( {
	value,
	elements,
	onCommit,
	onOptionsSaved,
	onRowsChanged,
	onRequestClose,
	onCancel,
	onTab,
	recordId,
	label,
	defaultOpen = true,
	triggerClassName = 'cortext-select-edit__toggle',
	placeholder = __( 'Select…', 'cortext' ),
	popoverVariant = 'default',
} ) {
	const [ anchor, setAnchor ] = useState( null );
	const [ isOpen, setIsOpen ] = useState( defaultOpen );
	const valueId = useValueDescriptionId();
	const items = useMemo( () => elements ?? [], [ elements ] );
	const labelFor = useMemo( () => {
		const map = new Map( items.map( ( e ) => [ e.value, e.label ] ) );
		return ( v ) => map.get( v ) ?? v;
	}, [ items ] );

	const hasValue = value !== null && value !== undefined && value !== '';
	const currentChip = hasValue
		? items.find( ( e ) => e.value === value )
		: null;
	const triggerContent = hasValue ? (
		<Chip
			label={ currentChip?.label ?? labelFor( value ) }
			color={ currentChip?.color }
			group={ currentChip?.group }
			statusIcon={ currentChip?.icon }
		/>
	) : (
		<span className="cortext-select-edit__placeholder">
			{ placeholder }
		</span>
	);

	const close = () => {
		setIsOpen( false );
		onCancel?.();
	};

	const handleTriggerKeyDown = ( event ) => {
		if ( event.key === 'Tab' && onTab ) {
			event.preventDefault();
			onTab( event.shiftKey ? -1 : 1 );
		}
	};

	return (
		<>
			<Button
				ref={ setAnchor }
				variant="tertiary"
				className={ triggerClassName }
				onClick={ () => setIsOpen( true ) }
				onKeyDown={ handleTriggerKeyDown }
				{ ...( onTab ? { [ HANDLES_TAB_ATTRIBUTE ]: '' } : {} ) }
				aria-expanded={ isOpen }
				aria-label={ label }
				aria-describedby={ valueId }
			>
				<ValueDescription id={ valueId }>
					{ triggerContent }
				</ValueDescription>
			</Button>
			{ isOpen && anchor ? (
				<Popover
					anchor={ anchor }
					placement="bottom-start"
					onClose={ close }
					// The search field, not the current value's remove button,
					// so Enter can't clear the value by accident.
					focusOnMount="firstInputElement"
				>
					<EditOptionsPopover
						recordId={ recordId }
						fieldType="select"
						initialOptions={ items }
						value={ value }
						variant={ popoverVariant }
						onOptionsSaved={ onOptionsSaved }
						onRowsChanged={ onRowsChanged }
						onRequestClose={ onRequestClose }
						onPick={ async ( next ) => {
							if ( await onCommit( next ) ) {
								close();
							}
						} }
					/>
				</Popover>
			) : null }
		</>
	);
}

export function DateEditor( {
	value,
	type,
	format,
	onCommit,
	onCancel,
	label,
	defaultOpen = true,
	triggerClassName = 'cortext-date-edit__toggle',
	emptyLabel = __( 'Pick a date…', 'cortext' ),
	contentClassName = 'cortext-editable-cell__date',
	closeOnCommit = true,
} ) {
	const valueId = useValueDescriptionId();
	return (
		<Dropdown
			defaultOpen={ defaultOpen }
			onToggle={ ( willOpen ) => ! willOpen && onCancel?.() }
			// The calendar focuses the chosen day itself. "firstElement"
			// would move focus to the end date toggle right after.
			focusOnMount
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					variant="tertiary"
					className={ triggerClassName }
					onClick={ onToggle }
					aria-expanded={ isOpen }
					aria-label={ label }
					aria-describedby={ valueId }
				>
					<ValueDescription id={ valueId }>
						{ value
							? formatDisplay( value, type, { format } )
							: emptyLabel }
					</ValueDescription>
				</Button>
			) }
			renderContent={ ( { onClose } ) => (
				<div className={ contentClassName }>
					<DateRangePicker
						value={ value }
						type={ type }
						format={ format }
						label={ label }
						onCommit={ onCommit }
						onClose={ closeOnCommit ? onClose : undefined }
					/>
				</div>
			) }
		/>
	);
}

const OFFSET_PATTERN = /(?:z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;
const pad2 = ( number ) => String( number ).padStart( 2, '0' );

// A value's day (`YYYY-MM-DD`) and, for datetimes, its time (`HH:mm`) on the
// site's clock. Stored datetimes are moments in UTC; a just-picked one has no
// offset yet and is already on the site's clock.
function siteParts( value, type ) {
	if ( ! value ) {
		return null;
	}
	if ( type === 'date' ) {
		return DATE_ONLY_PATTERN.test( value )
			? { day: value, time: null }
			: null;
	}
	if ( ! OFFSET_PATTERN.test( value ) ) {
		const match = NAIVE_DATETIME_PATTERN.exec( value );
		return match
			? { day: match[ 1 ], time: `${ match[ 2 ] }:${ match[ 3 ] }` }
			: null;
	}
	const moment = getDate( value );
	if ( Number.isNaN( moment.getTime() ) ) {
		return null;
	}
	return {
		day: dateI18n( 'Y-m-d', value ),
		time: dateI18n( 'H:i', value ),
	};
}

// The calendar works with local `Date`s; only the day matters to it.
function dayToDate( day ) {
	const [ y, m, d ] = day.split( '-' ).map( Number );
	return new Date( y, m - 1, d );
}

function dateToDay( date ) {
	return `${ date.getFullYear() }-${ pad2( date.getMonth() + 1 ) }-${ pad2(
		date.getDate()
	) }`;
}

// A date is saved as its day; a datetime as a time on the site's clock with
// no offset, which the server stores as a moment in UTC.
function partsToValue( day, time, type ) {
	return type === 'date' ? day : `${ day }T${ time ?? '00:00' }:00`;
}

// One calendar, or a range calendar once "End date" is on. A single date
// closes on pick; a range and a time stay open so every part can be set.
function DateRangePicker( { value, type, format, label, onCommit, onClose } ) {
	const range = parseDateRange( value );
	const start = siteParts( range?.start, type );
	const end = siteParts( range?.end, type );
	const withTime = type === 'datetime';
	const [ hasEnd, setHasEnd ] = useState( Boolean( end ) );
	// The time for a datetime that has no day yet, used once a day is picked.
	const [ pendingTime, setPendingTime ] = useState( () =>
		dateI18n( 'H:i', new Date() )
	);
	const startTime = start?.time ?? pendingTime;
	// Same for the end of a range that has no end day yet.
	const [ pendingEndTime, setPendingEndTime ] = useState( null );
	const endTime = end?.time ?? pendingEndTime ?? startTime;
	// The first click of a range sets its start; it waits here for the end.
	const [ draft, setDraft ] = useState( null );
	const [ month, setMonth ] = useState( () =>
		start ? dayToDate( start.day ) : new Date()
	);
	const weekStartsOn = getSettings()?.l10n?.startOfWeek;
	const locale = siteLocale();
	const is12Hour = format?.hour12 ?? true;
	// Opening the picker focuses the chosen day, or today. Turning the end
	// date on or off later swaps the calendar but leaves focus on the
	// toggle.
	const isOpeningRef = useRef( true );
	useEffect( () => {
		isOpeningRef.current = false;
	}, [] );

	const commit = ( from, to, keepOpen = true ) =>
		onCommit(
			joinDateRange(
				partsToValue( from.day, from.time, type ),
				to ? partsToValue( to.day, to.time, type ) : null
			),
			{ keepOpen }
		);

	const pickDay = async ( date ) => {
		if ( ! date ) {
			return;
		}
		const next = { day: dateToDay( date ), time: startTime };
		// A time may still need setting, so only a plain date closes.
		const didSave = await commit( next, null, withTime );
		if ( didSave && ! withTime ) {
			onClose?.();
		}
	};

	// A date without an end takes the clicked day as its end. Once a range
	// has both ends, the calendar starts a new one on the clicked day and the
	// following click closes it.
	const pickRange = async ( next ) => {
		if ( ! next?.from || ! next?.to ) {
			setDraft( next?.from ? next : null );
			return;
		}
		setDraft( null );
		await commit(
			{ day: dateToDay( next.from ), time: startTime },
			{
				day: dateToDay( next.to ),
				time: endTime,
			}
		);
	};

	const setTime = async ( edge, { hours, minutes } ) => {
		const time = `${ pad2( hours ) }:${ pad2( minutes ) }`;
		if ( edge === 'end' ) {
			if ( end ) {
				await commit( start, { ...end, time } );
			} else {
				setPendingEndTime( time );
			}
		} else if ( start ) {
			await commit( { ...start, time }, end );
		} else {
			setPendingTime( time );
		}
	};

	const toggleEnd = async ( next ) => {
		setHasEnd( next );
		setDraft( null );
		if ( ! next && end ) {
			await commit( start, null );
		}
	};

	const timeValue = ( parts ) => {
		const [ hours, minutes ] = ( parts?.time ?? '00:00' )
			.split( ':' )
			.map( Number );
		return { hours, minutes };
	};

	let rangeValue = null;
	if ( draft ) {
		rangeValue = draft;
	} else if ( start ) {
		rangeValue = {
			from: dayToDate( start.day ),
			to: end ? dayToDate( end.day ) : undefined,
		};
	}

	return (
		<div className="cortext-date-range">
			<div className="cortext-date-range__controls">
				<ToggleControl
					__nextHasNoMarginBottom
					label={ __( 'End date', 'cortext' ) }
					checked={ hasEnd }
					onChange={ toggleEnd }
				/>
			</div>
			<div className="cortext-date-range__calendar">
				{ hasEnd ? (
					<RangeCalendar
						value={ rangeValue }
						onValueChange={ pickRange }
						month={ month }
						onMonthChange={ setMonth }
						weekStartsOn={ weekStartsOn }
						locale={ locale }
						aria-label={ label }
						autoFocus={ isOpeningRef.current } // eslint-disable-line jsx-a11y/no-autofocus
					/>
				) : (
					<Calendar
						value={ start ? dayToDate( start.day ) : null }
						onValueChange={ pickDay }
						month={ month }
						onMonthChange={ setMonth }
						weekStartsOn={ weekStartsOn }
						locale={ locale }
						aria-label={ label }
						autoFocus={ isOpeningRef.current } // eslint-disable-line jsx-a11y/no-autofocus
					/>
				) }
			</div>
			{ withTime ? (
				<div className="cortext-date-range__times">
					<TimePicker.TimeInput
						label={
							hasEnd
								? __( 'Start time', 'cortext' )
								: __( 'Time', 'cortext' )
						}
						value={ timeValue( start ?? { time: startTime } ) }
						is12Hour={ is12Hour }
						onChange={ ( next ) => setTime( 'start', next ) }
					/>
					{ hasEnd ? (
						<TimePicker.TimeInput
							label={ __( 'End time', 'cortext' ) }
							value={ timeValue( { time: endTime } ) }
							is12Hour={ is12Hour }
							onChange={ ( next ) => setTime( 'end', next ) }
						/>
					) : null }
				</div>
			) : null }
		</div>
	);
}

export default function EditableCell( {
	item,
	fieldId,
	fieldType,
	elements,
	format,
	relation,
	label,
	getValue,
	readOnly: isFieldReadOnly = false,
} ) {
	const {
		saveRowField,
		canEditCells,
		editRequest,
		clearEditRequest,
		requestNext,
		layoutType,
		optionOverrides,
		updateFieldOptions,
		formatOverrides,
		refreshRows,
	} = useContext( RowMutationContext );
	const [ isEditing, setIsEditing ] = useState( false );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const checkboxRef = useRef( null );
	const cellRef = useRef( null );
	// Counts editor closes, so a save can tell its editor is gone.
	const editorSessionRef = useRef( 0 );

	// A checkbox has no editor to close, so its save error goes away on a
	// click outside the checkbox and its message, or on Escape.
	useEffect( () => {
		const wrapper = checkboxRef.current;
		if ( ! error || ! wrapper ) {
			return;
		}
		// In the editor canvas, the rest of the screen is the parent document.
		const docs = [
			wrapper.ownerDocument,
			wrapper.ownerDocument.defaultView?.frameElement?.ownerDocument,
		].filter( Boolean );
		const dismissOnOutsidePointer = ( event ) => {
			if (
				! wrapper.contains( event.target ) &&
				! event.target.closest?.(
					'.cortext-editable-cell__error-popover'
				)
			) {
				setError( null );
			}
		};
		const dismissOnEscape = ( event ) => {
			if ( event.key === 'Escape' ) {
				setError( null );
			}
		};
		docs.forEach( ( doc ) => {
			doc.addEventListener( 'pointerdown', dismissOnOutsidePointer );
			doc.addEventListener( 'keydown', dismissOnEscape );
		} );
		return () => {
			docs.forEach( ( doc ) => {
				doc.removeEventListener(
					'pointerdown',
					dismissOnOutsidePointer
				);
				doc.removeEventListener( 'keydown', dismissOnEscape );
			} );
		};
	}, [ error ] );

	// Locked, archived and trashed rows render their values read-only.
	const isRowReadOnly = getReadOnlyState( item ) !== null;
	const readOnly = isFieldReadOnly || isRowReadOnly;
	const rowId = item?.id;
	const value = getValue
		? getValue( { item } )
		: item?.meta?.[ fieldId ] ?? null;
	const effectiveElements = optionOverrides?.[ fieldId ] ?? elements;
	const effectiveFormat =
		formatOverrides?.[ fieldId ] !== undefined
			? formatOverrides[ fieldId ]
			: format;
	const display = formatDisplay( value, fieldType, {
		elements: effectiveElements,
		format: effectiveFormat,
		relation,
		coords:
			fieldType === 'place'
				? item?.meta?.[ placeCoordsKey( fieldId ) ]
				: undefined,
	} );
	const isListLayout = layoutType === 'list';

	// Open this cell when the parent targets it via editRequest (a new row's
	// title), or only focus it (Tab from the cell before), then clear the
	// request so later renders don't repeat it. A checkbox has no editor, so
	// either way it just takes focus.
	useEffect( () => {
		const targeted =
			rowId &&
			editRequest?.rowId === rowId &&
			editRequest?.fieldId === fieldId &&
			! readOnly &&
			canEditCells &&
			saveRowField;
		if ( ! targeted ) {
			return;
		}
		if ( fieldType === 'checkbox' ) {
			const input = checkboxRef.current?.querySelector(
				'input[type="checkbox"]'
			);
			input?.focus();
			clearEditRequest?.();
		} else if ( editRequest.focusOnly ) {
			// Coming back with Shift+Tab, the title's Open button comes first.
			const open =
				editRequest.direction < 0 &&
				cellRef.current
					?.closest( '.cortext-title-cell' )
					?.querySelector( '.cortext-title-cell__open' );
			(
				open ||
				cellRef.current?.querySelector(
					'.cortext-editable-cell__shell'
				)
			)?.focus();
			clearEditRequest?.();
		} else if ( ! isEditing ) {
			setError( null );
			setIsEditing( true );
			clearEditRequest?.();
		}
	}, [
		fieldId,
		rowId,
		editRequest,
		isEditing,
		readOnly,
		canEditCells,
		saveRowField,
		fieldType,
		clearEditRequest,
	] );

	// Tells screen readers when editing starts, and puts focus back on the
	// cell when its editor closes and focus went nowhere, so the keyboard
	// carries on from the cell.
	const wasEditingRef = useRef( false );
	// What was typed on the cell to start editing it.
	const initialTextRef = useRef( undefined );
	// Set when Enter saved the edit, so focus moves to the row below, as in
	// a spreadsheet.
	const moveDownRef = useRef( false );
	useEffect( () => {
		if ( isEditing ) {
			wasEditingRef.current = true;
			speak(
				/* translators: %s: property name, like "Status". */
				sprintf( __( 'Editing %s.', 'cortext' ), label )
			);
			return;
		}
		if ( ! wasEditingRef.current ) {
			return;
		}
		wasEditingRef.current = false;
		initialTextRef.current = undefined;
		const moveDown = moveDownRef.current;
		moveDownRef.current = false;
		const cell = cellRef.current;
		const shell = cell?.querySelector( '.cortext-editable-cell__shell' );
		if ( ! shell || ! isFocusLostFrom( cell ) ) {
			return;
		}
		// Focus that left for a popover is in the parent document, and
		// keys follow the focused window.
		const view = shell.ownerDocument.defaultView;
		if ( view?.frameElement ) {
			view.focus();
		}
		const below = moveDown && cell.closest( 'td' );
		const cellBelow = below ? cellInAdjacentRow( below, 1 ) : null;
		if ( cellBelow ) {
			focusCell( cellBelow );
		} else {
			shell.focus( { preventScroll: true } );
		}
	}, [ isEditing, label ] );

	const canEdit = canEditCells && saveRowField;

	// A read-only row in an editable view keeps the editable cell's box, so
	// locking or unlocking a row doesn't change its height or shift its text.
	if ( isRowReadOnly && ! isFieldReadOnly && canEdit ) {
		if ( fieldType === 'checkbox' ) {
			return (
				<div className="cortext-cell-checkbox">
					<CheckboxControl
						checked={ Boolean( value ) }
						onChange={ () => {} }
						disabled
						aria-label={ label }
						__nextHasNoMarginBottom
					/>
				</div>
			);
		}
		return (
			<div className="cortext-editable-cell">
				<div className="cortext-editable-cell__shell cortext-editable-cell__shell--readonly">
					<CellContent>{ display }</CellContent>
				</div>
			</div>
		);
	}

	if ( readOnly || ! canEdit ) {
		return <span className="cortext-cell-readonly">{ display }</span>;
	}

	const openEditor = ( initialText ) => {
		initialTextRef.current = initialText;
		setError( null );
		setIsEditing( true );
	};

	const closeEditor = () => {
		editorSessionRef.current += 1;
		setIsEditing( false );
		setIsSaving( false );
		setError( null );
	};

	const cancelEditor = () => {
		closeEditor();
		speak( __( 'Edit cancelled.', 'cortext' ) );
	};

	// Saves without closing the editor and shows a failure in the cell.
	// Editors that save on each pick (multiselect, relation) call this
	// directly: `value` lags behind their picks while saves are in flight,
	// so `commit`'s no-change check could skip a save that's needed.
	// A save that fails after its editor closed has nowhere to show, so its
	// error is dropped instead of waiting for the next time the cell opens.
	const save = async ( next ) => {
		const session = editorSessionRef.current;
		setIsSaving( true );
		setError( null );
		try {
			await saveRowField( rowId, fieldId, next );
			setError( null );
			/* translators: %s: property name, like "Status". */
			speak( sprintf( __( '%s saved.', 'cortext' ), label ) );
			return true;
		} catch ( err ) {
			if ( session === editorSessionRef.current ) {
				setError(
					err?.message ?? __( "Couldn't save this value.", 'cortext' )
				);
			}
			return false;
		} finally {
			setIsSaving( false );
		}
	};

	// `keepOpen` lets an editor save without closing, like a date range
	// that sets its start and then its end.
	// `moveDown` sends focus to the row below once the editor closes.
	const commit = async (
		next,
		{ keepOpen = false, moveDown = false } = {}
	) => {
		moveDownRef.current = moveDown;
		// Skip the round-trip when nothing changed.
		const equal = Array.isArray( next )
			? Array.isArray( value ) &&
			  next.length === value.length &&
			  next.every( ( v, i ) => v === value[ i ] )
			: next === value ||
			  ( next === '' && ( value === null || value === undefined ) );
		if ( equal ) {
			if ( ! keepOpen ) {
				closeEditor();
			}
			return true;
		}
		const didSave = await save( next );
		if ( didSave && ! keepOpen ) {
			closeEditor();
		} else {
			// The editor stays open, and closing it later won't move on.
			moveDownRef.current = false;
		}
		return didSave;
	};

	// Checkbox: direct toggle, no click-to-edit step. The ref + onKeyDown
	// on the wrapper give Tab navigation a place to focus into and out of.
	if ( fieldType === 'checkbox' ) {
		// At the table's edge there is no next cell, so Tab moves on as usual.
		const handleCheckboxKeyDown = ( event ) => {
			if (
				event.key === 'Tab' &&
				requestNext?.( rowId, fieldId, event.shiftKey ? -1 : 1 )
			) {
				event.preventDefault();
			}
		};
		return (
			// eslint-disable-next-line jsx-a11y/no-static-element-interactions
			<div
				ref={ checkboxRef }
				onKeyDown={ handleCheckboxKeyDown }
				className="cortext-cell-checkbox"
			>
				<CheckboxControl
					checked={ Boolean( value ) }
					onChange={ ( next ) => commit( next ) }
					disabled={ isSaving }
					// tech-debt.md#td-checkboxcontrol-hide-label: CheckboxControl renders its `label`
					// prop visibly regardless of hideLabelFromVision, so we
					// pass aria-label to keep screen readers labelled
					// without doubling the column header text.
					aria-label={ label }
					__nextHasNoMarginBottom
				/>
				<FieldError message={ error } anchor={ checkboxRef.current } />
			</div>
		);
	}

	let editor = null;
	if ( isEditing ) {
		if ( fieldType === 'multiselect' ) {
			// Multiselect persists on each toggle, with no Save button.
			// `save` keeps the cell open; closing happens via the
			// Popover's onClose firing onCancel.
			editor = (
				<MultiselectEdit
					recordId={ toRecordId( fieldId ) }
					value={ Array.isArray( value ) ? value : [] }
					elements={ effectiveElements ?? [] }
					onSave={ save }
					onOptionsSaved={ ( nextOptions ) =>
						updateFieldOptions?.(
							toRecordId( fieldId ),
							nextOptions
						)
					}
					onRowsChanged={ refreshRows }
					onRequestClose={ closeEditor }
					onCancel={ closeEditor }
					label={ label }
					popoverVariant={ isListLayout ? 'compact' : 'default' }
				/>
			);
		} else if ( fieldType === 'relation' ) {
			editor = (
				<RelationEditor
					value={ Array.isArray( value ) ? value : [] }
					relation={ relation }
					onSave={ save }
					onCancel={ closeEditor }
					label={ label }
				/>
			);
		} else if ( fieldType === 'files' ) {
			editor = (
				<FilesEdit
					rowId={ rowId }
					value={ value }
					onSave={ save }
					onCancel={ closeEditor }
					label={ label }
				/>
			);
		} else if ( fieldType === 'person' ) {
			editor = (
				<PersonEdit
					rowId={ rowId }
					value={ value }
					single={ format?.person_single === true }
					onSave={ save }
					onCancel={ closeEditor }
					label={ label }
				/>
			);
		} else if ( fieldType === 'select' ) {
			editor = (
				<SelectEditor
					recordId={ toRecordId( fieldId ) }
					value={ value }
					elements={ effectiveElements }
					onCommit={ commit }
					onOptionsSaved={ ( nextOptions ) =>
						updateFieldOptions?.(
							toRecordId( fieldId ),
							nextOptions
						)
					}
					onRowsChanged={ refreshRows }
					onRequestClose={ closeEditor }
					onCancel={ closeEditor }
					onTab={ ( direction ) =>
						requestNext?.( rowId, fieldId, direction )
					}
					label={ label }
					popoverVariant={ isListLayout ? 'compact' : 'default' }
				/>
			);
		} else if ( fieldType === 'date' || fieldType === 'datetime' ) {
			editor = (
				<DateEditor
					value={ value }
					type={ fieldType }
					format={ effectiveFormat }
					onCommit={ commit }
					onCancel={ closeEditor }
					label={ label }
				/>
			);
		} else if ( fieldType === 'place' ) {
			editor = (
				<PlaceEditor
					value={ value }
					coords={ item?.meta?.[ placeCoordsKey( fieldId ) ] }
					onCommit={ commit }
					onCancel={ closeEditor }
					label={ label }
				/>
			);
		} else if (
			TEXT_INPUT_TYPES.has( fieldType ) ||
			fieldType === 'title'
		) {
			editor = (
				<TextLikeEditor
					value={ value ?? '' }
					type={ fieldType === 'title' ? 'text' : fieldType }
					onCommit={ commit }
					onCancel={ cancelEditor }
					onError={ setError }
					onTab={ ( direction ) =>
						requestNext?.( rowId, fieldId, direction )
					}
					shouldAutoFocus
					initialText={ initialTextRef.current }
					label={ label }
					compact={ isListLayout }
				/>
			);
		}
	}

	// Always render the shell so its content sets the column's intrinsic
	// width. When editing, overlay the editor on top via position:absolute
	// so the column doesn't reflow to the editor's larger min-content.
	const shellClassName =
		'cortext-editable-cell__shell' +
		( display === '' ? ' cortext-editable-cell__shell--empty' : '' );

	return (
		<div
			ref={ cellRef }
			className={
				'cortext-editable-cell' +
				( isEditing ? ' cortext-editable-cell--editing' : '' )
			}
		>
			<CellShell
				ariaLabel={ label }
				className={ shellClassName }
				disabled={ isEditing }
				onActivate={ openEditor }
				onTab={ ( direction ) =>
					// The title's Open button comes next in its cell.
					direction === 1 &&
					cellRef.current
						?.closest( '.cortext-title-cell' )
						?.querySelector( '.cortext-title-cell__open' )
						? false
						: requestNext?.( rowId, fieldId, direction )
				}
				typeToEdit={ typeToEditKind( fieldType, layoutType ) }
			>
				{ display }
			</CellShell>
			{ isEditing && editor && (
				<div className="cortext-editable-cell__overlay">
					{ editor }
					<FieldError message={ error } anchor={ cellRef.current } />
				</div>
			) }
		</div>
	);
}
