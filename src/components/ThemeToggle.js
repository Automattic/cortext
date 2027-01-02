import { __ } from '@wordpress/i18n';
import { Button, Dropdown, MenuGroup, MenuItem } from '@wordpress/components';
import { useEffect, useRef } from '@wordpress/element';
import { desktop } from '@wordpress/icons';

import useAppearance from '../hooks/useAppearance';
import MenuItemsIconChoice from './MenuItemsIconChoice';
import { colorSchemeOptions, moonIcon, sunIcon } from './colorSchemeOptions';

// Each scheme's icon in this menu; the tour and Appearance list them as text.
const SCHEME_ICONS = { light: sunIcon, dark: moonIcon, auto: desktop };

// The menu opens on the scheme in use, not on the first one. It moves there
// once the popover has noted the button, which takes focus back on closing.
function StartOnChosen( { children } ) {
	const ref = useRef();
	useEffect( () => {
		ref.current.querySelector( '[aria-checked="true"]' )?.focus();
	}, [] );
	return <div ref={ ref }>{ children }</div>;
}

export default function ThemeToggle( { onOpenAppearance } ) {
	const { preference, resolved, setPreference } = useAppearance();

	const triggerIcon = resolved === 'dark' ? moonIcon : sunIcon;

	return (
		<Dropdown
			popoverProps={ { placement: 'top-end' } }
			focusOnMount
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
				<StartOnChosen>
					<MenuGroup>
						<MenuItemsIconChoice
							choices={ colorSchemeOptions().map(
								( option ) => ( {
									...option,
									icon: SCHEME_ICONS[ option.value ],
								} )
							) }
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
				</StartOnChosen>
			) }
		/>
	);
}
