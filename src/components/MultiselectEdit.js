import { __ } from '@wordpress/i18n';
import { Button, Popover } from '@wordpress/components';
import { useMemo, useState } from '@wordpress/element';

import Chip from './fields/Chip';
import EditOptionsPopover from './fields/EditOptionsPopover';
import useLocalPicks from '../hooks/useLocalPicks';
import ValueDescription, {
	useValueDescriptionId,
} from './fields/ValueDescription';

const picksFromValue = ( value ) => ( Array.isArray( value ) ? value : [] );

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
	const { current, currentRef, save } = useLocalPicks(
		value,
		picksFromValue
	);

	const handleToggle = ( optionValue ) => {
		const selected = currentRef.current;
		const next = selected.includes( optionValue )
			? selected.filter( ( v ) => v !== optionValue )
			: [ ...selected, optionValue ];
		save( next, () => onSave( next ) );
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
