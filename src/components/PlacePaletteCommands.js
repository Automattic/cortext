/**
 * Command palette commands that open the app's own views. They only show up
 * while searching, so the suggestions stay about the open document.
 */

import { useCommand } from '@wordpress/commands';
import { useMemo } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { cog, globe } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import { ARCHIVED, TRASH } from './lifecycle/lifecycleStates';
import {
	SETTINGS_PUBLISHED_URI,
	SETTINGS_URI,
} from '../router/useResolveEntity';
import { isPublicWebAffordancesEnabled } from '../settings';

function PlaceCommand( { name, label, keywords, icon, uri, onOpen } ) {
	const navigate = useNavigate();

	useCommand( {
		name: `cortext/place/${ name }`,
		label,
		keywords,
		category: 'view',
		icon,
		callback: ( { close } ) => {
			onOpen?.();
			navigate( { to: '/$', params: { _splat: uri } } );
			close();
		},
	} );

	return null;
}

export default function PlacePaletteCommands( { setSidebarCollapsed } ) {
	const keywords = useMemo(
		() => ( {
			trash: [ __( 'deleted', 'cortext' ) ],
			published: [ __( 'public', 'cortext' ) ],
			// Settings opens on Import.
			settings: [
				__( 'import', 'cortext' ),
				__( 'Notion', 'cortext' ),
				__( 'preferences', 'cortext' ),
			],
		} ),
		[]
	);
	// Trash and Archived list their documents in the sidebar, so they open
	// it like the sidebar's own buttons do.
	const expandSidebar = () => setSidebarCollapsed( false );

	return (
		<>
			<PlaceCommand
				name="trash"
				label={ __( 'Go to Trash', 'cortext' ) }
				keywords={ keywords.trash }
				icon={ TRASH.icon }
				uri={ TRASH.uri() }
				onOpen={ expandSidebar }
			/>
			<PlaceCommand
				name="archived"
				label={ __( 'Go to Archived', 'cortext' ) }
				icon={ ARCHIVED.icon }
				uri={ ARCHIVED.uri() }
				onOpen={ expandSidebar }
			/>
			{ isPublicWebAffordancesEnabled() && (
				<PlaceCommand
					name="published"
					label={ __( 'Go to Published', 'cortext' ) }
					keywords={ keywords.published }
					icon={ globe }
					uri={ SETTINGS_PUBLISHED_URI }
				/>
			) }
			<PlaceCommand
				name="settings"
				label={ __( 'Go to Settings', 'cortext' ) }
				keywords={ keywords.settings }
				icon={ cog }
				uri={ SETTINGS_URI }
			/>
		</>
	);
}
