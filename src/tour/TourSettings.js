import ColorSchemeControl from '../components/ColorSchemeControl';
import LookTiles from '../components/appearance/LookTiles';

// A look and a mode, picked with the app in view behind them.
export default function TourSettings() {
	return (
		<div className="cortext-tour__settings">
			<ColorSchemeControl />
			<LookTiles />
		</div>
	);
}
