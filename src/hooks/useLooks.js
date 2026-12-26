import useAppearance from './useAppearance';
import { useAppearanceState } from '../theming/appearanceStore';
import { matchLook } from '../theming/looks';
import { resolvePalette } from '../theming/variants';

/**
 * The looks to pick from, each with its palette in the scheme on screen, and
 * the one in use.
 *
 * @return {{looks: Array, look: ?Object, isCustomized: boolean, setLook: Function}} The looks, the one in use, whether it was customized, and a way to pick another.
 */
export default function useLooks() {
	const {
		lightPalette,
		darkPalette,
		interface: shell,
		style,
		shown,
		setLook,
	} = useAppearance();
	const { palettes } = useAppearanceState();
	const looks = window.cortextBootstrap?.looks ?? [];
	const { look, isCustomized } = matchLook( looks, {
		lightPalette,
		darkPalette,
		shell,
		style,
	} );

	return {
		looks: looks.map( ( entry ) => ( {
			...entry,
			palette: resolvePalette( palettes, entry.palettes[ shown.scheme ] ),
		} ) ),
		look,
		isCustomized,
		setLook,
	};
}
