/**
 * Command palette commands for interface preferences: the color scheme and
 * the sidebar. They only show up while searching.
 */

import { useCommand } from '@wordpress/commands';
import { useMemo } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { desktop } from '@wordpress/icons';

import useAppearance from '../hooks/useAppearance';
import { colorSchemeOptions, moonIcon, sunIcon } from './colorSchemeOptions';
import { sidebarToggleIcon } from './cortextIcons';

const SCHEME_ICONS = { light: sunIcon, dark: moonIcon, auto: desktop };

function ColorSchemeCommand( { value, label, isCurrent, onSelect } ) {
	const keywords = useMemo(
		() => [
			{
				light: __( 'switch to light mode', 'cortext' ),
				dark: __( 'switch to dark mode', 'cortext' ),
				auto: __( 'switch to system mode, auto', 'cortext' ),
			}[ value ],
			__( 'theme', 'cortext' ),
			__( 'appearance', 'cortext' ),
		],
		[ value ]
	);

	useCommand( {
		name: `cortext/app/color-scheme-${ value }`,
		label: isCurrent
			? sprintf(
					/* translators: %s: color scheme in use, like "Dark" or "Match system" */
					__( 'Color scheme: %s (current)', 'cortext' ),
					label
			  )
			: sprintf(
					/* translators: %s: color scheme, like "Dark" or "Match system" */
					__( 'Color scheme: %s', 'cortext' ),
					label
			  ),
		keywords,
		category: 'action',
		icon: SCHEME_ICONS[ value ],
		callback: ( { close } ) => {
			onSelect( value );
			close();
		},
	} );

	return null;
}

export default function AppPaletteCommands( {
	isSidebarCollapsed,
	setSidebarCollapsed,
} ) {
	const { preference, setPreference } = useAppearance();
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
		category: 'action',
		icon: sidebarToggleIcon,
		callback: ( { close } ) => {
			setSidebarCollapsed( ! isSidebarCollapsed );
			close();
		},
	} );

	return colorSchemeOptions().map( ( { value, label } ) => (
		<ColorSchemeCommand
			key={ value }
			value={ value }
			label={ label }
			isCurrent={ value === preference }
			onSelect={ setPreference }
		/>
	) );
}
