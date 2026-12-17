import { Icon, MenuItem } from '@wordpress/components';
import { check } from '@wordpress/icons';

// WordPress's `MenuItemsChoice`, but each choice shows its icon before its
// label: `MenuItemsChoice` only uses the icon slot for the picked one's check,
// which here moves to the right.
export default function MenuItemsIconChoice( { choices, value, onSelect } ) {
	return choices.map( ( choice ) => {
		const isSelected = choice.value === value;
		return (
			<MenuItem
				key={ choice.value }
				role="menuitemradio"
				isSelected={ isSelected }
				disabled={ choice.disabled }
				info={ choice.info }
				icon={ choice.icon }
				iconPosition="left"
				suffix={ isSelected ? <Icon icon={ check } /> : null }
				onClick={ () => {
					if ( ! isSelected ) {
						onSelect( choice.value );
					}
				} }
			>
				{ choice.label }
			</MenuItem>
		);
	} );
}
