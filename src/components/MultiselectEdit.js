import { __ } from '@wordpress/i18n';
import { Button, Popover } from '@wordpress/components';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import Chip from './fields/Chip';
import EditOptionsPopover from './fields/EditOptionsPopover';
import ValueDescription, {
	useValueDescriptionId,
} from './fields/ValueDescription';

// Multiselect cell editor: a button trigger that shows the selected
// chips, plus a controlled `Popover` hosting the unified
// `EditOptionsPopover` in pick mode. `onPick` toggles the clicked value
// in/out of the cell's array, so the popover stays open while the user
// adjusts multiple values; `onSave` fires after each toggle so the row
// meta updates incrementally, with no Save button. Closing
// happens via the Popover's outside-click which fires `onCancel`.
//
// Replaces the previous `FormTokenField` implementation
// (tech-debt.md#td-dataviews-multiselect-control) so the cell picker matches the column-header "Edit
// options" surface: same chips, same per-option submenu, same
// search-or-create input. Uses a controlled Popover (instead of
// `Dropdown`) so the editor isn't torn down by Dropdown's outside-click
// heuristics during option mutations (create / recolor / delete) that
// cascade into a re-render of the row cell.
export default function MultiselectEdit( {
	recordId,
	value,
	elements,
	onSave,
	onOptionsSaved,
	onRowsChanged,
	onRequestClose,
	onCancel,
	label,
	defaultOpen = true,
	triggerClassName = 'cortext-multiselect-edit__toggle',
	popoverVariant = 'default',
} ) {
	const [ anchor, setAnchor ] = useState( null );
	const [ isOpen, setIsOpen ] = useState( defaultOpen );
	const valueId = useValueDescriptionId();
	const items = useMemo( () => elements ?? [], [ elements ] );
	const [ current, setCurrent ] = useState( () =>
		Array.isArray( value ) ? value : []
	);
	const currentRef = useRef( current );
	const valueRef = useRef( value );
	const pendingSavesRef = useRef( 0 );

	const syncFromValue = useCallback( () => {
		const next = Array.isArray( valueRef.current ) ? valueRef.current : [];
		currentRef.current = next;
		setCurrent( next );
	}, [] );

	// A save response can land between two quick toggles. Taking `value`
	// then would drop the later toggle, so the picks stay local until every
	// save settles.
	useEffect( () => {
		valueRef.current = value;
		if ( pendingSavesRef.current === 0 ) {
			syncFromValue();
		}
	}, [ value, syncFromValue ] );

	const handleToggle = async ( optionValue ) => {
		const selected = currentRef.current;
		const next = selected.includes( optionValue )
			? selected.filter( ( v ) => v !== optionValue )
			: [ ...selected, optionValue ];
		currentRef.current = next;
		setCurrent( next );
		pendingSavesRef.current += 1;
		let didSave;
		try {
			didSave = ( await onSave( next ) ) !== false;
		} catch {
			didSave = false;
		}
		pendingSavesRef.current -= 1;
		// After a failed save, show what's stored again.
		if ( pendingSavesRef.current === 0 && ! didSave ) {
			syncFromValue();
		}
	};

	const triggerContent = current.length ? (
		<span className="cortext-chips">
			{ current.map( ( v ) => {
				const element = items.find( ( e ) => e.value === v );
				return (
					<Chip
						key={ v }
						label={ element?.label ?? String( v ) }
						color={ element?.color }
					/>
				);
			} ) }
		</span>
	) : (
		<span className="cortext-select-edit__placeholder">
			{ __( 'Select…', 'cortext' ) }
		</span>
	);

	const close = () => {
		setIsOpen( false );
		onCancel?.();
	};

	return (
		<>
			<Button
				ref={ setAnchor }
				className={ triggerClassName }
				variant="tertiary"
				onClick={ () => setIsOpen( true ) }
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
					focusOnMount="firstInputElement"
				>
					<EditOptionsPopover
						recordId={ recordId }
						fieldType="multiselect"
						initialOptions={ items }
						value={ current }
						variant={ popoverVariant }
						onOptionsSaved={ onOptionsSaved }
						onRowsChanged={ onRowsChanged }
						onRequestClose={ onRequestClose }
						onPick={ handleToggle }
					/>
				</Popover>
			) : null }
		</>
	);
}
