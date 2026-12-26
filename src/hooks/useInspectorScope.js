import { useSelect } from '@wordpress/data';

import {
	INSPECTOR_SCOPE,
	NARROW_INSPECTOR_SCOPE,
} from '../components/editorPanelConstants';
import { isPhoneScreen } from './usePhoneScreen';

/**
 * The interface scope the document inspector lives in, which is also where
 * WordPress saves whether it's open. On a narrow screen WordPress closes the
 * inspector as a document loads, and saves that. Narrow screens have a scope of
 * their own so the one saved for wide screens stays as the user left it. A
 * phone keeps the same one when it turns.
 *
 * @param {Function} select The data registry's `select`.
 * @return {string} The scope.
 */
export function getInspectorScope( select ) {
	return select( 'core/viewport' ).isViewportMatch( '< medium' ) ||
		isPhoneScreen()
		? NARROW_INSPECTOR_SCOPE
		: INSPECTOR_SCOPE;
}

export default function useInspectorScope() {
	return useSelect( getInspectorScope, [] );
}
