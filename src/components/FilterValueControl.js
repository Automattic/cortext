import {
	Button,
	CheckboxControl,
	Dropdown,
	SearchControl,
	SelectControl,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalDropdownContentWrapper as DropdownContentWrapper,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { Icon, chevronDown } from '@wordpress/icons';

import Chip from './fields/Chip';
import RelationEditor from './relations/RelationEditor';
import ValueDescription, {
	useValueDescriptionId,
} from './fields/ValueDescription';
import { conditionValueKind } from '../utils/filterConditions';
import {
	isRelativeDate,
	relativeDate,
	relativeDateParts,
} from '../utils/relativeDates';

const TYPING_DELAY_MS = 400;
const SEARCH_FROM_OPTIONS = 8;

// Saves what's typed after a pause, so the documents don't reload with every
// letter, or on Enter or leaving the field.
function TypedInput( { value, onChange, ...props } ) {
	const [ draft, setDraft ] = useState( null );
	const saveRef = useRef( () => {} );
	saveRef.current = () => {
		if ( draft !== null ) {
			onChange( draft === '' ? undefined : draft );
			setDraft( null );
		}
	};
	useEffect( () => {
		if ( draft === null ) {
			return undefined;
		}
		const timer = setTimeout( () => saveRef.current(), TYPING_DELAY_MS );
		return () => clearTimeout( timer );
	}, [ draft ] );
	// Closing the panel right after typing keeps what was typed.
	useEffect( () => () => saveRef.current(), [] );

	return (
		<TextControl
			__next40pxDefaultSize
			__nextHasNoMarginBottom
			hideLabelFromVision
			value={ draft ?? value ?? '' }
			onChange={ setDraft }
			onBlur={ () => saveRef.current() }
			onKeyDown={ ( event ) => {
				if ( event.key === 'Enter' ) {
					saveRef.current();
				}
			} }
			{ ...props }
		/>
	);
}

function RangeInputs( { Input, value, onChange } ) {
	const [ start, end ] = Array.isArray( value ) ? value : [];
	return (
		<HStack spacing={ 2 }>
			<Input
				label={ __( 'From', 'cortext' ) }
				value={ start }
				onChange={ ( next ) => onChange( [ next, end ] ) }
			/>
			<Input
				label={ __( 'To', 'cortext' ) }
				value={ end }
				onChange={ ( next ) => onChange( [ start, next ] ) }
			/>
		</HStack>
	);
}

function NumberInput( { value, onChange, ...props } ) {
	return (
		<TypedInput
			type="number"
			step="any"
			value={ value }
			onChange={ ( next ) =>
				onChange( next === undefined ? undefined : Number( next ) )
			}
			{ ...props }
		/>
	);
}

function DateInput( { value, ...props } ) {
	return (
		<TypedInput
			type="date"
			value={ typeof value === 'string' ? value.slice( 0, 10 ) : '' }
			{ ...props }
		/>
	);
}

const EXACT_DATE = 'exact';
const WHOLE_SPANS = [ 'this_week', 'this_month', 'this_year', 'past', 'next' ];
const DATE_KINDS = [
	{ value: EXACT_DATE, label: __( 'Exact date', 'cortext' ) },
	{ value: 'today', label: __( 'Today', 'cortext' ) },
	{ value: 'yesterday', label: __( 'Yesterday', 'cortext' ) },
	{ value: 'tomorrow', label: __( 'Tomorrow', 'cortext' ) },
	{ value: 'this_week', label: __( 'This week', 'cortext' ) },
	{ value: 'this_month', label: __( 'This month', 'cortext' ) },
	{ value: 'this_year', label: __( 'This year', 'cortext' ) },
	{ value: 'past', label: __( 'In the past…', 'cortext' ) },
	{ value: 'next', label: __( 'In the next…', 'cortext' ) },
	{ value: 'ago', label: __( 'Some time ago…', 'cortext' ) },
	{ value: 'from_now', label: __( 'Some time from now…', 'cortext' ) },
];
const UNITS = [
	{ value: 'days', label: __( 'days', 'cortext' ) },
	{ value: 'weeks', label: __( 'weeks', 'cortext' ) },
	{ value: 'months', label: __( 'months', 'cortext' ) },
	{ value: 'years', label: __( 'years', 'cortext' ) },
];
const UNITS_BY_KIND = {
	past: UNITS,
	next: UNITS,
	ago: [
		{ value: 'days', label: __( 'days ago', 'cortext' ) },
		{ value: 'weeks', label: __( 'weeks ago', 'cortext' ) },
		{ value: 'months', label: __( 'months ago', 'cortext' ) },
		{ value: 'years', label: __( 'years ago', 'cortext' ) },
	],
	from_now: [
		{ value: 'days', label: __( 'days from now', 'cortext' ) },
		{ value: 'weeks', label: __( 'weeks from now', 'cortext' ) },
		{ value: 'months', label: __( 'months from now', 'cortext' ) },
		{ value: 'years', label: __( 'years from now', 'cortext' ) },
	],
};
const MOST_UNITS = 9999;

// A day of the calendar, or one that moves with today.
function DayInput( { operator, value, onChange, label } ) {
	const parts = isRelativeDate( value )
		? relativeDateParts( value )
		: { kind: EXACT_DATE };
	const units = UNITS_BY_KIND[ parts.kind ];
	const save = ( next ) => onChange( relativeDate( { ...parts, ...next } ) );
	return (
		<div className="cortext-filter-day">
			<SelectControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				hideLabelFromVision
				label={ __( 'Day', 'cortext' ) }
				value={ parts.kind }
				options={ DATE_KINDS.filter(
					( { value: kind } ) =>
						operator === 'on' ||
						kind === parts.kind ||
						! WHOLE_SPANS.includes( kind )
				) }
				onChange={ ( kind ) =>
					kind === EXACT_DATE
						? onChange( undefined )
						: save( {
								kind,
								count: parts.count ?? 7,
								unit: parts.unit ?? 'days',
						  } )
				}
			/>
			{ parts.kind === EXACT_DATE ? (
				<DateInput
					label={ label }
					value={ value }
					onChange={ onChange }
				/>
			) : null }
			{ units ? (
				<div className="cortext-filter-day__span">
					<TypedInput
						type="number"
						min={ 1 }
						max={ MOST_UNITS }
						label={ __( 'How many', 'cortext' ) }
						value={ parts.count }
						onChange={ ( next ) =>
							save( {
								count: Math.min(
									MOST_UNITS,
									Math.max( 1, Math.round( next ?? 1 ) )
								),
							} )
						}
					/>
					<SelectControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						hideLabelFromVision
						label={ __( 'Unit', 'cortext' ) }
						value={ parts.unit }
						options={ units }
						onChange={ ( unit ) => save( { unit } ) }
					/>
				</div>
			) : null }
		</div>
	);
}

function OptionLabel( { option, elements } ) {
	const own = elements?.find( ( element ) => element.value === option.value );
	return own ? (
		<Chip
			label={ own.label }
			color={ own.color }
			group={ own.group }
			statusIcon={ own.icon }
		/>
	) : (
		<span className="cortext-filter-options__name">{ option.label }</span>
	);
}

function OptionsInput( { field, value, onChange, label } ) {
	const [ search, setSearch ] = useState( '' );
	const valueId = useValueDescriptionId();
	const options = field.elements ?? [];
	const chosen = Array.isArray( value ) ? value : [];
	// People show by name; options as the chips a document shows.
	const chips =
		field.cortextFieldType === 'person' ? null : field.cortextElements;
	const term = search.trim().toLocaleLowerCase();
	const shown = options.filter( ( option ) =>
		option.label.toLocaleLowerCase().includes( term )
	);
	const toggle = ( option, isChosen ) => {
		const next = isChosen
			? [ ...chosen, option ]
			: chosen.filter( ( entry ) => entry !== option );
		onChange( next.length > 0 ? next : undefined );
	};

	return (
		<Dropdown
			className="cortext-filter-options"
			popoverProps={ { placement: 'bottom-start' } }
			onToggle={ () => setSearch( '' ) }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					__next40pxDefaultSize
					className="cortext-filter-options__toggle"
					onClick={ onToggle }
					aria-expanded={ isOpen }
					aria-label={ label }
					aria-describedby={ valueId }
				>
					<ValueDescription id={ valueId }>
						{ chosen.length > 0 ? (
							<span className="cortext-filter-options__chosen">
								{ chosen.map( ( entry ) => (
									<OptionLabel
										key={ entry }
										option={
											options.find(
												( option ) =>
													option.value === entry
											) ?? {
												value: entry,
												label: String( entry ),
											}
										}
										elements={ chips }
									/>
								) ) }
							</span>
						) : (
							<span className="cortext-filter-options__placeholder">
								{ __( 'Select…', 'cortext' ) }
							</span>
						) }
					</ValueDescription>
					<Icon icon={ chevronDown } size={ 16 } />
				</Button>
			) }
			renderContent={ () => (
				<DropdownContentWrapper
					paddingSize="medium"
					className="cortext-filter-options__list"
				>
					<VStack spacing={ 1 }>
						{ options.length > SEARCH_FROM_OPTIONS ? (
							<SearchControl
								__nextHasNoMarginBottom
								label={ __( 'Search options', 'cortext' ) }
								value={ search }
								onChange={ setSearch }
							/>
						) : null }
						{ shown.map( ( option ) => (
							<CheckboxControl
								key={ option.value }
								__nextHasNoMarginBottom
								label={
									<OptionLabel
										option={ option }
										elements={ chips }
									/>
								}
								checked={ chosen.includes( option.value ) }
								onChange={ ( isChosen ) =>
									toggle( option.value, isChosen )
								}
							/>
						) ) }
						{ shown.length === 0 ? (
							<p className="cortext-filter-options__none">
								{ options.length > 0
									? __( 'No matching options.', 'cortext' )
									: __( 'No options yet.', 'cortext' ) }
							</p>
						) : null }
					</VStack>
				</DropdownContentWrapper>
			) }
		/>
	);
}

/**
 * The input for the value of one condition, or nothing for a condition that
 * takes none.
 *
 * @param {Object}   props
 * @param {Object}   props.field    Field the condition is about.
 * @param {string}   props.operator Its operator.
 * @param {*}        props.value    Its value, undefined until picked.
 * @param {Function} props.onChange Called with the next value, undefined for none.
 */
export default function FilterValueControl( {
	field,
	operator,
	value,
	onChange,
} ) {
	const kind = conditionValueKind( field, operator );
	if ( ! kind ) {
		return null;
	}
	const label = __( 'Value', 'cortext' );
	if ( kind === 'options' ) {
		return (
			<OptionsInput
				field={ field }
				value={ value }
				onChange={ onChange }
				label={ label }
			/>
		);
	}
	if ( kind === 'date' && operator !== 'between' ) {
		return (
			<DayInput
				operator={ operator }
				value={ value }
				onChange={ onChange }
				label={ label }
			/>
		);
	}
	if ( kind === 'documents' ) {
		return (
			<RelationEditor
				value={ value ?? [] }
				relation={ { targetCollectionId: field.relatedCollectionId } }
				onSave={ ( ids ) =>
					onChange( ids.length > 0 ? ids : undefined )
				}
				label={ label }
				defaultOpen={ false }
				canAddDocuments={ false }
			/>
		);
	}
	const Input = { text: TypedInput, number: NumberInput, date: DateInput }[
		kind
	];
	if ( operator === 'between' ) {
		return (
			<RangeInputs
				Input={ Input }
				value={ value }
				onChange={ onChange }
			/>
		);
	}
	return <Input label={ label } value={ value } onChange={ onChange } />;
}
