import { ICON_COLORS } from '../../components/iconColors';

// Callouts take the same nine named colors as document icons and option
// chips, which is also the set Notion callouts use. PHP mirrors this list in
// `Cortext\Block\Callout::COLORS`.
export const CALLOUT_COLORS = ICON_COLORS;
export const DEFAULT_CALLOUT_COLOR = 'gray';

export function calloutColorClass( color ) {
	const known = CALLOUT_COLORS.some( ( c ) => c.name === color );
	return `has-callout-color-${ known ? color : DEFAULT_CALLOUT_COLOR }`;
}
