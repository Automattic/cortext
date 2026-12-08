/**
 * Command palette commands for interface preferences: the color scheme and
 * the sidebar. They only show up while searching.
 */

import { useCommand } from '@wordpress/commands';
import { useMemo } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { desktop } from '@wordpress/icons';

import useColorScheme from '../hooks/useColorScheme';
import { moonIcon, sunIcon } from './colorSchemeOptions';
import { sidebarToggleIcon } from './cortextIcons';

/**
 * The color schemes the palette offers: the opposite of what shows, and
 * matching the system unless that is already the choice.
 *
 * @param {Object} scheme
 * @param {string} scheme.preference `light`, `dark` or `auto`.
 * @param {string} scheme.resolved   `light` or `dark`, what shows.
 * @return {Array<Object>} `{ value, label, icon }` for each offer.
 */
export function colorSchemeSwitches( { preference, resolved } ) {
	const switches = [
		resolved === 'dark'
			? {
					value: 'light',
					label: __( 'Switch to light mode', 'cortext' ),
					icon: sunIcon,
			  }
			: {
					value: 'dark',
					label: __( 'Switch to dark mode', 'cortext' ),
					icon: moonIcon,
			  },
	];
	if ( preference !== 'auto' ) {
		switches.push( {
			value: 'auto',
			label: __( 'Match system color scheme', 'cortext' ),
			icon: desktop,
		} );
	}
	return switches;
}

function ColorSchemeCommand( { name, label, icon, onSelect } ) {
	const keywords = useMemo(
		() => [
			__( 'color scheme', 'cortext' ),
			__( 'theme', 'cortext' ),
			__( 'appearance', 'cortext' ),
		],
		[]
	);

	useCommand( {
		name: `cortext/app/${ name }`,
		label,
		keywords,
		icon,
		callback: ( { close } ) => {
			onSelect();
			close();
		},
	} );

	return null;
}

export default function AppPaletteCommands( {
	isSidebarCollapsed,
	setSidebarCollapsed,
} ) {
	const { preference, resolved, setPreference } = useColorScheme();
	// Each offer keeps one name per slot, so switching swaps the label in
	// place instead of dropping and adding a command.
	const [ toggle, matchSystem ] = colorSchemeSwitches( {
		preference,
		resolved,
	} );
	const sidebarKeywords = useMemo(
		() => [ __( 'show', 'cortext' ), __( 'hide', 'cortext' ) ],
		[]
	);

	useCommand( {
		name: 'cortext/app/sidebar',
		label: isSidebarCollapsed
			? __( 'Expand sidebar', 'cortext' )
			: __( 'Collapse sidebar', 'cortext' ),
		keywords: sidebarKeywords,
		icon: sidebarToggleIcon,
		callback: ( { close } ) => {
			setSidebarCollapsed( ! isSidebarCollapsed );
			close();
		},
	} );

	return (
		<>
			<ColorSchemeCommand
				name="color-scheme"
				label={ toggle.label }
				icon={ toggle.icon }
				onSelect={ () => setPreference( toggle.value ) }
			/>
			{ matchSystem && (
				<ColorSchemeCommand
					name="match-system-color-scheme"
					label={ matchSystem.label }
					icon={ matchSystem.icon }
					onSelect={ () => setPreference( matchSystem.value ) }
				/>
			) }
		</>
	);
}
