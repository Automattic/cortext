import ColorSchemeControl from '../components/ColorSchemeControl';
import LookTiles from '../components/appearance/LookTiles';

// Settings worth picking before the first look around.
export default function TourSettings() {
	return (
		<div className="cortext-tour__settings">
			<ColorSchemeControl />
			<LookTiles />
		</div>
	);
}
