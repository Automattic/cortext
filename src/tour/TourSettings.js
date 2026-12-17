import ColorSchemeControl from '../components/ColorSchemeControl';
import LookTiles from '../components/appearance/LookTiles';
import UsageStatsToggle from '../components/UsageStatsToggle';
import { canChangeUsageStats, getUsageStats } from '../settings';

// A look and a mode, picked with the app in view behind them.
export default function TourSettings() {
	return (
		<div className="cortext-tour__settings">
			<ColorSchemeControl />
			<LookTiles />
		</div>
	);
}

// The welcome adds usage statistics, one choice for the whole site, which it
// only asks while nobody has made it.
export function WelcomeSettings() {
	return (
		<div className="cortext-tour__settings">
			<ColorSchemeControl />
			<LookTiles />
			{ canChangeUsageStats() && ! getUsageStats().decided && (
				<div className="cortext-tour__usage-stats">
					<UsageStatsToggle />
				</div>
			) }
		</div>
	);
}
