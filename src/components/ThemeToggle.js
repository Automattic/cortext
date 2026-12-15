import { __ } from '@wordpress/i18n';
import { Button, Dropdown, MenuGroup, MenuItem } from '@wordpress/components';

import useAppearance from '../hooks/useAppearance';
import { colorSchemeOptions, moonIcon, sunIcon } from './colorSchemeOptions';

export default function ThemeToggle( { onOpenAppearance } ) {
	const { preference, resolved, setPreference } = useAppearance();

	const triggerIcon = resolved === 'dark' ? moonIcon : sunIcon;

	return (
		<Dropdown
			popoverProps={ { placement: 'top-end' } }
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
				<>
					<MenuGroup>
						{ colorSchemeOptions().map( ( option ) => (
							<MenuItem
								key={ option.value }
								icon={ option.icon }
								isSelected={ preference === option.value }
								onClick={ () => {
									setPreference( option.value );
									onClose();
								} }
							>
								{ option.label }
							</MenuItem>
						) ) }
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
				</>
			) }
		/>
	);
}
