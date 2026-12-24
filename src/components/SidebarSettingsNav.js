import { useNavigate, useParams } from '@tanstack/react-router';
import { Button, Icon } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import {
	brush,
	chartBar,
	connection,
	globe,
	plugins,
	upload,
} from '@wordpress/icons';

import SidebarScreenHeader from './SidebarScreenHeader';
import {
	SETTINGS_AI_TOOLS_URI,
	SETTINGS_EXPERIMENTS_URI,
	SETTINGS_IMPORT_URI,
	SETTINGS_PUBLISHED_URI,
	SETTINGS_USAGE_STATS_URI,
} from '../router/useResolveEntity';
import {
	canChangeAiTools,
	canChangeUsageStats,
	canManageCortextSettings,
	isPublicWebAffordancesEnabled,
} from '../settings';

const NAV_ITEMS = [
	{
		key: 'import',
		uri: SETTINGS_IMPORT_URI,
		icon: upload,
		label: () => __( 'Import', 'cortext' ),
	},
	{
		key: 'published',
		uri: SETTINGS_PUBLISHED_URI,
		icon: globe,
		label: () => __( 'Published', 'cortext' ),
		isEnabled: isPublicWebAffordancesEnabled,
	},
	{
		key: 'ai-tools',
		uri: SETTINGS_AI_TOOLS_URI,
		icon: connection,
		label: () => __( 'AI tools', 'cortext' ),
		isEnabled: canChangeAiTools,
	},
	{
		key: 'experiments',
		uri: SETTINGS_EXPERIMENTS_URI,
		icon: plugins,
		label: () => __( 'Experiments', 'cortext' ),
		isEnabled: canManageCortextSettings,
	},
	{
		key: 'usage-stats',
		uri: SETTINGS_USAGE_STATS_URI,
		icon: chartBar,
		label: () => __( 'Usage statistics', 'cortext' ),
		isEnabled: canChangeUsageStats,
	},
];

export default function SidebarSettingsNav( {
	collapsed,
	onBack,
	onOpenAppearance,
	onPick,
} ) {
	const navigate = useNavigate();
	const params = useParams( { strict: false } );
	const activeUri = params._splat ?? '';
	const items = NAV_ITEMS.filter(
		( item ) => ! item.isEnabled || item.isEnabled()
	);
	const renderItem = ( item ) => {
		const label = item.label();
		return (
			<Button
				key={ item.key }
				className={
					'cortext-sidebar__quick-action cortext-sidebar__settings-item' +
					( activeUri === item.uri ? ' is-current' : '' )
				}
				label={ label }
				aria-current={ activeUri === item.uri ? 'page' : undefined }
				onClick={ () => {
					navigate( {
						to: '/$',
						params: { _splat: item.uri },
					} );
					onPick?.();
				} }
			>
				<Icon icon={ item.icon } size={ 16 } />
				{ ! collapsed && <span>{ label }</span> }
			</Button>
		);
	};

	return (
		<nav
			className="cortext-sidebar__quick-actions cortext-sidebar__settings-nav"
			aria-label={ __( 'Settings', 'cortext' ) }
		>
			<SidebarScreenHeader
				title={ __( 'Settings', 'cortext' ) }
				onBack={ onBack }
				isCollapsed={ collapsed }
			/>
			{ items.slice( 0, 1 ).map( renderItem ) }
			{ /* Appearance opens over the page you were on, not as a route. */ }
			<Button
				className="cortext-sidebar__quick-action cortext-sidebar__settings-item"
				label={ __( 'Appearance', 'cortext' ) }
				onClick={ onOpenAppearance }
			>
				<Icon icon={ brush } size={ 16 } />
				{ ! collapsed && (
					<span>{ __( 'Appearance', 'cortext' ) }</span>
				) }
			</Button>
			{ items.slice( 1 ).map( renderItem ) }
		</nav>
	);
}
