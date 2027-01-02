import { useSelect } from '@wordpress/data';
import { store as interfaceStore } from '@wordpress/interface';

import {
	INSPECTOR_SCOPE,
	NARROW_INSPECTOR_SCOPE,
	PREVIEW_INSPECTOR_SCOPE,
} from '../components/editorPanelConstants';
import {
	getAppearanceState,
	useAppearanceState,
} from '../theming/appearanceStore';
import { isPhoneScreen } from './usePhoneScreen';

/**
 * The interface scope the document inspector lives in, which is also where
 * WordPress saves whether it's open. On a narrow screen WordPress closes the
 * inspector as a document loads, and saves that. Narrow screens have a scope of
 * their own so the one saved for wide screens stays as the user left it. A
 * phone keeps the same one when it turns.
 *
 * Appearance shows the inspector with the app. When it's closed, it opens in a
 * scope of its own there, and stays closed in the one the user gets back.
 *
 * @param {Function} select The data registry's `select`.
 * @return {string} The scope.
 */
export function getInspectorScope( select ) {
	if (
		select( 'core/viewport' ).isViewportMatch( '< medium' ) ||
		isPhoneScreen()
	) {
		return NARROW_INSPECTOR_SCOPE;
	}
	const { isOpen, isPreviewing } = getAppearanceState();
	return isOpen &&
		isPreviewing &&
		! select( interfaceStore ).getActiveComplementaryArea( INSPECTOR_SCOPE )
		? PREVIEW_INSPECTOR_SCOPE
		: INSPECTOR_SCOPE;
}

export default function useInspectorScope() {
	const { isOpen, isPreviewing } = useAppearanceState();
	return useSelect( getInspectorScope, [ isOpen, isPreviewing ] );
}
