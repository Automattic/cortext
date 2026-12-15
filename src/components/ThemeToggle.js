import { __ } from '@wordpress/i18n';
import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	MenuItemsChoice,
} from '@wordpress/components';

import useAppearance from '../hooks/useAppearance';
import { colorSchemeOptions, moonIcon, sunIcon } from './colorSchemeOptions';

function focusChosen( menu ) {
	menu?.querySelector( '[aria-checked="true"]' )?.focus();
}

export default function ThemeToggle( { onOpenAppearance } ) {
	const { preference, resolved, setPreference } = useAppearance();

	const triggerIcon = resolved === 'dark' ? moonIcon : sunIcon;

	return (
		<Dropdown
			// The menu opens on the scheme in use, not on the first one.
			popoverProps={ { placement: 'top-end', focusOnMount: false } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-sidebar__theme-toggle"
					icon={ triggerIcon }
					label={ __( 'Color scheme', 'cortext' ) }
					onClick={ onToggle }
					isPressed={ isOpen }
					aria-expanded={ isOpen }
				/>
			) }
			renderContent={ ( { onClose } ) => (
				<div ref={ focusChosen }>
					<MenuGroup>
						<MenuItemsChoice
							choices={ colorSchemeOptions() }
							value={ preference }
							onSelect={ ( value ) => {
								setPreference( value );
								onClose();
							} }
						/>
					</MenuGroup>
					<MenuGroup>
						<MenuItem
							onClick={ () => {
								onClose();
								onOpenAppearance();
							} }
						>
							{ __( 'Appearance…', 'cortext' ) }
						</MenuItem>
					</MenuGroup>
				</div>
			) }
		/>
	);
}
