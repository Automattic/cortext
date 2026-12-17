import ColorSchemeControl from '../components/ColorSchemeControl';
import LookTiles from '../components/appearance/LookTiles';
import UsageStatsToggle from '../components/UsageStatsToggle';
import { canChangeUsageStats, getUsageStats } from '../settings';

// Settings worth picking before the first look around. Usage statistics are
// one choice for the whole site, so the welcome only asks while nobody has
// made it.
export default function TourSettings() {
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
