import ColorSchemeControl from '../components/ColorSchemeControl';
import LookTiles from '../components/appearance/LookTiles';

// A look and a mode; the looks preview themselves.
export default function TourSettings() {
	return (
		<div className="cortext-tour__settings">
			<ColorSchemeControl />
			<LookTiles />
		</div>
	);
}
