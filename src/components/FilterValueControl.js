import {
	Button,
	CheckboxControl,
	Dropdown,
	SearchControl,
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
import ValueDescription, {
	useValueDescriptionId,
} from './fields/ValueDescription';
import { conditionValueKind } from '../utils/filterConditions';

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
