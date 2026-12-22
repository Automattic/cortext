import { Icon, code, connection } from '@wordpress/icons';

import { terminalIcon } from '../cortextIcons';

const ICONS = { claude: terminalIcon, codex: code };

// A neutral drawing, since the apps' own logos belong to their makers.
export default function AppIcon( { app } ) {
	return (
		<Icon
			className="cortext-ai-app-icon"
			icon={ ICONS[ app ] ?? connection }
		/>
	);
}
